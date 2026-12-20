import { useMemo } from 'react';
import type { MouseEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { ImageLoader } from '../../hooks/useImageLoader';
import { DURATION, EASE } from '../../utils/motionTokens';
import type { ImageMetadata } from '../../types';
import { visibleRows } from '../../utils/viewport';
import { crop } from './geometry';
import { relative } from './useLens';
import { Preview, Histogram } from './Preview';
import { Icon } from './Icon';
import type { Review } from './useReview';
import s from './Review.module.css';

interface Props {
  view: Review;
  loader: ImageLoader;
  metadata: Map<string, ImageMetadata>;
  context: (e: MouseEvent, hash: string) => void;
}

function photoInfo(meta?: ImageMetadata) {
  if (!meta) return '';
  return [
    meta.focusScore != null
      ? '合焦 ' + Math.round(meta.focusScore)
      : meta.focusScoreMethod === 'Undetected'
        ? '未检出'
        : '',
    meta.focalLength && meta.focalLength + 'mm',
    meta.fNumber && 'ƒ/' + meta.fNumber,
    meta.exposureTime,
    meta.isoSpeed && 'ISO ' + meta.isoSpeed,
  ]
    .filter(Boolean)
    .join('  ·  ');
}

export function PhotoGrid({ view: v, loader, metadata, context }: Props) {
  const { lens, transition, toggle } = v.zoom;
  const review = v.mode === 'review';
  const reduced = useReducedMotion();
  const best = useMemo(() => {
    let top = -1,
      winner = '';
    for (const hash of v.hashes) {
      const score = metadata.get(hash)?.focusScore;
      if (score != null && score > top) {
        top = score;
        winner = hash;
      }
    }
    return winner;
  }, [v.hashes, metadata]);
  const height = v.viewport.current?.clientHeight || window.innerHeight;
  const visible = visibleRows(v.layout.tiles, v.scroll - 50, v.scroll + height + 50);
  const zoomed = lens.scale > 1;
  return (
    <div
      ref={v.viewport}
      data-viewport=""
      role="region"
      aria-label="照片"
      className={[s.viewport, zoomed ? s.zoom : '', v.options.showImageInfo ? s.details : ''].join(' ')}
      onScroll={(e) => v.setScroll(e.currentTarget.scrollTop)}
    >
      {!v.layout.tiles.length ? (
        <div className={s.empty}>
          还没有入选照片
          <button className={s.primary} onClick={() => v.switchMode('grid')}>
            返回连拍
          </button>
        </div>
      ) : (
        <div className={s.grid} style={{ height: v.layout.height }}>
          {visible.map(({ hash, x, y, width, height }) => {
            const { name, groupIndex } = v.photos.get(hash)!;
            const selected = v.selection.selectedHashes.has(hash);
            const meta = metadata.get(hash);
            const fixed = v.compare && hash === v.active;
            const info = review ? '第 ' + (groupIndex + 1) + ' 组' : photoInfo(meta);
            const p = crop(lens, hash);
            const z = lens.scale;
            const transform =
              'translate(' +
              (0.5 - p.x * z) * 100 +
              '%, ' +
              (0.5 - p.y * z) * 100 +
              '%) scale(' +
              z +
              ')';
            const label = (review ? '定位' : v.compare ? '同步缩放' : '切换入选') + ' ' + name;
            return (
              <motion.div
                key={hash}
                layout={reduced ? false : true}
                initial={reduced ? false : { opacity: 0.55 }}
                animate={{ opacity: 1 }}
                transition={{ duration: reduced ? 0 : DURATION.normal, ease: EASE.outQuint }}
                style={{ left: x, top: y, width, height }}
                className={[
                  s.frame,
                  selected ? s.chosen : '',
                  !v.compare && hash === v.focus ? s.current : '',
                ].join(' ')}
                data-side={v.compare ? (fixed ? 'left' : 'right') : undefined}
                onContextMenu={(e) => context(e, hash)}
              >
                <button
                  aria-label={label}
                  aria-pressed={!review && !v.compare ? selected : undefined}
                  className={s.pic}
                  data-photo={hash}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(':focus-visible')) v.focusFrame(hash);
                  }}
                  onClick={(e) => {
                    if (e.detail) e.currentTarget.blur();
                    if (review) v.switchMode('grid', hash);
                    else if (v.compare)
                      toggle(
                        hash,
                        e.detail ? relative(e.currentTarget, e.clientX, e.clientY) : undefined,
                      );
                    else v.pick(hash);
                  }}
                >
                  <span
                    className={s.image}
                    style={{
                      transform,
                      transition: transition ? 'transform var(--transition-enter)' : 'none',
                    }}
                  >
                    <Preview
                      loader={loader}
                      hash={hash}
                      orientation={meta?.orientation}
                      quality={
                          (zoomed && v.compare) || v.mode === 'single'
                          ? 'original'
                          : zoomed || width * window.devicePixelRatio > 600
                            ? 'medium'
                            : 'thumbnail'
                      }
                      overlay={v.options.showDetectionOverlay ? meta : undefined}
                    />
                  </span>
                </button>
                {v.compare && (
                  <button
                    className={s.pin}
                    aria-label={fixed ? '交换参照图' : '固定右图'}
                    title={fixed ? '交换参照图' : '固定右图'}
                    aria-pressed={fixed}
                    onClick={v.swap}
                  >
                    <Icon name="pin" />
                  </button>
                )}
                {v.mode === 'grid' && v.hashes.length > 1 && hash === best && (
                  <span className={s.best} title="组内合焦最高">
                    <Icon name="target" />
                  </span>
                )}
                <button
                  className={s.check}
                  tabIndex={v.compare || review ? 0 : -1}
                  aria-label={(selected ? '取消入选 ' : '入选 ') + name}
                  aria-pressed={selected}
                  onClick={() => v.pick(hash)}
                >
                  <Icon name="check" />
                </button>
                <div className={s.meta}>
                  {name}
                  {info && <span>{info}</span>}
                </div>
                {v.options.showHistogram && meta && <Histogram meta={meta} />}
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
}
