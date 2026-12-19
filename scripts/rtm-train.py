"""Train and validate the daily coin RTM retest model offline."""
import argparse
import copy
import json
import re
from collections import Counter
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F

DAY = 86_400_000
MODEL_VERSION = 1
FEATURE_VERSION = 1
CANDLES, CANDLE_FEATURES, ZONE_FEATURES = 32, 6, 11
HORIZON_DAYS = 10
MINIMUM_DATES = 250
DILATIONS = (1, 2, 4, 8)
CHANNELS = 12


class RetestNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.convolutions = nn.ModuleList(
            nn.Conv1d(CANDLE_FEATURES if i == 0 else CHANNELS, CHANNELS, 3, dilation=dilation)
            for i, dilation in enumerate(DILATIONS)
        )
        self.hidden = nn.Linear(2 * CHANNELS + ZONE_FEATURES, CHANNELS)
        self.heads = nn.Linear(CHANNELS, 2)

    def forward(self, candles, zone):
        signal = candles.transpose(1, 2)
        for dilation, layer in zip(DILATIONS, self.convolutions):
            signal = F.relu(layer(F.pad(signal, (2 * dilation, 0))))
        features = torch.cat((signal[:, :, -1], signal.mean(dim=2), zone), dim=1)
        return self.heads(F.relu(self.hidden(features)))


class LinearBaseline(nn.Module):
    def __init__(self):
        super().__init__()
        self.heads = nn.Linear(CANDLES * CANDLE_FEATURES + ZONE_FEATURES, 2)

    def forward(self, candles, zone):
        return self.heads(torch.cat((candles.flatten(1), zone), dim=1))


def dataset(payload):
    report = payload["report"]
    expected = (FEATURE_VERSION, CANDLES, CANDLE_FEATURES, ZONE_FEATURES, HORIZON_DAYS)
    metadata = ("featureVersion", "candleDays", "candleFeatures", "zoneFeatures", "retestHorizon")
    if tuple(report[key] for key in metadata) != expected or report["blockers"]:
        raise ValueError("Dataset failed export checks or has incompatible features.")
    if not re.fullmatch(r"[A-Z0-9]{1,32}", report["coin"]) or not re.fullmatch(r"[A-Z0-9]{1,32}", report["pair"]):
        raise ValueError("Dataset must identify a Kraken coin and pair.")
    if not isinstance(report["withProfile"], bool) or report["source"] not in (
        "Kraken cache", "Kraken pair daily CSV (operator supplied)"
    ):
        raise ValueError("Dataset must identify its Kraken source and volume-profile mode.")
    examples = sorted(payload["examples"], key=lambda row: row["cutoff"])
    dates = sorted({row["cutoff"] for row in examples})
    if len(dates) < MINIMUM_DATES or any(
        type(at) is not int or at <= 0 or at % (HORIZON_DAYS * DAY) for at in dates
    ):
        raise ValueError(f"Need at least {MINIMUM_DATES} independent, UTC-aligned retest dates.")
    selections = {}
    for row in examples:
        at, touch, reaction = row["cutoff"], row["touch"], row["reaction"]
        if row["labelEnd"] != at + HORIZON_DAYS * DAY or touch not in (0, 1) or reaction not in (0, 1, None):
            raise ValueError("Invalid retest horizon or label.")
        if (not touch and reaction is not None) or row["zone"][0] not in (-1, 1) or not isinstance(row["selected"], bool):
            raise ValueError("A reaction requires a touch and each candidate needs a side and rank.")
        if row["zone"][-1] != int(report["withProfile"]):
            raise ValueError("A candidate has incompatible volume-profile coverage.")
        key = (at, row["zone"][0])
        selections[key] = selections.get(key, 0) + int(row["selected"])
    if any(count != 1 for count in selections.values()):
        raise ValueError("Each date and side needs one selected baseline candidate.")

    edges = [0, int(len(dates) * .55), int(len(dates) * .70), int(len(dates) * .85), len(dates)]
    groups = []
    for start, end in zip(edges, edges[1:]):
        rows = [row for row in examples if dates[start] <= row["cutoff"] <= dates[end - 1]]
        counts = Counter(row["cutoff"] for row in rows)
        for label in ("touch", "reaction"):
            for value in (0, 1):
                if len({row["cutoff"] for row in rows if row[label] == value}) < 8:
                    raise ValueError(f"Split {len(groups) + 1} needs each {label} outcome on at least 8 distinct dates.")
        candles = torch.tensor([row["candles"] for row in rows], dtype=torch.float32)
        zone = torch.tensor([row["zone"] for row in rows], dtype=torch.float32)
        if candles.shape != (len(rows), CANDLES, CANDLE_FEATURES) or zone.shape != (len(rows), ZONE_FEATURES):
            raise ValueError("Invalid candle or zone tensor dimensions.")
        if not torch.isfinite(candles).all() or not torch.isfinite(zone).all():
            raise ValueError("Feature tensors must be finite.")
        labels = torch.tensor([[row["touch"], -1 if row["reaction"] is None else row["reaction"]] for row in rows],
                              dtype=torch.float32)
        weights = torch.tensor([1 / counts[row["cutoff"]] for row in rows], dtype=torch.float32)
        groups.append((candles, zone, labels, weights, rows))
    return groups


