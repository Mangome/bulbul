import { useFocusScope } from '../../hooks/useFocusScope';
import { useToastStore } from '../../stores/useToastStore';
import { useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useSelectionStore } from '../../stores/useSelectionStore';
import styles from './ContextMenu.module.css';

interface ContextMenuProps {
  x: number;
  y: number;
  hash: string;
  onClose: () => void;
  onPick?: (hash: string) => void;
}

export function ContextMenu({ x, y, hash, onClose, onPick }: ContextMenuProps) {
  const menuRef = useFocusScope<HTMLDivElement>(true);

  // 点击外部关闭
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const timer = setTimeout(() => {
      window.addEventListener('mousedown', handleClick);
    }, 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousedown', handleClick);
    };
  }, [onClose]);

  // ESC 关闭
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleViewOriginal = async () => {
    onClose();
    try {
      await invoke('open_original', { hash });
    } catch (e) {
      useToastStore.getState().addToast({type:'error',message:'打开原片失败 · '+String(e)});
    }
  };

  const handleReveal = async () => {
    onClose();
    try {
      await invoke('reveal_original', { hash });
    } catch (e) {
      useToastStore.getState().addToast({type:'error',message:'无法定位原片 · '+String(e)});
    }
  };

  const handleToggleSelect = () => {
    onClose();
    (onPick ?? useSelectionStore.getState().toggleSelection)(hash);
  };

  const isSelected = useSelectionStore((s) => s.selectedHashes.has(hash));

  // 调整位置确保不超出视口
  const adjustedX = Math.min(x, window.innerWidth - 180);
  const adjustedY = Math.min(y, window.innerHeight - 130);

  return (
    <div
      ref={menuRef} role="group" aria-label="照片操作"
      className={styles.contextMenu}
      style={{ left: adjustedX, top: adjustedY }}
    >
      <button
        className={styles.contextMenuItem}
        onClick={handleToggleSelect}
      >
        {isSelected ? '取消选中' : '选中'}
      </button>
      <button
        className={styles.contextMenuItem}
        onClick={handleViewOriginal}
      >
        查看原图
      </button>
      <button
        className={styles.contextMenuItem}
        onClick={handleReveal}
      >
        在文件管理器中显示
      </button>
    </div>
  );
}
