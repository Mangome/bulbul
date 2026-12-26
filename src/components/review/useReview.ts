import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GroupData, ImageMetadata } from '../../types';
import { useAppStore } from '../../stores/useAppStore';
import { useCanvasStore } from '../../stores/useCanvasStore';
import { useSelectionStore } from '../../stores/useSelectionStore';
import {
  candidate,
  clamp,
  comparisonHeader,
  FRAME_CAPTION,
  GRID_GAP,
  grid,
  PAIR_CAPTION,
  REVIEW_CAPTION,
  ratio,
} from './geometry';
import { useLens } from './useLens';
import { useAutoEyeAlignment, useBirdEyes } from './useBirdEyes';

export type Mode = 'grid' | 'compare' | 'review' | 'single';

function viewportSize(el: HTMLDivElement) {
  const { paddingLeft, paddingTop } = getComputedStyle(el);
  return {
    width: Math.max(1, el.clientWidth - 2 * parseFloat(paddingLeft)),
    height: Math.max(1, el.clientHeight - 2 * parseFloat(paddingTop)),
  };
}

function indexPhotos(groups: GroupData[]) {
  const photos = new Map<string, { groupIndex: number; name: string }>();
  groups.forEach((group, groupIndex) =>
    group.pictureHashes.forEach((hash, i) =>
      photos.set(hash, { groupIndex, name: group.pictureNames[i] ?? hash }),
    ),
  );
  return photos;
}

