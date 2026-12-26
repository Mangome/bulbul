import type { DetectionBox, ImageMetadata } from '../../types';

export type Point = { x: number; y: number };
export const center = { x: 0.5, y: 0.5 };
export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max));
export const ratio = (meta?: ImageMetadata) =>
  meta?.imageWidth && meta.imageHeight ? meta.imageWidth / meta.imageHeight : 1.5;

// Keep the outline clear of the eye, with room for the stroke at low zoom.
// Both the preview and the tile have the same long side after EXIF rotation.
export function eyeFrameSize(diameterRatio: number | undefined, width: number, height: number, zoom = 1) {
  if (!diameterRatio || !(diameterRatio > 0 && diameterRatio <= 1)) return 20;
  const diameter = diameterRatio * Math.max(width, height) * zoom;
  // A few pixels of localization error become visible on distant birds at 4×.
  const minimum = 14 + 2 * clamp(zoom - 1, 0, 3);
  const limit = Math.max(minimum, Math.min(160, Math.min(width, height) * 0.45));
  return Math.round(clamp(diameter * 1.25 + 8, minimum, limit));
}

// Detection runs on unrotated previews. Layout dimensions already include EXIF orientation.
export function orient({ x, y }: Point, orientation?: number | null): Point {
  switch (orientation) {
    case 2:
      return { x: 1 - x, y };
    case 3:
      return { x: 1 - x, y: 1 - y };
    case 4:
      return { x, y: 1 - y };
    case 5:
      return { x: y, y: x };
    case 6:
      return { x: 1 - y, y: x };
    case 7:
      return { x: 1 - y, y: 1 - x };
    case 8:
      return { x: y, y: 1 - x };
    default:
      return { x, y };
  }
}

export function orientedBoxes(meta: ImageMetadata): DetectionBox[] {
  return meta.detectionBboxes.map((box) => {
    const a = orient({ x: box.x1, y: box.y1 }, meta.orientation);
    const b = orient({ x: box.x2, y: box.y2 }, meta.orientation);
    return {
      ...box,
      x1: Math.min(a.x, b.x),
      x2: Math.max(a.x, b.x),
      y1: Math.min(a.y, b.y),
      y2: Math.max(a.y, b.y),
    };
  });
}

export function subject(meta?: ImageMetadata): Point {
  const best = meta?.detectionBboxes.reduce<DetectionBox | undefined>(
    (a, b) => (!a || b.confidence > a.confidence ? b : a),
    undefined,
  );
  return best
    ? orient({ x: (best.x1 + best.x2) / 2, y: (best.y1 + best.y2) / 2 }, meta?.orientation)
    : center;
}

function bird(meta?: ImageMetadata) {
  if (!meta?.detectionBboxes.length) return;
  return orientedBoxes(meta)
    .filter((b) => b.x2 > b.x1 && b.y2 > b.y1)
    .sort((a, b) => b.confidence - a.confidence)[0];
}

// Freeze a normalized point in each oriented bird box at the start of inspection.
export function inspect(
  hashes: string[],
  data: Map<string, ImageMetadata>,
  hash: string,
  at?: Point,
): Lens {
  const source = bird(data.get(hash));
  const relative =
    at && source && at.x >= source.x1 && at.x <= source.x2 && at.y >= source.y1 && at.y <= source.y2
      ? {
          x: (at.x - source.x1) / (source.x2 - source.x1),
          y: (at.y - source.y1) / (source.y2 - source.y1),
        }
      : null;
  const anchors = new Map<string, Point>();
  let span = 0;
  for (const h of hashes) {
    const box = bird(data.get(h));
    if (box) span = Math.max(span, box.x2 - box.x1, box.y2 - box.y1);
    anchors.set(
      h,
      relative && box
        ? { x: box.x1 + relative.x * (box.x2 - box.x1), y: box.y1 + relative.y * (box.y2 - box.y1) }
        : (at ?? subject(data.get(h))),
    );
  }
  return { ...fit, anchors, scale: at ? 4 : span ? clamp(0.88 / span, 1, 7) : 1.7 };
}

export function bestFocus(hashes: string[], data: Map<string, ImageMetadata>) {
  let best = -1,
    winner = '';
  for (const hash of hashes) {
    const meta = data.get(hash);
    if (!meta?.focusScoreMethod) return '';
    if (meta.focusScore == null) continue;
    const score = Math.round(meta.focusScore);
    if (score === best) winner = '';
    if (score > best) {
      best = score;
      winner = hash;
    }
  }
  return winner;
}

export interface Lens {
  scale: number;
  offset: Point;
  anchors: Map<string, Point>;
  eyeAligned?: boolean;
  independent?: { hash: string; point: Point };
}

// Take a snapshot. A late result must never move a photo under inspection.
export function eyeLens(
  hashes: string[],
  data: Map<string, ImageMetadata>,
  eyes: ReadonlyMap<string, Point>,
): Lens {
  const anchors = new Map(hashes.map((hash) => [hash, eyes.get(hash) ?? subject(data.get(hash))]));
  return { ...fit, anchors, scale: 4, eyeAligned: true };
}

export const fit: Lens = { scale: 1, offset: { x: 0, y: 0 }, anchors: new Map() };
export const anchor = (lens: Lens, hash: string) => lens.anchors.get(hash) ?? center;
export function crop(lens: Lens, hash: string) {
  const p = lens.independent?.hash === hash ? lens.independent.point : anchor(lens, hash);
  const edge = 0.5 / lens.scale;
  return {
    x: clamp(p.x + lens.offset.x, edge, 1 - edge),
    y: clamp(p.y + lens.offset.y, edge, 1 - edge),
  };
}

