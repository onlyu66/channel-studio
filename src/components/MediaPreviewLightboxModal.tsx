import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  X
} from 'lucide-react';
import { DriveMediaAsset } from '../types/domain';

export interface MediaPreviewLightboxModalProps {
  isOpen: boolean;
  items: DriveMediaAsset[];
  activeAsset: DriveMediaAsset | null;
  activeIndex: number;
  prevAsset: DriveMediaAsset | null;
  nextAsset: DriveMediaAsset | null;
  resolvePreviewUrl: (asset: DriveMediaAsset | null | undefined) => string | null;
  isLoadingPreview?: boolean;
  previewError?: string | null;
  onSelectAsset: (asset: DriveMediaAsset) => void;
  onClose: () => void;
  onDownloadAsset?: (asset: DriveMediaAsset) => void;
}

export const MediaPreviewLightboxModal: React.FC<MediaPreviewLightboxModalProps> = ({
  isOpen,
  items,
  activeAsset,
  activeIndex,
  prevAsset,
  nextAsset,
  resolvePreviewUrl,
  isLoadingPreview = false,
  previewError = null,
  onSelectAsset,
  onClose,
  onDownloadAsset
}) => {
  const [isZoomed, setIsZoomed] = useState(false);

  useEffect(() => {
    setIsZoomed(false);
  }, [activeAsset?.id, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowLeft' && prevAsset) {
        e.preventDefault();
        onSelectAsset(prevAsset);
      } else if (e.key === 'ArrowRight' && nextAsset) {
        e.preventDefault();
        onSelectAsset(nextAsset);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, prevAsset, nextAsset, onClose, onSelectAsset]);

  if (!isOpen || !activeAsset) return null;

  const activeUrl = resolvePreviewUrl(activeAsset);
  const isVideo = activeAsset.kind === 'video';

  const modalNode = (
    <div
      data-testid="media-preview-lightbox-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Xem trước ${isVideo ? 'video' : 'ảnh'}: ${activeAsset.fileName}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl overflow-hidden text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-4 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-900/95">
          <div className="flex items-center gap-2 min-w-0">
            {isVideo ? (
              <Film className="w-4 h-4 text-violet-400 shrink-0" />
            ) : (
              <ImageIcon className="w-4 h-4 text-sky-400 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h4
                  data-testid="lightbox-asset-filename"
                  className="text-xs sm:text-sm font-bold text-white truncate"
                  title={activeAsset.fileName}
                >
                  {activeAsset.fileName}
                </h4>
                <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-800 text-slate-300 border border-slate-700 shrink-0">
                  {activeAsset.slotKey}
                </span>
                {items.length > 1 && (
                  <span
                    data-testid="lightbox-counter"
                    className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-indigo-950 text-indigo-200 border border-indigo-800 shrink-0"
                  >
                    {activeIndex + 1}/{items.length}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {isVideo ? 'Video' : 'Hình ảnh'} · {(activeAsset.sizeBytes / 1024).toFixed(1)} KB
                {activeAsset.aspectRatio ? ` · ${activeAsset.aspectRatio}` : ''}
                {activeAsset.durationSec ? ` · ${activeAsset.durationSec}s` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!isVideo && activeUrl && (
              <button
                type="button"
                data-testid="lightbox-zoom-toggle-btn"
                onClick={() => setIsZoomed((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700"
              >
                {isZoomed ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Thu vừa khung</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Phóng to</span>
                  </>
                )}
              </button>
            )}

            {onDownloadAsset && (activeUrl || activeAsset.driveFileId) && (
              <button
                type="button"
                data-testid="lightbox-download-btn"
                onClick={() => onDownloadAsset(activeAsset)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Tải về</span>
              </button>
            )}

            {activeAsset.driveWebViewLink && (
              <a
                href={activeAsset.driveWebViewLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Mở Drive</span>
              </a>
            )}

            <button
              type="button"
              data-testid="lightbox-close-btn"
              aria-label="Đóng xem trước"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-600 text-slate-200 hover:text-white text-xs font-semibold border border-slate-700 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Đóng</span>
            </button>
          </div>
        </div>

        {/* Main Media Stage */}
        <div
          className={`relative flex-1 min-h-[280px] bg-slate-950 flex items-center justify-center p-3 sm:p-4 ${
            isZoomed ? 'overflow-auto' : 'overflow-hidden'
          }`}
        >
          {items.length > 1 && prevAsset && (
            <button
              type="button"
              data-testid="lightbox-prev-btn"
              aria-label="Xem tệp trước"
              onClick={() => onSelectAsset(prevAsset)}
              className="absolute left-3 top-1/2 -translate-y-1/2 z-10 p-2 rounded-full bg-slate-900/85 hover:bg-slate-800 text-white border border-slate-700 shadow-lg transition-colors"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          {isLoadingPreview ? (
            <div className="flex flex-col items-center gap-2 text-slate-300 text-xs py-10">
              <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
              <span>Đang tải luồng xem trước...</span>
            </div>
          ) : previewError ? (
            <div className="max-w-md text-center text-xs text-rose-300 bg-rose-950/50 border border-rose-800 rounded-xl p-4">
              {previewError}
            </div>
          ) : activeUrl ? (
            isVideo ? (
              <video
                key={activeAsset.id}
                src={activeUrl}
                controls
                autoPlay
                playsInline
                data-testid="lightbox-video-player"
                className="max-h-[68vh] max-w-full rounded-lg shadow-xl bg-black"
              />
            ) : (
              <img
                key={activeAsset.id}
                src={activeUrl}
                alt={activeAsset.fileName}
                data-testid="lightbox-image-viewer"
                onClick={() => setIsZoomed((prev) => !prev)}
                className={`rounded-lg shadow-xl transition-transform cursor-zoom-in ${
                  isZoomed
                    ? 'max-w-none max-h-none w-auto h-auto cursor-zoom-out'
                    : 'max-h-[68vh] max-w-full object-contain'
                }`}
              />
            )
          ) : (
            <div className="text-xs text-slate-400 italic py-10">
              Chưa có luồng phát cục bộ cho tệp này.
            </div>
          )}

          {items.length > 1 && nextAsset && (
            <button
              type="button"
              data-testid="lightbox-next-btn"
              aria-label="Xem tệp tiếp theo"
              onClick={() => onSelectAsset(nextAsset)}
              className="absolute right-3 top-1/2 -translate-y-1/2 z-10 p-2 rounded-full bg-slate-900/85 hover:bg-slate-800 text-white border border-slate-700 shadow-lg transition-colors"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Bottom Thumbnails / Switcher when multiple image/video items exist */}
        {items.length > 1 && (
          <div
            data-testid="lightbox-thumbnail-strip"
            className="shrink-0 px-4 py-2 border-t border-slate-800 bg-slate-900/95 flex items-center gap-2 overflow-x-auto"
          >
            {items.map((itemAsset) => {
              const thumbUrl = resolvePreviewUrl(itemAsset);
              const isCurrent = itemAsset.id === activeAsset.id;
              return (
                <button
                  key={itemAsset.id}
                  type="button"
                  data-testid={`lightbox-thumb-btn-${itemAsset.slotKey}`}
                  onClick={() => onSelectAsset(itemAsset)}
                  className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-left transition-all shrink-0 ${
                    isCurrent
                      ? 'border-indigo-400 bg-indigo-950/70 text-white ring-1 ring-indigo-400'
                      : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {thumbUrl && itemAsset.kind === 'image' ? (
                    <img
                      src={thumbUrl}
                      alt={itemAsset.fileName}
                      className="w-7 h-7 rounded object-cover shrink-0 bg-slate-950"
                    />
                  ) : (
                    <span className="w-7 h-7 rounded bg-slate-950 flex items-center justify-center shrink-0">
                      {itemAsset.kind === 'video' ? (
                        <Film className="w-3.5 h-3.5 text-violet-400" />
                      ) : (
                        <ImageIcon className="w-3.5 h-3.5 text-sky-400" />
                      )}
                    </span>
                  )}
                  <span className="text-[11px] font-medium max-w-[120px] truncate">
                    {itemAsset.slotKey}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
};
