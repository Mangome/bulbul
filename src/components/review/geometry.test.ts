import { describe, expect, it } from 'vitest';
import {
  candidate,
  comparisonHeader,
  FRAME_CAPTION,
  GRID_GAP,
  PAIR_CAPTION,
  inspect,
  bestFocus,
  crop,
  eyeFrameSize,
  fit,
  grid,
  orient,
  orientedBoxes,
  position,
  subject,
  zoomAt,
} from './geometry';
import type { ImageMetadata } from '../../types';

const hashes = Array.from({ length: 12 }, (_, i) => String(i));
const metadata = (width: number, height: number, orientation = 1) =>
  ({
    imageWidth: width,
    imageHeight: height,
    orientation,
    detectionBboxes: [
      { x1: 0.7, y1: 0.3, x2: 0.9, y2: 0.6, confidence: 0.25 },
      { x1: 0.1, y1: 0.2, x2: 0.3, y2: 0.4, confidence: 0.93 },
    ],
  }) as ImageMetadata;

describe('鸟眼绿框尺寸', () => {
  it('眼径越大框越大，放大和窗口拉伸按实际显示的长边计算', () => {
    expect(eyeFrameSize(0.01, 800, 600)).toBe(18);
    expect(eyeFrameSize(0.02, 800, 600)).toBe(28);
    expect(eyeFrameSize(0.01, 800, 600, 4)).toBe(48);
    expect(eyeFrameSize(0.01, 600, 800, 4)).toBe(48);
    expect(eyeFrameSize(0.01, 1600, 1200, 2)).toBe(48);
  });

  it('小目标保留可见下限，极端放大或小窗口限制上限', () => {
    expect(eyeFrameSize(0.001, 240, 160)).toBe(14);
    expect(eyeFrameSize(0.001, 240, 160, 2)).toBe(16);
    expect(eyeFrameSize(0.001, 240, 160, 4)).toBe(20);
    expect(eyeFrameSize(0.001, 240, 160, 7)).toBe(20);
    expect(eyeFrameSize(0.05, 1600, 1200, 7)).toBe(160);
    expect(eyeFrameSize(0.05, 300, 160, 7)).toBe(72);
  });

  it('兼容旧版数据和无效眼径', () => {
    for (const ratio of [undefined, 0, -1, 1.2, NaN, Infinity])
      expect(eyeFrameSize(ratio, 800, 600)).toBe(20);
  });
});

describe('连拍布局与候选', () => {
  it('首尾跨屏且固定帧不出现在候选侧', () => {
    expect(candidate(hashes, '0', '1', -1)).toBe('11');
    expect(candidate(hashes, '0', '11', 1)).toBe('1');
    expect(candidate(['x', 'y'], 'y', 'x', 1)).toBe('x');
    expect(candidate(['x'], 'x', 'x', 1)).toBeUndefined();
  });
  it('整组排入4×3，细看可滚动，空位不放大末张', () => {
    const all = grid(hashes, new Map(), 1240, 630, false);
    expect(all.cols).toBe(4);
    expect(all.height).toBe(630);
    expect(all.tiles.every((t) => t.y + t.height <= 630 && t.width > 300)).toBe(true);
    const group = grid(hashes, new Map(), 1240, 630, false, true);
    expect(group.height).toBeGreaterThan(630);
    expect(group.cols).toBe(3);
    expect(group.tiles.filter((t) => t.y + t.height <= 630)).toHaveLength(6);
    expect(group.tiles[11].y + group.tiles[11].height).toBeCloseTo(group.height);
    expect(grid(hashes.slice(0, 6), new Map(), 1240, 630, false).height).toBeCloseTo(630);
  });
  it('六张连拍的题注与下一行保留间隙，末行题注完整可见', () => {
    const { tiles, cols, height } = grid(
      hashes.slice(0, 6),
      new Map(),
      1240,
      630,
      false,
      false,
      FRAME_CAPTION,
    );
    expect(cols).toBe(3);
    expect(height).toBe(630);
    for (const [i, tile] of tiles.entries()) {
      const bottom = tile.y + tile.height + FRAME_CAPTION;
      const next = tiles[i + cols];
      expect(bottom).toBeLessThanOrEqual(height);
      if (next) expect(next.y - bottom).toBeCloseTo(GRID_GAP);
    }
  });
  it('横竖候选使用同一评分栏，栏底紧贴整组最高画幅', () => {
    const mixed = new Map([['2', metadata(500, 1000)]]);
    for (const data of [mixed, new Map()]) {
      const { slot, top } = comparisonHeader(['0', '1', '2'], data, 1240, 630);
      const pairs = ['1', '2'].map(
        (other) => grid(['0', other], data, 1240, 630, true, false, PAIR_CAPTION).tiles,
      );
      expect(pairs[0][0]).toEqual(pairs[1][0]);
      expect(top + PAIR_CAPTION).toBeCloseTo(Math.min(...pairs.flat().map((tile) => tile.y)));
      for (const [, right] of pairs) {
        expect(right.x + right.width / 2).toBeCloseTo(1240 - slot / 2);
        expect(right.y + right.height).toBeLessThanOrEqual(630);
      }
    }
  });
  it('候选旋转与替换不移动参照，窄屏上下排', () => {
    const data = new Map([['2', metadata(500, 1000)]]);
    const left = grid(['0', '1'], data, 1240, 630, true, false, 34).tiles[0];
    expect(grid(['0', '2'], data, 1240, 630, true, false, 34).tiles[0]).toEqual(left);
    expect(grid(['0', '2'], data, 400, 600, true).cols).toBe(1);
    expect(grid(hashes.slice(0, 3), new Map(), 1240, 630, false).cols).toBe(3);
    const long = grid(hashes.slice(0, 11), new Map(), 1240, 630, false);
    expect(long.tiles[long.tiles.length - 1].height).toBe(long.tiles[0].height);
  });
  it('混排保持显示宽高比且不溢出', () => {
    const data = new Map([
      ['0', metadata(100, 200, 6)],
      ['1', metadata(300, 200)],
    ]);
    const { tiles } = grid(hashes.slice(0, 2), data, 900, 600, true);
    expect(tiles[0].width / tiles[0].height).toBe(0.5);
    expect(tiles[1].width / tiles[1].height).toBe(1.5);
    expect(tiles[1].x + tiles[1].width).toBeLessThanOrEqual(900);
  });
});

