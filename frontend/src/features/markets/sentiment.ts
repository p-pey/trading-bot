const emojis = new Map([
  ['extreme fear', '😱'],
  ['fear', '😟'],
  ['neutral', '😐'],
  ['greed', '😁'],
  ['extreme greed', '🤑'],
  ['fixture', '😐'],
]);

export function describeSentiment(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return undefined;

  const [reading, label] = value.trim().split(/\s*·\s*/, 2);
  const score = /^(\d+(?:\.\d+)?)\s*\/\s*100$/.exec(reading)?.[1];
  return {
    value: score ?? reading,
    scale: score ? '/ 100' : undefined,
    label,
    emoji: label && emojis.get(label.toLowerCase()),
  };
}
