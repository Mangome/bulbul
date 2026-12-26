import { useEffect, useRef, useState } from 'react';
import type { GroupData, ImageMetadata } from '../../types';
import type { ImageLoader } from '../../hooks/useImageLoader';
import { useToastStore } from '../../stores/useToastStore';
import { useThemeStore } from '../../stores/useThemeStore';
import { useFocusScope } from '../../hooks/useFocusScope';
import { Overview } from './Overview';
import { ContextMenu } from '../canvas/ContextMenu';
import { SPECIES_HIGH_CONFIDENCE } from '../../utils/speciesStats';
import { crop, GRID_GAP, FRAME_CAPTION } from './geometry';
import { Icon } from './Icon';
import { Filmstrip } from './Filmstrip';
import { SingleControls } from './SingleControls';
import { PhotoGrid } from './PhotoGrid';
import { useReview } from './useReview';
import s from './Review.module.css';

export interface WorkspaceProps {
  loader: ImageLoader;
  groups: GroupData[];
  metadata: Map<string, ImageMetadata>;
  folder: string;
  disabled: boolean;
  onFolder: () => void;
  onExport: () => void;
  onFailures?: () => void;
  onSettings: () => void;
  onSpecies: () => void;
  onHelp: () => void;
  onIssues?: () => void;
  onMode: (mode: string) => void;
  jump?: { hash: string };
  revision: number;
}

type Menu = 'more' | 'folder' | 'group' | 'view' | 'groups' | 'clear' | null;

