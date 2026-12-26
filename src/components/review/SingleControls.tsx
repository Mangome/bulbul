import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { EyeButton } from './EyeButton';
import type { Review } from './useReview';
import s from './Review.module.css';

export function SingleControls({ view, groupCount }: { view: Review; groupCount: number }) {
  const { root, active, hashes, groupIndex, selection, zoom } = view;
  const [quiet, setQuiet] = useState(false);
  const index = hashes.indexOf(active);
  const zoomed = zoom.lens.scale > 1;
  const picked = selection.selectedHashes.has(active);

  useEffect(() => {
    const node = root.current!;
    let timer: number;
    function reveal() {
      setQuiet(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setQuiet(true), 2000);
    }
    reveal();
    node.addEventListener('pointermove', reveal);
    node.addEventListener('pointerdown', reveal);
    return () => {
      window.clearTimeout(timer);
      node.removeEventListener('pointermove', reveal);
      node.removeEventListener('pointerdown', reveal);
    };
  }, [root, active, picked, zoomed]);

  return (
    <div className={s.single} data-quiet={quiet}>
      <div>
        <button onClick={view.back} title="返回 (F)">
          <Icon name="collapse" />{' '}
          {view.source === 'review'
            ? '返回已选'
            : view.source === 'compare'
              ? '返回对比'
              : '返回连拍'}
        </button>
        <div>
          <EyeButton view={view} />
          <button
            aria-label="定位放大"
            title="定位放大"
            aria-pressed={zoom.aiming}
            onClick={() => zoom.setAiming(!zoom.aiming)}
          >
            <Icon name="aim" />
          </button>
          <button
            onClick={() => zoom.toggle(active)}
            aria-label={zoomed ? '恢复全图' : '放大照片'}
            title={zoomed ? '恢复全图 (Z)' : '放大照片 (Z)'}
          >
            <Icon name={zoomed ? 'restore' : 'zoom'} />
          </button>
          {view.canCompare && (
            <button title="固定当前照片进行对比 (C)" onClick={() => view.switchMode('compare')}>
              <Icon name="compare" /> 对比
            </button>
          )}
          <button onClick={() => view.switchMode('review')}>已选 {selection.selectedCount}</button>
        </div>
      </div>
      <div>
        <span className={s.singleName}>{view.photos.get(active)?.name}</span>
        <button aria-pressed={picked} onClick={() => view.pick(active)} title="切换入选 (空格)">
          <Icon name="check" /> {picked ? '已入选' : '入选'}
        </button>
        <div>
          <button aria-label="上一张" disabled={index === 0} onClick={() => view.step(-1)}>
            <Icon name="prev" />
          </button>
          <span>
            {index + 1} / {hashes.length} 张
          </span>
          <button
            aria-label="下一张"
            disabled={index === hashes.length - 1}
            onClick={() => view.step(1)}
          >
            <Icon name="next" />
          </button>
        </div>
        <div>
          <button
            aria-label="上一组"
            disabled={!groupIndex}
            onClick={() => view.go(groupIndex - 1)}
          >
            <Icon name="prev" />
          </button>
          <span>
            {groupIndex + 1} / {groupCount} 组
          </span>
          <button
            aria-label="下一组"
            disabled={groupIndex === groupCount - 1}
            onClick={() => view.go(groupIndex + 1)}
          >
            <Icon name="next" />
          </button>
        </div>
      </div>
    </div>
  );
}
