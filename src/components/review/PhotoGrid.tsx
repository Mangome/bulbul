import { useMemo, useState, useLayoutEffect, useEffect } from 'react';
import type { MouseEvent } from 'react';
import { useReducedMotion } from 'motion/react';
import type { ImageLoader } from '../../hooks/useImageLoader';
import { DURATION, EASE } from '../../utils/motionTokens';
import type { ImageMetadata } from '../../types';
import { visibleRows } from '../../utils/viewport';
import {
  bestFocus,
  crop,
  eyeFrameSize,
  GRID_GAP,
  PAIR_CAPTION,
  REVIEW_CAPTION,
  type Tile,
} from './geometry';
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

function score(meta?: ImageMetadata) {
  if (!meta) return '暂无评分';
  if (meta.focusScore != null) return '合焦 ' + Math.round(meta.focusScore);
  if (meta.focusScoreMethod === 'Undetected') return '未检出';
  return meta.focusScoreMethod ? '暂无评分' : '评分中';
}

function ComparisonScores({ view: v, metadata }: Pick<Props, 'view' | 'metadata'>) {
  // 只要组内有眼周分，就在切换候选时保留这一行。
  const hasEyeScore = useMemo(() => {
    for (const point of v.eyes.values()) if (point.focusScore != null) return true;
    return false;
  }, [v.eyes]);
  if (!v.pairHeader) return null;
  const focus = (hash: string) => {
    const meta = metadata.get(hash);
    if (meta?.focusScore != null) return Math.round(meta.focusScore);
    return <span>{hash ? score(meta) : '–'}</span>;
  };
  const eye = (hash: string) => v.eyes.get(hash)?.focusScore ?? <span>–</span>;
  return (
    <div className={s.scores} style={{ top: v.pairHeader.top, height: PAIR_CAPTION }}>
      <table aria-label="左侧固定参照与右侧候选评分">
        <tbody>
          <tr>
            <td>{focus(v.active)}</td>
            <th scope="row">合焦</th>
            <td>{focus(v.focus)}</td>
          </tr>
          {hasEyeScore && (
            <tr title="眼周局部清晰度，仅供相似照片间比较">
              <td>{eye(v.active)}</td>
              <th scope="row">眼周</th>
              <td>{eye(v.focus)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Frame({
  view: v,
  loader,
  metadata,
  context,
  tile,
  best,
}: Props & { tile: Tile; best: string }) {
  const { hash, x, y, width, height } = tile;
  const { lens, transition, aiming, aim } = v.zoom;
  const [status, setStatus] = useState('预览中');
  const [attempt, retry] = useState(0);
  const review = v.mode === 'review',
    single = v.mode === 'single';
  const { name, groupIndex } = v.photos.get(hash)!;
  const selected = v.selection.selectedHashes.has(hash);
  const meta = metadata.get(hash);
  const fixed = v.compare && hash === v.active;
  const p = crop(lens, hash);
  const z = lens.scale;
  const eye = v.eyes.get(hash);
  const eyeScore = eye?.focusScore != null ? '眼周 ' + eye.focusScore : '';
  const showEye = v.mode === 'grid' && lens.eyeAligned && !!eyeScore;
  const topScore =
    v.hashes.length > 1 && (lens.eyeAligned ? showEye && hash === v.bestEye : hash === best);
  const topTitle = showEye ? '组内眼周评分最高' : '组内合焦最高';
  const transform =
    'translate(' + (0.5 - p.x * z) * 100 + '%, ' + (0.5 - p.y * z) * 100 + '%) scale(' + z + ')';
  const quality =
    (z > 1 && v.compare) || single
      ? 'original'
      : v.compare || z > 1 || width * window.devicePixelRatio > 600
        ? 'medium'
        : 'thumbnail';
  const failed = status === '仅中图' || status === '仅缩略图' || status === '预览失败';
  const source =
    status === '高清预览' && !/\.(jpe?g|png|webp|tiff?|bmp|heic|avif)$/i.test(name)
      ? '内嵌预览'
      : status;
  const ordinal = String(v.hashes.indexOf(hash) + 1).padStart(2, '0');
  const label = (aiming ? '定位放大 ' : selected ? '取消入选 ' : '入选 ') + name;
  const info = [
    eyeScore,
    score(meta),
    meta?.focalLength && meta.focalLength + 'mm',
    meta?.fNumber && 'ƒ/' + meta.fNumber,
    meta?.exposureTime,
    meta?.isoSpeed && 'ISO ' + meta.isoSpeed,
  ]
    .filter(Boolean)
    .join(' · ');
  const removed = review && !selected;
  const click = (e: MouseEvent<HTMLButtonElement>) => {
    if (aiming) aim(hash, relative(e.currentTarget, e.clientX, e.clientY));
    else v.pick(hash);
  };
  return (
    <div
      style={{ left: x, top: y, width, height }}
      data-frame={hash}
      className={[s.frame, selected ? s.chosen : '', hash === v.focus ? s.current : ''].join(' ')}
      data-side={v.compare ? (fixed ? 'left' : 'right') : undefined}
      onContextMenu={(e) => context(e, hash)}
    >
      {removed ? (
        <div className={s.removed}>
          <span>已取消</span>
          <button onClick={() => v.pick(hash)}>撤销</button>
        </div>
      ) : (
        <>
          {v.captions && (
            <div
              className={s.caption}
              title={name + ' · ' + info}
              style={v.split ? { top: 2 * height + GRID_GAP } : undefined}
              data-current={hash === v.focus}
            >
              <strong>{ordinal}</strong>
              <span className={s.filename}>{name}</span>
              <span className={s.rating} data-best-eye={showEye ? hash === v.bestEye : undefined}>
                {topScore && (
                  <i role="img" title={topTitle} aria-label={topTitle}>
                    <Icon name="target" />
                  </i>
                )}
                {showEye ? eyeScore : score(meta)}
              </span>
              {selected && (
                <i className={s.kept} aria-hidden="true">
                  <Icon name="check" />
                </i>
              )}
            </div>
          )}
          {v.pairHeader ? (
            <div
              className={s.pairLabel}
              style={{
                top: v.pairHeader.top - y,
                left: (width - v.pairHeader.slot) / 2,
                width: v.pairHeader.slot,
                height: PAIR_CAPTION,
              }}
            >
              {fixed && <Icon name="pin" />}
              <strong>
                {fixed ? '固定参照' : '候选'} {ordinal}
              </strong>
              <span className={s.filename} title={name}>
                {name}
              </span>
              {!failed && <span>{source}</span>}
            </div>
          ) : (
            v.compare && (
              <div className={s.role}>
                <strong>
                  {fixed ? (
                    <>
                      <Icon name="pin" />
                      固定参照
                    </>
                  ) : (
                    '候选'
                  )}{' '}
                  {ordinal}
                  {!fixed && ' / ' + v.hashes.length}
                </strong>
                <span title={name}>{name}</span>
                {eyeScore && <span title="眼周局部清晰度，仅供相似照片间比较">{eyeScore}</span>}
                <span>{score(meta)}</span>
                {!failed && <span>{source}</span>}
              </div>
            )
          )}
          {v.split && (
            <button
              className={s.overviewPic}
              data-photo={hash}
              aria-pressed={selected}
              aria-label={'完整构图 ' + name}
              onClick={(e) =>
                aiming
                  ? v.zoom.aimFull(hash, relative(e.currentTarget, e.clientX, e.clientY))
                  : v.pick(hash)
              }
            >
              <Preview
                loader={loader}
                hash={hash}
                orientation={meta?.orientation}
                quality="thumbnail"
              />
              {eye && (
                <b
                  className={s.eyeMark}
                  aria-hidden
                  style={{
                    width: eyeFrameSize(eye.diameterRatio, width, height),
                    left: eye.x * 100 + '%',
                    top: eye.y * 100 + '%',
                  }}
                />
              )}
              <i
                style={{
                  width: 100 / z + '%',
                  height: 100 / z + '%',
                  left: (p.x - 0.5 / z) * 100 + '%',
                  top: (p.y - 0.5 / z) * 100 + '%',
                }}
              />
            </button>
          )}
          <button
            aria-label={label}
            aria-pressed={selected}
            className={s.pic}
            data-photo={hash}
            style={v.split ? { top: height + GRID_GAP } : undefined}
            onFocus={(e) => {
              if (e.currentTarget.matches(':focus-visible')) v.focusFrame(hash);
            }}
            onClick={click}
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
                quality={quality}
                attempt={attempt}
                onStatus={setStatus}
                overlay={v.options.showDetectionOverlay ? meta : undefined}
              />
            </span>
            {eye && (
              <b
                className={s.eyeMark}
                aria-hidden
                style={{
                  width: eyeFrameSize(eye.diameterRatio, width, height, z),
                  left: (0.5 + (eye.x - p.x) * z) * 100 + '%',
                  top: (0.5 + (eye.y - p.y) * z) * 100 + '%',
                }}
              />
            )}
            {showEye && !v.captions && (
              <span className={s.eyeScore} data-best-eye={v.bestEye === hash}>
                {eyeScore}
                {v.bestEye === hash && ' · 最高'}
              </span>
            )}
          </button>
          {v.mode === 'grid' && v.canCompare && (
            <button
              className={s.pin}
              title="设为参照 (C)"
              aria-label={'设为参照 ' + name}
              onClick={() => v.switchMode('compare', hash)}
            >
              <Icon name="pin" />
            </button>
          )}
          {!v.captions && v.mode === 'grid' && v.hashes.length > 1 && hash === best && (
            <span className={s.best} title="组内合焦最高" role="img" aria-label="组内合焦最高">
              <Icon name="target" />
            </span>
          )}
          {!single && !v.captions && (
            <span aria-hidden="true" className={s.check}>
              <Icon name="check" />
            </span>
          )}
          {review ? (
            <div className={s.origin}>
              <button aria-label={'定位原组 ' + name} onClick={() => v.locate(hash)}>
                第 {groupIndex + 1} 组
              </button>
              <span title={name}>{name}</span>
            </div>
          ) : !v.captions || v.options.showImageInfo ? (
            <div className={s.meta}>
              <span>{name}</span>
              <span>{info}</span>
            </div>
          ) : null}
          {v.options.showHistogram && meta && <Histogram meta={meta} />}
          {failed ? (
            <button className={s.retry} title={name} onClick={() => retry(attempt + 1)}>
              {status} · 重试
            </button>
          ) : (
            single && (
              <span className={s.resolution}>
                {source} · {eyeScore && eyeScore + ' · '}
                {score(meta)}
              </span>
            )
          )}
        </>
      )}
    </div>
  );
}

export function PhotoGrid(props: Props) {
  const { view: v, metadata, loader } = props;
  const sequence = v.compare ? v.candidates : v.hashes;
  useEffect(() => {
    if (!(v.compare || v.mode === 'single') || !v.focus) return;
    const index = sequence.indexOf(v.focus);
    const neighbors = [sequence[index - 1], sequence[index + 1]].filter(Boolean);
    // Only warm adjacent medium previews. Fast repeats cancel pending work.
    const timer = setTimeout(() => {
      for (const hash of neighbors) void loader.loadImage(hash, 1200);
    }, 90);
    return () => clearTimeout(timer);
  }, [v.mode, v.compare, v.focus, sequence, loader]);
  const reduced = useReducedMotion();
  const best = useMemo(() => bestFocus(v.hashes, metadata), [v.hashes, metadata]);
  const height = v.viewport.current?.clientHeight || window.innerHeight;
  // Keep the tallest grid caption and its gutter mounted as the photo leaves the viewport.
  const overscan = REVIEW_CAPTION + GRID_GAP;
  const visible = v.compare
    ? v.layout.tiles
    : visibleRows(v.layout.tiles, v.scroll - overscan, v.scroll + height + overscan);
  // Read final bounds after the ResizeObserver settles. Only animate one shared photo.
  useLayoutEffect(() => {
    const from = v.origin.current?.get(v.active);
    v.origin.current = undefined;
    const viewport = v.viewport.current!;
    if (!from || reduced || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let animation: Animation | undefined;
    const frame = requestAnimationFrame(() => {
      const el = Array.from(viewport.querySelectorAll<HTMLElement>('[data-frame]')).find(
        (node) => node.dataset.frame === v.active,
      );
      if (!el?.animate || from.width < 8) return;
      const to = el.getBoundingClientRect();
      if (to.width < 8 || !to.height) return;
      const move =
        'translate(' +
        (from.x - to.x) +
        'px,' +
        (from.y - to.y) +
        'px) scale(' +
        from.width / to.width +
        ')';
      animation = el.animate([{ transform: move }, { transform: 'none' }], {
        duration: DURATION.normal * 1000,
        easing: 'cubic-bezier(' + EASE.outQuint.join(',') + ')',
      });
    });
    const stop = () => {
      cancelAnimationFrame(frame);
      animation?.cancel();
    };
    viewport.addEventListener('pointerdown', stop);
    viewport.addEventListener('wheel', stop);
    return () => {
      viewport.removeEventListener('pointerdown', stop);
      viewport.removeEventListener('wheel', stop);
      stop();
    };
  }, [v.mode, v.active, v.viewport, v.origin, reduced]);
  return (
    <div
      ref={v.viewport}
      data-viewport=""
      role="region"
      aria-label="照片"
      className={[
        s.viewport,
        v.zoom.lens.scale > 1 ? s.zoom : '',
        v.options.showImageInfo ? s.details : '',
      ].join(' ')}
      onScroll={(e) => v.setScroll(e.currentTarget.scrollTop)}
    >
      {!v.layout.tiles.length ? (
        <div className={s.empty}>
          点照片或按空格入选
          <button className={s.primary} onClick={v.back}>
            返回连拍
          </button>
        </div>
      ) : (
        <div className={s.grid} style={{ height: v.layout.height }}>
          {v.pairHeader && <ComparisonScores view={v} metadata={metadata} />}
          {visible.map((tile) => (
            <Frame key={tile.hash} {...props} tile={tile} best={best} />
          ))}
          {v.compare && !v.focus && (
            <div className={s.noMatch}>
              本组没有其他入选
              <button onClick={() => v.setOnlyPicks(false)}>看全组</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
