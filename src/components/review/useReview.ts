import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GroupData, ImageMetadata } from '../../types';
import { useAppStore } from '../../stores/useAppStore';
import { useCanvasStore } from '../../stores/useCanvasStore';
import { useSelectionStore } from '../../stores/useSelectionStore';
import { candidate, clamp, grid } from './geometry';
import { useLens } from './useLens';

export type Mode = 'grid' | 'compare' | 'review' | 'single';

function indexPhotos(groups: GroupData[]) {
  const photos = new Map<string, { groupIndex: number; name: string }>();
  groups.forEach((group, groupIndex) =>
    group.pictureHashes.forEach((hash, i) =>
      photos.set(hash, { groupIndex, name: group.pictureNames[i] ?? hash }),
    ),
  );
  return photos;
}

export function useReview(groups: GroupData[], metadata: Map<string, ImageMetadata>, disabled: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState({ width: 1, height: 1 });
  const [scroll, setScroll] = useState(0);
  const [mode, setMode] = useState<Mode>('grid');
  const [current, setCurrent] = useState(groups[0].pictureHashes[0]);
  const [right, setRight] = useState('');
  const [reviewHash, setReviewHash] = useState('');
  const selection = useSelectionStore();
  const options = useCanvasStore();
  const photos = useMemo(() => indexPhotos(groups), [groups]);
  const picked = useMemo(
    () => Array.from(photos.keys()).filter((h) => selection.selectedHashes.has(h)),
    [photos, selection.selectedHashes],
  );
  const groupIndex = photos.get(current)?.groupIndex ?? 0;
  const group = groups[groupIndex];
  const hashes = group.pictureHashes;
  const active = hashes.includes(current) ? current : hashes[0];
  const review = picked.includes(reviewHash) ? reviewHash : picked[0];
  const compare = mode === 'compare' && hashes.length > 1;
  const other =
    right !== active && hashes.includes(right) ? right : candidate(hashes, active, active, 1);
  const frames = useMemo(
    () => (mode === 'review' ? picked : mode === 'single' ? [active] : compare && other ? [active, other] : hashes),
    [mode, picked, compare, active, other, hashes],
  );
  const focus = mode === 'review' ? review : compare ? other! : active;
  const zoom = useLens(root, hashes, metadata, disabled || mode === 'review');
  const layout = useMemo(
    () => grid(frames, metadata, bounds.width, bounds.height, compare),
    [frames, metadata, bounds, compare],
  );
  const home = useRef(0);

  useLayoutEffect(() => {
    const el = viewport.current!;
    const resize = () => {
      const { paddingLeft, paddingTop } = getComputedStyle(el);
      const width = Math.max(1, el.clientWidth - 2 * parseFloat(paddingLeft));
      const height = Math.max(1, el.clientHeight - 2 * parseFloat(paddingTop));
      setBounds((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvas = useCanvasStore.getState();
    canvas.setGroupCount(groups.length);
    canvas.goToGroup(groupIndex);
    useAppStore.getState().selectGroup(group.id);
  }, [groups, groupIndex, group.id]);

  useLayoutEffect(() => {
    if (!photos.has(current)) setCurrent(active);
    if (mode === 'compare' && !compare) setMode('grid');
    useSelectionStore.getState().reconcile(new Set(photos.keys()));
  }, [photos]); // Regroup by hash, never by a transient group index.

  // Keep the keyboard frame visible on navigation, not on manual scroll or metadata updates.
  useLayoutEffect(() => {
    const el = viewport.current!;
    const tile = layout.tiles.find((t) => t.hash === focus);
    if (mode === 'grid') el.scrollTop = home.current;
    if (tile) {
      if (tile.y < el.scrollTop) el.scrollTop = tile.y;
      if (tile.y + tile.height > el.scrollTop + bounds.height)
        el.scrollTop = tile.y + tile.height - bounds.height;
    }
    setScroll(el.scrollTop);
    if (mode === 'grid') home.current = el.scrollTop;
  }, [mode, group, focus, bounds]);

  function switchMode(next: Mode, locate?: string) {
    if (next === mode) return;
    if (mode === 'grid') home.current = viewport.current!.scrollTop;
    if (next === 'review') {
      setReviewHash(selection.selectedHashes.has(active) ? active : (picked[0] ?? ''));
      zoom.reset();
    }
    if (locate) setCurrent(locate);
    if (next === 'compare') {
      const fixed = mode === 'review' && review ? review : active;
      const seq = groups[photos.get(fixed)!.groupIndex].pictureHashes;
      if (seq.length < 2) return;
      setCurrent(fixed);
      setRight(
        seq.find((h) => h !== fixed && selection.selectedHashes.has(h)) ??
          candidate(seq, fixed, fixed, 1)!,
      );
    }
    setMode(next);
  }

  function go(index: number) {
    if (compare) {
      if (hashes[index] && hashes[index] !== active) setRight(hashes[index]);
    } else if (groups[index] && index !== groupIndex) {
      home.current = 0;
      setCurrent(groups[index].pictureHashes[0]);
      zoom.changeGroup(groups[index].pictureHashes);
    }
  }

  function step(direction: number) {
    if (!focus) return;
    if (compare) setRight(candidate(hashes, active, focus, Math.sign(direction))!);
    else {
      const sequence = mode === 'single' ? hashes : frames;
      const hash = sequence[clamp(sequence.indexOf(focus) + direction, 0, sequence.length - 1)];
      if (mode === 'review') setReviewHash(hash);
      else setCurrent(hash);
    }
  }

  function pick(hash: string) {
    if (mode === 'grid') setCurrent(hash);
    if (mode === 'review') {
      const i = picked.indexOf(hash);
      setReviewHash(picked[i + 1] ?? picked[i - 1] ?? '');
    }
    selection.toggleSelection(hash);
  }

  return {
    root,
    viewport,
    mode,
    groupIndex,
    hashes,
    layout,
    scroll,
    photos,
    selection,
    options,
    active,
    compare,
    focus,
    zoom,
    setScroll,
    switchMode,
    go,
    step,
    pick,
    canCompare:
      mode === 'review'
        ? !!review && groups[photos.get(review)!.groupIndex].pictureHashes.length > 1
        : hashes.length > 1,
    swap: () => {
      setCurrent(focus);
      setRight(active);
    },
    focusFrame: (hash: string) => {
      if (mode === 'grid') setCurrent(hash);
      if (mode === 'review') setReviewHash(hash);
    },
  };
}
export type Review = ReturnType<typeof useReview>;
