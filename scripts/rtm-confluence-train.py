"""Train and conservatively validate the three-index RTM scenario model offline."""
from __future__ import annotations

import argparse
import copy
import json
import math
import random
import re
from collections import Counter
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F

DAY = 86_400_000
MODEL_VERSION = 1
FEATURE_VERSION = 1
HISTORY_DAYS, SEQUENCE_FEATURES, ZONE_FEATURES = 60, 18, 34
HORIZON_DAYS = 7
MINIMUM_DATES = 250
MINIMUM_CLASS_DATES = 8
DILATIONS = (1, 2, 4, 8)
CHANNELS, HIDDEN = 16, 24


class ConfluenceNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.convolutions = nn.ModuleList(
            nn.Conv1d(SEQUENCE_FEATURES if i == 0 else CHANNELS, CHANNELS, 3, dilation=dilation)
            for i, dilation in enumerate(DILATIONS)
        )
        self.hidden = nn.Linear(2 * CHANNELS + ZONE_FEATURES, HIDDEN)
        self.heads = nn.Linear(HIDDEN, 2)

    def forward(self, sequence, zones):
        signal = sequence.transpose(1, 2)
        for dilation, layer in zip(DILATIONS, self.convolutions):
            signal = F.relu(layer(F.pad(signal, (2 * dilation, 0))))
        combined = torch.cat((signal[:, :, -1], signal.mean(dim=2), zones), dim=1)
        return self.heads(F.relu(self.hidden(combined)))


class LinearBaseline(nn.Module):
    def __init__(self):
        super().__init__()
        self.heads = nn.Linear(HISTORY_DAYS * SEQUENCE_FEATURES + ZONE_FEATURES, 2)

    def forward(self, sequence, zones):
        return self.heads(torch.cat((sequence.flatten(1), zones), dim=1))


def record(value):
    return isinstance(value, dict)


def finite_vector(value, length):
    return isinstance(value, list) and len(value) == length and all(
        type(number) in (int, float) and math.isfinite(number) and abs(number) <= 100
        for number in value
    )


def sorted_splits(examples):
    dates = sorted({row["cutoff"] for row in examples})
    edges = [0, int(len(dates) * .60), int(len(dates) * .75), int(len(dates) * .85), len(dates)]
    groups = []
    names = ("train", "validation", "calibration", "test")
    for index, name in enumerate(names):
        first = dates[edges[index]] if edges[index] < len(dates) else None
        last = dates[edges[index + 1] - 1] if edges[index + 1] else None
        next_first = dates[edges[index + 1]] if edges[index + 1] < len(dates) else None
        rows = [] if first is None or last is None else [
            row for row in examples
            if first <= row["cutoff"] <= last and
            (next_first is None or row["labelEnd"] < next_first)
        ]
        groups.append((name, rows))
    return groups


