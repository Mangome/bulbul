import { Icon } from './Icon';
import type { Review } from './useReview';
import s from './Review.module.css';

export function EyeButton({ view }: { view: Review }) {
  const label = {
    ready: '对齐鸟眼',
    searching: '识别中',
    missing: '未识别',
    unavailable: '模型不可用',
  }[view.eyeState];
  return (
    <button
      className={s.eyeButton}
      aria-label="对齐鸟眼"
      aria-description={view.eyeTitle}
      data-eye-state={view.eyeState}
      aria-disabled={!view.eyeCount}
      title={view.eyeTitle}
      onClick={view.eyeCount ? view.zoom.alignEyes : undefined}
    >
      <Icon name="eye" />
      <span>{label}</span>
    </button>
  );
}
