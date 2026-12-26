import { useFocusScope } from '../../hooks/useFocusScope';
import { useGeoStore } from '../../stores/useGeoStore';
import { useAppStore } from '../../stores/useAppStore';
import { getRegionsGrouped, type Region } from '../../data/regions';
import { reclassify } from '../../services/processService';
import { SPECIES_HIGH_CONFIDENCE } from '../../utils/speciesStats';
// ============================================================
// 鸟种统计面板 (SpeciesDashboard)
//
// 侧滑面板，复用 SettingsPanel 的布局风格。
// 展示当前目录中已识别的鸟种统计（置信度 >= 85%）。
// ============================================================

import { useMemo, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { aggregateSpecies, UNIDENTIFIED_KEY } from '../../utils/speciesStats';
import { DURATION, EASE, prefersReducedMotion } from '../../utils/motionTokens';
import type { ImageMetadata } from '../../types';
import cls from './SpeciesDashboard.module.css';

// ─── Props ────────────────────────────────────────────

export interface SpeciesDashboardProps {
  open: boolean;
  onClose: () => void;
  onJump?: (hash: string) => void;
  metadataMap: Map<string, ImageMetadata>;
}

// ─── SVG 图标 ────────────────────────────────────────

function IconClose() {
  return (
    <svg width="12" height="12" viewBox="0 0 15 15" fill="none">
      <path
        d="M11.5 3.5l-8 8M3.5 3.5l8 8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconBird() {
  return (
    <svg width="14" height="14" viewBox="0 0 15 15" fill="none">
      <path
        d="M3 8c1-3 4-5 7-5M10 3l2 1-2 1"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2 10c2-1 4 0 6-1s3-3 4-5"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 空状态鸟剪影插图 */
function IconBirdPerched() {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
      <path
        d="M12 28c1-4 5-8 10-8 2 0 4 1 5 2M27 20l3 1-3 1.5M9 32c3-1 6 0 10-1.5s5-4 7-7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 34c2-1 4 0 6-1M22 30c1 0 2-1 3-2"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

// ─── 组件 ─────────────────────────────────────────────

export function SpeciesDashboard({ open, onClose, metadataMap, onJump }: SpeciesDashboardProps) {
  // P1: 只在面板打开时才计算聚合，关闭时跳过
  const stats = useMemo(() => {
    if (!open) return null;
    return aggregateSpecies(metadataMap);
  }, [open, metadataMap]);

  const reduced = prefersReducedMotion();
  const scope = useFocusScope<HTMLDivElement>(open);
  const geo = useGeoStore();
  const [choosing, setChoosing] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const pending = open && Array.from(metadataMap.values()).some((m) => m.focusScoreMethod == null);
  useEffect(() => {
    if (!open) {
      setChoosing(false);
      setQuery('');
    }
  }, [open]);
  async function choose(region: Region | null) {
    setChoosing(false);
    setQuery('');
    if (busy) return;
    setBusy(true);
    const folder = useAppStore.getState().currentFolder;
    try {
      await reclassify(
        region?.minLat ?? 0,
        region?.maxLat ?? 0,
        region?.minLng ?? 0,
        region?.maxLng ?? 0,
      );
      if (useAppStore.getState().currentFolder !== folder) return;
      geo.setRegion(region);
      setResult('已重新分类');
    } catch {
      setResult('分类失败，请重试');
    } finally {
      setBusy(false);
    }
  }
  function jump(name: string) {
    for (const group of useAppStore.getState().groups) {
      const hash = group.pictureHashes.find((h) =>
        metadataMap
          .get(h)
          ?.detectionBboxes.some(
            (b) => b.speciesName === name && (b.speciesConfidence ?? 0) >= SPECIES_HIGH_CONFIDENCE,
          ),
      );
      if (hash) return onJump?.(hash);
    }
  }

  const maxCount = useMemo(() => {
    if (!stats) return 1;
    if (stats.species.length === 0 && stats.unidentifiedCount === 0) return 1;
    const maxSpecies = stats.species[0]?.count ?? 0;
    return Math.max(maxSpecies, stats.unidentifiedCount);
  }, [stats]);

  const hasData = stats !== null && (stats.species.length > 0 || stats.unidentifiedCount > 0);

  // ESC 关闭
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (choosing) {
          e.preventDefault();
          setChoosing(false);
        } else onClose();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose, choosing]);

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
            {/* 头部 */}
            <div className={cls.header}>
              <span className={cls.title}>鸟种统计</span>
              <button className={cls.closeBtn} onClick={onClose} aria-label="关闭鸟种统计">
                <IconClose />
              </button>
            </div>

            <div className={cls.content}>
              <button
                className={cls.region}
                disabled={busy || !!pending}
                aria-expanded={choosing}
                onClick={() => setChoosing(!choosing)}
              >
                拍摄地域 <strong>{geo.selectedRegion?.name ?? '全球'} ⌄</strong>
              </button>
              {choosing && (
                <div className={cls.regions}>
                  <input
                    autoFocus
                    aria-label="搜索地域"
                    placeholder="搜索地域"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <button onClick={() => void choose(null)}>全球</button>
                  {getRegionsGrouped()
                    .flatMap((g) => g.regions)
                    .filter(
                      (r) =>
                        r.name.includes(query) ||
                        r.aliases?.some((a) => a.includes(query.toLowerCase())),
                    )
                    .map((region) => (
                      <button key={region.name} onClick={() => void choose(region)}>
                        {region.name}
                      </button>
                    ))}
                </div>
              )}
              {(busy || pending || result) && (
                <span className={cls.emptyHint} role="status">
                  {busy ? '正在重新分类' : pending ? '分析中' : result}
                </span>
              )}
              {/* 汇总 */}
              <div className={cls.group}>
                <div className={cls.summary}>
                  <div className={cls.summaryItem}>
                    <span className={cls.summaryValue}>{stats.speciesCount}</span>
                    <span className={cls.summaryLabel}>鸟种</span>
                  </div>
                  <div className={cls.summaryItem}>
                    <span className={cls.summaryValue}>{stats.detectedImageCount}</span>
                    <span className={cls.summaryLabel}>有检测结果</span>
                  </div>
                </div>
              </div>

              {/* 鸟种列表 */}
              <div className={cls.group}>
                <div className={cls.groupHeader}>
                  <span className={cls.groupIcon}>
                    <IconBird />
                  </span>
                  <span className={cls.groupTitle}>识别结果 · 置信度 ≥ 85%</span>
                </div>

                {!hasData ? (
                  <div className={cls.empty}>
                    <span className={cls.emptyIcon}>
                      <IconBirdPerched />
                    </span>
                    <span className={cls.emptyTitle}>{pending ? '正在识别' : '未检出鸟类'}</span>
                  </div>
                ) : (
                  <>
                    {stats.species.map((item) => (
                      <button
                        key={item.name}
                        className={cls.barRow}
                        title="定位首张照片"
                        onClick={() => jump(item.name)}
                      >
                        <span className={cls.barLabel} title={item.name}>
                          {item.name}
                        </span>
                        <div className={cls.barTrack}>
                          <div
                            className={`${cls.barFill} ${cls.barFillAnimated}`}
                            style={{ width: `${(item.count / maxCount) * 100}%` }}
                          />
                        </div>
                        <span className={cls.barCount}>{item.count}</span>
                      </button>
                    ))}

                    {stats.unidentifiedCount > 0 && (
                      <>
                        {stats.species.length > 0 && <div className={cls.separator} />}
                        <div className={`${cls.barRow} ${cls.barRowUnidentified}`}>
                          <span className={cls.barLabel}>{UNIDENTIFIED_KEY}</span>
                          <div className={cls.barTrack}>
                            <div
                              className={`${cls.barFillUnidentified} ${cls.barFillAnimated}`}
                              style={{ width: `${(stats.unidentifiedCount / maxCount) * 100}%` }}
                            />
                          </div>
                          <span className={cls.barCount}>{stats.unidentifiedCount}</span>
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