def validate_dataset(payload):
    if not record(payload) or not record(payload.get("report")) or not isinstance(payload.get("examples"), list):
        raise ValueError("Expected a JSON dataset with report and examples.")
    report = payload["report"]
    expected = {
        "kind": "market-confluence",
        "featureVersion": FEATURE_VERSION,
        "sequenceDays": HISTORY_DAYS,
        "sequenceFeatures": SEQUENCE_FEATURES,
        "zoneFeatures": ZONE_FEATURES,
        "horizonDays": HORIZON_DAYS,
    }
    if any(report.get(key) != value for key, value in expected.items()) or report.get("blockers"):
        raise ValueError("Dataset failed export checks or has incompatible features.")
    if report.get("marketSource") != "TradingView CSV":
        raise ValueError("Model training requires exact TOTAL, TOTAL2 and TOTAL3 TradingView exports.")
    if not re.fullmatch(r"[A-Z0-9]{1,32}", str(report.get("coin", ""))) or not re.fullmatch(
        r"[A-Z0-9]{1,32}", str(report.get("pair", ""))
    ):
        raise ValueError("Dataset must identify the coin and its Kraken pair.")

    examples = sorted(payload["examples"], key=lambda row: row["cutoff"])
    seen = set()
    for row in examples:
        if not record(row):
            raise ValueError("Each example must be an object.")
        cutoff, label_end = row.get("cutoff"), row.get("labelEnd")
        target = row.get("coinTarget")
        if (type(cutoff) is not int or cutoff <= 0 or cutoff % DAY or
            label_end != cutoff + HORIZON_DAYS * DAY or row.get("side") not in ("demand", "supply") or
            type(row.get("aligned")) is not bool or (target is not None and type(target) is not bool)):
            raise ValueError("Invalid cutoff, side, horizon, or outcome label.")
        if not finite_vector(row.get("zones"), ZONE_FEATURES):
            raise ValueError("Invalid static zone features.")
        sequence = row.get("sequence")
        if (not isinstance(sequence, list) or len(sequence) != HISTORY_DAYS or
            any(not finite_vector(day, SEQUENCE_FEATURES) for day in sequence)):
            raise ValueError("Invalid multi-timeframe sequence features.")
        key = (cutoff, row["side"])
        if key in seen:
            raise ValueError("Each cutoff and side must have exactly one scenario example.")
        seen.add(key)
        if row["coinTarget"] is not None and not row["aligned"]:
            raise ValueError("Coin-target labels are only defined for aligned market paths.")

    dates = sorted({row["cutoff"] for row in examples})
    if len(dates) < MINIMUM_DATES:
        raise ValueError(f"Need at least {MINIMUM_DATES} independent market dates with detected RTM zones.")
    groups = sorted_splits(examples)
    for name, rows in groups:
        if not rows:
            raise ValueError(f"The {name} split is empty after chronological purging.")
        alignment = {row["cutoff"] for row in rows if row["aligned"]}
        no_alignment = {row["cutoff"] for row in rows if not row["aligned"]}
        target_hits = {row["cutoff"] for row in rows if row["coinTarget"] is True}
        target_misses = {row["cutoff"] for row in rows if row["coinTarget"] is False}
        for label, count in (("alignment", len(alignment)), ("non-alignment", len(no_alignment)),
                             ("coin-target hit", len(target_hits)), ("coin-target miss", len(target_misses))):
            if count < MINIMUM_CLASS_DATES:
                raise ValueError(
                    f"The {name} split needs at least {MINIMUM_CLASS_DATES} distinct dates for each class; "
                    f"{label} has {count}."
                )
    return groups


def tensor_group(rows, sequence_mean=None, sequence_scale=None, zone_mean=None, zone_scale=None):
    counts = Counter(row["cutoff"] for row in rows)
    target_counts = Counter(row["cutoff"] for row in rows if row["coinTarget"] is not None)
    sequences = torch.tensor([row["sequence"] for row in rows], dtype=torch.float32)
    zones = torch.tensor([row["zones"] for row in rows], dtype=torch.float32)
    alignment = torch.tensor([float(row["aligned"]) for row in rows], dtype=torch.float32)
    targets = torch.tensor([
        -1. if row["coinTarget"] is None else float(row["coinTarget"]) for row in rows
    ], dtype=torch.float32)
    alignment_weights = torch.tensor([1 / counts[row["cutoff"]] for row in rows], dtype=torch.float32)
    target_weights = torch.tensor([
        0. if row["coinTarget"] is None else 1 / target_counts[row["cutoff"]] for row in rows
    ], dtype=torch.float32)
    if sequence_mean is not None:
        sequences = ((sequences - sequence_mean) / sequence_scale).clamp(-10, 10)
        zones = ((zones - zone_mean) / zone_scale).clamp(-10, 10)
    return {
        "sequences": sequences,
        "zones": zones,
        "alignment": alignment,
        "targets": targets,
        "alignmentWeights": alignment_weights,
        "targetWeights": target_weights,
        "rows": rows,
    }