def loss(logits, labels, weights):
    mask = labels >= 0
    cross_entropy = F.binary_cross_entropy_with_logits(logits, labels.clamp(min=0), reduction="none")
    weighted_mask = mask * weights[:, None]
    return ((cross_entropy * weighted_mask).sum(dim=0) / weighted_mask.sum(dim=0).clamp(min=1e-6)).mean()


def train(model, training, validation, epochs):
    candles, zone, labels, weights, _ = training
    val_candles, val_zone, val_labels, val_weights, _ = validation
    optimizer = torch.optim.AdamW(model.parameters(), lr=.003, weight_decay=.02)
    best_score = float("inf")
    best_state = None
    remaining = 20
    for _ in range(epochs):
        for indices in torch.randperm(len(candles)).split(128):
            optimizer.zero_grad()
            logits = model(candles[indices], zone[indices])
            loss(logits, labels[indices], weights[indices]).backward()
            optimizer.step()
        with torch.no_grad():
            score = float(loss(model(val_candles, val_zone), val_labels, val_weights))
        if score < best_score - 1e-5:
            best_score, remaining = score, 20
            best_state = copy.deepcopy(model.state_dict())
        else:
            remaining -= 1
            if remaining == 0:
                break
    if best_state is None:
        raise ValueError("Training did not converge to finite validation loss.")
    model.load_state_dict(best_state)
    return model.eval()


def calibrate(model, calibration):
    candles, zone, labels, weights, _ = calibration
    with torch.no_grad():
        raw = model(candles, zone)
    bias = torch.zeros(2, requires_grad=True)
    optimizer = torch.optim.LBFGS([bias], max_iter=40, line_search_fn="strong_wolfe")

    def closure():
        optimizer.zero_grad()
        score = loss(raw + bias, labels, weights)
        score.backward()
        return score

    optimizer.step(closure)
    return bias.detach()


def base_rate(training):
    _, _, labels, weights, _ = training
    return (labels.clamp(min=0) * weights[:, None]).sum(dim=0) / ((labels >= 0) * weights[:, None]).sum(dim=0)


def scores(probabilities, test, indices):
    _, _, labels, _, rows = test
    touch, reaction = labels[indices].unbind(1)
    joint = torch.where(touch == 0, 0., reaction)
    predictions = *probabilities[indices].unbind(1), probabilities[indices].prod(dim=1)
    per_target = {}
    for name, truth, prediction in zip(("touch", "reaction", "joint"), (touch, reaction, joint), predictions):
        mask = truth >= 0
        dates = [rows[index]["cutoff"] for index, known in zip(indices, mask.tolist()) if known]
        if not dates:
            raise ValueError("Held-out period is missing observable outcomes.")
        counts = Counter(dates)
        weights = torch.tensor([1 / counts[at] for at in dates])
        truth, prediction = truth[mask], prediction[mask]
        error = prediction - truth
        brier = float((weights * error.square()).sum() / weights.sum())
        bins = (prediction * 5).long().clamp(max=4)
        calibration_error = sum(float((weights[bins == i] * error[bins == i]).sum().abs()) for i in range(5))
        per_target[name] = {"dates": len(counts), "brier": brier, "calibrationError": calibration_error / len(counts)}
    return per_target


