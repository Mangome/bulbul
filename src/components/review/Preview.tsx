import { decodeOriginal } from './decodeOriginal';
import { memo, useEffect, useRef, useState } from 'react';
import { ImageLoader } from '../../hooks/useImageLoader';
import { getImageUrl } from '../../services/imageService';
import type { ImageMetadata } from '../../types';
import { drawDetectionOverlay } from '../canvas/drawDetectionOverlay';
import { orientedBoxes } from './geometry';
import s from './Review.module.css';

// Canvas uses the displayed axes. Thumbnail and medium JPEGs have no EXIF.
export function paint(
  canvas: HTMLCanvasElement,
  source: ImageBitmap,
  orientation: number,
  limit: number,
  overlay?: ImageMetadata,
) {
  const swap = orientation >= 5 && orientation <= 8;
  const quality = Math.min(1, limit / Math.max(source.width, source.height));
  const w = (canvas.width = Math.max(
    1,
    Math.round((swap ? source.height : source.width) * quality),
  ));
  const h = (canvas.height = Math.max(
    1,
    Math.round((swap ? source.width : source.height) * quality),
  ));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  switch (orientation) {
    case 2:
      ctx.transform(-1, 0, 0, 1, w, 0);
      break;
    case 3:
      ctx.transform(-1, 0, 0, -1, w, h);
      break;
    case 4:
      ctx.transform(1, 0, 0, -1, 0, h);
      break;
    case 5:
      ctx.transform(0, 1, 1, 0, 0, 0);
      break;
    case 6:
      ctx.transform(0, 1, -1, 0, w, 0);
      break;
    case 7:
      ctx.transform(0, -1, -1, 0, w, h);
      break;
    case 8:
      ctx.transform(0, -1, 1, 0, 0, h);
      break;
  }
  ctx.drawImage(source, 0, 0, swap ? h : w, swap ? w : h);
  ctx.restore();
  if (overlay) drawDetectionOverlay(ctx, orientedBoxes(overlay), w, h);
}

interface Props {
  loader: ImageLoader;
  hash: string;
  orientation?: number | null;
  quality: 'mini' | 'thumbnail' | 'medium' | 'original';
  overlay?: ImageMetadata;
  attempt?: number;
  onStatus?: (status: string) => void;
}

export const Preview = memo(function Preview({
  loader,
  hash,
  orientation,
  quality,
  overlay,
  attempt,
  onStatus,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const node = canvas.current!;
    const controller = new AbortController();
    const { signal } = controller;
    loader.pinImage(hash);
    setFailed(false);
    onStatus?.('预览中');
    const medium = quality === 'medium' || quality === 'original';
    let frame = 0;
    let timer = 0;
    const load = async () => {
      // A cached thumbnail belongs to this frame, so it is safe to show during medium decode.
      if (medium) {
        const cached = loader.getCache().get(hash + ':thumbnail');
        if (cached?.width) paint(node, cached, orientation ?? 1, 600, overlay);
      }
      const requested = await loader.loadImage(hash, medium ? 1200 : 200);
      const preview =
        requested ?? (medium && !signal.aborted ? await loader.loadImage(hash, 200) : null);
      if (signal.aborted) return;
      if (preview) {
        frame = requestAnimationFrame(() => {
          if (preview.image.width > 0) {
            paint(node, preview.image, orientation ?? 1, quality === 'mini' ? 180 : 1920, overlay);
            if (quality !== 'original') onStatus?.(medium ? (requested ? '中图' : '仅缩略图') : '');
          }
        });
      } else {
        setFailed(true);
        if (quality !== 'original') onStatus?.('预览失败');
      }
      if (quality !== 'original') return;
      // During fast candidate stepping only decode the settled frame at full detail.
      timer = window.setTimeout(async () => {
        try {
          const url = await getImageUrl(hash, 'original');
          const response = await fetch(url, { signal });
          if (!response.ok) throw new Error(String(response.status));
          const image = await decodeOriginal(await response.blob(), orientation ?? 1);
          try {
            if (signal.aborted) return;
            cancelAnimationFrame(frame);
            // Apply the same display-axis transform as the thumbnail, exactly once.
            const rotated =
              (orientation ?? 1) >= 5 &&
              image.width > image.height === node.clientWidth > node.clientHeight;
            paint(node, image, rotated ? 1 : (orientation ?? 1), 4096, overlay);
            setFailed(false);
            onStatus?.('高清预览');
          } finally {
            image.close();
          }
        } catch {
          if (!signal.aborted) onStatus?.(requested ? '仅中图' : preview ? '仅缩略图' : '预览失败');
        }
      }, 160);
    };
    void load();
    return () => {
      controller.abort();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      loader.unpinImage(hash);
    };
  }, [loader, hash, orientation, quality, overlay, attempt, onStatus]);

  return (
    <>
      <canvas key={hash} ref={canvas} aria-hidden="true" />
      {failed && (
        <span role="img" aria-label="预览不可用" className={s.unavailable}>
          ×
        </span>
      )}
    </>
  );
});

export function Histogram({ meta }: { meta: ImageMetadata }) {
  return (
    <svg className={s.histogram} aria-label="RGB 直方图" viewBox="0 0 256 80">
      {[meta.histogramR, meta.histogramG, meta.histogramB].map((bins, i) => {
        if (!bins?.length) return null;
        const peak = Math.max(1, ...bins);
        return (
          <polygon
            key={i}
            fill={['#ff5353', '#58da85', '#65a0ff'][i]}
            points={
              '0,80 ' + bins.map((v, j) => j + ',' + (80 - (v * 78) / peak)).join(' ') + ' 255,80'
            }
          />
        );
      })}
    </svg>
  );
}
