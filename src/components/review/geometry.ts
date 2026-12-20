import type { DetectionBox, ImageMetadata } from '../../types';

export type Point = { x: number; y: number };
export const center = { x: 0.5, y: 0.5 };
export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max));
export const ratio = (meta?: ImageMetadata) =>
  meta?.imageWidth && meta.imageHeight ? meta.imageWidth / meta.imageHeight : 1.5;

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

export interface Lens {
  scale: number;
  offset: Point;
  anchors: Map<string, Point>;
}
export const fit: Lens = { scale: 1, offset: { x: 0, y: 0 }, anchors: new Map() };
export const anchor = (lens: Lens, hash: string) => lens.anchors.get(hash) ?? center;
export function crop(lens: Lens, hash: string) {
  const p = anchor(lens, hash);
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
export function grid(
  hashes: string[],
  metadata: Map<string, ImageMetadata>,
  w: number,
  h: number,
  pair: boolean,
) {
  const gap = 10;
  const n = hashes.length;
  const portrait = ratio(metadata.get(hashes[0])) < 1;
  const cols = pair
    ? w < 510
      ? 1
      : 2
    : Math.max(
        1,
        Math.min(n, w < 540 ? 1 : w < 790 ? 2 : portrait || (w > 1300 && n > 6) ? 4 : n === 4 ? 2 : 3),
      );
  const rows = Math.ceil(n / cols);
  const visible = Math.max(1, Math.min(2, rows));
  const maxHeight = Math.max(1, (h - (visible - 1) * gap) / visible);
  const tiles: Tile[] = [];
  let top = 0;
  for (let i = 0; i < n; i += cols) {
    const row = hashes.slice(i, i + cols);
    const aspects = row.map((hash) => ratio(metadata.get(hash)));
    const total = aspects.reduce((a, b) => a + b, 0);
    const space = w - gap * (row.length - 1);
    const height = Math.min(maxHeight, space / total);
    let left = (space - total * height) / 2;
    row.forEach((hash, j) => {
      const width = height * aspects[j];
      tiles.push({ hash, x: left, y: top, width, height });
      left += width + gap;
    });
    top += height + gap;
  }
  const height = Math.max(0, top - gap);
  const offset = Math.max(0, (h - height) / 2);
  for (const tile of tiles) tile.y += offset;
  return { cols, tiles, height: Math.max(h, height) };
}
