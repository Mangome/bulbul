import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBirdEye } from '../../services/imageService';
import type { BirdEye, ImageMetadata } from '../../types';
import { crop, fit } from './geometry';
import { highestEyeScore, useBirdEyes, useAutoEyeAlignment } from './useBirdEyes';
import { useLens } from './useLens';

vi.mock('../../services/imageService', () => ({ getBirdEye: vi.fn() }));
const locate = vi.mocked(getBirdEye);
const bird = { x1: 0.1, y1: 0.1, x2: 0.7, y2: 0.9, confidence: 0.97 };
const eye = { x: 0.25, y: 0.35, confidence: 0.999, focusScore: 67, diameterRatio: 0.022 };
const meta = (orientation = 1, count = 1) =>
  ({ orientation, detectionBboxes: Array(count).fill(bird) }) as ImageMetadata;

beforeEach(() => {
  vi.useFakeTimers();
  locate.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const tick = () => act(() => vi.advanceTimersByTimeAsync(20));

describe('当前组鸟眼预取', () => {
  it('先取参照和候选，跳过多鸟、空框和旧缓存未出框的帧，命中与未检出均复用', async () => {
    const hashes = ['a', 'b', 'c', 'd', 'e', 'f'];
    const data = new Map([
      ['a', meta(1, 0)], ['b', meta()], ['c', meta(6)], ['d', meta(1, 2)], ['e', meta()],
    ]);
    locate.mockResolvedValueOnce(eye).mockResolvedValueOnce(null).mockResolvedValue(eye);
    const { result, rerender } = renderHook(
      ({ group, metadata, revision }) => useBirdEyes(group, metadata, 'c', 'e', revision, true),
      { initialProps: { group: hashes, metadata: data, revision: 1 } },
    );
    for (let i = 0; i < 4; i++) await tick();
    expect(locate.mock.calls).toEqual([['c'], ['e'], ['b']]);
    expect(result.current.points.get('c')).toEqual({ ...eye, x: 0.65, y: 0.25 });
    expect(result.current.points.has('e')).toBe(false);
    const next = new Map(data).set('f', meta());
    rerender({ group: [...hashes].reverse(), metadata: next, revision: 1 });
    await tick();
    expect(locate.mock.calls).toEqual([['c'], ['e'], ['b'], ['f']]);
    rerender({ group: hashes, metadata: next, revision: 2 });
    expect(result.current.points.size).toBe(0);
    await tick();
    expect(locate).toHaveBeenCalledTimes(5);
  });

  it('快速跳组不积压请求，旧结果不串组，缺模型时停止预取', async () => {
    let finish!: (value: BirdEye) => void;
    locate.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockRejectedValueOnce(new Error('未安装'));
    const data = new Map(['a', 'b', 'c'].map((h) => [h, meta()]));
    const { result, rerender } = renderHook(
      (hs: string[]) => useBirdEyes(hs, data, hs[0], hs[0], 1, true),
      { initialProps: ['a'] },
    );
    await tick();
    rerender(['b', 'c']);
    await tick();
    expect(locate).toHaveBeenCalledTimes(1);
    await act(async () => finish(eye));
    await tick();
    rerender(['c']);
    await tick();
    expect(locate.mock.calls).toEqual([['a'], ['b']]);
    expect(result.current.points.size).toBe(0);
    expect(result.current.unavailable).toBe(true);
  });

  it('同路径重扫后不接受上次会话的迟到结果', async () => {
    let finish!: (value: BirdEye) => void;
    locate.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce(null);
    const data = new Map([['a', meta()]]);
    const { result, rerender } = renderHook(
      (revision) => useBirdEyes(['a'], data, 'a', 'a', revision, true),
      { initialProps: 1 },
    );
    await tick();
    rerender(2);
    await tick();
    await act(async () => finish(eye));
    expect(locate).toHaveBeenCalledTimes(2);
    expect(result.current.points.size).toBe(0);
  });
});

describe('自动对齐', () => {
  it('每组只对齐一次，等待眼点、菜单关闭，保留手动定位，Esc 可取消', () => {
    const align = vi.fn();
    const init = { hashes: ['a'], ready: false, manual: false, paused: false, enabled: true };
    const { result, rerender } = renderHook(
      (p) => useAutoEyeAlignment(p.hashes, 1, p.enabled, p.paused, p.manual, p.ready, align),
      { initialProps: init },
    );
    const ready = { ...init, ready: true };
    rerender({ ...ready, paused: true });
    expect(align).not.toHaveBeenCalled();
    rerender(ready);
    rerender(ready);
    expect(align).toHaveBeenCalledTimes(1);
    const b = { ...init, hashes: ['b'] };
    rerender(b);
    rerender({ ...b, manual: true });
    rerender({ ...b, ready: true });
    expect(align).toHaveBeenCalledTimes(1);
    rerender(init);
    result.current();
    rerender(ready);
    expect(align).toHaveBeenCalledTimes(1);
    rerender({ ...ready, hashes: ['d'], enabled: false });
    expect(align).toHaveBeenCalledTimes(1);
    rerender({ ...ready, hashes: ['e'] });
    expect(align).toHaveBeenCalledTimes(2);
  });
});

describe('鸟眼联动取景', () => {
  it('至少两张有效评分且唯一最高才标记，0 是有效分，缺失值不参评', () => {
    const points = new Map<string, BirdEye>([['a', eye], ['b', { ...eye, focusScore: null }]]);
    expect(highestEyeScore(points)).toBe('');
    points.set('b', { ...eye, focusScore: 0 });
    expect(highestEyeScore(points)).toBe('a');
    points.set('c', eye);
    expect(highestEyeScore(points)).toBe('');
    points.set('d', { ...eye, focusScore: 92 });
    expect(highestEyeScore(points)).toBe('d');
  });
  it('锁定当前画面，只在换帧或再次主动对齐时使用新眼点，保留手动定位', () => {
    const el = document.createElement('div');
    el.innerHTML = '<div data-viewport></div>';
    const root = { current: el };
    const hashes = ['a', 'b', 'c'];
    const data = new Map(hashes.map((h) => [h, meta()]));
    const points = new Map([['a', eye]]);
    const { result, rerender } = renderHook(
      (eyes) => useLens(root, hashes, data, eyes, false),
      { initialProps: points },
    );
    act(() => result.current.alignEyes());
    const initial = result.current.lens;
    expect(initial.scale).toBe(4);
    expect(crop(initial, 'a')).toEqual({ x: 0.25, y: 0.35 });
    expect(crop(initial, 'b').x).toBeCloseTo(0.4);
    rerender(new Map(points).set('b', { ...eye, x: 0.65 }));
    expect(result.current.lens).toBe(initial);
    act(() => result.current.enterFrame('b'));
    expect(crop(result.current.lens, 'a')).toEqual(crop(initial, 'a'));
    expect(crop(result.current.lens, 'b').x).toBe(0.65);
    act(() => result.current.aimFull('a', { x: 0.5, y: 0.4 }));
    act(() => result.current.enterFrame('b'));
    expect(crop(result.current.lens, 'b').x).toBeCloseTo(0.5);
    act(() => result.current.toggle('a'));
    expect(result.current.lens).toBe(fit);
    act(() => result.current.toggle('a'));
    expect(crop(result.current.lens, 'a').x).toBeCloseTo(0.5);
  });
});
