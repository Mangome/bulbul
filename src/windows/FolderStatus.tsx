import type { ProcessingProgress, ProcessingState } from '../types';
import { formatDuration } from '../utils/format';
import cls from './MainPage.module.css';

const stages: Partial<Record<ProcessingState, string>> = {
  scanning: '正在扫描文件夹…',
  processing: '正在生成预览',
  analyzing: '正在比对相似照片',
  grouping: '正在整理连拍分组…',
  cancelling: '正在取消…',
};

interface Props {
  folder: string | null;
  state: ProcessingState;
  progress: ProcessingProgress | null;
  preparing: boolean;
  onOpen: (folder?: string) => void;
  onCancel: () => void;
}

export function FolderStatus({ folder, state, progress, preparing, onOpen, onCancel }: Props) {
  const name = folder?.split(/[\\/]/).filter(Boolean).pop() || folder;
  const stage = preparing ? '正在准备照片…' : stages[state];
  if (stage) {
    const detail = progress?.state === state && progress.total > 1 ? progress : null;
    return (
      <section className={cls.placeholder}>
        <div className={cls.progress}>
          <h2 title={folder ?? ''}>{name}</h2>
          <div className={cls.row}>
            <span role="status">{stage}</span>
            {detail && (
              <span>
                {detail.current} / {detail.total} 张
              </span>
            )}
          </div>
          {detail && (
            <>
              <progress aria-label={stage} max={detail.total} value={detail.current} />
              <div className={cls.row}>
                <span title={detail.currentFile ?? ''}>{detail.currentFile}</span>
                <span>
                  {detail.elapsedMs != null && '已用 ' + formatDuration(detail.elapsedMs)}
                  {detail.elapsedMs != null &&
                    detail.elapsedMs > 1000 &&
                    !!detail.estimatedRemainingMs &&
                    ' · 还需约 ' + formatDuration(detail.estimatedRemainingMs)}
                </span>
              </div>
            </>
          )}
          {!preparing && state !== 'cancelling' && (
            <button onClick={onCancel}>
              取消 <kbd>Esc</kbd>
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className={cls.placeholder}>
      {state === 'idle' && <h2>拖入照片文件夹</h2>}
      {state !== 'idle' && (
        <div className={cls.issue} role="status">
          <h2 title={folder ?? ''}>{name}</h2>
          <p>
            {state === 'error'
              ? '无法读取照片，请检查文件夹位置、磁盘连接或访问权限。'
              : state === 'cancelled'
                ? '已取消处理'
                : '当前目录没有可用照片，请直接打开照片所在的子目录。'}
          </p>
        </div>
      )}
      <div className={cls.actions}>
        {folder && <button onClick={() => onOpen(folder)}>重试</button>}
        <button onClick={() => onOpen()}>
          {folder ? '打开其他文件夹' : '打开文件夹'}{' '}
          <kbd>{/Mac/.test(navigator.platform) ? '⌘ O' : 'Ctrl+O'}</kbd>
        </button>
      </div>
      {!folder && <p>仅读取当前目录，原片留在原处</p>}
    </section>
  );
}
