'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { Icon } from './glyph';

const storageKey = 'observatory-favorites';
const changeEvent = 'observatory-favorites-change';
let sessionValue: string | undefined;

function readSnapshot() {
  if (sessionValue !== undefined) return sessionValue;
  try {
    return window.localStorage.getItem(storageKey) ?? '[]';
  } catch {
    return '[]';
  }
}

function subscribe(onChange: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) onChange();
  }
  window.addEventListener(changeEvent, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

function parseFavorites(value: string | null): Set<string> {
  try {
    const ids: unknown = JSON.parse(value ?? '[]');
    if (Array.isArray(ids)) return new Set(ids.filter((id) => typeof id === 'string'));
  } catch {
    return new Set();
  }
  return new Set();
}

export function useFavorites() {
  const snapshot = useSyncExternalStore(subscribe, readSnapshot, () => null);
  const favorites = useMemo(() => parseFavorites(snapshot), [snapshot]);
  return { favorites, favoritesReady: snapshot !== null };
}

export function toggleFavorite(id: string) {
  const favorites = parseFavorites(readSnapshot());
  if (!favorites.delete(id)) favorites.add(id);
  const value = JSON.stringify([...favorites]);
  try {
    window.localStorage.setItem(storageKey, value);
    sessionValue = undefined;
  } catch {
    sessionValue = value;
  }
  window.dispatchEvent(new Event(changeEvent));
}

export function FavoriteButton({
  id,
  selected,
  iconOnly = false,
  onToggle,
}: {
  id: string;
  selected: boolean;
  iconOnly?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={iconOnly ? 'favorite-button favorite-row' : 'secondary-button favorite-button'}
      aria-label={`Favorite ${id}`}
      aria-pressed={selected}
      title={selected ? `Remove ${id} from favorites` : `Add ${id} to favorites`}
      onClick={onToggle}
    >
      <Icon name="star" />
      {!iconOnly && 'Favorite'}
    </button>
  );
}

export function CoinFavorite({ id }: { id: string }) {
  const { favorites } = useFavorites();
  return (
    <FavoriteButton id={id} selected={favorites.has(id)} onToggle={() => toggleFavorite(id)} />
  );
}