def training_normalization(training):
    rows = training["rows"]
    counts = Counter(row["cutoff"] for row in rows)
    total_weight = sum(1 / counts[row["cutoff"]] for row in rows)
    sequence_sum = torch.zeros(SEQUENCE_FEATURES)
    sequence_square = torch.zeros(SEQUENCE_FEATURES)
    zone_sum = torch.zeros(ZONE_FEATURES)
    zone_square = torch.zeros(ZONE_FEATURES)
    for row in rows:
        weight = 1 / counts[row["cutoff"]]
        sequence = torch.tensor(row["sequence"], dtype=torch.float32)
        zones = torch.tensor(row["zones"], dtype=torch.float32)
        sequence_sum += sequence.sum(dim=0) * weight
        sequence_square += sequence.square().sum(dim=0) * weight
        zone_sum += zones * weight
        zone_square += zones.square() * weight
    sequence_mean = sequence_sum / (total_weight * HISTORY_DAYS)
    sequence_variance = (sequence_square / (total_weight * HISTORY_DAYS) - sequence_mean.square()).clamp_min(1e-8)
    zone_mean = zone_sum / total_weight
    zone_variance = (zone_square / total_weight - zone_mean.square()).clamp_min(1e-8)
    return sequence_mean, sequence_variance.sqrt().clamp_min(1e-4), zone_mean, zone_variance.sqrt().clamp_min(1e-4)


def weighted_binary_loss(logits, labels, weights, mask=None):
    losses = F.binary_cross_entropy_with_logits(logits, labels.clamp(0, 1), reduction="none")
    effective = weights if mask is None else weights * mask
    return (losses * effective).sum() / effective.sum().clamp_min(1e-6)


def multitask_loss(logits, group):
    alignment_loss = weighted_binary_loss(logits[:, 0], group["alignment"], group["alignmentWeights"])
    target_mask = group["targets"] >= 0
    if target_mask.any():
        target_loss = weighted_binary_loss(
            logits[:, 1], group["targets"], group["targetWeights"], target_mask.float(),
        )
        return (alignment_loss + target_loss) / 2
    return alignment_loss


def train(model, training, validation, epochs):
    optimizer = torch.optim.AdamW(model.parameters(), lr=.0015, weight_decay=.02)
    best_score = float("inf")
    best_state = None
    patience = 28
    remaining = patience
    order_generator = torch.Generator().manual_seed(2718)
    for _ in range(epochs):
        model.train()
        order = torch.randperm(len(training["rows"]), generator=order_generator)
        for indices in order.split(64):
            optimizer.zero_grad()
            logits = model(training["sequences"][indices], training["zones"][indices])
            loss = multitask_loss(logits, {key: value[indices] for key, value in training.items()
                                           if key in ("alignment", "targets", "alignmentWeights", "targetWeights")})
            if not torch.isfinite(loss):
                raise ValueError("Training produced a non-finite loss.")
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            optimizer.step()
        model.eval()
        with torch.no_grad():
            validation_loss = float(multitask_loss(
                model(validation["sequences"], validation["zones"]), validation,
            ))
        if validation_loss < best_score - 1e-5:
            best_score = validation_loss
            best_state = copy.deepcopy(model.state_dict())
            remaining = patience
        else:
            remaining -= 1
            if remaining == 0:
                break
    if best_state is None:
        raise ValueError("Training did not find a finite validation checkpoint.")
    model.load_state_dict(best_state)
    return model.eval()


def base_rates(training):
    alignment = training["alignment"]
    align_weights = training["alignmentWeights"]
    alignment_rate = float((alignment * align_weights).sum() / align_weights.sum())
    mask = training["targets"] >= 0
    target_weights = training["targetWeights"]
    target_rate = float((training["targets"].clamp(0, 1) * target_weights).sum() / target_weights.sum())
    if not math.isfinite(alignment_rate) or not math.isfinite(target_rate) or not mask.any():
        raise ValueError("Training split does not contain both modeled outcomes.")
    return torch.tensor([alignment_rate, target_rate], dtype=torch.float32)


def calibrated_bias(model, calibration):
    with torch.no_grad():
        raw = model(calibration["sequences"], calibration["zones"])
    bias = torch.zeros(2, requires_grad=True)
    optimizer = torch.optim.LBFGS([bias], max_iter=60, line_search_fn="strong_wolfe")

    def closure():
        optimizer.zero_grad()
        score = multitask_loss(raw + bias, calibration)
        score.backward()
        return score

    optimizer.step(closure)
    if not torch.isfinite(bias).all():
        raise ValueError("Calibration produced non-finite bias values.")
    return bias.detach()