def ranking(probabilities, rows):
    groups = {}
    for index, row in enumerate(rows):
        groups.setdefault((row["cutoff"], row["zone"][0]), []).append(index)
    probabilities = probabilities.prod(dim=1).tolist()

    def outcome(index):
        row = rows[index]
        return row["reaction"] if row["touch"] else 0

    by_date = {}
    changed = set()
    for (at, _), candidates in groups.items():
        baseline = next(index for index in candidates if rows[index]["selected"])
        selected = max(candidates, key=lambda index: (probabilities[index], rows[index]["selected"]))
        before, after = outcome(baseline), outcome(selected)
        if before is None or after is None:
            continue
        by_date.setdefault(at, []).append((before, after))
        if baseline != selected:
            changed.add(at)

    def success(i):
        if not by_date:
            return None
        return sum(sum(pair[i] for pair in day) / len(day) for day in by_date.values()) / len(by_date)

    return {"dates": len(by_date), "changedDates": len(changed), "heuristic": success(0), "model": success(1)}


def parameters(layer):
    return {"weights": layer.weight.tolist(), "bias": layer.bias.tolist()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset", type=Path)
    parser.add_argument("--output", type=Path, help="Create a new weights file if the model passes validation.")
    args = parser.parse_args()
    torch.manual_seed(42)
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)

    payload = json.loads(args.dataset.read_text())
    training, validation, calibration, test = dataset(payload)
    linear = train(LinearBaseline(), training, validation, epochs=150)
    model = train(RetestNet(), training, validation, epochs=120)
    linear_bias, model_bias = calibrate(linear, calibration), calibrate(model, calibration)
    with torch.no_grad():
        candles, zone, _, _, rows = test
        predictions = {
            "baseRate": base_rate(training).expand(len(rows), -1),
            "linear": (linear(candles, zone) + linear_bias).sigmoid(),
            "network": (model(candles, zone) + model_bias).sigmoid(),
        }
    if any(not values.isfinite().all() for values in predictions.values()):
        raise ValueError("Model produced non-finite held-out predictions.")
    dates = sorted({row["cutoff"] for row in rows})
    midpoint = dates[len(dates) // 2]
    all_indices = list(range(len(rows)))
    halves = [[i for i, row in enumerate(rows) if (row["cutoff"] < midpoint) == first] for first in (True, False)]
    metrics = {name: scores(values, test, all_indices) for name, values in predictions.items()}
    periods = [{name: scores(values, test, indices) for name, values in predictions.items()} for indices in halves]
    blockers = []
    for name, result in metrics["network"].items():
        if result["brier"] >= min(metrics[baseline][name]["brier"] for baseline in ("baseRate", "linear")):
            blockers.append(f"{name} Brier score did not improve on both baselines.")
        if result["calibrationError"] > .15:
            blockers.append(f"{name} calibration error exceeded 0.15.")
    for i, period in enumerate(periods, start=1):
        if period["network"]["joint"]["brier"] >= min(period[name]["joint"]["brier"] for name in ("baseRate", "linear")):
            blockers.append(f"Joint Brier score did not improve on both baselines in test period {i}.")
    picks = ranking(predictions["network"], rows)
    rank_validated = picks["changedDates"] >= 8 and picks["model"] > picks["heuristic"]
    splits = {}
    for name, group in zip(("train", "validation", "calibration", "test"), (training, validation, calibration, test)):
        cutoffs = {row["cutoff"] for row in group[-1]}
        splits[name] = {"firstCutoff": min(cutoffs), "lastCutoff": max(cutoffs), "dates": len(cutoffs)}
    print(json.dumps({"splits": splits, "test": metrics, "testPeriods": periods, "selection": picks,
                      "rankValidated": rank_validated, "blockers": blockers}, indent=2, allow_nan=False))
    if args.output and not blockers:
        report = payload["report"]
        artifact = {
            "version": MODEL_VERSION, "featureVersion": FEATURE_VERSION,
            "coin": report["coin"], "pair": report["pair"], "source": report["source"],
            "withProfile": report["withProfile"], "rankValidated": rank_validated,
            "testDates": len(dates), "testThrough": max(row["labelEnd"] for row in rows),
            "convolutions": [parameters(layer) for layer in model.convolutions],
            "hidden": parameters(model.hidden), "heads": parameters(model.heads), "calibrationBias": model_bias.tolist(),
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
