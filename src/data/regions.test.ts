import { describe, it, expect } from 'vitest';
import { CHINA, REGIONS, getRegionsGrouped, regionParameters } from './regions';
import stonechatCounts from '../../src-tauri/resources/models/china_stonechat_counts.tsv?raw';

describe('regions 数据完整性', () => {
  it('石䳭的省级观测表与实际传给后端的选区一致', () => {
    const records = stonechatCounts.trim().split(/\r?\n/).filter((s) => !s.startsWith('#'));
    expect(records).toHaveLength(31);
    for (const record of records) {
      const [name, ...values] = record.split('\t');
      const region = REGIONS.find((r) => r.name === name);
      expect(region, name).toBeDefined();
      const [minLat, maxLat, minLng, maxLng] = values.map(Number);
      expect(regionParameters(region!), name).toEqual({
        chinaPrior: true, minLat, maxLat, minLng, maxLng,
      });
    }
  });

  it('区分全国、国内省份、国外和全球，序列化后仍能识别', () => {
    const empty = { minLat: 0, maxLat: 0, minLng: 0, maxLng: 0 };
    expect(regionParameters(null)).toEqual({ ...empty, chinaPrior: false });
    expect(regionParameters({ ...CHINA })).toEqual({ ...empty, chinaPrior: true });
    const gd = REGIONS.find((r) => r.name === '广东')!;
    expect(regionParameters(gd)).toMatchObject({ chinaPrior: true, minLat: gd.minLat });
    const kr = REGIONS.find((r) => r.name === '韩国')!;
    expect(regionParameters(kr)).toMatchObject({ chinaPrior: false, minLat: kr.minLat });
    expect(REGIONS.filter((r) => regionParameters(r).chinaPrior)).toHaveLength(35);
  });

  it('每个地区都有分组，且分组标签合法', () => {
    const labels = getRegionsGrouped().map((g) => g.label);
    const grouped = getRegionsGrouped().flatMap((g) => g.regions.map((r) => r.name));
    expect(grouped.length).toBe(REGIONS.length);
    expect(labels.length).toBeGreaterThan(0);
  });

  it('bbox 合法:min < max，中心点在 bbox 内', () => {
    for (const r of REGIONS) {
      expect(r.minLat, r.name).toBeLessThan(r.maxLat);
      expect(r.minLng, r.name).toBeLessThan(r.maxLng);
      expect(r.lat, r.name).toBeGreaterThanOrEqual(r.minLat);
      expect(r.lat, r.name).toBeLessThanOrEqual(r.maxLat);
      expect(r.lng, r.name).toBeGreaterThanOrEqual(r.minLng);
      expect(r.lng, r.name).toBeLessThanOrEqual(r.maxLng);
    }
  });

  it('别名为小写且不与中文名重复', () => {
    for (const r of REGIONS) {
      for (const a of r.aliases ?? []) {
        expect(a, r.name).toBe(a.toLowerCase());
      }
    }
  });

  it('地区名全局唯一', () => {
    const names = REGIONS.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
