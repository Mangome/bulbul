import {
  readTextFile,
  writeTextFile,
  exists,
  mkdir,
  BaseDirectory,
} from '@tauri-apps/plugin-fs';

import type { Theme } from './useThemeStore';
import { CHINA, type Region } from '../data/regions';

/** 持久化设置的结构 */
export interface PersistedSettings {
  lastFolder: string | null;
  theme: Theme;
  showDetectionOverlay: boolean;
  showImageInfo: boolean;
  showHistogram: boolean;
  /** 鼠标悬停图片即显示放大镜 */
  magnifierOnHover: boolean;
  autoAlignEyes: boolean;
  similarityThreshold: number;
  timeGapSeconds: number;
  region: Region | null;
}

const DEFAULTS: PersistedSettings = {
  lastFolder: null,
  theme: 'light',
  showDetectionOverlay: false,
  showImageInfo: false,
  showHistogram: false,
  magnifierOnHover: true,
  autoAlignEyes: false,
  similarityThreshold: 90.0,
  timeGapSeconds: 10,
  region: CHINA,
};

const SETTINGS_DIR = 'bulbul';
const SETTINGS_FILE = 'bulbul/settings.json';

function isValidRegion(value: unknown): value is Region {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return typeof p.name === 'string'
    && typeof p.lat === 'number'
    && typeof p.lng === 'number';
}

/**
 * 为旧版 Region 数据补全边界框字段。
 * 缺少边界框字段时，用中心坐标推算默认值（lat±2, lng±2）。
 */
function migrateRegion(p: Region): Region {
  const rec = p as unknown as Record<string, unknown>;
  if (
    typeof rec.minLat === 'number' &&
    typeof rec.maxLat === 'number' &&
    typeof rec.minLng === 'number' &&
    typeof rec.maxLng === 'number'
  ) {
    return p;
  }
  return {
    name: p.name,
    lat: p.lat,
    lng: p.lng,
    minLat: p.lat - 2,
    maxLat: p.lat + 2,
    minLng: p.lng - 2,
    maxLng: p.lng + 2,
  };
}

/**
 * 从磁盘加载设置（$APPDATA/bulbul/settings.json）。
 * 文件不存在或解析失败时返回默认值。
 */
export async function loadSettings(): Promise<PersistedSettings> {
  try {
    const fileExists = await exists(SETTINGS_FILE, {
      baseDir: BaseDirectory.AppData,
    });
    if (!fileExists) {
      return { ...DEFAULTS };
    }

    const raw = await readTextFile(SETTINGS_FILE, {
      baseDir: BaseDirectory.AppData,
    });
    const parsed = JSON.parse(raw) as Partial<PersistedSettings> & { province?: unknown };
    // 区分显式选择全球（null）与从未设置地域，兼容旧版 province 字段。
    const savedRegion = 'region' in parsed ? parsed.region : parsed.province;
    const result = {
      lastFolder: typeof parsed.lastFolder === 'string' && parsed.lastFolder.trim() ? parsed.lastFolder : null,
      theme: parsed.theme === 'light' || parsed.theme === 'dark' ? parsed.theme : DEFAULTS.theme,
      showDetectionOverlay: typeof parsed.showDetectionOverlay === 'boolean' ? parsed.showDetectionOverlay : DEFAULTS.showDetectionOverlay,
      showImageInfo: typeof parsed.showImageInfo === 'boolean' ? parsed.showImageInfo : DEFAULTS.showImageInfo,
      showHistogram: typeof parsed.showHistogram === 'boolean' ? parsed.showHistogram : DEFAULTS.showHistogram,
      magnifierOnHover: typeof parsed.magnifierOnHover === 'boolean' ? parsed.magnifierOnHover : DEFAULTS.magnifierOnHover,
      autoAlignEyes: parsed.autoAlignEyes === true,
      similarityThreshold: typeof parsed.similarityThreshold === 'number' ? parsed.similarityThreshold : DEFAULTS.similarityThreshold,
      timeGapSeconds: typeof parsed.timeGapSeconds === 'number' ? parsed.timeGapSeconds : DEFAULTS.timeGapSeconds,
      region: savedRegion === null ? null : isValidRegion(savedRegion) ? migrateRegion(savedRegion) : DEFAULTS.region,
    };
    return result;
  } catch (e) {
    return { ...DEFAULTS };
  }
}

/**
 * 将设置写入磁盘。自动创建目录。
 */
export async function saveSettings(settings: PersistedSettings): Promise<void> {
  try {
    const dirExists = await exists(SETTINGS_DIR, {
      baseDir: BaseDirectory.AppData,
    });
    if (!dirExists) {
      await mkdir(SETTINGS_DIR, {
        baseDir: BaseDirectory.AppData,
        recursive: true,
      });
    }

    await writeTextFile(SETTINGS_FILE, JSON.stringify(settings, null, 2), {
      baseDir: BaseDirectory.AppData,
    });
  } catch (e) {
    console.error('[Settings] 保存设置失败:', e);
  }
}
