import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useAppStore } from '../stores/useAppStore';
import { useSelectionStore } from '../stores/useSelectionStore';
import { useToastStore } from '../stores/useToastStore';
import { useProcessing } from '../hooks/useProcessing';
import { useTauriEvents } from '../hooks/useTauriEvents';
import { useAutoUpdateCheck } from '../hooks/useAutoUpdateCheck';
import { ProgressDialog } from '../components/dialogs/ProgressDialog';
import { ExportProgressDialog } from '../components/dialogs/ExportProgressDialog';
import { ShortcutsDialog } from '../components/dialogs/ShortcutsDialog';
import { SettingsPanel } from '../components/panels/SettingsPanel';
import { SpeciesDashboard } from '../components/panels/SpeciesDashboard';
import { AboutDialog } from '../components/dialogs/AboutDialog';
import { Workspace } from '../components/review/Workspace';
import { getBatchMetadata } from '../services/imageService';
import { runExportFlow, type ExportProgress } from '../services/exportService';
import type { ImageMetadata, FocusScoringMethod, FolderInfo, ExportResult } from '../types';
import cls from './MainPage.module.css';

type Panel = 'settings' | 'about' | 'species' | 'shortcuts' | 'failures' | null;
type Score = {
  hash: string;
  score: number | null;
  method: FocusScoringMethod;
  detectionBboxes: ImageMetadata['detectionBboxes'];
};

function mergeScore(map: Map<string, ImageMetadata>, event: Score) {
  const meta = map.get(event.hash);
  if (meta)
    map.set(event.hash, {
      ...meta,
      focusScore: event.score,
      focusScoreMethod: event.method,
      detectionBboxes: event.detectionBboxes,
    });
}

