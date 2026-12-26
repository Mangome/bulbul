import { useState, useEffect } from 'react';
import type { ExportProgress } from '../../services/exportService';
import { formatDuration } from '../../utils/format';

import cls from './ExportProgressDialog.module.css';

interface ExportProgressDialogProps {
  progress: ExportProgress | null;
}

export function ExportProgressDialog({ progress }: ExportProgressDialogProps) {
  const busy = !!progress;
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!busy) {
      setVisible(false);
      return;
    }
    const timer = setTimeout(() => setVisible(true), 220);
    return () => clearTimeout(timer);
  }, [busy]);
  if (!progress || !visible) return null;
  return (
    <section role="status" aria-label="正在复制原片" className={cls.dialog}>
      <div>
        复制原片{' '}
        <strong>
          {progress.current} / {progress.total}
        </strong>
      </div>
      <progress value={progress.current} max={progress.total} />
      <div>
        <span>{progress.currentFile}</span>
        {formatDuration(progress.elapsedMs)}
      </div>
    </section>
  );
}
