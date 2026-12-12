'use client';

import { useLayoutEffect, useRef } from 'react';

export function usePriceAnimation(value: number | undefined, live: boolean, text: string) {
  const element = useRef<HTMLSpanElement>(null);
  const previous = useRef({ value, text });
  const animations = useRef<Animation[]>([]);

  useLayoutEffect(() => {
    const active = animations;
    return () => active.current.forEach((animation) => animation.cancel());
  }, []);

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { value, text };

    // Quotes can change without changing the displayed precision. Let the current roll finish.
    if (live && text === before.text) return;
    animations.current.forEach((animation) => animation.cancel());
    animations.current = [];

    const node = element.current;
    if (
      !node ||
      !live ||
      value === undefined ||
      before.value === undefined ||
      !Number.isFinite(value) ||
      !Number.isFinite(before.value) ||
      value === before.value ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const rising = value > before.value;
    const ink = rising ? 'var(--positive)' : 'var(--negative)';
    const glow = rising ? 'var(--rise-glow)' : 'var(--fall-glow)';
    animations.current.push(
      node.animate(
        [
          {
            color: ink,
            backgroundColor: `color-mix(in srgb, ${glow} 28%, transparent)`,
            boxShadow: `0 0 0 3px color-mix(in srgb, ${glow} 28%, transparent), 0 0 22px ${glow}`,
          },
          { color: 'inherit', backgroundColor: 'transparent', boxShadow: 'none' },
        ],
        { duration: 850, easing: 'cubic-bezier(0.35, 0, 0.3, 1)' },
      ),
    );

    node.querySelectorAll('.flash-price-digits > span').forEach((digit, position) => {
      const character = text.charAt(position);
      if (character === before.text[position] || !/[0-9]/.test(character)) return;
      animations.current.push(
        digit.animate(
          [
            { transform: `translateY(${rising ? '0.85em' : '-0.85em'})`, opacity: 0.15 },
            { transform: 'translateY(0)', opacity: 1 },
          ],
          { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
        ),
      );
    });
  }, [live, text, value]);

  return element;
}
