import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useInView } from 'motion/react';
import { getRegionsGrouped, type Region } from '../../data/regions';
import { useFocusScope } from '../../hooks/useFocusScope';
import type { ImageLoader } from '../../hooks/useImageLoader';
import { reclassify } from '../../services/processService';
import { useAppStore } from '../../stores/useAppStore';
import { useSelectionStore } from '../../stores/useSelectionStore';
import { useGeoStore } from '../../stores/useGeoStore';
import type { ImageMetadata, SpeciesStat } from '../../types';
import { DURATION, EASE, prefersReducedMotion } from '../../utils/motionTokens';
import {
  aggregateSpecies,
  SPECIES_HIGH_CONFIDENCE,
  UNIDENTIFIED_KEY,
} from '../../utils/speciesStats';
import { clamp, orientedBoxes, ratio } from '../review/geometry';
import { Icon } from '../review/Icon';
import { Preview } from '../review/Preview';
import cls from './SpeciesDashboard.module.css';

export interface SpeciesDashboardProps {
  open: boolean;
  onClose: () => void;
  onJump: (hash: string) => void;
  metadataMap: Map<string, ImageMetadata>;
  loader: ImageLoader;
}

const threshold = Math.round(SPECIES_HIGH_CONFIDENCE * 100) + '%';

// 用显示方向的检测框在 4:3 窗口中构图。同一张照片可以给不同鸟种取不同的景。
function frameBird(meta: ImageMetadata, name: string) {
  const boxes = orientedBoxes(meta);
  const box =
    name === UNIDENTIFIED_KEY
      ? boxes[0]
      : boxes.find(
          (b) => b.speciesName === name && (b.speciesConfidence ?? 0) >= SPECIES_HIGH_CONFIDENCE,
        );
  if (!box || box.x2 <= box.x1 || box.y2 <= box.y1) return;
  // 宽高以取景窗口为单位，鸟框留出约 20% 边距，远处小鸟最多放大到铺满时的 3 倍。
  const aspect = ratio(meta) / (4 / 3);
  const cover = Math.max(1, 1 / aspect);
  const span = Math.max((box.x2 - box.x1) * aspect, box.y2 - box.y1);
  const h = clamp(0.8 / span, cover, cover * 3);
  const w = h * aspect;
  return {
    width: w * 100 + '%',
    height: h * 100 + '%',
    left: clamp(0.5 - ((box.x1 + box.x2) * w) / 2, 1 - w, 0) * 100 + '%',
    top: clamp(0.5 - ((box.y1 + box.y2) * h) / 2, 1 - h, 0) * 100 + '%',
  };
}

