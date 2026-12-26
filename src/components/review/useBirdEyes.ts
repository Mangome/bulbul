import { useEffect, useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import { getBirdEye } from '../../services/imageService';
import type { BirdEye, ImageMetadata } from '../../types';
import { orient } from './geometry';

// Never promote a lone score or break ties by file order.
export function highestEyeScore(eyes: ReadonlyMap<string, BirdEye>) {
  let high = -1;
  let best = '';
  let count = 0;
  for (const [hash, { focusScore }] of eyes) {
    if (focusScore == null) continue;
    count++;
    if (focusScore === high) best = '';
    if (focusScore > high) {
      high = focusScore;
      best = hash;
    }
  }
  return count >= 2 ? best : '';
}

// Cache both hits and misses for this scan. Regrouping keeps the same revision.
export function useBirdEyes(
  hashes: string[],
  metadata: Map<string, ImageMetadata>,
  active: string,
  focus: string,
  revision: number,
  enabled: boolean,
) {
  const session = useMemo(
    () => ({ results: new Map<string, BirdEye | null>(), busy: false, unavailable: false }),
    [revision],
  );
  const [version, refresh] = useReducer((v: number) => v + 1, 0);
  const { points, next, pending } = useMemo(() => {
    const points = new Map<string, BirdEye>();
    const pending = new Set<string>();
    if (!enabled) return { points, pending };
    const index = hashes.indexOf(focus);
    const order = new Set([active, focus, hashes[index + 1], hashes[index - 1], ...hashes]);
    let next: string | undefined;
    for (const hash of order) {
      if (!hash || session.unavailable) continue;
      const meta = metadata.get(hash);
      if (!meta) continue;
      if (!meta.detectionBboxes.length && !meta.focusScoreMethod) pending.add(hash);
      if (meta.detectionBboxes.length !== 1) continue;
      const eye = session.results.get(hash);
      if (eye === undefined) {
        next ??= hash;
        pending.add(hash);
      } else if (eye) points.set(hash, { ...eye, ...orient(eye, meta.orientation) });
    }
    return { points, next, pending };
  }, [enabled, hashes, active, focus, metadata, session, version]);

  // Keep only one request pending. Don't dispatch an entire burst on navigation.
  useEffect(() => {
    if (!next || session.busy || session.unavailable) return;
    const timer = window.setTimeout(async () => {
      session.busy = true;
      try {
        session.results.set(next, await getBirdEye(next));
      } catch (error) {
        session.unavailable = true;
        console.debug('本次浏览使用原有取景', error);
      } finally {
        session.busy = false;
        refresh();
      }
    }, 16);
    return () => window.clearTimeout(timer);
  }, [next, session, version]);

  const best = useMemo(() => pending.size ? '' : highestEyeScore(points), [points, pending]);
  return { points, pending, best, unavailable: session.unavailable };
}

// Arm once per group. A late detection must never undo Esc or a manual inspection.
export function useAutoEyeAlignment(
  hashes: string[],
  revision: number,
  enabled: boolean,
  paused: boolean,
  manual: boolean,
  ready: boolean,
  align: () => void,
) {
  const armed = useRef(false);
  useLayoutEffect(() => {
    armed.current = enabled;
  }, [hashes, revision, enabled]);
  useLayoutEffect(() => {
    if (manual) armed.current = false;
    if (!armed.current || paused || !ready) return;
    armed.current = false;
    align();
  });
  return () => { armed.current = false; };
}
