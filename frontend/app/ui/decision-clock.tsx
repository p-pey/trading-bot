'use client';

import { useEffect, useState } from 'react';
import { DECISION_DELAY, HOUR, MIN } from '../../src/domain';
import { Icon } from './glyph';

function decisionAfter(now: number) {
  return (Math.floor((now - DECISION_DELAY) / HOUR) + 1) * HOUR + DECISION_DELAY;
}

const twoDigits = (n: number) => String(n).padStart(2, '0');

export function DecisionClock({ initialNow }: { initialNow: number }) {
  const [now, setNow] = useState(initialNow);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const next = decisionAfter(now);
  const remaining = Math.ceil((next - now) / 1_000);
  const date = new Date(next);
  const utcTime = date.toISOString().slice(11, 16);

  return (
    <div className="decision-clock">
      <span className="decision-icon">
        <Icon name="clock" />
      </span>
      <div>
        <span className="decision-label">Next decision</span>
        <time dateTime={date.toISOString()}>{utcTime} UTC</time>
      </div>
      <span className="decision-countdown" aria-label="Time remaining">
        <span aria-hidden="true">
          {twoDigits(Math.floor(remaining / (MIN / 1_000)))}:{twoDigits(remaining % (MIN / 1_000))}
        </span>
        <span className="sr-only">
          {Math.floor(remaining / 60)} minutes, {remaining % 60} seconds
        </span>
      </span>
    </div>
  );
}