function BirdThumbnail({
  hash,
  name,
  meta,
  loader,
}: {
  hash: string;
  name: string;
  meta: ImageMetadata;
  loader: ImageLoader;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const visible = useInView(ref);
  return (
    <span ref={ref} className={cls.thumbnail} aria-hidden="true">
      {visible && (
        <span style={frameBird(meta, name)}>
          <Preview loader={loader} hash={hash} orientation={meta.orientation} quality="thumbnail" />
        </span>
      )}
    </span>
  );
}

function RegionPicker({
  selected,
  onChoose,
}: {
  selected: Region | null;
  onChoose: (region: Region | null) => void;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const groups = getRegionsGrouped()
    .map(({ label, regions }) => {
      const primary = label === '全国';
      const options: (Region | null)[] = primary ? [null, ...regions] : regions;
      return {
        label: primary ? '' : label,
        options: options.filter(
          (region) =>
            (!primary && label.includes(term)) ||
            (region?.name ?? '全球').includes(term) ||
            region?.aliases?.some((alias) => alias.includes(term)),
        ),
      };
    })
    .filter((group) => group.options.length);

  return (
    <div className={cls.picker}>
      <label className={cls.search}>
        <Icon name="search" />
        <input
          autoFocus
          aria-label="搜索地域"
          placeholder="搜索省份或国家"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className={cls.options}>
        {!groups.length && (
          <p className={cls.noMatches} role="status">
            没有匹配的地域
          </p>
        )}
        {groups.map(({ label, options }) => (
          <div key={label} className={cls.regionGroup}>
            {label && <h3>{label}</h3>}
            <div>
              {options.map((region) => {
                const active = region?.name === selected?.name;
                const name = region?.name ?? '全球';
                return (
                  <button key={name} aria-pressed={active} onClick={() => onChoose(region)}>
                    {name}
                    {active && <Icon name="check" />}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function EmptyResults({ pending, total }: { pending: boolean; total: number }) {
  return (
    <div className={cls.empty} role="status">
      <svg width="80" height="64" viewBox="0 0 80 64" aria-hidden="true">
        <path d="M12 48c8-8 17-18 22-29 5-11 20-11 24 0l9 4-9 2c-1 16-11 23-25 20l-6-2-15 5Z" />
        <path d="M24 39c9-13 14-15 23-14-4 8-11 13-23 14ZM39 46l-2 6m10-8 2 6M12 56l56-8m-7 1 5-6" />
        <circle cx="50" cy="19" r="1.6" fill="currentColor" stroke="none" />
      </svg>
      <strong>{pending ? '正在识别鸟种' : total ? '未检出鸟类' : '暂无照片信息'}</strong>
      <span>
        {pending
          ? '识别结果会陆续显示在这里'
          : total
            ? '已检查当前文件夹中的 ' + total + ' 张照片'
            : '请重新扫描当前文件夹'}
      </span>
    </div>
  );
}

export function SpeciesDashboard({
  open,
  onClose,
  metadataMap,
  onJump,
  loader,
}: SpeciesDashboardProps) {
  const groups = useAppStore((s) => s.groups);
  const selected = useSelectionStore((s) => (open ? s.selectedHashes : undefined));
  const hashes = useMemo(
    () => (open && groups.length ? groups.flatMap((g) => g.pictureHashes) : undefined),
    [open, groups],
  );
  const stats = useMemo(
    () => (open ? aggregateSpecies(metadataMap, hashes, selected) : null),
    [open, metadataMap, hashes, selected],
  );

  const reduced = prefersReducedMotion();
  const scope = useFocusScope<HTMLDivElement>(open);
  const regionButton = useRef<HTMLButtonElement>(null);
  const geo = useGeoStore();
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const regionName = geo.selectedRegion?.name ?? '全球';
  const pending = stats?.pending ?? false;
  const rows = stats?.firstUnidentifiedHash
    ? [
        ...stats.species,
        {
          name: UNIDENTIFIED_KEY,
          count: stats.unidentifiedCount,
          selectedCount: stats.unidentifiedSelectedCount,
          firstHash: stats.firstUnidentifiedHash,
        },
      ]
    : (stats?.species ?? []);

  useEffect(() => {
    if (!open) {
      setChoosing(false);
      setResult('');
      return;
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      if (choosing) {
        setChoosing(false);
        regionButton.current?.focus();
      } else onClose();
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose, choosing]);

  async function choose(region: Region | null) {
    setChoosing(false);
    regionButton.current?.focus();
    if (busy || pending || region?.name === geo.selectedRegion?.name) return;
    setResult('');
    setBusy(true);
    const folder = useAppStore.getState().currentFolder;
    try {
      await reclassify(region);
      if (useAppStore.getState().currentFolder !== folder) return;
      geo.setRegion(region);
      setResult('已重新分类');
    } catch {
      setResult('分类失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  function row({ name, count, selectedCount, firstHash: hash }: SpeciesStat) {
    return (
      <button
        key={name}
        className={cls.row}
        data-unidentified={name === UNIDENTIFIED_KEY || undefined}
        title="定位首张照片"
        aria-label={name + '，' + count + ' 张，已选 ' + selectedCount + ' 张，定位首张照片'}
        onClick={() => onJump(hash)}
      >
        <BirdThumbnail loader={loader} hash={hash} name={name} meta={metadataMap.get(hash)!} />
        <span className={cls.details}>
          <span className={cls.name}>{name}</span>
          <span className={cls.kept}>
            {selectedCount ? (
              <>
                <Icon name="check" />
                {selectedCount}
              </>
            ) : (
              '–'
            )}
          </span>
          <span className={cls.count}>{count}</span>
        </span>
      </button>
    );
  }

  return (
    <AnimatePresence>
      {open && stats && (
        <motion.div
          className={cls.overlay}
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : DURATION.normal, ease: EASE.standard }}
        >
          <div className={cls.backdrop} onClick={onClose} />
          <motion.div
            ref={scope}
            role="dialog"
            aria-modal="true"
            aria-label="鸟种统计"
            className={cls.panel}
            initial={reduced ? false : { x: '100%' }}
            animate={{ x: 0 }}
            exit={{
              x: reduced ? 0 : '100%',
              transition: { duration: reduced ? 0 : DURATION.normal },
            }}
            transition={{ duration: reduced ? 0 : DURATION.slow, ease: EASE.outQuint }}
          >
            <header className={cls.header}>
              <div className={cls.heading}>
                <h2>鸟种统计</h2>
                <span role="status" className={cls.status}>
                  {busy ? '正在重新分类' : pending && rows.length ? '正在识别鸟种' : result}
                </span>
                <button className={cls.close} onClick={onClose} aria-label="关闭鸟种统计">
                  <Icon name="close" />
                </button>
              </div>
              <div className={cls.summary}>
                {choosing || !stats.detectedImageCount ? (
                  <span>拍摄地域</span>
                ) : (
                  <div className={cls.totals}>
                    {stats.speciesCount > 0 && (
                      <span>
                        <b>{stats.speciesCount}</b>种鸟
                      </span>
                    )}
                    <span>
                      <b>{stats.detectedImageCount}</b>张鸟类照片
                    </span>
                  </div>
                )}
                <button
                  ref={regionButton}
                  className={cls.region}
                  disabled={pending}
                  aria-disabled={busy || pending}
                  aria-expanded={choosing}
                  aria-label={'拍摄地域，' + regionName}
                  title={pending ? '分析完成后可切换地域' : '切换拍摄地域'}
                  onClick={() => !busy && setChoosing(!choosing)}
                >
                  <Icon name="location" />
                  {regionName}
                  <Icon name="down" />
                </button>
              </div>
            </header>
            {choosing && <RegionPicker selected={geo.selectedRegion} onChoose={choose} />}
            <div
              className={cls.results}
              hidden={choosing}
              data-few={(!pending && rows.length <= 4) || undefined}
            >
              {rows.length > 0 && (
                <div className={cls.columns} aria-hidden="true">
                  <span>鸟种</span>
                  <span>已选</span>
                  <span>总数</span>
                </div>
              )}
              {rows.length ? (
                rows.map(row)
              ) : (
                <EmptyResults pending={pending} total={metadataMap.size} />
              )}
            </div>
            {!choosing && rows.length > 0 && (
              <p className={cls.note}>
                <Icon name="info" />
                {stats.speciesCount
                  ? '置信度 ≥ ' + threshold + '，同一张照片中每种鸟只计一次'
                  : '检测到鸟，但没有鸟种的识别置信度达到 ' + threshold}
              </p>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