describe('取景坐标', () => {
  it.each([
    [1, 0.2, 0.3],
    [2, 0.8, 0.3],
    [3, 0.8, 0.7],
    [4, 0.2, 0.7],
    [5, 0.3, 0.2],
    [6, 0.7, 0.2],
    [7, 0.7, 0.8],
    [8, 0.3, 0.8],
  ])('EXIF %i 的检测框与定位中心一致', (orientation, x, y) => {
    const meta = metadata(300, 400, orientation);
    const point = subject(meta);
    expect(point.x).toBeCloseTo(x);
    expect(point.y).toBeCloseTo(y);
    const box = orientedBoxes(meta)[1];
    expect((box.x1 + box.x2) / 2).toBeCloseTo(point.x);
    expect((box.y1 + box.y2) / 2).toBeCloseTo(point.y);
    expect(orient({ x: 0.2, y: 0.3 }, orientation).x).toBeCloseTo(x);
  });
  it('按每帧主体位置同步移动，缺失检测回退中央', () => {
    expect(subject()).toEqual({ x: 0.5, y: 0.5 });
    const lens = {
      ...fit,
      scale: 4,
      anchors: new Map([
        ['a', { x: 0.2, y: 0.3 }],
        ['b', { x: 0.6, y: 0.7 }],
      ]),
    };
    const moved = position(lens, 'a', { x: 0.35, y: 0.4 });
    expect(crop(moved, 'b').x).toBeCloseTo(0.75);
    expect(crop(moved, 'b').y).toBeCloseTo(0.8);
    expect(crop(position(lens, 'b', { x: 2, y: -1 }), 'b')).toEqual({ x: 0.875, y: 0.125 });
  });
  it('按鸟框联动，手动调右图不移动左图，迟到的识别结果不改焦点', () => {
    const data = new Map([
      ['a', metadata(300, 200)],
      ['b', metadata(300, 200)],
    ]);
    data.get('b')!.detectionBboxes[1].x1 = 0.5;
    data.get('b')!.detectionBboxes[1].x2 = 0.9;
    const lens = inspect(['a', 'b', 'c'], data, 'a', { x: 0.25, y: 0.3 });
    expect(crop(lens, 'b').x).toBeCloseTo(0.8);
    expect(crop(lens, 'c').x).toBeCloseTo(0.25);
    data.get('b')!.detectionBboxes = [];
    expect(crop(lens, 'b').x).toBeCloseTo(0.8);
    const solo = position({ ...lens, independent: { hash: 'b', point: crop(lens, 'b') } }, 'b', {
      x: 0.5,
      y: 0.5,
    });
    expect(crop(solo, 'b').x).toBe(0.5);
    expect(crop(solo, 'a')).toEqual(crop(lens, 'a'));
    expect(crop({ ...solo, independent: undefined }, 'b')).toEqual(crop(lens, 'b'));
  });
  it('同分与未评分都不标最高', () => {
    const data = new Map([
      ['a', metadata(300, 200)],
      ['b', metadata(300, 200)],
    ]);
    for (const m of data.values()) {
      m.focusScore = 82;
      m.focusScoreMethod = 'BirdRegion';
    }
    expect(bestFocus(['a', 'b'], data)).toBe('');
    data.get('b')!.focusScore = 64;
    expect(bestFocus(['a', 'b'], data)).toBe('a');
    data.get('b')!.focusScoreMethod = null;
    expect(bestFocus(['a', 'b'], data)).toBe('');
  });
  it('指针锚点保持且倍率有界', () => {
    const p = { x: 0.72, y: 0.12 };
    const zoom = zoomAt(fit, 'x', p, 3);
    expect(crop(zoom, 'x').x + (p.x - 0.5) / zoom.scale).toBeCloseTo(p.x);
    expect(zoomAt(zoom, 'x', p, 50).scale).toBe(7);
    expect(zoomAt(zoom, 'x', p, 0.9)).toBe(fit);
  });
});
