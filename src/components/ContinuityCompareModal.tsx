import React from 'react';
import { Columns2, X } from 'lucide-react';
import { ChannelCharacter } from '../types/domain';
import { CleanSceneFrame } from '../utils/cleanFrameStoryboard';

export interface ContinuityCompareModalProps {
  frame: CleanSceneFrame;
  frameImageUrl: string | null;
  anchorFrame: CleanSceneFrame | null;
  anchorImageUrl: string | null;
  characters: ChannelCharacter[];
  characterSheetUrls: Record<string, string>;
  onClose: () => void;
}

export const ContinuityCompareModal: React.FC<ContinuityCompareModalProps> = ({
  frame,
  frameImageUrl,
  anchorFrame,
  anchorImageUrl,
  characters,
  characterSheetUrls,
  onClose
}) => {
  const presentCodes = new Set(
    (frame.charactersPresent || []).map((c) => c.trim().toUpperCase())
  );
  const relevantChars = characters.filter((c) =>
    presentCodes.size > 0 ? presentCodes.has(c.code.toUpperCase()) : Boolean(characterSheetUrls[c.id])
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="continuity-compare-modal"
      aria-label={`So sánh đồng nhất cho ${frame.label}`}
      className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-5xl w-full max-h-[88vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-[#2A3240] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Columns2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              So sánh đồng nhất — {frame.label}
            </h4>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng so sánh đồng nhất"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1F2631]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Column 1: Character Reference Sheets */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              1. Ảnh Chuẩn Nhân vật ({relevantChars.length})
            </div>
            {relevantChars.length === 0 ? (
              <div className="h-[220px] rounded-lg border border-dashed border-slate-300 dark:border-[#394457] flex items-center justify-center text-xs text-slate-500 p-4 text-center">
                Chưa gắn ảnh chuẩn nhân vật cho góc quay này.
              </div>
            ) : (
              <div className="space-y-2.5">
                {relevantChars.map((ch) => (
                  <div
                    key={ch.id}
                    className="rounded-lg border border-slate-200 dark:border-[#2A3240] overflow-hidden"
                  >
                    <div className="px-2.5 py-1.5 bg-slate-50 dark:bg-[#1C222D] text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-between">
                      <span className="font-mono">{ch.code}</span>
                      <span className="truncate">{ch.name}</span>
                    </div>
                    <div className="h-[150px] bg-slate-950 flex items-center justify-center">
                      {characterSheetUrls[ch.id] ? (
                        <img
                          src={characterSheetUrls[ch.id]}
                          alt={`${ch.code} ${ch.name}`}
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] text-slate-400">Chưa có ảnh chuẩn</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Column 2: Scene Master Anchor (1A) */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              2. Ảnh Neo Bối cảnh ({anchorFrame?.shotCode || (anchorFrame ? `${anchorFrame.sceneNumber}A` : 'Master')})
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-[#2A3240] overflow-hidden">
              <div className="h-[260px] bg-slate-950 flex items-center justify-center">
                {anchorImageUrl ? (
                  <img
                    src={anchorImageUrl}
                    alt={anchorFrame?.label || 'Master Anchor'}
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-slate-400 px-4 text-center">
                    Chưa có ảnh Neo bối cảnh cho cảnh này
                  </span>
                )}
              </div>
              {anchorFrame?.spatialBlocking && (
                <div className="px-2.5 py-2 bg-slate-50 dark:bg-[#1C222D] border-t border-slate-200 dark:border-[#2A3240] text-[11px] text-slate-600 dark:text-slate-400">
                  <strong className="text-slate-800 dark:text-slate-200">Trục 180°: </strong>
                  {anchorFrame.spatialBlocking}
                </div>
              )}
            </div>
          </div>

          {/* Column 3: Current Shot */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              3. Góc quay hiện tại ({frame.shotCode || frame.label})
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-[#2A3240] overflow-hidden">
              <div className="h-[260px] bg-slate-950 flex items-center justify-center">
                {frameImageUrl ? (
                  <img
                    src={frameImageUrl}
                    alt={frame.label}
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-slate-400 px-4 text-center">
                    Chưa tạo ảnh cho góc quay này
                  </span>
                )}
              </div>
              {frame.spatialBlocking && (
                <div className="px-2.5 py-2 bg-slate-50 dark:bg-[#1C222D] border-t border-slate-200 dark:border-[#2A3240] text-[11px] text-slate-600 dark:text-slate-400">
                  <strong className="text-slate-800 dark:text-slate-200">Bố cục góc này: </strong>
                  {frame.spatialBlocking}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
