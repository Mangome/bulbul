import { describe, expect, it, vi } from 'vitest';
import { readTextFile } from '@tauri-apps/plugin-fs';
import { CHINA, REGIONS } from '../data/regions';
import { loadSettings } from './settingsStorage';

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppData: 1 },
  exists: async () => true,
  readTextFile: vi.fn(),
}));

describe('启动目录', () => {
  it.each([true, false, null, undefined, 'true', 1])('自动对齐仅接受布尔真值 %s', async (autoAlignEyes) => {
    vi.mocked(readTextFile).mockResolvedValueOnce(JSON.stringify({ autoAlignEyes }));
    expect((await loadSettings()).autoAlignEyes).toBe(autoAlignEyes === true);
  });
  it.each([undefined, null, '', '   ', 42])('旧版或无效目录 %s 仍可读取其他设置', async (lastFolder) => {
    vi.mocked(readTextFile).mockResolvedValueOnce(JSON.stringify({ theme: 'dark', lastFolder }));
    expect(await loadSettings()).toMatchObject({ theme: 'dark', lastFolder: null });
  });

  it('保留完整的照片目录路径', async () => {
    const lastFolder = 'D:\\照片\\清晨 连拍';
    vi.mocked(readTextFile).mockResolvedValueOnce(JSON.stringify({ lastFolder }));
    expect((await loadSettings()).lastFolder).toBe(lastFolder);
  });
});

describe('拍摄地域设置', () => {
  it('未选过地域默认使用中国，主动选择全球后保留全球', async () => {
    vi.mocked(readTextFile).mockResolvedValueOnce('{}');
    expect((await loadSettings()).region).toEqual(CHINA);
    vi.mocked(readTextFile).mockResolvedValueOnce(JSON.stringify({ region: null, province: CHINA }));
    expect((await loadSettings()).region).toBeNull();
  });

  it('保留旧版省份及已选海外地点', async () => {
    const province = REGIONS.find((r) => r.name === '广东');
    const region = REGIONS.find((r) => r.name === '日本');
    vi.mocked(readTextFile).mockResolvedValueOnce(JSON.stringify({ province }));
    expect((await loadSettings()).region).toEqual(province);
    vi.mocked(readTextFile).mockResolvedValueOnce(JSON.stringify({ region }));
    expect((await loadSettings()).region).toEqual(region);
  });
});