def score_binary(name, truth, probability, weights, dates):
    if not len(truth):
        raise ValueError(f"No observable outcomes for {name} in a held-out split.")
    weight_sum = float(weights.sum())
    errors = probability - truth
    brier = float((weights * errors.square()).sum() / weight_sum)
    bins = (probability * 5).long().clamp(max=4)
    calibration_error = 0.
    for bucket in range(5):
        members = bins == bucket
        if members.any():
            calibration_error += float((weights[members] * errors[members]).sum().abs())
    unique_dates = set(dates)
    positives = {date for date, value in zip(dates, truth.tolist()) if value >= .5}
    negatives = {date for date, value in zip(dates, truth.tolist()) if value < .5}
    return {
        "dates": len(unique_dates),
        "positiveDates": len(positives),
        "negativeDates": len(negatives),
        "brier": brier,
        "calibrationError": calibration_error / max(1, len(unique_dates)),
    }


def evaluate(probabilities, group, indices=None):
    rows = group["rows"]
    selected = list(range(len(rows))) if indices is None else indices
    predictions = probabilities[selected]
    alignment_labels = group["alignment"][selected]
    alignment_weights = group["alignmentWeights"][selected]
    alignment_dates = [rows[index]["cutoff"] for index in selected]
    alignment = score_binary("alignment", alignment_labels, predictions[:, 0], alignment_weights, alignment_dates)

    target_mask = group["targets"][selected] >= 0
    target_indexes = [index for index, keep in zip(selected, target_mask.tolist()) if keep]
    targets = group["targets"][target_indexes]
    target_probabilities = probabilities[target_indexes, 1]
    target_weights = group["targetWeights"][target_indexes]
    target_dates = [rows[index]["cutoff"] for index in target_indexes]
    coin_target = score_binary("coin target", targets, target_probabilities, target_weights, target_dates)

    joint_indexes = [index for index in selected if not rows[index]["aligned"] or rows[index]["coinTarget"] is not None]
    joint_truth = torch.tensor([
        0. if not rows[index]["aligned"] else float(rows[index]["coinTarget"])
        for index in joint_indexes
    ], dtype=torch.float32)
    joint_probability = probabilities[joint_indexes, 0] * probabilities[joint_indexes, 1]
    joint_dates = [rows[index]["cutoff"] for index in joint_indexes]
    joint_counts = Counter(joint_dates)
    joint_weights = torch.tensor([1 / joint_counts[date] for date in joint_dates], dtype=torch.float32)
    joint = score_binary("joint outcome", joint_truth, joint_probability, joint_weights, joint_dates)
    return {"alignment": alignment, "coinTargetGivenAlignment": coin_target, "joint": joint}


