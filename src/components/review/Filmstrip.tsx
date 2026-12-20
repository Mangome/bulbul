import { useLayoutEffect, useRef, useState } from 'react';
import type { GroupData, ImageMetadata } from '../../types';
import type { ImageLoader } from '../../hooks/useImageLoader';
import type { Review } from './useReview';
import { crop, ratio } from './geometry';
import { relative } from './useLens';
import { Icon } from './Icon';
import { Preview } from './Preview';
import s from './Review.module.css';

interface Props {
  groups: GroupData[];
  view: Review;
  metadata: Map<string, ImageMetadata>;
  loader: ImageLoader;
}

export function Filmstrip({ groups, view: v, metadata, loader }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ start: 0, end: 16, stride: 0 });
  const idx = v.compare ? v.hashes.indexOf(v.focus) : v.groupIndex;
  const count = v.compare ? v.hashes.length : groups.length;
  const start = Math.min(range.start, count - 1);
  const end = Math.min(range.end, count);
  const label = v.compare ? '张' : '组';
  const { lens } = v.zoom;
  const zoomed = lens.scale > 1;
  const point = crop(lens, v.active);
  const side = 1 / lens.scale;
  const active = metadata.get(v.active);
  const zoomName = zoomed ? '恢复全图 (Z)' : '同步放大 (Z)';
  const { selectedHashes, skipped } = v.selection;
  useLayoutEffect(() => {
    const el = strip.current!;
    const update = () => {
      const first = el.firstElementChild as HTMLElement | null;
      if (!first) return;
      const stride = first.offsetWidth + parseFloat(getComputedStyle(el).columnGap);
      const start = Math.max(0, Math.floor(el.scrollLeft / stride) - 2);
      const end = Math.ceil((el.scrollLeft + el.clientWidth) / stride) + 2;
      setRange((prev) =>
        prev.start === start && prev.end === end && prev.stride === stride
          ? prev
          : { start, end, stride },
      );
    };
    const resize = new ResizeObserver(update);
    resize.observe(el);
    update();
    el.addEventListener('scroll', update);
    return () => {
      resize.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, [count, v.mode]);
  // Jump to the logical index even when its thumbnail has not been mounted yet.
  useLayoutEffect(() => {
    const el = strip.current!;
    const left = idx * range.stride;
    const right = left + range.stride;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
  }, [idx, v.mode, count, range.stride, zoomed]);
  return (
    <nav className={s.nav} aria-label={v.compare ? '同组照片' : '连拍分组'}>
      <span className={s.position}>
        <strong>{idx + 1}</strong> / {count} {label}
      </span>
      <div className={s.rail}>
        <button
          className={s.sq}
          aria-label={'上一' + label}
          disabled={!v.compare && idx === 0}
          onClick={() => (v.compare ? v.step(-1) : v.go(idx - 1))}
        >
          <Icon name="prev" />
        </button>
        <div
          className={s.strip}
          ref={strip}
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
          }}
        >
          {Array.from({ length: end - start }, (_, j) => {
            const i = start + j;
            const hash = v.compare
              ? v.hashes[i]
              : groups[i].representativeHash || groups[i].pictureHashes[0];
            const fixed = v.compare && hash === v.active;
            const selected = v.compare
              ? selectedHashes.has(hash)
              : groups[i].pictureHashes.some((h) => selectedHashes.has(h));
            const skip = !v.compare && groups[i].pictureHashes.every((h) => skipped.has(h));
            const title =
              (v.compare
                ? v.photos.get(hash)!.name
                : '第 ' + (i + 1) + ' 组 · ' + groups[i].imageCount + ' 张') +
              (fixed ? ' · 已固定' : '') +
              (selected ? ' · 已选' : skip ? ' · 不留' : '');
            return (
              <button
                className={s.mini}
                key={hash}
                style={{
                  marginLeft: i === start ? start * range.stride : 0,
                  marginRight: i === end - 1 ? (count - end) * range.stride : 0,
                }}
                aria-current={i === idx}
                title={title}
                aria-label={title}
                onClick={() => v.go(i)}
              >
                <Preview
                  loader={loader}
                  hash={hash}
                  quality="mini"
                  orientation={metadata.get(hash)?.orientation}
                />
                {fixed && (
                  <i className={s.lock}>
                    <Icon name="pin" />
                  </i>
                )}
                {(selected || skip) && (
                  <i className={skip ? s.skip : undefined}>
                    <Icon name={skip ? 'minus' : 'check'} />
                  </i>
                )}
              </button>
            );
          })}
        </div>
        <button
          className={s.sq}
          aria-label={'下一' + label}
          disabled={!v.compare && idx === count - 1}
          onClick={() => (v.compare ? v.step(1) : v.go(idx + 1))}
        >
          <Icon name="next" />
        </button>
      </div>
      <div className={s.end}>
        {!v.compare && (
          <button
            className={s.sq}
            aria-label="单张查看"
            title="单张查看 (F)"
            onClick={() => v.switchMode('single')}
          >
            <Icon name="expand" />
          </button>
        )}
        {zoomed && (
          <button
            className={s.finder}
            data-finder={v.active}
            aria-label="取景框，点按定位或拖动，方向键微调"
            style={{ width: 48 * ratio(active) }}
            onClick={(e) => {
              if (e.detail) {
                v.zoom.locate(v.active, relative(e.currentTarget, e.clientX, e.clientY));
                e.currentTarget.blur();
              } else v.zoom.locate(v.active, lens.anchors.get(v.active) ?? { x: 0.5, y: 0.5 });
            }}
          >
            <Preview
              key={v.active}
              loader={loader}
              hash={v.active}
              quality="mini"
              orientation={active?.orientation}
            />
            <i
              style={{
                width: side * 100 + '%',
                height: side * 100 + '%',
                left: (point.x - side / 2) * 100 + '%',
                top: (point.y - side / 2) * 100 + '%',
              }}
            />
          </button>
        )}
        <button
          className={s.sq}
          aria-label={zoomName}
          title={zoomName}
          aria-pressed={zoomed}
          onClick={() => v.zoom.toggle(v.active)}
        >
          <Icon name={zoomed ? 'restore' : 'zoom'} />
        </button>
        <button
          className={s.sq}
          aria-label="照片信息"
          title="照片信息 (I)"
          aria-pressed={v.options.showImageInfo}
          onClick={v.options.toggleImageInfo}
        >
          <Icon name="info" />
        </button>
      </div>
    </nav>
  );
}
