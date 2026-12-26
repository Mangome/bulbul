import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { GroupData, ImageMetadata } from '../../types';
import type { ImageLoader } from '../../hooks/useImageLoader';
import type { Review } from './useReview';
import { Preview } from './Preview';
import s from './Review.module.css';

export function Overview({
  groups,
  metadata,
  loader,
  view: v,
  close,
}: {
  groups: GroupData[];
  metadata: Map<string, ImageMetadata>;
  loader: ImageLoader;
  view: Review;
  close: () => void;
}) {
  const [filter, setFilter] = useState('全部');
  const { selectedHashes, skipped } = v.selection;
  const items = useMemo(
    () =>
      groups.map((g, index) => {
        const count = g.pictureHashes.filter((h) => selectedHashes.has(h)).length;
        const state = count
          ? '已选'
          : g.pictureHashes.every((h) => skipped.has(h))
            ? '不留'
            : '待处理';
        return { index, count, state, hash: g.representativeHash || g.pictureHashes[0] };
      }),
    [groups, selectedHashes, skipped],
  );
  const shown = filter === '全部' ? items : items.filter((it) => it.state === filter);
  const body = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ start: 0, end: 20, cols: 4 });
  const stride = 138;
  useLayoutEffect(() => {
    const el = body.current!;
    const measure = () => {
      const cols = Math.max(2, Math.floor(el.clientWidth / 140));
      const start = Math.max(0, Math.floor(el.scrollTop / stride) - 1) * cols;
      setRange({ start, end: start + (3 + Math.ceil(el.clientHeight / stride)) * cols, cols });
    };
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    el.scrollTop =
      filter === '全部'
        ? Math.floor(v.groupIndex / Math.max(2, Math.floor(el.clientWidth / 140))) * stride
        : 0;
    measure();
    el.addEventListener('scroll', measure);
    return () => {
      resize.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, [filter, v.groupIndex]);
  return (
    <dialog aria-label="分组总览" className={s.overview} onCancel={close}>
      <section>
        {['全部', '待处理', '已选', '不留'].map((name) => (
          <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>
            {name}
            <small>
              {name === '全部' ? groups.length : items.filter((i) => i.state === name).length}
            </small>
          </button>
        ))}
        <button aria-label="关闭总览" onClick={close}>
          ×
        </button>
      </section>
      <div ref={body}>
        {!shown.length && <p>没有匹配的分组</p>}
        <div style={{ height: Math.ceil(shown.length / range.cols) * stride }}>
          {shown.slice(range.start, range.end).map(({ index, hash, state, count }, i) => (
            <button
              key={hash}
              aria-current={index === v.groupIndex}
              style={{
                width: 100 / range.cols + '%',
                left: ((i % range.cols) * 100) / range.cols + '%',
                top: Math.floor((i + range.start) / range.cols) * stride,
              }}
              onClick={() => {
                v.locate(groups[index].pictureHashes[0]);
                close();
              }}
            >
              <Preview
                hash={hash}
                loader={loader}
                quality="mini"
                orientation={metadata.get(hash)?.orientation}
              />
              <span>
                第 {index + 1} 组 · {groups[index].imageCount} 张
              </span>
              {state !== '待处理' && <b>{count ? '✓ ' + count : '不留'}</b>}
            </button>
          ))}
        </div>
      </div>
    </dialog>
  );
}