export function Workspace(props: WorkspaceProps) {
  const {
    loader,
    groups,
    metadata,
    folder,
    onFolder,
    onExport,
    onSettings,
    onFailures,
    onSpecies,
    onHelp,
  } = props;
  const [menu, setMenu] = useState<Menu>(null);
  const [context, setContext] = useState<{ hash: string; x: number; y: number } | null>(null);
  const popover = useFocusScope<HTMLDivElement>(!!menu && menu !== 'groups' && menu !== 'clear');
  const trigger = useRef<HTMLElement | null>(null);
  const theme = useThemeStore();
  const toast = useToastStore((state) => state.addToast);
  const v = useReview(groups, metadata, props.disabled || !!menu || !!context, props.revision);
  const { selection, mode, zoom, options, hashes } = v;
  const reviewing = mode === 'review';
  const single = mode === 'single';
  const count = selection.getSelectedInGroup(hashes);
  const photo = v.photos.get(v.focus);
  const info = metadata.get(v.focus);
  const scoring = hashes.some((h) => metadata.has(h) && metadata.get(h)?.focusScoreMethod == null);
  const zoomed = zoom.lens.scale > 1;
  const viewportHeight = v.viewport.current?.clientHeight ?? 0;
  const longGroup = mode === 'grid' && viewportHeight > 0 && v.layout.height > viewportHeight;
  const first = v.layout.tiles[0];
  const stride = (first?.height ?? 0) + GRID_GAP + (v.captions ? FRAME_CAPTION : 0);
  const visibleRows = first ? Math.max(1, Math.floor((viewportHeight - 8) / stride)) : 1;
  const firstIndex = first ? Math.floor((v.scroll + 4) / stride) * v.layout.cols : 0;
  useEffect(() => props.onMode(mode), [props.onMode, mode]);
  useEffect(() => {
    if (props.jump) v.locate(props.jump.hash);
  }, [props.jump]);
  const shortcut = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  const name = folder.split(/[\\/]/).filter(Boolean).pop() || folder;

  // Native dialogs and settings own focus while open, including Tab navigation.
  useEffect(() => {
    v.root.current?.toggleAttribute('inert', props.disabled);
  }, [v.root, props.disabled]);

  function open(next: Menu) {
    if (next && next !== 'clear') trigger.current = document.activeElement as HTMLElement;
    setMenu(next === menu ? null : next);
  }
  function run(action: () => void) {
    open(null);
    action();
  }
  async function copyPath() {
    try {
      await navigator.clipboard.writeText(folder);
      toast({ type: 'success', message: '已复制目录路径' });
    } catch {
      toast({ type: 'error', message: '无法复制路径' });
    }
  }
  useEffect(() => {
    if (!menu) return;
    const dialog = popover.current?.querySelector('dialog');
    if (dialog && !dialog.open) dialog.showModal();

    const dismiss = (e: PointerEvent) => {
      if (
        !dialog &&
        !popover.current?.contains(e.target as Node) &&
        !(e.target instanceof Element && e.target.closest('[aria-expanded]'))
      )
        setMenu(null);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [menu]);

  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (props.disabled || e.defaultPrevented || e.isComposing || e.altKey || context) return;
      const key = e.key.toLowerCase();
      if (menu) {
        if (key === 'escape') {
          e.preventDefault();
          open(null);
          trigger.current?.focus();
        }
        return;
      }
      const element = document.activeElement;
      if (element?.matches('input,textarea,select,[contenteditable=true]') || zoom.dragging())
        return;
      const modified = e.ctrlKey || e.metaKey;
      const arrows: Record<string, number> = {
        arrowleft: -1,
        arrowright: 1,
        arrowup: v.compare ? -1 : -v.layout.cols,
        arrowdown: v.compare ? 1 : v.layout.cols,
      };
      const dir = arrows[key];
      if (element?.matches('[data-finder]') && dir) {
        e.preventDefault();
        const p = crop(zoom.lens, v.active);
        const delta = (Math.sign(dir) * (e.shiftKey ? 0.2 : 0.05)) / zoom.lens.scale;
        zoom.locate(
          v.active,
          key === 'arrowleft' || key === 'arrowright'
            ? { ...p, x: p.x + delta }
            : { ...p, y: p.y + delta },
        );
        return;
      }
      if (
        element?.matches('button:not([data-photo]):focus-visible') &&
        (key === 'enter' || key === ' ')
      )
        return;
      let action: (() => void) | undefined;
      if (modified) {
        if (key === 'o') action = onFolder;
        if (key === 'e' && selection.selectedCount) action = onExport;
        if (key === 'z' && !e.shiftKey) action = selection.undo;
        if (key === 'a' && mode === 'grid') action = () => selection.selectAllInGroup(hashes);
      } else if (key === 'escape') {
        v.cancelAuto();
        if (zoom.aiming) action = () => zoom.setAiming(false);
        else if (zoomed) action = () => zoom.toggle(v.active);
        else if (mode !== 'grid') action = v.back;
      } else if (dir) action = () => v.step(dir);
      else if (key === '?' || key === 'h') action = onHelp;
      else if (key === 'f') action = single ? v.back : () => v.switchMode('single');
      else if (key === 'i') action = options.toggleImageInfo;
      else if (key === 'e' && v.eyeCount) action = zoom.alignEyes;
      else if (key === 'c' && v.canCompare)
        action = v.compare ? v.back : () => v.switchMode('compare');
      else if (key === 'z' && (!reviewing || v.focus))
        action = () => {
          if (reviewing) v.inspectReview();
          else zoom.toggle(v.active, true);
        };
      else if (key === 'enter' && v.focus && !v.compare)
        action = reviewing
          ? () => v.locate(v.focus)
          : single
            ? v.back
            : () => v.switchMode('single');
      else if (key === ' ' && v.focus) action = () => v.pick(v.focus);
      else if ((mode === 'grid' || single) && ['a', 'w', 'd', 's'].includes(key))
        action = () => v.go(v.groupIndex + (key === 'a' || key === 'w' ? -1 : 1));
      if (action) {
        e.preventDefault();
        if (element instanceof HTMLElement) element.blur();
        if (dir || !e.repeat) action();
      }
    }
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  });

  const bird = info?.detectionBboxes.find(
    (box) => box.speciesName && (box.speciesConfidence ?? 0) >= SPECIES_HIGH_CONFIDENCE,
  )?.speciesName;
  const groupActions = (
    <button aria-label="本组操作" aria-expanded={menu === 'group'} onClick={() => open('group')}>
      {v.wide ? '本组 ' + hashes.length + ' 张　已选 ' : '本组已选 '}
      {count}
      <Icon name="down" />
    </button>
  );
  const compareActions = (
    <>
      <button aria-label="退出对比" title="返回 (Esc)" onClick={v.back}>
        <Icon name="prev" />
      </button>
      <button aria-pressed={v.onlyPicks} onClick={() => v.setOnlyPicks(!v.onlyPicks)}>
        {v.onlyPicks ? '看全组' : '只看已选'}
      </button>
      <button aria-label="交换参照图" disabled={!v.focus} onClick={v.swap}>
        <Icon name="swap" />
        交换参照
      </button>
      {zoomed && v.focus && (
        <button
          aria-pressed={!!zoom.lens.independent}
          onClick={() => zoom.unlink(zoom.lens.independent ? undefined : v.focus)}
        >
          {zoom.lens.independent ? '重新联动' : '微调候选'}
        </button>
      )}
      {zoomed && <span className={s.factor}>{zoom.lens.scale.toFixed(1)}×</span>}
    </>
  );
  const summary = !single && !v.pairHeader && !v.captions;
  return (
    <>
      <div
        ref={v.root}
        className={s.app}
        data-mode={mode}
        data-wide={v.wide || undefined}
        data-caption={v.captions || undefined}
        data-summary={summary || undefined}
        data-aiming={zoom.aiming}
        onClickCapture={(e) => {
          const btn = e.target instanceof Element ? e.target.closest('button') : null;
          if (e.detail && btn && !popover.current?.contains(btn)) btn.blur();
        }}
      >
        <header className={s.header} hidden={single}>
          <div className={s.location}>
            <button
              className={s.folder}
              aria-label="目录操作"
              title={folder}
              aria-expanded={menu === 'folder'}
              onClick={() => open('folder')}
            >
              <Icon name="folder" />
              <span>{name}</span>
              <Icon name="down" />
            </button>
            {v.wide ? (
              <button
                className={s.birdLink}
                aria-label={bird ? '查看鸟种统计，' + bird : '查看鸟种统计'}
                title={bird ? bird + ' · 鸟种统计' : '鸟种统计'}
                onClick={onSpecies}
              >
                <Icon name="bird" />
                <span>{bird ?? '鸟种统计'}</span>
              </button>
            ) : (
              <button
                aria-label="分组总览"
                title="分组总览"
                aria-expanded={menu === 'groups'}
                onClick={() => open('groups')}
              >
                <strong>{v.groupIndex + 1}</strong> / {groups.length} 组
              </button>
            )}
          </div>
          <div className={s.tabs} role="group" aria-label="视图">
            <button
              aria-pressed={mode === 'grid'}
              onClick={() => mode !== 'grid' && v.switchMode('grid')}
            >
              <Icon name="grid" />
              连拍
            </button>
            <button
              aria-pressed={single}
              disabled={reviewing && !v.focus}
              title="单张查看 (F)"
              onClick={() => v.switchMode('single')}
            >
              <Icon name="single" />
              单张
            </button>
            <button
              aria-pressed={v.compare}
              disabled={!v.canCompare}
              title={v.canCompare ? '对比 (C)' : '需要同组至少两张照片'}
              onClick={() => v.switchMode('compare')}
            >
              <Icon name="compare" />
              对比
            </button>
          </div>
          <div className={s.tools}>
            {onFailures && (
              <button className={s.sq} aria-label="查看未导出照片" onClick={onFailures}>
                <Icon name="warning" />
              </button>
            )}
            <button
              className={s.sq}
              aria-label="撤销"
              title={'撤销 (' + shortcut + 'Z)'}
              disabled={!selection.history.length}
              onClick={selection.undo}
            >
              <Icon name="undo" />
            </button>
            <button
              aria-expanded={menu === 'more'}
              className={s.sq}
              aria-label="更多操作"
              title="更多操作"
              onClick={() => open('more')}
            >
              <Icon name="more" />
            </button>
            <button
              className={s.picks}
              aria-pressed={reviewing}
              onClick={() => (reviewing ? v.back() : v.switchMode('review'))}
            >
              已选{' '}
              <span key={selection.selectedCount} className={s.count}>
                {selection.selectedCount}
              </span>
            </button>
            <button
              className={s.primary}
              title={'复制入选原片 (' + shortcut + 'E)'}
              disabled={!selection.selectedCount || props.disabled}
              onClick={onExport}
            >
              导出
            </button>
          </div>
        </header>
        {summary && (
          <section className={s.summary}>
            {reviewing ? (
              <>
                <button onClick={v.back}>
                  <Icon name="prev" />
                  返回
                </button>
                <strong>已选 {selection.selectedCount} 张</strong>
                <span className={s.spacer} />
                <button
                  disabled={!selection.selectedCount}
                  aria-expanded={menu === 'clear'}
                  onClick={() => open('clear')}
                >
                  清空已选…
                </button>
              </>
            ) : v.compare ? (
              compareActions
            ) : (
              <>
                <button className={s.sequence} onClick={v.reveal} title="回到当前帧">
                  {v.offscreen && <Icon name="target" />}
                  <strong>{String(hashes.indexOf(v.focus) + 1).padStart(2, '0')}</strong> /{' '}
                  {hashes.length} 张
                </button>
                <span className={s.filename} title={photo?.name}>
                  {photo?.name}
                </span>
                {v.wide && info?.focusScore != null && (
                  <span className={s.range}>合焦 {Math.round(info.focusScore)}</span>
                )}
                {longGroup && (
                  <span className={s.range}>
                    {firstIndex + 1}–
                    {Math.min(firstIndex + visibleRows * v.layout.cols, hashes.length)}
                  </span>
                )}
                <span className={s.spacer} />
                {scoring && (
                  <span className={s.pending} role="status">
                    评分中
                  </span>
                )}
                {!v.wide && groupActions}
              </>
            )}
          </section>
        )}
        {menu && (
          <div ref={popover} className={s.menu} data-menu={menu}>
            {menu === 'groups' && (
              <Overview
                groups={groups}
                view={v}
                metadata={metadata}
                loader={loader}
                close={() => open(null)}
              />
            )}
            {menu === 'clear' && (
              <dialog className={s.dialog} aria-label="清空已选" onCancel={() => open(null)}>
                <h2>清空 {selection.selectedCount} 张入选标记？</h2>
                <p>原片不受影响，可撤销。</p>
                <div>
                  <button onClick={() => open(null)}>取消</button>
                  <button className={s.primary} onClick={() => run(selection.clearSelection)}>
                    清空标记
                  </button>
                </div>
              </dialog>
            )}
            {menu === 'folder' && (
              <>
                <button aria-label="切换目录" onClick={() => run(onFolder)}>
                  切换目录<kbd>{shortcut}O</kbd>
                </button>
                <button onClick={() => run(copyPath)}>复制路径</button>
                {props.onIssues && <button onClick={() => run(props.onIssues!)}>预览失败</button>}
              </>
            )}
            {menu === 'group' && (
              <>
                <button
                  disabled={count === hashes.length}
                  onClick={() => run(() => selection.selectAllInGroup(hashes))}
                >
                  全选本组<kbd>{shortcut}A</kbd>
                </button>
                {count ? (
                  <button onClick={() => run(() => selection.deselectAllInGroup(hashes))}>
                    取消本组选中
                  </button>
                ) : (
                  <button onClick={() => run(() => selection.toggleSkip(hashes))}>
                    {hashes.every((h) => selection.skipped.has(h)) ? '撤回不留' : '本组不留'}
                  </button>
                )}
              </>
            )}
            {menu === 'view' && (
              <>
                <button aria-pressed={options.showImageInfo} onClick={options.toggleImageInfo}>
                  照片信息<kbd>I</kbd>
                </button>
                <button
                  aria-pressed={options.showDetectionOverlay}
                  onClick={options.toggleDetectionOverlay}
                >
                  鸟种检测框
                </button>
                <button aria-pressed={options.showHistogram} onClick={options.toggleHistogram}>
                  直方图
                </button>
                <button
                  aria-label="自动对齐鸟眼"
                  aria-pressed={options.autoAlignEyes}
                  title="进入新组时，自动放大到已识别的鸟眼"
                  onClick={() => options.setAutoAlignEyes(!options.autoAlignEyes)}
                >
                  自动对齐鸟眼
                </button>
                {info && (
                  <dl className={s.exif}>
                    {[
                      ['机身', info.cameraModel],
                      ['镜头', info.lensModel],
                      ['时间', info.captureTime],
                      ['尺寸', info.imageWidth && info.imageWidth + ' × ' + info.imageHeight],
                      [
                        '参数',
                        [
                          info.focalLength && info.focalLength + 'mm',
                          info.fNumber && 'ƒ/' + info.fNumber,
                          info.exposureTime,
                          info.isoSpeed && 'ISO ' + info.isoSpeed,
                        ]
                          .filter(Boolean)
                          .join('  '),
                      ],
                    ].map(([label, value]) =>
                      value ? (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ) : null,
                    )}
                  </dl>
                )}
              </>
            )}
            {menu === 'more' && (
              <>
                <button onClick={() => run(onSpecies)}>鸟种统计</button>
                <button onClick={() => run(theme.toggleTheme)}>
                  {theme.theme === 'dark' ? '浅色外观' : '深色外观'}
                </button>
                <hr />
                <button aria-label="快捷键" onClick={() => run(onHelp)}>
                  快捷键<kbd>?</kbd>
                </button>
                <button onClick={() => run(onSettings)}>设置</button>
              </>
            )}
          </div>
        )}
        {zoom.aiming && (
          <button className={s.aiming} onClick={() => zoom.setAiming(false)}>
            点选放大位置　×
          </button>
        )}
        <PhotoGrid
          view={v}
          loader={loader}
          metadata={metadata}
          context={(e, hash) => {
            e.preventDefault();
            setContext({ x: e.clientX, y: e.clientY, hash });
          }}
        />
        {single ? (
          <SingleControls view={v} groupCount={groups.length} />
        ) : reviewing ? (
          <footer className={s.reviewFoot}>
            <button disabled={!v.focus} onClick={() => v.locate(v.focus)}>
              定位原组
            </button>
            <button aria-pressed={v.detail} onClick={() => v.setDetail(!v.detail)}>
              {v.detail ? '整组' : '看大图'}
            </button>
          </footer>
        ) : (
          <Filmstrip
            actions={v.wide ? (v.compare ? compareActions : groupActions) : undefined}
            onOverview={() => open('groups')}
            onView={() => open('view')}
            viewing={menu === 'view'}
            groups={groups}
            view={v}
            metadata={metadata}
            loader={loader}
          />
        )}
        <div className={s.live} role="status" aria-live="polite">
          {v.photos.get(v.focus)?.name}，已选 {selection.selectedCount} 张
        </div>
      </div>
      {context && <ContextMenu {...context} onPick={v.pick} onClose={() => setContext(null)} />}
    </>
  );
}
