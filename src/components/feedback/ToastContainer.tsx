import { AnimatePresence, motion } from 'motion/react';
import { useToastStore } from '../../stores/useToastStore';
import { DURATION, EASE, prefersReducedMotion } from '../../utils/motionTokens';
import { Toast } from './Toast';

const containerStyle: React.CSSProperties = {
  position: 'fixed',
  bottom: 82,
  right: 16,
  maxWidth: 'calc(100vw - 32px)',
  zIndex: 9999,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  pointerEvents: 'none',
};

export function ToastContainer() {
  const reduced = prefersReducedMotion();
  const toasts = useToastStore((s) => s.toasts);

  return (
    <div style={containerStyle} aria-live="polite" aria-relevant="additions removals">
      <AnimatePresence mode="popLayout">
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={reduced ? false : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{
              opacity: 0,
              transition: { duration: reduced ? 0 : DURATION.fast, ease: EASE.standard },
            }}
            transition={{ duration: reduced ? 0 : DURATION.normal, ease: EASE.outQuint }}
          >
            <Toast toast={toast} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
