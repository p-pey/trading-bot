import { NextResponse } from 'next/server';
import { buildRtmExplanation, type RtmScenarioSelection } from '../../../../src/features/rtm/explanation';
import { loadRtm } from '../../../../src/features/rtm/load';
import { localLmStudioBaseUrl } from '../../../../src/features/rtm/lm-studio-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const maximumRequestBytes = 4096;
const maximumExplanationCharacters = 6000;

function parseSelection(value: unknown): RtmScenarioSelection | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).some((key) => !['coin', 'side', 'total', 'total2', 'total3', 'coinBase'].includes(key))) return;
  const { coin, side, total, total2, total3, coinBase } = raw;
  if (typeof coin !== 'string' || coin.length > 32 || (coin && !/^[A-Z0-9]{1,32}$/.test(coin)) ||
    (side !== 'demand' && side !== 'supply')) return;
  const numericPattern = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const numeric = [total, total2, total3, coinBase];
  if (numeric.some((item) => typeof item !== 'string' || item.length > 40 ||
    (item !== '' && (!numericPattern.test(item) || !Number.isFinite(Number(item)))))) return;
  return { coin, side, total: total as string, total2: total2 as string, total3: total3 as string, coinBase: coinBase as string };
}

async function readBoundedBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maximumRequestBytes) {
      await reader.cancel();
      return;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

async function selectedModel(base: string) {
  const configured = process.env.LM_STUDIO_MODEL?.trim();
  if (configured) {
    if (!/^[A-Za-z0-9_./:-]{1,200}$/.test(configured)) throw new Error('LM_STUDIO_MODEL contains unsupported characters.');
    return configured;
  }
  const response = await fetch(`${base}/models`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('LM Studio did not return its local model list.');
  const payload: unknown = await response.json();
  if (!payload || typeof payload !== 'object' || !('data' in payload) || !Array.isArray(payload.data)) {
    throw new Error('LM Studio returned an invalid model list.');
  }
  const first = payload.data.find((model: unknown) =>
    model !== null && typeof model === 'object' && 'id' in model && typeof model.id === 'string' && model.id.length > 0,
  ) as { id: string } | undefined;
  if (!first) throw new Error('Load a model in LM Studio or set LM_STUDIO_MODEL.');
  return first.id;
}

export async function POST(request: Request) {
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (contentLength > maximumRequestBytes) {
    return NextResponse.json({ error: 'The scenario request is too large.' }, { status: 413 });
  }

  let selection: RtmScenarioSelection | undefined;
  try {
    const body = await readBoundedBody(request);
    if (body === undefined) return NextResponse.json({ error: 'The scenario request is too large.' }, { status: 413 });
    selection = parseSelection(JSON.parse(body));
  } catch {
    return NextResponse.json({ error: 'Invalid scenario request.' }, { status: 400 });
  }
  if (!selection) return NextResponse.json({ error: 'Invalid scenario request.' }, { status: 400 });

  let base: string;
  try {
    base = localLmStudioBaseUrl(process.env.LM_STUDIO_BASE_URL);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid local model configuration.' }, { status: 503 });
  }

  try {
    const result = await loadRtm({
      coin: selection.coin,
      side: selection.side,
      total: selection.total,
      total2: selection.total2,
      total3: selection.total3,
      coinBase: selection.coinBase,
    });
    const { evidence, points } = buildRtmExplanation(result);
    const model = await selectedModel(base);
    const response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 750,
        stream: false,
        messages: [
          {
            role: 'system',
            content: [
              'You are a local RTM market-structure explainer, not a trading or execution agent.',
              'Use only the supplied structured evidence. Do not invent market data, chart patterns, model performance, or news.',
              'Explain TOTAL, TOTAL2, and TOTAL3 as nested, dependent views of the same crypto market—not three independent confirmations.',
              'Explain the shared-chart percentage comparison without equating coin price units with market capitalization.',
              'Distinguish current observations, historical replay counts, and calibrated held-out model probabilities.',
              'The coin target probability is conditional on index alignment. A historical analogue range is not a forecast interval.',
              'State the evidence cutoff, source, invalidation rule, and missing evidence. Do not give buy/sell instructions, guarantees, or leverage advice.',
              'Return concise Markdown with headings: Current structure, Cross-chart read, Confirmation and invalidation, Limits.',
            ].join(' '),
          },
          {
            role: 'user',
            content: JSON.stringify({ deterministicReading: points, evidence }),
          },
        ],
      }),
    });
    if (!response.ok) {
      return NextResponse.json({ error: 'LM Studio could not generate an explanation. Check its local server and loaded model.' }, { status: 502 });
    }
    const payload: unknown = await response.json();
    const choices = payload && typeof payload === 'object' && 'choices' in payload && Array.isArray(payload.choices)
      ? payload.choices
      : [];
    const first = choices[0];
    const message = first && typeof first === 'object' && 'message' in first ? first.message : undefined;
    const content = message && typeof message === 'object' && 'content' in message ? message.content : undefined;
    if (typeof content !== 'string' || !content.trim()) {
      return NextResponse.json({ error: 'LM Studio returned no text explanation.' }, { status: 502 });
    }
    return NextResponse.json({
      explanation: content.trim().slice(0, maximumExplanationCharacters),
      model,
      localOnly: true,
    });
  } catch (error) {
    const message = error instanceof Error && error.name === 'TimeoutError'
      ? 'LM Studio took too long. Try a smaller local model or increase its available resources.'
      : 'LM Studio is not available on this computer. Start its local server and load a model.';
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