function MainPage() {
  const { processingState, progress, groups, currentFolder, setFolder } = useAppStore();
  const { startProcessing, cancelProcessing } = useProcessing();
  const [metadata, setMetadata] = useState<Map<string, ImageMetadata> | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [failed, setFailed] = useState<ExportResult | null>(null);
  const [exporting, setExporting] = useState(false);
  const lock = useRef(false);
  const errorDialog = useRef<HTMLDialogElement>(null);
  const latest = useRef(new Map<string, Score>());
  const frame = useRef(0);
  const toast = useToastStore((state) => state.addToast);
  const close = () => setPanel(null);
  useAutoUpdateCheck(() => setPanel('settings'));

  const openFolder = useCallback(
    async (initial?: string) => {
      try {
        const folder = initial ?? (await invoke<string | null>('select_folder'));
        if (!folder) return;
        const state = useAppStore.getState();
        const normalize = (value: string) => value.replace(/[\\/]+$/g, '');
        if (
          state.processingState === 'completed' &&
          state.groups.length &&
          state.currentFolder &&
          normalize(folder) === normalize(state.currentFolder)
        ) {
          toast({ type: 'info', message: '当前已打开该目录' });
          return;
        }
        const info = await invoke<FolderInfo>('get_folder_info', { path: folder });
        setFailed(null);
        useSelectionStore.getState().resetSelection();
        latest.current.clear();
        setMetadata(null);
        setFolder(folder, info);
        await startProcessing(folder);
      } catch (error) {
        toast({ type: 'error', message: '打开目录失败：' + String(error) });
      }
    },
    [setFolder, startProcessing, toast],
  );

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    invoke<string | null>('get_current_folder')
      .then((folder) => {
        if (folder) void openFolder(folder);
      })
      .catch((error) => toast({ type: 'error', message: String(error) }));
  }, [openFolder, toast]);

  // Events can arrive before the initial metadata snapshot, and again after group fusion.
  const pending = useRef(new Map<string, Score>());
  useTauriEvents<Score>('focus-score-update', (event) => {
    latest.current.set(event.hash, event);
    pending.current.set(event.hash, event);
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const batch = pending.current;
      pending.current = new Map();
      setMetadata((previous) => {
        if (!previous) return previous;
        const next = new Map(previous);
        batch.forEach((update) => mergeScore(next, update));
        return next;
      });
    });
  });
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => {
    if (processingState !== 'completed') {
      if (processingState === 'scanning') {
        latest.current.clear();
        pending.current.clear();
        setMetadata(null);
        setPanel(null);
      }
      return;
    }
    if (!groups.length) return;
    let cancelled = false;
    const hashes = groups.flatMap((g) => g.pictureHashes);
    getBatchMetadata(hashes)
      .then((result) => {
        if (cancelled) return;
        const map = new Map(Object.entries(result));
        latest.current.forEach((event) => mergeScore(map, event));
        setMetadata(map);
      })
      .catch(() => {
        if (cancelled) return;
        setMetadata(new Map());
        toast({ type: 'warning', message: '无法读取照片信息，已使用默认比例' });
      });
    return () => {
      cancelled = true;
    };
  }, [groups, processingState, toast]);

  const processing = ['processing', 'analyzing', 'scanning', 'grouping'].includes(processingState);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (panel || exporting) return;
      if (e.key === 'Escape' && processing) void cancelProcessing();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o' && !processing && !groups.length) {
        e.preventDefault();
        void openFolder();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [processing, cancelProcessing, openFolder, panel, exporting, groups]);

  async function exportSelection(retry?: ExportResult) {
    if (lock.current) return;
    const hashes = retry?.failedHashes ?? [...useSelectionStore.getState().selectedHashes];
    if (!hashes.length) return;
    lock.current = true;
    setExporting(true);
    close();
    try {
      const flow = await runExportFlow(hashes, setExportProgress, retry?.targetDir);
      if (flow.cancelled) return;
      await new Promise((resolve) => setTimeout(resolve, 500));
      setExportProgress(null);
      if (!flow.result) {
        toast({ type: 'error', message: '导出失败：' + flow.error });
        if (retry) setPanel('failures');
        return;
      }
      const result = flow.result;
      if (result.failedFiles.length) {
        setFailed(result);
        setPanel('failures');
      } else {
        if (retry || failed?.failedHashes.every((hash) => hashes.includes(hash))) setFailed(null);
        toast({
          type: 'success',
          message: '已复制 ' + result.exportedCount + ' 张至 ' + result.targetDir,
        });
      }
    } finally {
      lock.current = false;
      setExporting(false);
    }
  }

  useEffect(() => {
    if (panel === 'failures') errorDialog.current?.showModal();
  }, [panel]);

  const ready = processingState === 'completed' && groups.length > 0;
  return (
    <div className={cls.container}>
      <ProgressDialog
        processingState={processing || processingState === 'cancelling' ? processingState : 'idle'}
        progress={progress}
        onCancel={cancelProcessing}
      />
      <ExportProgressDialog progress={exportProgress} />
      {ready && metadata ? (
        <Workspace
          key={currentFolder}
          folder={currentFolder ?? ''}
          groups={groups}
          metadata={metadata}
          disabled={panel !== null || exporting}
          onFolder={() => void openFolder()}
          onExport={() => void exportSelection()}
          onFailures={failed ? () => setPanel('failures') : undefined}
          onSettings={() => setPanel('settings')}
          onSpecies={() => setPanel('species')}
          onHelp={() => setPanel('shortcuts')}
        />
      ) : (
        <div className={cls.placeholder}>
          <p className={cls.placeholderText}>
            {ready
              ? '正在准备照片…'
              : processingState === 'completed'
                ? '该目录下未找到图片文件'
                : processingState === 'error'
                  ? '无法处理此目录'
                  : processingState === 'cancelled'
                    ? '已取消处理'
                    : ''}
          </p>
          {!ready && !processing && processingState !== 'cancelling' && (
            <button className={cls.placeholderBtn} onClick={() => void openFolder()}>
              选择文件夹
            </button>
          )}
        </div>
      )}
      <SettingsPanel
        open={panel === 'settings'}
        onClose={close}
        processingState={processingState}
        onCacheCleared={() => {
          if (currentFolder) void startProcessing(currentFolder, true);
        }}
        onOpenAbout={() => setPanel('about')}
      />
      {metadata && (
        <SpeciesDashboard open={panel === 'species'} onClose={close} metadataMap={metadata} />
      )}
      <ShortcutsDialog open={panel === 'shortcuts'} onClose={close} />
      <AboutDialog open={panel === 'about'} onClose={close} />
      {panel === 'failures' && failed && (
        <dialog ref={errorDialog} onCancel={close} aria-label="未导出的照片" className={cls.failures}>
          <h2>{failed.failedFiles.length} 张未导出</h2>
          <p>
            已复制 {failed.exportedCount} / {failed.totalCount} 张至 {failed.targetDir}
          </p>
          <ul>
            {failed.failedFiles.map((message, i) => (
              <li key={failed.failedHashes[i]}>{message}</li>
            ))}
          </ul>
          <footer>
            <button onClick={close}>稍后处理</button>
            <button className={cls.placeholderBtn} onClick={() => void exportSelection(failed)}>
              仅重试失败项
            </button>
          </footer>
        </dialog>
      )}
    </div>
  );
}

export default MainPage;
