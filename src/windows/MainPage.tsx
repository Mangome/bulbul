import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { ask } from '@tauri-apps/plugin-dialog';
import { getFolderInfo, selectFolder } from '../services/fileService';
import { useAppStore } from '../stores/useAppStore';
import { useSelectionStore } from '../stores/useSelectionStore';
import { useToastStore } from '../stores/useToastStore';
import { useProcessing } from '../hooks/useProcessing';
import { useTauriEvents } from '../hooks/useTauriEvents';
import { useAutoUpdateCheck } from '../hooks/useAutoUpdateCheck';
import { ImageLoader } from '../hooks/useImageLoader';
import { FolderStatus } from './FolderStatus';
import { ExportProgressDialog } from '../components/dialogs/ExportProgressDialog';
import { ShortcutsDialog } from '../components/dialogs/ShortcutsDialog';
import { SettingsPanel } from '../components/panels/SettingsPanel';
import { SpeciesDashboard } from '../components/panels/SpeciesDashboard';
import { AboutDialog } from '../components/dialogs/AboutDialog';
import { Workspace } from '../components/review/Workspace';
import { getBatchMetadata } from '../services/imageService';
import { openExportFolder, runExportFlow, type ExportProgress } from '../services/exportService';
import type { ImageMetadata, FocusScoringMethod, ExportResult } from '../types';
import cls from './MainPage.module.css';