export function useReview(
  groups: GroupData[],
  metadata: Map<string, ImageMetadata>,
  disabled: boolean,
  revision: number,
) {
  const root = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState({ width: 1, height: 1, wide: false, tall: false });
  const [scroll, setScroll] = useState(0);
  const [mode, renderMode] = useState<Mode>('grid');
  const origin = useRef<Map<string, DOMRect>>();
  function setMode(next: Mode) {
    if (mode === next) return;
    const nodes = viewport.current?.querySelectorAll<HTMLElement>('[data-frame]') ?? [];
    origin.current = new Map(
      Array.from(nodes, (el) => [el.dataset.frame!, el.getBoundingClientRect()]),
    );
    renderMode(next);
  }
  const [current, setCurrent] = useState(groups[0].pictureHashes[0]);
  const [right, setRight] = useState('');
  const [reviewHash, setReviewHash] = useState('');
  const [removed, setRemoved] = useState('');
  const [detail, setDetail] = useState(false);
  const [onlyPicks, setOnlyPicks] = useState(false);
  const history = useRef<
    { mode: Mode; current: string; right: string; scroll: number; only: boolean }[]
  >([]);
  const pendingScroll = useRef<number>();
  const inspectNext = useRef(false);
  const selection = useSelectionStore();
  const options = useCanvasStore();
  const photos = useMemo(() => indexPhotos(groups), [groups]);
  const picked = useMemo(
    () => Array.from(photos.keys()).filter((h) => selection.selectedHashes.has(h) || h === removed),
    [photos, selection.selectedHashes, removed],
  );
  const groupIndex = photos.get(current)?.groupIndex ?? 0;
  const group = groups[groupIndex];
  const hashes = group.pictureHashes;
  const active = hashes.includes(current) ? current : hashes[0];
  const review = picked.includes(reviewHash) ? reviewHash : picked[0];
  const compare = mode === 'compare' && hashes.length > 1;
  const candidates = useMemo(
    () => hashes.filter((h) => h !== active && (!onlyPicks || selection.selectedHashes.has(h))),
    [hashes, active, onlyPicks, selection.selectedHashes],
  );
  const other = candidates.includes(right) ? right : candidates[0];
  const frames = useMemo(
    () =>
      mode === 'review'
        ? picked
        : mode === 'single'
          ? [active]
          : compare
            ? other
              ? [active, other]
              : [active]
            : hashes,
    [mode, picked, compare, active, other, hashes],
  );
  const focus = mode === 'review' ? review : compare ? other : active;
  const {
    points: eyes,
    pending,
    unavailable,
    best: bestEye,
  } = useBirdEyes(hashes, metadata, active, focus, revision, mode !== 'review');
  const zoom = useLens(root, hashes, metadata, eyes, disabled || mode === 'review');
  const eyeCount = frames.filter((hash) => eyes.has(hash)).length;
  const searching = frames.some((hash) => pending.has(hash));
  const eyeState = eyeCount
    ? 'ready'
    : unavailable
      ? 'unavailable'
      : searching
        ? 'searching'
        : 'missing';
  const eyeTitle = {
    ready: `对齐鸟眼 (E) · 已定位 ${eyeCount}/${frames.length} 张${searching ? '，其余识别中' : ''}`,
    unavailable: '鸟眼模型不可用，请安装模型后重启，可按 Z 手动放大',
    searching: '正在识别鸟眼，可继续浏览',
    missing: '未识别到可靠鸟眼，仅支持单鸟照片，可按 Z 手动放大',
  }[eyeState];
  const cancelAuto = useAutoEyeAlignment(
    hashes,
    revision,
    options.autoAlignEyes,
    disabled,
    mode === 'review' || zoom.aiming || zoom.lens.scale > 1,
    eyeCount > 0 && !searching,
    zoom.alignEyes,
  );
  const captions = mode === 'grid' && bounds.wide && bounds.tall && hashes.length <= 6;
  const pairHeader = useMemo(
    () =>
      compare && bounds.wide
        ? comparisonHeader(hashes, metadata, bounds.width, bounds.height)
        : null,
    [compare, hashes, metadata, bounds],
  );
  const caption = compare
    ? pairHeader
      ? PAIR_CAPTION
      : 34
    : mode === 'review'
      ? REVIEW_CAPTION
      : captions
        ? FRAME_CAPTION
        : 0;
  const allowSplit =
    mode === 'grid' &&
    frames.length === 3 &&
    bounds.height >= 455 &&
    bounds.width >= 760 &&
    frames.every((h) => ratio(metadata.get(h)) > 1) &&
    zoom.lens.scale > 1;
  const layout = useMemo(() => {
    if (allowSplit) {
      const row = grid(
        frames,
        metadata,
        bounds.width,
        (bounds.height - GRID_GAP - caption) / 2,
        false,
      );
      if (row.cols === frames.length) {
        for (const tile of row.tiles)
          tile.y = Math.max(0, (bounds.height - 2 * tile.height - GRID_GAP - caption) / 2);
        return { ...row, height: bounds.height, split: true };
      }
    }
    const normal = grid(
      frames,
      metadata,
      bounds.width,
      bounds.height,
      compare,
      detail && mode !== 'single',
      caption,
    );
    return { ...normal, split: false };
  }, [frames, metadata, bounds, compare, detail, mode, allowSplit, caption]);
  const split = layout.split;

  useLayoutEffect(() => {
    const el = viewport.current!;
    const resize = () => {
      const { width, height } = viewportSize(el);
      // 断点取工作区尺寸，避免隐藏信息栏后视口变高导致布局来回切换。
      const wide = root.current!.clientWidth >= 960;
      const tall = root.current!.clientHeight >= 620;
      setBounds((prev) =>
        prev.width === width && prev.height === height && prev.wide === wide && prev.tall === tall
          ? prev
          : { width, height, wide, tall },
      );
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    observer.observe(root.current!);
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
    if (zoom.lens.scale > 1 && hashes.some((h) => !zoom.lens.anchors.has(h))) zoom.reset();
    if (mode === 'compare' && !compare) {
      history.current = [];
      setMode('grid');
    }
    useSelectionStore.getState().reconcile(new Set(photos.keys()));
  }, [photos]); // Regroup by hash, never by a transient group index.

  function reveal() {
    const el = viewport.current!;
    const tile = layout.tiles.find((t) => t.hash === focus);
    if (pendingScroll.current != null) {
      // 对比和连拍的工具栏高度不同。先按返回后的尺寸排版，再消费保存的滚动位置。
      const size = viewportSize(el);
      if (size.width !== bounds.width || size.height !== bounds.height) {
        setBounds({ ...bounds, ...size });
        return;
      }
      el.scrollTop = pendingScroll.current;
      pendingScroll.current = undefined;
    } else if (tile && !compare) {
      const bottom = tile.y + tile.height + caption;
      if (tile.y < el.scrollTop) el.scrollTop = tile.y;
      else if (bottom > el.scrollTop + bounds.height) el.scrollTop = bottom - bounds.height;
    }
    setScroll(el.scrollTop);
  }
  // Manual scroll and score updates never move the keyboard cursor.
  useLayoutEffect(reveal, [mode, group, focus, bounds, detail, split, caption]);

  function locate(hash: string) {
    if (!photos.has(hash)) return;
    history.current = [];
    setRemoved('');
    setOnlyPicks(false);
    setCurrent(hash);
    setMode('grid');
    zoom.reset();
    if (hash === focus && mode === 'grid') reveal();
  }

  function back() {
    const source = history.current.pop();
    zoom.reset();
    setOnlyPicks(source?.mode === 'compare' && source.only);
    if (source) {
      if (source.mode === 'review' || (source.mode === 'grid' && mode === 'review')) {
        setCurrent(source.current);
        pendingScroll.current = source.scroll;
      }
      if (source.mode === 'grid' && source.current === active)
        pendingScroll.current = source.scroll;
      if (source.mode === 'single' && mode === 'review') setCurrent(source.current);
      if (source.mode === 'compare') {
        setCurrent(source.current);
        setRight(source.right);
      }
    }
    setMode(source?.mode ?? 'grid');
  }

  function switchMode(next: Mode, hash?: string) {
    if (next === 'grid') return locate(hash ?? active);
    if (next === mode) return;
    const fixed = hash ?? (mode === 'review' ? review : active);
    if (!fixed && next !== 'review') return;
    const seq = groups[photos.get(fixed)?.groupIndex ?? groupIndex].pictureHashes;
    if (next === 'compare' && seq.length < 2) return;
    const previous = history.current.map((item) => item.mode).lastIndexOf(next);
    if (previous >= 0 && !hash) {
      history.current.length = previous + 1;
      return back();
    }
    history.current.push({
      mode,
      current: active,
      right: other,
      scroll: viewport.current!.scrollTop,
      only: onlyPicks,
    });
    zoom.forgetPointer();
    zoom.setAiming(false);
    setOnlyPicks(false);
    if (mode === 'review') {
      setReviewHash(fixed);
      setRemoved('');
      zoom.reset();
    }
    if (next === 'review') {
      setReviewHash(selection.selectedHashes.has(focus) ? focus : (picked[0] ?? ''));
      setRemoved('');
      zoom.reset();
    } else setCurrent(fixed);
    if (next === 'compare') {
      setOnlyPicks(false);
      setRight(
        seq.find((h) => h !== fixed && selection.selectedHashes.has(h)) ??
          candidate(seq, fixed, fixed, 1)!,
      );
    }
    setMode(next);
  }

  useLayoutEffect(() => {
    if (mode !== 'single' || !inspectNext.current) return;
    inspectNext.current = false;
    zoom.toggle(active);
  }, [mode, active]);

  function go(index: number) {
    if (compare) {
      if (candidates.includes(hashes[index])) {
        zoom.enterFrame(hashes[index]);
        zoom.forgetPointer();
        setRight(hashes[index]);
      }
    } else if (groups[index] && index !== groupIndex) {
      setCurrent(groups[index].pictureHashes[0]);
      if (options.autoAlignEyes) zoom.reset();
      else zoom.changeGroup(groups[index].pictureHashes);
    }
  }

  function step(direction: number) {
    if (!focus) return;
    zoom.forgetPointer();
    if (compare) {
      const next =
        candidates[
          (candidates.indexOf(focus) + Math.sign(direction) + candidates.length) % candidates.length
        ];
      zoom.enterFrame(next);
      setRight(next);
    } else {
      const sequence = mode === 'single' ? hashes : frames;
      const hash = sequence[clamp(sequence.indexOf(focus) + direction, 0, sequence.length - 1)];
      if (mode === 'review') {
        setRemoved('');
        setReviewHash(
          hash === removed ? (sequence[sequence.indexOf(hash) - Math.sign(direction)] ?? '') : hash,
        );
      } else {
        if (mode === 'single' && hash !== focus) zoom.enterFrame(hash);
        setCurrent(hash);
      }
    }
  }

  function pick(hash: string) {
    if (!hash) return;
    if (mode === 'grid') setCurrent(hash);
    if (mode === 'review') {
      setReviewHash(hash);
      setRemoved(selection.selectedHashes.has(hash) ? hash : '');
    }
    selection.toggleSelection(hash);
  }

  return {
    root,
    viewport,
    origin,
    mode,
    groupIndex,
    hashes,
    layout,
    wide: bounds.wide,
    captions,
    pairHeader,
    scroll,
    photos,
    selection,
    options,
    active,
    compare,
    focus,
    zoom,
    eyes,
    bestEye,
    eyeState,
    eyeCount,
    eyeTitle,
    cancelAuto,
    setScroll,
    switchMode,
    back,
    locate,
    reveal,
    split,
    detail,
    setDetail,
    inspectReview: () => {
      inspectNext.current = true;
      switchMode('single', review);
    },
    onlyPicks,
    setOnlyPicks,
    candidates,
    removed,
    source: history.current[history.current.length - 1]?.mode,
    offscreen: !!layout.tiles.find(
      (t) => t.hash === focus && (t.y + t.height < scroll || t.y > scroll + bounds.height),
    ),
    go,
    step,
    pick,
    canCompare:
      mode === 'review'
        ? !!review && groups[photos.get(review)!.groupIndex].pictureHashes.length > 1
        : hashes.length > 1,
    swap: () => {
      if (!focus) return;
      zoom.unlink();
      setOnlyPicks(false);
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
