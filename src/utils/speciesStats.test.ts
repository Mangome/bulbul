import { describe, expect, it } from 'vitest';
import type { DetectionBox, ImageMetadata } from '../types';
import { aggregateSpecies } from './speciesStats';

function box(speciesName: string, speciesConfidence: number): DetectionBox {
  return { x1: 0, y1: 0, x2: 1, y2: 1, confidence: 0.9, speciesName, speciesConfidence };
}

function photo(...detectionBboxes: DetectionBox[]) {
  return {
    detectionBboxes,
    focusScoreMethod: detectionBboxes.length ? 'BirdRegion' : 'Undetected',
  } as ImageMetadata;
}

describe('鸟种统计', () => {
  it('按拍摄顺序定位首张，同图同种去重，恰好达到 85% 也计入', () => {
    const bulbul = box('白头鹎', 0.85);
    const tit = box('大山雀', 0.96);
    const metadata = new Map([
      ['late', photo(tit)],
      ['early', photo(bulbul, bulbul, tit)],
      ['low', photo(box('大山雀', 0.84), box('戴胜', 0.3))],
      ['empty', photo()],
    ]);
    const stats = aggregateSpecies(
      metadata,
      ['empty', 'low', 'early', 'late'],
      new Set(['early', 'low', 'empty']),
    );
    expect(stats.species).toEqual([
      { name: '大山雀', count: 2, selectedCount: 1, firstHash: 'early' },
      { name: '白头鹎', count: 1, selectedCount: 1, firstHash: 'early' },
    ]);
    expect(stats.speciesCount).toBe(2);
    expect(stats.detectedImageCount).toBe(3);
    expect(stats.unidentifiedCount).toBe(1);
    expect(stats.unidentifiedSelectedCount).toBe(1);
    expect(stats.firstUnidentifiedHash).toBe('low');
    expect(stats.pending).toBe(false);
  });

  it('后台结果到达时更新首图，未检出和未识别分开统计', () => {
    const bird = photo(box('普通翠鸟', 0.99));
    const metadata = new Map<string, ImageMetadata>([
      ['1', { ...photo(), focusScoreMethod: null }],
      ['2', bird],
      ['3', photo()],
    ]);
    const initial = aggregateSpecies(metadata);
    expect(initial.pending).toBe(true);
    expect(initial.species[0].firstHash).toBe('2');
    expect(initial.firstUnidentifiedHash).toBeUndefined();

    metadata.set('1', bird);
    const updated = aggregateSpecies(metadata);
    expect(updated.pending).toBe(false);
    expect(updated.species).toEqual([
      { name: '普通翠鸟', count: 2, selectedCount: 0, firstHash: '1' },
    ]);
    expect(updated.unidentifiedCount).toBe(0);
  });
});