type Panel = 'settings' | 'about' | 'species' | 'shortcuts' | 'previews' | 'failures' | null;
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
  const { processingState, progress, groups, currentFolder } = useAppStore();
  const { startProcessing, cancelProcessing } = useProcessing();
  const [metadata, setMetadata] = useState<Map<string, ImageMetadata> | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [failed, setFailed] = useState<ExportResult | null>(null);
  const [exporting, setExporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [loadingFolder, setLoadingFolder] = useState<string>();
  const [revision, setRevision] = useState(0);
  // 工作区与鸟种列表共用同一批缩略图，换目录或强制重扫时一起失效。
  const loader = useMemo(() => new ImageLoader(48), [currentFolder, revision]);
  useEffect(() => () => loader.destroy(), [loader]);
  const [issues, setIssues] = useState<string[]>([]);
  const [mode, setMode] = useState('grid');
  const [modeJump, setModeJump] = useState<{ hash: string }>();
  const saved = useRef<Set<string>>(new Set());
  const opening = useRef(false);
  const lock = useRef(false);
  const errorDialog = useRef<HTMLDialogElement>(null);
  const latest = useRef(new Map<string, Score>());
  const frame = useRef(0);
  const toast = useToastStore((state) => state.addToast);
  const close = () => setPanel(null);
  useAutoUpdateCheck(() => setPanel('settings'));

  useEffect(() => {
    let alive = true;
    let checking = false;
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      if (!alive || checking || lock.current) {
        event.preventDefault();
        if (lock.current) toast({ type: 'info', message: '正在复制原片' });
        return;
      }
      const { selectedHashes, skipped } = useSelectionStore.getState();
      const count = [...selectedHashes].filter((h) => !saved.current.has(h)).length;
      if (!count && !skipped.size) return;
      checking = true;
      try {
        if (
          !(await ask((count ? count + ' 张尚未导出。' : '') + '关闭后将清除本次标记。', {
            title: '关闭 Bulbul',
            okLabel: '关闭',
            cancelLabel: '取消',
          }))
        )
          event.preventDefault();
      } catch {
        event.preventDefault();
      } finally {
        checking = false;
      }
    });
    return () => {
      alive = false;
      void unlisten.then((stop) => stop());
    };
  }, [toast]);

  const openFolder = useCallback(
    async (initial?: string, dropped = false, refresh = false) => {
      if (opening.current || lock.current) return;
      opening.current = true;
      try {
        const folder = initial ?? (await selectFolder());
        if (!folder) return;
        const state = useAppStore.getState();
        const normalize = (value: string) => value.replace(/[\\/]+$/g, '');
        if (
          !refresh &&
          state.processingState === 'completed' &&
          state.groups.length &&
          state.currentFolder &&
          normalize(folder) === normalize(state.currentFolder)
        ) {
          toast({ type: 'info', message: '当前已打开该目录' });
          return;
        }
        // 首次加载让 process_folder 只扫描一次。替换当前会话前先确认新目录可读。
        const info = state.groups.length || dropped ? await getFolderInfo(folder) : null;
        if (state.groups.length && info && !info.imageCount) {
          toast({ type: 'info', message: '此文件夹内没有支持的照片，已保留当前选片' });
          return;
        }
        const picks = useSelectionStore.getState().selectedCount;
        if (!refresh && (picks || useSelectionStore.getState().skipped.size || failed) && info) {
          const confirmed = await ask(
            '切换到「' +
              info.name +
              '」将清除本次' +
              (picks ? ' ' + picks + ' 张入选' : '') +
              '标记' +
              (failed ? '及未导出清单' : '') +
              '，原片不受影响。',
            { title: '切换文件夹', okLabel: '切换目录', cancelLabel: '取消' },
          );
          if (!confirmed) return;
        }
        if (lock.current) return;
        setPanel(null);
        setLoadingFolder(folder);
        if (refresh) {
          // A forced rebuild may reuse path hashes for changed photographs.
          latest.current.clear();
          pending.current.clear();
        }
        const result = await startProcessing(folder, refresh, info);
        if (!result?.groups.length) {
          if (result?.failedPreviews?.length) {
            setIssues(result.failedPreviews);
            setPanel('previews');
          }
          return;
        }
        if (!refresh) {
          saved.current.clear();
          setFailed(null);
          useSelectionStore.getState().resetSelection();
          setMetadata(null);
        } else {
          setRevision((value) => value + 1);
        }
        const valid = new Set(result.groups.flatMap((group) => group.pictureHashes));
        for (const hash of latest.current.keys()) if (!valid.has(hash)) latest.current.delete(hash);
        setIssues(result.failedPreviews ?? []);
        if (result.failedPreviews?.length)
          toast({
            type: 'warning',
            message: result.failedPreviews.length + ' 张预览失败 · 查看文件',
            onClick: () => setPanel('previews'),
          });
      } catch (error) {
        toast({
          type: 'error',
          message: dropped ? '请拖入一个可以访问的文件夹' : '打开目录失败：' + String(error),
        });
      } finally {
        setLoadingFolder(undefined);
        opening.current = false;
        setInitializing(false);
      }
    },
    [failed, startProcessing, toast],
  );

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void openFolder(useAppStore.getState().lastFolder ?? undefined);
  }, [openFolder]);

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
    if (processingState !== 'completed' || !groups.length) return;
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
  const busy = processing || processingState === 'cancelling';
  const ready = processingState === 'completed' && groups.length > 0;
  useEffect(() => {
    if (busy || exporting || panel || initializing) return;
    let active = true;
    const listener = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (!active || opening.current) return;
      setDragOver(payload.type === 'over' || payload.type === 'enter');
      if (payload.type !== 'drop') return;
      if (payload.paths.length !== 1) {
        toast({ type: 'info', message: '请一次拖入一个照片文件夹' });
        return;
      }
      void openFolder(payload.paths[0], true);
    });
    return () => {
      active = false;
      setDragOver(false);
      void listener.then((unlisten) => unlisten());
    };
  }, [busy, exporting, panel, initializing, openFolder, toast]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (panel || exporting) return;
      if (e.key === 'Escape' && processing) void cancelProcessing();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o' && !busy && !ready) {
        e.preventDefault();
        void openFolder();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [processing, busy, cancelProcessing, openFolder, panel, exporting, ready]);

  async function exportSelection(retry?: ExportResult) {
    if (lock.current || opening.current) return;
    const hashes = retry?.failedHashes ?? [...useSelectionStore.getState().selectedHashes];
    if (!hashes.length) return;
    lock.current = true;
    setExporting(true);
    close();
    try {
      const flow = await runExportFlow(hashes, setExportProgress, retry?.targetDir);
      if (flow.cancelled) return;

      if (!flow.result) {
        toast({ type: 'error', message: '导出失败：' + flow.error });
        if (retry) setPanel('failures');
        return;
      }
      const result = flow.result;
      const missed = new Set(result.failedHashes);
      for (const hash of hashes) if (!missed.has(hash)) saved.current.add(hash);
      if (result.failedFiles.length) {
        setFailed(result);
        setPanel('failures');
      } else {
        if (retry || failed?.failedHashes.every((hash) => hashes.includes(hash))) setFailed(null);
        toast({
          type: 'success',
          message: '已复制 ' + result.exportedCount + ' 张 · 打开目录',
          onClick: () =>
            void openExportFolder().catch(() =>
              toast({ type: 'error', message: '无法打开导出目录' }),
            ),
        });
      }
    } finally {
      setExportProgress(null);
      lock.current = false;
      setExporting(false);
    }
  }

  useEffect(() => {
    if (panel === 'failures' || panel === 'previews') errorDialog.current?.showModal();
  }, [panel]);

  return (
    <div className={cls.container}>
      {dragOver && (
        <div className={cls.drop} role="status">
          松开以打开照片文件夹
        </div>
      )}
      <ExportProgressDialog progress={exportProgress} />
      {groups.length > 0 && metadata && (
        <Workspace
          key={currentFolder}
          loader={loader}
          folder={currentFolder ?? ''}
          groups={groups}
          metadata={metadata}
          disabled={panel !== null || busy || exporting}
          onMode={setMode}
          jump={modeJump}
          revision={revision}
          onIssues={issues.length ? () => setPanel('previews') : undefined}
          onFolder={() => void openFolder()}
          onExport={() => void exportSelection()}
          onFailures={failed ? () => setPanel('failures') : undefined}
          onSettings={() => setPanel('settings')}
          onSpecies={() => setPanel('species')}
          onHelp={() => setPanel('shortcuts')}
        />
      )}
      {(busy || ((!ready || !metadata) && !initializing)) && (
        <FolderStatus
          folder={loadingFolder ?? currentFolder}
          state={processingState}
          progress={progress}
          preparing={ready}
          onCancel={cancelProcessing}
          onOpen={openFolder}
        />
      )}
      <SettingsPanel
        open={panel === 'settings'}
        onClose={close}
        processingState={processingState}
        onCacheCleared={() => {
          if (currentFolder) void openFolder(currentFolder, false, true);
        }}
        onOpenAbout={() => setPanel('about')}
      />
      {metadata && (
        <SpeciesDashboard
          loader={loader}
          onJump={(hash) => {
            setModeJump({ hash });
            close();
          }}
          open={panel === 'species'}
          onClose={close}
          metadataMap={metadata}
        />
      )}
      <ShortcutsDialog mode={mode} open={panel === 'shortcuts'} onClose={close} />
      <AboutDialog open={panel === 'about'} onClose={close} />
      {panel === 'previews' && (
        <dialog ref={errorDialog} onCancel={close} aria-label="预览失败" className={cls.failures}>
          <h2>{issues.length} 张预览失败</h2>
          <ul>
            {issues.map((file, i) => (
              <li key={i}>{file}</li>
            ))}
          </ul>
          <footer>
            <button onClick={close}>关闭</button>
          </footer>
        </dialog>
      )}
      {panel === 'failures' && failed && (
        <dialog
          ref={errorDialog}
          onCancel={close}
          aria-label="未导出的照片"
          className={cls.failures}
        >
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