export function position(lens: Lens, hash: string, target: Point, scale = lens.scale): Lens {
  if (scale <= 1.005) return fit;
  const a = anchor(lens, hash);
  const edge = 0.5 / scale;
  if (lens.independent?.hash === hash)
    return {
      ...lens,
      scale,
      independent: {
        hash,
        point: {
          x: clamp(target.x, edge, 1 - edge) - lens.offset.x,
          y: clamp(target.y, edge, 1 - edge) - lens.offset.y,
        },
      },
    };
  return {
    ...lens,
    scale,
    offset: {
      x: clamp(target.x, edge, 1 - edge) - a.x,
      y: clamp(target.y, edge, 1 - edge) - a.y,
    },
  };
}

export function zoomAt(lens: Lens, hash: string, pointer: Point, next: number) {
  const scale = clamp(next, 1, 7);
  const from = crop(lens, hash);
  const delta = 1 / lens.scale - 1 / scale;
  return position(
    lens,
    hash,
    {
      x: from.x + (pointer.x - 0.5) * delta,
      y: from.y + (pointer.y - 0.5) * delta,
    },
    scale,
  );
}

export function candidate(hashes: string[], fixed: string, from: string, delta: number) {
  if (hashes.length < 2) return;
  const n = hashes.length;
  let i = hashes.indexOf(from);
  do {
    i = (i + delta + n) % n;
  } while (hashes[i] === fixed);
  return hashes[i];
}

export interface Tile {
  hash: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export const GRID_GAP = 8;
export const FRAME_CAPTION = 28;
export const REVIEW_CAPTION = 32;
export const PAIR_CAPTION = 62;

// 用整组中最高的显示画幅预留题注，横竖幅切换时参照和评分都保持原位。
export function comparisonHeader(
  hashes: string[],
  metadata: Map<string, ImageMetadata>,
  width: number,
  height: number,
) {
  const slot = (width - GRID_GAP) / 2;
  let tallest = 0;
  for (const hash of hashes) tallest = Math.max(tallest, slot / ratio(metadata.get(hash)));
  return { slot, top: Math.max(0, (height - PAIR_CAPTION - tallest) / 2) };
}

export function grid(
  hashes: string[],
  metadata: Map<string, ImageMetadata>,
  w: number,
  h: number,
  pair: boolean,
  detail = false,
  caption = 0,
) {
  const gap = GRID_GAP;
  const n = hashes.length;
  const aspects = hashes.map((hash) => ratio(metadata.get(hash)));
  if (pair) {
    const cols = w < 600 && h > w * 0.8 ? 1 : 2;
    const slotWidth = Math.max(1, (w - gap * (cols - 1)) / cols);
    const slotHeight = cols === 2 ? h : (h - gap) / 2;
    const tiles = hashes.map((hash, i) => {
      const height = Math.max(1, Math.min(slotHeight - caption, slotWidth / aspects[i]));
      const width = height * aspects[i];
      return {
        hash,
        width,
        height,
        x: (i % cols) * (slotWidth + gap) + (slotWidth - width) / 2,
        y: Math.floor(i / cols) * (slotHeight + gap) + (slotHeight - height + caption) / 2,
      };
    });
    return { cols, tiles, height: h };
  }
  // Equal-height rows, bounded by the densest full row. Do not enlarge a short last row.
  const floor = detail ? 230 : w < 600 ? 106 : 156;
  const rowsInView = Math.max(1, Math.floor((h + gap) / (floor + caption + gap)));
  let cols = 1,
    rowHeight = 1,
    best = -1;
  for (let c = 1; c <= Math.min(n, 10); c++) {
    let widest = 0;
    for (let i = 0; i < n; i += c) {
      let sum = 0;
      for (let j = i; j < Math.min(i + c, n); j++) sum += aspects[j];
      widest = Math.max(widest, sum);
    }
    const rows = Math.ceil(n / c),
      visible = Math.min(rows, rowsInView);
    const available = (w - gap * (c - 1)) / widest;
    if (c > 1 && available < Math.min(floor, h - caption)) break;
    const size = Math.max(1, Math.min(available, (h + gap) / visible - gap - caption));
    const triple = c === 3 && n === 3 && aspects.every((a) => a > 1) && w > h;
    const score = Math.min(n, c * visible) * size ** 0.65 * (triple ? 1.3 : 1);
    if (score > best) {
      best = score;
      cols = c;
      rowHeight = size;
    }
  }
  const stride = rowHeight + gap + caption;
  const height = Math.ceil(n / cols) * stride - gap;
  const tiles: Tile[] = [];
  for (let i = 0; i < n; i += cols) {
    const row = aspects.slice(i, i + cols);
    const width = row.reduce((sum, aspect) => sum + rowHeight * aspect, 0) + (row.length - 1) * gap;
    let x = Math.max(0, (w - width) / 2);
    const y = Math.max(0, (h - height) / 2) + (i / cols) * stride;
    row.forEach((aspect, j) => {
      const width = rowHeight * aspect;
      tiles.push({ hash: hashes[i + j], x, y, width, height: rowHeight });
      x += width + gap;
    });
  }
  return { cols, tiles, height: Math.max(h, height) };
}
