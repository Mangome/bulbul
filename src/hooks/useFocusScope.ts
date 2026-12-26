import { useLayoutEffect, useRef } from 'react';

// Scope Tab to transient surfaces and restore keyboard focus after they close.
export function useFocusScope<T extends HTMLElement>(open: boolean) {
  const root = useRef<T>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (!open || !node) return;
    const source = document.activeElement;
    const selector =
      'button:enabled:not([tabindex="-1"]),input:enabled,select:enabled,a[href],[tabindex="0"]';
    function items() {
      return Array.from(node!.querySelectorAll<HTMLElement>(selector)).filter(
        (el) => el.getClientRects().length,
      );
    }
    const first = items()[0] ?? node;
    first.focus({ preventScroll: true });
    function trap(e: KeyboardEvent) {
      if (e.key !== 'Tab') return;
      const list = items();
      const index = list.indexOf(document.activeElement as HTMLElement);
      if (index < 0 || (e.shiftKey ? index === 0 : index === list.length - 1)) {
        e.preventDefault();
        (list[e.shiftKey ? list.length - 1 : 0] ?? node)?.focus();
      }
    }
    document.addEventListener('keydown', trap);
    return () => {
      document.removeEventListener('keydown', trap);
      if (!(source instanceof HTMLElement) || !source.isConnected) return;
      if (!source.closest('[inert]')) source.focus({ preventScroll: true });
      else
        requestAnimationFrame(() => {
          if (
            source.isConnected &&
            (document.activeElement === document.body || node.contains(document.activeElement))
          )
            source.focus({ preventScroll: true });
        });
    };
  }, [open]);
  return root;
}
