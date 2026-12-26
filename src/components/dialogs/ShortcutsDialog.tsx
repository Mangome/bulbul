import { useFocusScope } from '../../hooks/useFocusScope';
// ============================================================
// 键盘快捷键速查表 (ShortcutsDialog)
//
// 「?」键或「更多操作 → 快捷键」触发的小型模态表。
// ============================================================

import { useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { DURATION, EASE, prefersReducedMotion } from '../../utils/motionTokens';
import cls from './ShortcutsDialog.module.css';

export interface ShortcutsDialogProps {
  open: boolean;
  mode?: string;
  onClose: () => void;
}

const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: 'A D / W S', action: '上一组 / 下一组' },
  { keys: '方向键', action: '移动当前帧 / 切换右图' },
  { keys: '空格', action: '切换当前帧入选' },
  { keys: 'C', action: '切换双图对比' },
  { keys: 'F', action: '单张查看 / 返回' },
  { keys: 'Z / 捏合', action: '指向细节放大' },
  { keys: 'E', action: '对齐鸟眼（已定位时）' },
  { keys: 'I', action: '照片信息' },
  { keys: 'Ctrl+A', action: '全选本组' },
  { keys: 'Ctrl+Z', action: '撤销选片' },
  { keys: 'Esc', action: '还原取景 / 返回' },
  { keys: '右键', action: '图片菜单' },
  { keys: 'Ctrl+O', action: '打开文件夹' },
  { keys: 'Ctrl+E', action: '导出选中图片' },
  { keys: '?', action: '打开本表' },
];

export function ShortcutsDialog({ open, onClose, mode }: ShortcutsDialogProps) {
  const reduced = prefersReducedMotion();
  const scope = useFocusScope<HTMLDivElement>(open);
  const current =
    mode === 'compare'
      ? [
          ['空格', '切换右图入选'],
          ['方向键', '换右图'],
          ['C', '退出对比'],
        ]
      : mode === 'review'
        ? [
            ['空格', '取消入选 / 恢复'],
            ['Enter', '定位原组'],
            ['F', '检查单张'],
          ]
        : mode === 'single'
          ? [
              ['方向键', '逐张查看'],
              ['F', '返回来源'],
              ['C', '固定对比'],
            ]
          : [
              ['空格', '切换入选'],
              ['Enter', '单张查看'],
              ['C', '设为参照'],
            ];
  const rows = current
    .map(([keys, action]) => ({ keys, action }))
    .concat(
      SHORTCUTS.filter(
        (s) =>
          !current.some(([key]) => key === s.keys) &&
          !(mode === 'review' && s.keys === 'E') &&
          !((mode === 'compare' || mode === 'review') && ['A D / W S', 'Ctrl+A'].includes(s.keys)),
      ),
    );
  // ESC 关闭
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className={cls.overlay}
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : DURATION.normal, ease: EASE.standard }}
        >
          <div className={cls.backdrop} onClick={onClose} />
          <motion.div
            className={cls.dialog}
            initial={reduced ? false : { opacity: 0, scale: 0.96, y: 4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : DURATION.normal, ease: EASE.outQuint }}
            role="dialog"
            aria-modal="true"
            ref={scope}
            aria-label="键盘快捷键"
          >
            <div className={cls.title}>
              键盘快捷键{' '}
              <button onClick={onClose} aria-label="关闭快捷键">
                ×
              </button>
            </div>
            <div className={cls.list}>
              {rows.map((s) => (
                <div key={s.keys} className={cls.row}>
                  <kbd className={cls.kbd}>
                    {/Mac/.test(navigator.platform) ? s.keys.replace('Ctrl+', '⌘') : s.keys}
                  </kbd>
                  <span className={cls.action}>{s.action}</span>
                </div>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
