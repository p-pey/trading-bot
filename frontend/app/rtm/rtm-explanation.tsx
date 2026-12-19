'use client';

import { useState } from 'react';
import type { RtmScenarioSelection } from '../../src/features/rtm/explanation';

interface ExplanationResponse {
  explanation?: unknown;
  model?: unknown;
  localOnly?: unknown;
  error?: unknown;
}

export function RtmExplanation({
  selection,
  points,
}: {
  selection: RtmScenarioSelection;
  points: string[];
}) {
  const [working, setWorking] = useState(false);
  const [answer, setAnswer] = useState<string>();
  const [model, setModel] = useState<string>();
  const [error, setError] = useState<string>();

  async function explain() {
    setWorking(true);
    setAnswer(undefined);
    setModel(undefined);
    setError(undefined);
    try {
      const response = await fetch('/api/rtm/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selection),
      });
      const payload = await response.json() as ExplanationResponse;
      if (!response.ok || typeof payload.explanation !== 'string' || payload.localOnly !== true) {
        throw new Error(typeof payload.error === 'string' ? payload.error : 'The local explanation service did not return a valid answer.');
      }
      setAnswer(payload.explanation);
      setModel(typeof payload.model === 'string' ? payload.model : 'local model');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The local explanation service is unavailable.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <section className="surface data-panel rtm-explanation" aria-labelledby="rtm-explanation-title">
      <div className="panel-heading">
        <div>
          <h2 id="rtm-explanation-title">Explain this RTM setup</h2>
          <p>Deterministic evidence first; LM Studio is an optional local-language explanation layer.</p>
        </div>
        <button type="button" className="secondary-button" onClick={explain} disabled={working}>
          {working ? 'Thinking locally…' : 'Explain with LM Studio'}
        </button>
      </div>
      <div className="rtm-explanation-local">
        <strong>Rule-based reading</strong>
        <ul>
          {points.map((point) => <li key={point}>{point}</li>)}
        </ul>
        <p>Evidence is recalculated from the local scanner database. The app only permits a loopback LM Studio URL.</p>
      </div>
      {error && <p className="rtm-explanation-status" role="status">{error}</p>}
      {answer && (
        <div className="rtm-explanation-answer" aria-live="polite">
          <div className="rtm-explanation-answer-heading">
            <strong>Local model interpretation</strong>
            <span>{model}</span>
          </div>
          <pre>{answer}</pre>
          <p>Check the structured figures above; a local language model can still misread or overstate evidence.</p>
        </div>
      )}
    </section>
  );
}
