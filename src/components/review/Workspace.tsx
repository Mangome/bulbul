import { useEffect, useRef, useState } from 'react';
import type { GroupData, ImageMetadata } from '../../types';
import { ImageLoader } from '../../hooks/useImageLoader';
import { useGeoStore } from '../../stores/useGeoStore';
import { useToastStore } from '../../stores/useToastStore';
import { useThemeStore } from '../../stores/useThemeStore';
import { getRegionsGrouped, type Region } from '../../data/regions';
import { reclassify } from '../../services/processService';
import { ContextMenu } from '../canvas/ContextMenu';
import { GroupOverviewPopover } from '../panels/GroupOverviewPopover';
import { crop } from './geometry';
import { Icon } from './Icon';
import { Filmstrip } from './Filmstrip';
import { SingleControls } from './SingleControls';
import { PhotoGrid } from './PhotoGrid';
import { useReview } from './useReview';
import logo from '../../assets/app-icon.png';
import s from './Review.module.css';

export interface WorkspaceProps {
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
}

type Menu = 'more' | 'region' | 'groups' | 'clear' | null;

export function Workspace(props: WorkspaceProps) {
  const { groups, metadata, folder, onFolder, onExport, onSettings, onFailures, onSpecies, onHelp } =
    props;
  const [menu, setMenu] = useState<Menu>(null);
  const [context, setContext] = useState<{ hash: string; x: number; y: number } | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [loader] = useState(() => new ImageLoader(48));
  const popover = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const theme = useThemeStore();
  const geo = useGeoStore();
  const toast = useToastStore((state) => state.addToast);
  const v = useReview(groups, metadata, props.disabled || !!menu || !!context);
  const { selection, mode, zoom, options, hashes } = v;
  const reviewing = mode === 'review';
  const single = mode === 'single';
  const hasPicks = hashes.some((h) => selection.selectedHashes.has(h));
  const shortcut = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  const name = folder.split(/[\\/]/).filter(Boolean).pop() || folder;
  useEffect(() => () => loader.destroy(), [loader]);

  // Native dialogs and settings own focus while open, including Tab navigation.
  useEffect(() => {
    v.root.current?.toggleAttribute('inert', props.disabled);
  }, [v.root, props.disabled]);

  function open(next: Menu) {
    setMenu(next);
    setQuery('');
  }
  function run(action: () => void) {
    open(null);
    action();
  }
  async function chooseRegion(region: Region | null) {
    open(null);
    setBusy(true);
    try {
      await reclassify(
        region?.minLat ?? 0,
        region?.maxLat ?? 0,
        region?.minLng ?? 0,
        region?.maxLng ?? 0,
      );
      geo.setRegion(region);
    } catch (error) {
      toast({ type: 'error', message: '重新分类失败：' + String(error) });
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!menu) return;
    const dialog = popover.current?.querySelector('dialog');
    if (dialog && !dialog.open) dialog.showModal();
    if (!dialog) popover.current?.querySelector<HTMLElement>('input,button:not(:disabled)')?.focus();
    const dismiss = (e: PointerEvent) => {
      if (
        !dialog &&
        !popover.current?.contains(e.target as Node) &&
        !more.current?.contains(e.target as Node)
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
          more.current?.focus();
        }
        return;
      }
      const element = document.activeElement;
      if (element?.matches('input,textarea,select,[contenteditable=true]') || zoom.dragging()) return;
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
        element?.matches('button:focus-visible') &&
        (key === 'enter' || (key === ' ' && !element.matches('[data-photo]')))
      )
        return;
      let action: (() => void) | undefined;
      if (modified) {
        if (key === 'o') action = onFolder;
        if (key === 'e' && selection.selectedCount) action = onExport;
        if (key === 'z' && !e.shiftKey) action = selection.undo;
        if (key === 'a' && mode === 'grid') action = () => selection.selectAllInGroup(hashes);
      } else if (key === 'escape') {
        if (zoom.lens.scale > 1) action = () => zoom.toggle(v.active);
        else if (mode !== 'grid') action = () => v.switchMode('grid');
      } else if (dir) action = () => v.step(dir);
      else if (key === '?' || key === 'h') action = onHelp;
      else if (key === 'f' && (mode === 'grid' || single))
        action = () => v.switchMode(single ? 'grid' : 'single');
      else if (key === 'i') action = options.toggleImageInfo;
      else if (key === 'c' && v.canCompare) action = () => v.switchMode(v.compare ? 'grid' : 'compare');
      else if (key === 'z' && !reviewing) action = () => zoom.toggle(v.active);
      else if (reviewing && v.focus && (key === ' ' || key === 'enter'))
        action = () => v.switchMode('grid', v.focus);
      else if (key === ' ' && !reviewing) action = () => v.pick(v.focus);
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

  return (
    <>
      <div ref={v.root} className={s.app} data-mode={mode}>
        <header className={s.header} hidden={single}>
          <button
            className={s.folder}
            title={'复制路径 · ' + folder}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(folder);
                toast({ type: 'success', message: '已复制目录路径' });
              } catch {
                toast({ type: 'error', message: '无法复制路径' });
              }
            }}
          >
            <img src={logo} alt="" />
            <span>{name}</span>
          </button>
          <div className={s.tabs} role="group" aria-label="视图">
            <button aria-pressed={mode === 'grid'} onClick={() => v.switchMode('grid')}>
              <Icon name="grid" />
              连拍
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
            <button aria-pressed={reviewing} onClick={() => v.switchMode('review')}>
              已选{' '}
              <span key={selection.selectedCount} className={s.count}>
                {selection.selectedCount}
              </span>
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
              ref={more}
              aria-expanded={!!menu}
              className={s.sq}
              aria-label="更多操作"
              title="更多操作"
              onClick={() => open(menu ? null : 'more')}
            >
              <Icon name="more" />
            </button>
            <button
              className={s.primary}
              title={'导出原片 (' + shortcut + 'E)'}
              disabled={!selection.selectedCount || props.disabled}
              onClick={onExport}
            >
              <Icon name="export" />
              导出
            </button>
          </div>
          {menu && (
            <div ref={popover} className={s.menu}>
              {menu === 'clear' && (
                <dialog className={s.dialog} onCancel={() => open(null)}>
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
              {menu === 'more' && (
                <>
                  {mode === 'grid' && (
                    <>
                      <button
                        disabled={hashes.every((h) => selection.selectedHashes.has(h))}
                        onClick={() => run(() => selection.selectAllInGroup(hashes))}
                      >
                        全选本组<kbd>{shortcut}A</kbd>
                      </button>
                      {hasPicks ? (
                        <button onClick={() => run(() => selection.deselectAllInGroup(hashes))}>
                          取消本组选中
                        </button>
                      ) : (
                        <button onClick={() => run(() => selection.toggleSkip(hashes))}>
                          {hashes.every((h) => selection.skipped.has(h)) ? '撤回不留' : '本组不留'}
                        </button>
                      )}
                      <button onClick={() => open('groups')}>分组总览</button>
                    </>
                  )}
                  {reviewing && (
                    <button disabled={!selection.selectedCount} onClick={() => open('clear')}>
                      清空已选…
                    </button>
                  )}
                  <button aria-label="切换目录" onClick={() => run(onFolder)}>
                    切换目录<kbd>{shortcut}O</kbd>
                  </button>
                  <hr />
                  <button onClick={() => run(onSpecies)}>鸟种统计</button>
                  <button onClick={() => open('region')} disabled={busy}>
                    拍摄地域<kbd>{busy ? '分类中' : (geo.selectedRegion?.name ?? '全球')}</kbd>
                  </button>
                  <button onClick={() => run(theme.toggleTheme)}>
                    {theme.theme === 'dark' ? '浅色外观' : '深色外观'}
                  </button>
                  <button aria-label="快捷键" onClick={() => run(onHelp)}>
                    快捷键<kbd>?</kbd>
                  </button>
                  <button onClick={() => run(onSettings)}>设置</button>
                </>
              )}
              {menu === 'groups' && (
                <GroupOverviewPopover
                  groups={groups}
                  currentGroupIndex={v.groupIndex}
                  onSelect={(index) => run(() => v.go(index))}
                />
              )}
              {menu === 'region' && (
                <>
                  <input
                    value={query}
                    placeholder="搜索地域"
                    aria-label="搜索地域"
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <button onClick={() => void chooseRegion(null)}>全球</button>
                  {getRegionsGrouped()
                    .flatMap((g) => g.regions)
                    .filter(
                      (r) =>
                        r.name.includes(query) ||
                        r.aliases?.some((a) => a.includes(query.toLowerCase())),
                    )
                    .map((r) => (
                      <button key={r.name} onClick={() => void chooseRegion(r)}>
                        {r.name}
                      </button>
                    ))}
                </>
              )}
            </div>
          )}
        </header>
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
        ) : !reviewing && (
          <Filmstrip groups={groups} view={v} metadata={metadata} loader={loader} />
        )}
        <div className={s.live} role="status" aria-live="polite">
          {v.photos.get(v.focus)?.name}，已选 {selection.selectedCount} 张
        </div>
      </div>
      {context && <ContextMenu {...context} onClose={() => setContext(null)} />}
    </>
  );
}
