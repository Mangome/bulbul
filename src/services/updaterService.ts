import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type DownloadEvent, type Update } from '@tauri-apps/plugin-updater';

export interface AvailableUpdateInfo {
  currentVersion: string;
  version: string;
  notes: string | null;
  publishedAt: string | null;
}

export type CheckForUpdateResult =
  | {
      available: false;
      currentVersion: string;
    }
  | {
      available: true;
      update: AvailableUpdateInfo;
    };

export interface InstallUpdateProgress {
  stage: 'downloading' | 'installing';
  downloadedBytes: number;
  totalBytes: number | null;
}

let pendingUpdate: Update | null = null;
let checking: Promise<CheckForUpdateResult> | null = null;

export async function getCurrentVersion(): Promise<string> {
  return await getVersion();
}

export function checkForUpdate(): Promise<CheckForUpdateResult> {
  // 启动检查与设置面板共用一次请求，避免较慢的旧结果覆盖新状态。
  checking ??= checkOnce().finally(() => { checking = null; });
  return checking;
}

// 仅供手动检查失败时展示，不能据此下载安装包。
export function getPublishedVersion(): Promise<string> {
  return invoke<string>('get_published_version');
}

export function openReleasePage(): Promise<void> {
  return openUrl('https://github.com/Mangome/bulbul/releases/latest');
}

async function checkOnce(): Promise<CheckForUpdateResult> {
  await disposePendingUpdate();
  const currentVersion = await getCurrentVersion();
  // 为每个清单端点设置超时，让插件在首选源不可达时及时尝试备用源。
  const update = await check({ timeout: 10_000 });

  if (!update) {
    return {
      available: false,
      currentVersion,
    };
  }

  pendingUpdate = update;

  return {
    available: true,
    update: {
      currentVersion,
      version: update.version,
      notes: update.body?.trim() || null,
      publishedAt: update.date ?? null,
    },
  };
}

export async function downloadAndInstallUpdate(
  onProgress?: (progress: InstallUpdateProgress) => void,
): Promise<void> {
  if (!pendingUpdate) {
    throw new Error('当前没有可安装的更新，请先检查更新。');
  }

  const update = pendingUpdate;
  let downloadedBytes = 0;
  let totalBytes: number | null = null;

  try {
    await update.downloadAndInstall((event: DownloadEvent) => {
      if (event.event === 'Started') {
        totalBytes = event.data.contentLength ?? null;
        onProgress?.({
          stage: 'downloading',
          downloadedBytes,
          totalBytes,
        });
        return;
      }

      if (event.event === 'Progress') {
        downloadedBytes += event.data.chunkLength;
        onProgress?.({
          stage: 'downloading',
          downloadedBytes,
          totalBytes,
        });
        return;
      }

      onProgress?.({
        stage: 'installing',
        downloadedBytes,
        totalBytes,
      });
    });

    await relaunch();
  } finally {
    pendingUpdate = null;
    await update.close().catch(() => undefined);
  }
}

async function disposePendingUpdate(): Promise<void> {
  if (!pendingUpdate) {
    return;
  }

  const previousUpdate = pendingUpdate;
  pendingUpdate = null;
  await previousUpdate.close().catch(() => undefined);
}