def test_period_indices(group):
    dates = sorted({row["cutoff"] for row in group["rows"]})
    middle = dates[len(dates) // 2]
    return [
        [index for index, row in enumerate(group["rows"]) if row["cutoff"] < middle],
        [index for index, row in enumerate(group["rows"]) if row["cutoff"] >= middle],
    ]


def parameters(layer):
    return {"weights": layer.weight.detach().tolist(), "bias": layer.bias.detach().tolist()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--output", type=Path, help="Write a deployable model only if held-out gates pass.")
    args = parser.parse_args()

    random.seed(42)
    torch.manual_seed(42)
    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)

    payload = json.loads(args.dataset.read_text())
    groups = dict(validate_dataset(payload))
    raw_training = tensor_group(groups["train"])
    normalization = training_normalization(raw_training)
    sequence_mean, sequence_scale, zone_mean, zone_scale = normalization
    prepared = {
        name: tensor_group(rows, *normalization)
        for name, rows in groups.items()
    }
    training, validation = prepared["train"], prepared["validation"]
    calibration, test = prepared["calibration"], prepared["test"]

    linear = train(LinearBaseline(), training, validation, epochs=180)
    network = train(ConfluenceNet(), training, validation, epochs=220)
    base_probability = base_rates(training)
    calibration_bias = calibrated_bias(network, calibration)
    linear_bias = calibrated_bias(linear, calibration)
    with torch.no_grad():
        predictions = {
            "baseRate": base_probability.expand(len(test["rows"]), -1),
            "linear": (linear(test["sequences"], test["zones"]) + linear_bias).sigmoid(),
            "network": (network(test["sequences"], test["zones"]) + calibration_bias).sigmoid(),
        }
    if any(not prediction.isfinite().all() for prediction in predictions.values()):
        raise ValueError("A model produced non-finite held-out probabilities.")

    metrics = {name: evaluate(value, test) for name, value in predictions.items()}
    period_indices = test_period_indices(test)
    period_metrics = [
        {name: evaluate(value, test, indices) for name, value in predictions.items()}
        for indices in period_indices
    ]
    blockers = []
    for outcome in ("alignment", "coinTargetGivenAlignment", "joint"):
        network_score = metrics["network"][outcome]
        baseline_score = min(metrics["baseRate"][outcome]["brier"], metrics["linear"][outcome]["brier"])
        if network_score["brier"] >= baseline_score:
            blockers.append(f"{outcome} Brier score did not beat both held-out baselines.")
        if network_score["calibrationError"] > .15:
            blockers.append(f"{outcome} held-out calibration error exceeded 0.15.")
    for index, period in enumerate(period_metrics, start=1):
        for outcome in ("alignment", "coinTargetGivenAlignment", "joint"):
            network_score = period["network"][outcome]
            if min(network_score["positiveDates"], network_score["negativeDates"]) < MINIMUM_CLASS_DATES:
                blockers.append(f"{outcome} needs at least {MINIMUM_CLASS_DATES} dates per class in test period {index}.")
                continue
            baseline_score = min(period["baseRate"][outcome]["brier"], period["linear"][outcome]["brier"])
            if network_score["brier"] >= baseline_score:
                blockers.append(f"{outcome} Brier score did not beat both baselines in test period {index}.")
            if network_score["calibrationError"] > .15:
                blockers.append(f"{outcome} calibration error exceeded 0.15 in test period {index}.")

    split_report = {}
    for name, rows in groups.items():
        dates = sorted({row["cutoff"] for row in rows})
        split_report[name] = {
            "firstCutoff": dates[0],
            "lastCutoff": dates[-1],
            "dates": len(dates),
            "examples": len(rows),
        }
    report = {
        "splits": split_report,
        "test": metrics,
        "testPeriods": period_metrics,
        "blockers": blockers,
    }
    print(json.dumps(report, indent=2, allow_nan=False))

    if args.output and not blockers:
        source_report = payload["report"]
        artifact = {
            "version": MODEL_VERSION,
            "featureVersion": FEATURE_VERSION,
            "coin": source_report["coin"],
            "pair": source_report["pair"],
            "marketSource": source_report["marketSource"],
            "testDates": split_report["test"]["dates"],
            "testThrough": max(row["labelEnd"] for row in groups["test"]),
            "sequenceMean": sequence_mean.tolist(),
            "sequenceScale": sequence_scale.tolist(),
            "zoneMean": zone_mean.tolist(),
            "zoneScale": zone_scale.tolist(),
            "convolutions": [parameters(layer) for layer in network.convolutions],
            "hidden": parameters(network.hidden),
            "heads": parameters(network.heads),
            "calibrationBias": calibration_bias.tolist(),
            "testMetrics": {
                "baseRate": metrics["baseRate"],
                "linear": metrics["linear"],
                "network": metrics["network"],
                "periods": period_metrics,
            },
        }
        serialized = json.dumps(artifact, allow_nan=False, separators=(",", ":"))
        with args.output.open("x") as output:
            output.write(serialized + "\n")
    return int(bool(args.output and blockers))


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, KeyError, TypeError, ValueError, IndexError) as error:
        raise SystemExit(str(error)) from error
