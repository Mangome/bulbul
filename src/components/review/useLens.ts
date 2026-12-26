import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { ImageMetadata } from '../../types';
import { clamp, crop, eyeLens, fit, inspect, position, subject, zoomAt } from './geometry';
import type { Lens, Point } from './geometry';

interface Gesture extends Event {
  scale: number;
  clientX: number;
  clientY: number;
}
interface Drag {
  id: number;
  node: HTMLElement;
  hash: string;
  pointer: Point;
  start: Point;
  width: number;
  height: number;
  finder: boolean;
  moved: boolean;
}

function relative(node: HTMLElement, x: number, y: number) {
  const rect = node.getBoundingClientRect();
  if (!Number.isFinite(x) || !Number.isFinite(y) || !rect.width || !rect.height)
    return { x: 0.5, y: 0.5 };
  return { x: (x - rect.x) / rect.width, y: (y - rect.y) / rect.height };
}

export function useLens(
  root: RefObject<HTMLElement>,
  hashes: string[],
  metadata: Map<string, ImageMetadata>,
  eyes: ReadonlyMap<string, Point>,
  disabled: boolean,
) {
  const [lens, setLens] = useState(fit);
  const [transition, setTransition] = useState(false);
  const [aiming, setAiming] = useState(false);
  const pointer = useRef<{ hash: string; point: Point }>();
  const saved = useRef<Lens>();
  const live = useRef(lens);
  const drag = useRef<Drag>();
  const suppress = useRef(false);
  const settings = useRef({ hashes, metadata, disabled });
  settings.current = { hashes, metadata, disabled };

  function seed(list = settings.current.hashes) {
    const anchors = new Map(
      list.map((hash) => [hash, subject(settings.current.metadata.get(hash))]),
    );
    return { ...fit, anchors };
  }

  function update(next: Lens, animate = false) {
    live.current = next;
    setTransition(animate);
    setLens(next);
  }

  function aim(hash: string, local: Point) {
    const current = live.current;
    const point = crop(current, hash);
    const target = {
      x: point.x + (local.x - 0.5) / current.scale,
      y: point.y + (local.y - 0.5) / current.scale,
    };
    if (current.independent?.hash === hash) {
      setAiming(false);
      return update(position(current, hash, target), true);
    }
    const lens = inspect(settings.current.hashes, settings.current.metadata, hash, target);
    saved.current = lens;
    setAiming(false);
    update(lens, true);
  }

  function toggle(hash: string, usePointer = false) {
    setAiming(false);
    if (live.current.scale > 1) {
      saved.current = { ...live.current, independent: undefined };
      return update(fit, true);
    }
    if (usePointer && pointer.current) return aim(pointer.current.hash, pointer.current.point);
    const previous = saved.current;
    const lens =
      (previous && hashes.every((h) => previous.anchors.has(h)) ? previous : undefined) ??
      (eyes.has(hash) ? eyeLens(hashes, metadata, eyes) : inspect(hashes, metadata, hash));
    if (lens.scale <= 1.005) return setAiming(true);
    update(lens, true);
  }

  function reset() {
    setAiming(false);
    pointer.current = undefined;
    saved.current = undefined;
    update(fit);
  }

  function changeGroup(list: string[]) {
    const wasZoomed = live.current.scale > 1;
    reset();
    if (wasZoomed) update(inspect(list, settings.current.metadata, list[0]));
  }

  useEffect(() => {
    const outer = root.current!;
    const viewport = outer.querySelector<HTMLElement>('[data-viewport]')!;
    let gesture: { hash: string; start: number; at: Point } | undefined;
    let pinch: { hash: string; start: number; distance: number; at: Point } | undefined;
    let last: HTMLElement | null = null;
    let ignoreWheelUntil = 0;
    const photo = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLElement>('[data-photo]') : null;
    function handleZoom(hash: string, at: Point, scale: number) {
      if (live.current === fit && scale <= 1.005) return;
      update(zoomAt(live.current === fit ? seed() : live.current, hash, at, scale));
    }
    function wheel(e: WheelEvent) {
      const el = photo(e.target);
      if (!el || settings.current.disabled || drag.current) return;
      const hash = el.dataset.photo!;
      const current = live.current;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.clientHeight : 1;
      if (gesture || performance.now() < ignoreWheelUntil) {
        e.preventDefault();
        return;
      }
      if (e.ctrlKey) {
        e.preventDefault();
        handleZoom(
          hash,
          relative(el, e.clientX, e.clientY),
          current.scale * Math.exp(-clamp(e.deltaY * unit, -110, 110) * 0.012),
        );
      } else if (current.scale > 1 && viewport.scrollHeight <= viewport.clientHeight + 2) {
        e.preventDefault();
        const p = crop(current, hash);
        update(
          position(current, hash, {
            x: p.x + (e.deltaX * unit) / el.clientWidth / current.scale,
            y: p.y + (e.deltaY * unit) / el.clientHeight / current.scale,
          }),
        );
      }
    }
    // Mobile Chromium dispatches TouchEvents instead of trackpad wheel/gesture events.
    function touch(e: TouchEvent) {
      if (e.touches.length < 2 || settings.current.disabled || e.type === 'touchcancel') {
        pinch = undefined;
        return;
      }
      const [a, b] = [e.touches[0], e.touches[1]];
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (!pinch) {
        const node = photo(a.target);
        if (!node || node !== photo(b.target) || distance < 2 || gesture) return;
        pinch = {
          hash: node.dataset.photo!,
          start: live.current.scale,
          distance,
          at: relative(node, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2),
        };
        if (drag.current) delete drag.current.node.dataset.dragging;
        drag.current = undefined;
        suppress.current = true;
        setAiming(false);
      }
      if (e.cancelable) e.preventDefault();
      if (e.type === 'touchmove')
        handleZoom(pinch.hash, pinch.at, (pinch.start * distance) / pinch.distance);
    }
    function safari(event: Event) {
      if (pinch) return;
      const e = event as Gesture;
      if (e.type === 'gesturestart') {
        const el = photo(e.target) ?? (last?.isConnected ? last : null);
        if (!el || settings.current.disabled || drag.current) return;
        gesture = {
          hash: el.dataset.photo!,
          start: live.current.scale,
          at: relative(el, e.clientX, e.clientY),
        };
      }
      if (!gesture) return;
      e.preventDefault();
      if (e.type === 'gestureend') {
        gesture = undefined;
        ignoreWheelUntil = performance.now() + 90;
      } else if (
        e.type === 'gesturechange' &&
        Number.isFinite(e.scale) &&
        !settings.current.disabled
      ) {
        handleZoom(gesture.hash, gesture.at, gesture.start * e.scale);
      }
    }
    function down(e: PointerEvent) {
      if (e.button !== 0 || !e.isPrimary) return;
      suppress.current = false;
      const node =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>('[data-finder], [data-photo]')
          : null;
      if (!node || settings.current.disabled) return;
      const finder = node.hasAttribute('data-finder');
      const hash = (node.dataset.finder ?? node.dataset.photo)!;
      const handle = e.target instanceof Element && e.target.matches('i');
      const start =
        finder && !handle ? relative(node, e.clientX, e.clientY) : crop(live.current, hash);
      drag.current = {
        id: e.pointerId,
        node,
        hash,
        pointer: { x: e.clientX, y: e.clientY },
        start,
        width: node.clientWidth,
        height: node.clientHeight,
        finder,
        moved: false,
      };
      node.setPointerCapture(e.pointerId);
    }
    function move(e: PointerEvent) {
      last = photo(e.target);
      pointer.current =
        last && e.pointerType !== 'touch'
          ? {
              hash: last.dataset.photo!,
              point: relative(last, e.clientX, e.clientY),
            }
          : undefined;
      const state = drag.current;
      if (!state || e.pointerId !== state.id) return;
      const dx = e.clientX - state.pointer.x;
      const dy = e.clientY - state.pointer.y;
      if (!state.moved && Math.hypot(dx, dy) < (state.finder ? 2.5 : 5)) return;
      state.moved = suppress.current = true;
      if (live.current.scale === 1) return;
      state.node.dataset.dragging = 'true';
      const factor = state.finder ? 1 : -1 / live.current.scale;
      update(
        position(live.current, state.hash, {
          x: state.start.x + (dx * factor) / state.width,
          y: state.start.y + (dy * factor) / state.height,
        }),
      );
    }
    function finish(event: Event) {
      if (event.type === 'blur') {
        gesture = undefined;
        pinch = undefined;
        last = null;
      }
      const state = drag.current;
      if (!state || ('pointerId' in event && event.pointerId !== state.id)) return;
      drag.current = undefined;
      delete state.node.dataset.dragging;
      if (state.moved || event.type !== 'pointerup') {
        suppress.current = true;
        state.node.blur();
      }
    }
    function click(e: MouseEvent) {
      if (suppress.current && e.detail) {
        e.stopPropagation();
        e.preventDefault();
        suppress.current = false;
      }
    }
    const controller = new AbortController();
    const signal = controller.signal;
    const options = { signal, passive: false };
    viewport.addEventListener('wheel', wheel, options);
    for (const name of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const)
      viewport.addEventListener(name, touch, options);
    for (const name of ['gesturestart', 'gesturechange', 'gestureend'])
      document.addEventListener(name, safari, options);
    outer.addEventListener('pointerdown', down, options);
    outer.addEventListener('pointermove', move, options);
    outer.addEventListener(
      'pointerleave',
      () => {
        pointer.current = undefined;
      },
      options,
    );
    viewport.addEventListener(
      'scroll',
      () => {
        pointer.current = undefined;
      },
      options,
    );
    outer.addEventListener('click', click, { capture: true, signal });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'])
      window.addEventListener(name, finish, options);
    return () => controller.abort();
  }, [root]);

  return {
    lens,
    transition,
    toggle,
    alignEyes: () => {
      if (!eyes.size) return;
      setAiming(false);
      saved.current = eyeLens(hashes, metadata, eyes);
      update(saved.current, true);
    },
    // When stepping, only the incoming frame may adopt a newly available point.
    enterFrame: (hash: string) => {
      const current = live.current;
      const eye = current.eyeAligned && eyes.get(hash);
      if (!eye && !current.independent) return;
      const anchors = eye ? new Map(current.anchors).set(hash, eye) : current.anchors;
      update({ ...current, anchors, independent: undefined });
    },
    changeGroup,
    reset,
    aiming,
    setAiming,
    aim,
    aimFull: (hash: string, at: Point) => {
      saved.current = inspect(settings.current.hashes, settings.current.metadata, hash, at);
      setAiming(false);
      update(saved.current, true);
    },
    forgetPointer: () => {
      pointer.current = undefined;
    },
    unlink: (hash?: string) =>
      update({
        ...live.current,
        independent: hash
          ? {
              hash,
              point: live.current.anchors.get(hash) ?? { x: 0.5, y: 0.5 },
            }
          : undefined,
      }),
    locate: (hash: string, target: Point) => update(position(live.current, hash, target), true),
    dragging: () => !!drag.current,
  };
}

export { relative };
