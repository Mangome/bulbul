import { useCallback } from 'react';
import { useAppStore } from '../stores/useAppStore';
import { useGroupingStore } from '../stores/useGroupingStore';
import { useGeoStore } from '../stores/useGeoStore';
import { useTauriEvents } from './useTauriEvents';
import * as processService from '../services/processService';
import type { ProcessingProgress } from '../types';

/**
 * 处理流水线生命周期 Hook
 *
 * 数据流设计：
 * - 进度信息：通过 Tauri 事件实时推送（processing-progress）
 * - 最终结果：通过 invoke 返回值同步获取（process_folder 的返回值）
 *
 * 不再依赖 processing-completed 事件来设置 groups，
 * 避免 React StrictMode double-fire 导致的事件监听器竞态。
 */
export function useProcessing(listenForProgress = true) {
  const {
    processingState,
    setProcessingState,
    updateProgress,
    setGroups,
  } = useAppStore();

  // 监听进度事件（仅用于实时进度展示）
  // focus_scoring 是后台异步阶段，不更新主 processingState（避免重新弹出进度对话框）
  useTauriEvents<ProcessingProgress>('processing-progress', (progress) => {
    if (!listenForProgress || progress.state === 'focus_scoring' || progress.state === 'completed') return;
    const state = useAppStore.getState().processingState;
    if (!['scanning', 'processing', 'analyzing', 'grouping'].includes(state)) return;
    if (progress.state === 'cancelled') {
      setProcessingState('cancelling'); // 等命令返回后再允许打开下一个目录
      return;
    }
    updateProgress(progress);
    setProcessingState(progress.state);
  });

  const startProcessing = useCallback(
    async (folderPath: string, forceRefresh?: boolean) => {
      try {
        updateProgress(null);
        setProcessingState('scanning');
        const { similarityThreshold, timeGapSeconds } = useGroupingStore.getState();
        const { selectedRegion } = useGeoStore.getState();
        const result = await processService.processFolder(folderPath, {
          similarityThreshold,
          timeGapSeconds,
          minLat: selectedRegion?.minLat,
          maxLat: selectedRegion?.maxLat,
          minLng: selectedRegion?.minLng,
          maxLng: selectedRegion?.maxLng,
          forceRefresh,
        });
        // 取消和空目录都可能返回空分组，不能把取消覆盖成 completed。
        if (useAppStore.getState().processingState === 'cancelling') {
          setProcessingState('cancelled');
          return;
        }
        setGroups(result.groups, result.totalImages);
        if (result.groups.length) useAppStore.getState().setLastFolder(folderPath);
      } catch (err) {
        console.error('处理失败:', err);
        const state = useAppStore.getState().processingState;
        setProcessingState(state === 'cancelling' || state === 'cancelled' ? 'cancelled' : 'error');
      }
    },
    [setProcessingState, setGroups, updateProgress],
  );

  const cancelProcessing = useCallback(async () => {
    try {
      setProcessingState('cancelling');
      await processService.cancelProcessing();
    } catch (err) {
      console.error('取消失败:', err);
    }
  }, [setProcessingState]);

  const regroupWith = useCallback(
    async (similarityThreshold: number, timeGapSeconds: number) => {
      try {
        const before = useAppStore.getState();
        if (before.processingState !== 'completed') return;
        const result = await processService.regroup(similarityThreshold, timeGapSeconds);
        const current = useAppStore.getState();
        if (before.currentFolder !== current.currentFolder || current.processingState !== 'completed') return;
        setGroups(result.groups, result.totalImages);
      } catch (err) {
        console.error('重分组失败:', err);
      }
    },
    [setGroups],
  );

  return {
    processingState,
    startProcessing,
    cancelProcessing,
    regroupWith,
  };
}
