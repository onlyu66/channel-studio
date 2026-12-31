import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  FileText,
  Layers,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  Wand2,
  X
} from 'lucide-react';
import type {
  CalendarItem,
  ChannelCharacter,
  ChannelLocation,
  ContentGenreId
} from '../types/domain';
import { getFirebaseAuthHeaders } from '../lib/data';
import {
  applyEnrichOnlyResponse,
  extractCharacterGenderAgeSummary,
  formatCharacterOutfitSummaryVi,
  parseRawScreenplay,
  planScreenplaySyncBatch,
  reconcileCharacterCodeChange,
  reconcileLocationCodeChange,
  resetAllCharactersToNew,
  type CharacterUpdatableField,
  type LocationUpdatableField,
  type ParsedRawScreenplay,
  type RawScreenplayEnrichResponse,
  type ScreenplaySyncPlan
} from '../utils/rawScreenplayConverter';

export interface RawScreenplayConverterModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: CalendarItem;
  channelId: string;
  ownerId: string;
  platformId: string;
  defaultGenreId: ContentGenreId;
  defaultFormatId: string;
  nextScriptVersion: number;
  basedOn?: Record<string, number>;
  channelCharacters: ChannelCharacter[];
  channelLocations: ChannelLocation[];
  onCommitSync: (plan: ScreenplaySyncPlan, parsed: ParsedRawScreenplay) => Promise<void>;
}

const CHAR_UPDATABLE_FIELD_LABELS: Array<{ key: CharacterUpdatableField; label: string }> = [
  { key: 'roleVi', label: 'Vai trò / Tính cách' },
  { key: 'visualDnaVi', label: 'DNA ngoại hình (VI)' },
  { key: 'visualDnaEn', label: 'DNA ngoại hình (EN)' },
  { key: 'defaultOutfitEn', label: 'Trang phục mặc định (EN)' },
  { key: 'signaturePropsEn', label: 'Phụ kiện đặc trưng (EN)' },
  { key: 'voiceAccentVi', label: 'Khóa giọng vùng miền (VI)' },
  { key: 'voiceAccentEn', label: 'Khóa giọng vùng miền (EN)' },
  { key: 'voiceStyleVi', label: 'Phong cách giọng' }
];

const LOC_UPDATABLE_FIELD_LABELS: Array<{ key: LocationUpdatableField; label: string }> = [
  { key: 'settingDnaVi', label: 'DNA bối cảnh (VI)' },
  { key: 'settingDnaEn', label: 'DNA bối cảnh (EN)' },
  { key: 'lightingTimeEn', label: 'Ánh sáng / Thời điểm (EN)' },
  { key: 'keyPropsEn', label: 'Đạo cụ chính (EN)' },
  { key: 'colorPaletteEn', label: 'Bảng màu (EN)' }
];

const SAMPLE_RAW_SCREENPLAY = `TIÊU ĐỀ: Con dâu lên cơn đau đẻ, mẹ chồng mê tín bắt nhịn qua giao thừa vì sợ đẻ giờ xấu xung khắc cả nhà

BỐI CẢNH CHUNG:
- Địa điểm: Phòng khách nhà cấp 4 nông thôn
- Không gian: Tường sơn trắng ngà ám xám xanh, nền gạch men vân sáng. Giữa phòng có bàn trà gỗ mặt kính và bộ ghế gỗ có nệm màu be.
- Thời gian: Đêm giao thừa, hơn 23 giờ
- Ánh sáng: Đèn LED trắng ấm trên trần, ánh tivi nhấp nháy, ngoài cửa chính tối
- Không khí: Ngột ngạt, căng thẳng

NHÂN VẬT:
- Hạnh: nữ, 27 tuổi, người Việt Nam, mặt hiền dịu, mặc váy bầu dáng suông dài qua gối màu xanh dương nhạt, phụ kiện: khuyên tai tròn nhỏ, tính cách: chính diện, hiền, thương con, giọng miền Bắc
- Bà Tuyết (Mẹ chồng): nữ, 58 tuổi, người Việt Nam, gương mặt sắc nghiêm nghị, mặc áo dài tay vải cotton màu nâu nhạt, quần vải đen ống rộng, phụ kiện: vòng ngọc ở cổ tay, tính cách: mê tín, gia trưởng, giọng miền Bắc
- Dũng: nam, 30 tuổi, người Việt Nam, dáng cao rắn chắc, mặc áo áo phông cotton cộc tay màu xám xanh cotton gân màu xám xanh và quần đùi kaki màu cát, phụ kiện: đồng hồ đeo tay, tính cách: hiền nhưng quyết đoán, giọng miền Bắc

CẢNH 1 - PHÒNG KHÁCH - ĐÊM GIAO THỪA
(Tiếng pháo hoa vọng lại từ xa, Hạnh ôm bụng nhăn mặt ngồi trên ghế gỗ)
HẠNH: Mẹ ơi, con đau lắm rồi, vỡ ối thật rồi!
BÀ TUYẾT: BÀ TUYẾT: Cố nhịn thêm nửa tiếng qua giao thừa đã, thầy bảo sinh giờ này xung khắc cả nhà!

CẢNH 2 - PHÒNG KHÁCH - ĐÊM GIAO THỪA
(Dũng chạy xe về vội, mở cửa bước vào trong áo ba lỗ dính mồ hôi)
DŨNG: DŨNG: Mẹ tránh ra để con đưa vợ con đi bệnh viện ngay bây giờ!

CẢNH 4 - NÓI VỚI KHÁN GIẢ
(Nhìn thẳng ống kính với ánh mắt chân thành)
DŨNG: Nếu ở vào hoàn cảnh đó, bạn có dám giữ im lặng không? Chia sẻ ý kiến bên dưới nhé!`;

type WizardStep = 'paste' | 'preview' | 'confirm';
type PreviewTab = 'overview' | 'characters' | 'locations' | 'lines';

export const RawScreenplayConverterModal: React.FC<RawScreenplayConverterModalProps> = ({
  isOpen,
  onClose,
  item,
  channelId,
  ownerId,
  platformId,
  defaultGenreId,
  defaultFormatId,
  nextScriptVersion,
  basedOn,
  channelCharacters,
  channelLocations,
  onCommitSync
}) => {
  const [step, setStep] = useState<WizardStep>('paste');
  const [previewTab, setPreviewTab] = useState<PreviewTab>('overview');
  const [rawText, setRawText] = useState('');
  const [parsed, setParsed] = useState<ParsedRawScreenplay | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [contentGenre, setContentGenre] = useState<ContentGenreId>(defaultGenreId || 'short_film_drama');
  const [formatId, setFormatId] = useState<string>(defaultFormatId || 'short_vertical');

  const [aiTier, setAiTier] = useState<'flash' | 'lite' | 'pro'>('flash');
  const [isEnriching, setIsEnriching] = useState(false);
  const [enrichError, setEnrichError] = useState<string | null>(null);
  const [enrichSuccessNote, setEnrichSuccessNote] = useState<string | null>(null);

  const [isCommitting, setIsCommitting] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const hasUnsavedWork = Boolean(parsed || rawText.trim().length > 0);

  useEffect(() => {
    if (!isOpen) {
      setConfirmCloseOpen(false);
      setParseError(null);
      setEnrichError(null);
      setEnrichSuccessNote(null);
      setCommitError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isCommitting || isEnriching) return;
        if (hasUnsavedWork) {
          setConfirmCloseOpen(true);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, hasUnsavedWork, isCommitting, isEnriching, onClose]);

  const syncPlan = useMemo<ScreenplaySyncPlan | null>(() => {
    if (!parsed) return null;
    return planScreenplaySyncBatch({
      parsed,
      ownerId,
      channelId,
      itemId: item.id,
      platformId,
      nextVersion: nextScriptVersion,
      basedOn,
      contentGenre,
      formatId
    });
  }, [parsed, ownerId, channelId, item.id, platformId, nextScriptVersion, basedOn, contentGenre, formatId]);

  if (!isOpen) return null;

  const requestClose = () => {
    if (isCommitting || isEnriching) return;
    if (hasUnsavedWork) {
      setConfirmCloseOpen(true);
    } else {
      onClose();
    }
  };

  const resetAndClose = () => {
    setRawText('');
    setParsed(null);
    setStep('paste');
    setPreviewTab('overview');
    setParseError(null);
    setEnrichError(null);
    setEnrichSuccessNote(null);
    setCommitError(null);
    setConfirmCloseOpen(false);
    onClose();
  };

  const handleRunOfflineParse = () => {
    setParseError(null);
    setEnrichError(null);
    setEnrichSuccessNote(null);
    setCommitError(null);
    if (!rawText.trim()) {
      setParseError('Vui lòng dán nội dung kịch bản thô trước khi tách.');
      return;
    }
    const result = parseRawScreenplay({
      rawText,
      existingCharacters: channelCharacters,
      existingLocations: channelLocations,
      channelId,
      ownerId,
      itemId: item.id,
      platformId,
      defaultGenreId: contentGenre,
      defaultFormatId: formatId
    });
    if (result.scenes.length === 0 && result.dialogueLines.length === 0) {
      setParseError('Chưa nhận diện được dòng CẢNH hoặc lời thoại nào. Hãy kiểm tra định dạng đầu vào.');
      return;
    }
    setParsed(result);
    setStep('preview');
    setPreviewTab('overview');
  };

  const handleRunAiEnrich = async () => {
    if (!parsed) return;
    setIsEnriching(true);
    setEnrichError(null);
    setEnrichSuccessNote(null);
    try {
      const headers = await getFirebaseAuthHeaders(false);
      const res = await fetch('/api/script/enrich-raw', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          tier: aiTier,
          title: parsed.title,
          characters: parsed.characters.map((c) => ({
            code: c.code,
            name: c.name,
            visualDnaVi: c.visualDnaVi,
            voiceAccentVi: c.voiceAccentVi
          })),
          locations: parsed.locations.map((l) => ({
            code: l.code,
            nameVi: l.nameVi,
            settingDnaVi: l.settingDnaVi
          })),
          dialogueLines: parsed.dialogueLines.map((ln) => ({
            index: ln.index,
            scene_no: ln.scene_no,
            speaker_code: ln.speaker_code,
            stage_direction: ln.stage_direction,
            line_vi: ln.line_vi
          }))
        })
      });

      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        modelUsed?: string;
        enrichment?: RawScreenplayEnrichResponse;
      };
      if (!res.ok || !body.ok || !body.enrichment) {
        throw new Error(body.error || `Máy chủ trả lỗi HTTP ${res.status}`);
      }

      const merged = applyEnrichOnlyResponse(parsed, {
        ...body.enrichment,
        modelUsed: body.modelUsed || body.enrichment.modelUsed
      });
      setParsed(merged);
      setEnrichSuccessNote(
        `Đã hoàn thiện bằng ${body.modelUsed || aiTier} (Enrich-only: giữ nguyên toàn bộ lời thoại, mã nhân vật và số cảnh).`
      );
    } catch (err) {
      setEnrichError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsEnriching(false);
    }
  };

  const handleCommit = async () => {
    if (!syncPlan || !parsed) return;
    setIsCommitting(true);
    setCommitError(null);
    try {
      await onCommitSync(syncPlan, parsed);
      resetAndClose();
    } catch (err) {
      setCommitError(
        err instanceof Error
          ? `${err.message} (ID nháp được giữ nguyên — bạn có thể bấm Thử lại an toàn mà không bị trùng dữ liệu.)`
          : 'Không thể lưu đồng bộ. ID nháp được giữ nguyên để bạn thử lại an toàn.'
      );
    } finally {
      setIsCommitting(false);
    }
  };

  const toggleCharUpdateField = (draftKey: string, field: CharacterUpdatableField) => {
    if (!parsed) return;
    const ch = parsed.characters.find((c) => c.draftKey === draftKey);
    if (!ch) return;
    const nextFields = ch.updateFields.includes(field)
      ? ch.updateFields.filter((f) => f !== field)
      : [...ch.updateFields, field];
    setParsed(reconcileCharacterCodeChange(parsed, draftKey, { updateFields: nextFields }));
  };

  const toggleLocUpdateField = (draftKey: string, field: LocationUpdatableField) => {
    if (!parsed) return;
    const loc = parsed.locations.find((l) => l.draftKey === draftKey);
    if (!loc) return;
    const nextFields = loc.updateFields.includes(field)
      ? loc.updateFields.filter((f) => f !== field)
      : [...loc.updateFields, field];
    setParsed(reconcileLocationCodeChange(parsed, draftKey, { updateFields: nextFields }));
  };

  const formatExistingCharacterOptionLabel = (existing: ChannelCharacter): string => {
    const info = extractCharacterGenderAgeSummary({
      name: existing.name,
      roleVi: existing.roleVi,
      visualDnaVi: existing.visualDnaVi,
      visualDnaEn: existing.visualDnaEn
    });
    const outfitHint = formatCharacterOutfitSummaryVi(existing);
    const metaParts = [info.badgeVi, outfitHint].filter(Boolean);
    return `${existing.code} · ${existing.name}${metaParts.length > 0 ? ` — ${metaParts.join(' · ')}` : ''}`;
  };

  const handleCreateAllNewForEpisode = () => {
    if (!parsed) return;
    setParsed(resetAllCharactersToNew(parsed, channelCharacters));
  };

  const handleChangeCharMatch = (draftKey: string, nextMatchedId: string) => {
    if (!parsed) return;
    const ch = parsed.characters.find((c) => c.draftKey === draftKey);
    if (!ch) return;
    if (!nextMatchedId) {
      const usedCodes = new Set([
        ...channelCharacters.map((c) => c.code.toUpperCase()),
        ...parsed.characters.filter((c) => c.draftKey !== draftKey).map((c) => c.code.toUpperCase())
      ]);
      let maxIdx = 0;
      usedCodes.forEach((code) => {
        const m = code.match(/^CHAR_0*(\d+)$/);
        if (m) maxIdx = Math.max(maxIdx, Number.parseInt(m[1], 10));
      });
      const freshCode = `CHAR_${String(maxIdx + 1).padStart(2, '0')}`;
      setParsed(
        reconcileCharacterCodeChange(parsed, draftKey, {
          code: freshCode,
          speakerName: ch.name,
          matchedCharacterId: null,
          matchReasonVi: 'Tạo mới trong thư viện kênh',
          updateFields: []
        })
      );
      return;
    }
    const existing = channelCharacters.find((c) => c.id === nextMatchedId);
    if (!existing) return;
    setParsed(
      reconcileCharacterCodeChange(parsed, draftKey, {
        code: existing.code,
        speakerName: existing.name,
        matchedCharacterId: existing.id,
        matchReasonVi: `Ghép tay với "${existing.name}" (${existing.code})`,
        updateFields: []
      })
    );
  };

  const handleChangeLocMatch = (draftKey: string, nextMatchedId: string) => {
    if (!parsed) return;
    if (!nextMatchedId) {
      const usedCodes = new Set([
        ...channelLocations.map((l) => l.code.toUpperCase()),
        ...parsed.locations.filter((l) => l.draftKey !== draftKey).map((l) => l.code.toUpperCase())
      ]);
      let maxIdx = 0;
      usedCodes.forEach((code) => {
        const m = code.match(/^LOC_0*(\d+)$/);
        if (m) maxIdx = Math.max(maxIdx, Number.parseInt(m[1], 10));
      });
      const freshCode = `LOC_${String(maxIdx + 1).padStart(2, '0')}`;
      setParsed(
        reconcileLocationCodeChange(parsed, draftKey, {
          code: freshCode,
          matchedLocationId: null,
          matchReasonVi: 'Tạo mới trong thư viện kênh',
          updateFields: []
        })
      );
      return;
    }
    const existing = channelLocations.find((l) => l.id === nextMatchedId);
    if (!existing) return;
    setParsed(
      reconcileLocationCodeChange(parsed, draftKey, {
        code: existing.code,
        matchedLocationId: existing.id,
        matchReasonVi: `Ghép tay với "${existing.nameVi}" (${existing.code})`,
        updateFields: []
      })
    );
  };

  const updateDialogueLine = (
    idx: number,
    patch: Partial<{ speaker_code: string; emotion_tone: string; stage_direction: string; line_vi: string }>
  ) => {
    if (!parsed) return;
    setParsed({
      ...parsed,
      dialogueLines: parsed.dialogueLines.map((ln) => {
        if (ln.index !== idx) return ln;
        const nextLineVi = patch.line_vi !== undefined ? patch.line_vi : ln.line_vi;
        const nextSpeaker = patch.speaker_code !== undefined ? patch.speaker_code : ln.speaker_code;
        return {
          ...ln,
          ...patch,
          isSilent: nextSpeaker.trim().toUpperCase() === 'SILENT',
          wordCount: nextLineVi.trim() ? nextLineVi.trim().split(/\s+/).length : 0
        };
      })
    });
  };

  const warningCount = parsed?.warnings.filter((w) => w.severity === 'warning' || w.severity === 'error').length || 0;
  const silentCount = parsed?.dialogueLines.filter((d) => d.isSilent).length || 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-3 sm:p-5"
      onMouseDown={(e) => {
        // Chỉ cho đóng khi click backdrop nếu chưa có dữ liệu đã nhập/phân tích
        if (e.target === e.currentTarget && !hasUnsavedWork && !isCommitting && !isEnriching) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Convert kịch bản thô sang Bước 4"
    >
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#0D1117] border border-slate-200 dark:border-[#30363D] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-[#30363D] bg-slate-50/80 dark:bg-[#161B22]">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Wand2 className="w-4.5 h-4.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="truncate">Convert kịch bản thô → Bước 4 & Đồng bộ thư viện</span>
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 truncate">
              Mục lịch: {item.topic} · Tách nhanh offline (0đ) + tùy chọn AI hoàn thiện Enrich-only
            </p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            disabled={isCommitting || isEnriching}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-[#21262D] disabled:opacity-40 transition-colors"
            aria-label="Đóng hộp thoại"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Inline close guard confirmation */}
        {confirmCloseOpen && (
          <div className="px-5 py-3 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-700/50 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-medium text-amber-900 dark:text-amber-200">
              Bạn đang có dữ liệu kịch bản đã phân tích/chỉnh sửa. Đóng cửa sổ sẽ hủy bản nháp hiện tại.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmCloseOpen(false)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#21262D]"
              >
                Tiếp tục làm việc
              </button>
              <button
                type="button"
                onClick={resetAndClose}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-700 text-white"
              >
                Đóng & hủy nháp
              </button>
            </div>
          </div>
        )}

        {/* Stepper */}
        <div className="px-5 py-2.5 border-b border-slate-200 dark:border-[#30363D] flex items-center gap-2 text-xs overflow-x-auto">
          <button
            type="button"
            onClick={() => setStep('paste')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium whitespace-nowrap ${
              step === 'paste'
                ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <span>1. Dán kịch bản</span>
          </button>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <button
            type="button"
            disabled={!parsed}
            onClick={() => parsed && setStep('preview')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium whitespace-nowrap disabled:opacity-40 ${
              step === 'preview'
                ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <span>2. Xem trước & So khớp</span>
          </button>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <button
            type="button"
            disabled={!parsed}
            onClick={() => parsed && setStep('confirm')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium whitespace-nowrap disabled:opacity-40 ${
              step === 'confirm'
                ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <span>3. Lưu & Đồng bộ (WriteBatch)</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {step === 'paste' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Dán kịch bản thô tiếng Việt (TIÊU ĐỀ, BỐI CẢNH CHUNG, NHÂN VẬT, CẢNH X...)
                </label>
                <button
                  type="button"
                  onClick={() => setRawText(SAMPLE_RAW_SCREENPLAY)}
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Nạp kịch bản mẫu để thử nhanh
                </button>
              </div>

              <textarea
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                rows={15}
                placeholder={`TIÊU ĐỀ: ...\n\nBỐI CẢNH CHUNG:\n- Địa điểm: ...\n\nNHÂN VẬT:\n- Hạnh: nữ, 27 tuổi, ..., giọng miền Bắc\n\nCẢNH 1 - PHÒNG KHÁCH - ĐÊM\n(Chỉ dẫn hành động...)\nHẠNH: Lời thoại...`}
                className="w-full rounded-xl border border-slate-300 dark:border-[#30363D] bg-white dark:bg-[#0D1117] px-3.5 py-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 font-mono leading-relaxed"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Thể loại nội dung
                  </label>
                  <select
                    value={contentGenre}
                    onChange={(e) => setContentGenre(e.target.value as ContentGenreId)}
                    className="w-full rounded-lg border border-slate-300 dark:border-[#30363D] bg-white dark:bg-[#161B22] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="short_film_drama">Phim ngắn / Drama đời thường</option>
                    <option value="storytelling_doc">Kể chuyện / Phóng sự ngắn</option>
                    <option value="tips_howto">Mẹo vặt / Hướng dẫn</option>
                    <option value="vlog_lifestyle">Vlog / Đời sống</option>
                    <option value="product_review">Đánh giá sản phẩm</option>
                    <option value="auto_from_profile">Tự động theo hồ sơ kênh</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Định dạng video
                  </label>
                  <input
                    type="text"
                    value={formatId}
                    onChange={(e) => setFormatId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-[#30363D] bg-white dark:bg-[#161B22] px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {parseError && (
                <div className="rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
                  {parseError}
                </div>
              )}
            </div>
          )}

          {step === 'preview' && parsed && (
            <div className="space-y-4">
              {/* Enrich-only AI Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-[#30363D] bg-slate-50/70 dark:bg-[#161B22] px-4 py-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {parsed.title}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    {parsed.characters.length} nhân vật · {parsed.locations.length} bối cảnh · {parsed.scenes.length} cảnh · {parsed.dialogueLines.length} dòng ({silentCount} beat câm SILENT)
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={aiTier}
                    onChange={(e) => setAiTier(e.target.value as 'flash' | 'lite' | 'pro')}
                    disabled={isEnriching}
                    className="rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#0D1117] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
                  >
                    <option value="flash">Tầng FLASH</option>
                    <option value="lite">Tầng LITE</option>
                    <option value="pro">Tầng PRO</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleRunAiEnrich()}
                    disabled={isEnriching}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-xs font-medium text-white transition-colors"
                  >
                    {isEnriching ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{isEnriching ? 'Đang hoàn thiện...' : 'AI hoàn thiện (Enrich-only)'}</span>
                  </button>
                </div>
              </div>

              {enrichError && (
                <div className="rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
                  {enrichError}
                </div>
              )}
              {enrichSuccessNote && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{enrichSuccessNote}</span>
                </div>
              )}

              {/* Preview Tabs */}
              <div className="flex items-center gap-1 border-b border-slate-200 dark:border-[#30363D] overflow-x-auto">
                {[
                  { id: 'overview', label: `Tổng quan & Cảnh báo (${warningCount})`, icon: AlertTriangle },
                  { id: 'characters', label: `Nhân vật (${parsed.characters.length})`, icon: Users },
                  { id: 'locations', label: `Bối cảnh (${parsed.locations.length})`, icon: MapPin },
                  { id: 'lines', label: `Cảnh & Lời thoại (${parsed.dialogueLines.length})`, icon: FileText }
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = previewTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewTab(tab.id as PreviewTab)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 whitespace-nowrap transition-colors ${
                        active
                          ? 'border-indigo-600 text-indigo-700 dark:text-indigo-300 dark:border-indigo-400'
                          : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Overview Tab */}
              {previewTab === 'overview' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Bảng Ánh xạ nhân vật trực tiếp ngay trên màn Preview */}
                  {parsed.characters.length > 0 && (
                    <div
                      data-testid="raw-converter-char-mapping-table"
                      className="md:col-span-2 rounded-xl border border-slate-200 dark:border-[#30363D] overflow-hidden"
                    >
                      <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#161B22] border-b border-slate-200 dark:border-[#30363D] flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                            <span>Ánh xạ nhân vật trước khi lưu Bước 4 ({parsed.characters.length})</span>
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Đổi dropdown sẽ tự cập nhật lại toàn bộ speaker_code trong lời thoại
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="raw-converter-create-all-new-btn"
                          onClick={handleCreateAllNewForEpisode}
                          disabled={parsed.characters.every((c) => !c.matchedCharacterId)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800/70 bg-white dark:bg-[#0D1117] px-2.5 py-1.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                        >
                          <Users className="w-3 h-3" />
                          <span>Tạo mới tất cả cho tập này</span>
                        </button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-slate-50/60 dark:bg-[#0D1117] text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-[#30363D]">
                            <tr>
                              <th className="px-4 py-2 font-medium">Nhân vật trong kịch bản</th>
                              <th className="px-3 py-2 font-medium">Giới tính / Tuổi</th>
                              <th className="px-3 py-2 font-medium">Số dòng thoại</th>
                              <th className="px-4 py-2 font-medium">Ánh xạ Character Bible</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-[#30363D]">
                            {parsed.characters.map((ch) => {
                              const info = extractCharacterGenderAgeSummary({
                                name: ch.name,
                                roleVi: ch.roleVi,
                                visualDnaVi: ch.rawDescriptionVi || ch.visualDnaVi,
                                visualDnaEn: ch.visualDnaEn
                              });
                              const lineCount = parsed.dialogueLines.filter(
                                (ln) => !ln.isSilent && ln.speaker_code === ch.code
                              ).length;
                              const matchedBibleChar = ch.matchedCharacterId
                                ? channelCharacters.find((c) => c.id === ch.matchedCharacterId) || null
                                : null;
                              const matchedSummary = matchedBibleChar
                                ? formatCharacterOutfitSummaryVi(matchedBibleChar)
                                : '';
                              return (
                                <tr key={ch.draftKey} className="bg-white dark:bg-[#0D1117]">
                                  <td className="px-4 py-2.5 align-top">
                                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                                      {ch.name}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                                      {ch.matchReasonVi}
                                    </div>
                                  </td>
                                  <td className="px-3 py-2.5 align-top text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                    {info.badgeVi || 'Chưa rõ'}
                                  </td>
                                  <td className="px-3 py-2.5 align-top text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                                    {lineCount} dòng
                                  </td>
                                  <td className="px-4 py-2.5 align-top">
                                    <select
                                      data-testid={`char-mapping-select-${ch.draftKey}`}
                                      value={ch.matchedCharacterId || ''}
                                      onChange={(e) => handleChangeCharMatch(ch.draftKey, e.target.value)}
                                      className="w-full min-w-[240px] max-w-[420px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
                                    >
                                      <option value="">
                                        + Tạo nhân vật mới ({ch.code})
                                      </option>
                                      {channelCharacters.map((existing) => (
                                        <option key={existing.id} value={existing.id}>
                                          {formatExistingCharacterOptionLabel(existing)}
                                        </option>
                                      ))}
                                    </select>
                                    {matchedBibleChar && matchedSummary && (
                                      <p
                                        data-testid={`char-mapping-bible-summary-${ch.draftKey}`}
                                        className="mt-1 text-[11px] text-amber-800 dark:text-amber-300 max-w-[420px] leading-snug"
                                      >
                                        Hồ sơ cũ ({matchedBibleChar.code}): {matchedSummary}
                                      </p>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  <div className="rounded-xl border border-slate-200 dark:border-[#30363D] p-4 space-y-2.5">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Tự động làm sạch ({parsed.autoFixes.length})
                    </h3>
                    {parsed.autoFixes.length === 0 ? (
                      <p className="text-xs text-slate-500">Không phát hiện lỗi lặp tên, lặp chữ hay nhảy số cảnh.</p>
                    ) : (
                      <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                        {parsed.autoFixes.map((fix) => (
                          <li key={fix.id} className="border-l-2 border-emerald-500 pl-2.5 py-0.5">
                            <span className="font-medium">{fix.labelVi}</span>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {fix.before} → {fix.after}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-[#30363D] p-4 space-y-2.5">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Cảnh báo & lưu ý ({parsed.warnings.length})
                    </h3>
                    {parsed.warnings.length === 0 ? (
                      <p className="text-xs text-slate-500">Kịch bản sạch, sẵn sàng lưu.</p>
                    ) : (
                      <ul className="space-y-1.5 text-xs">
                        {parsed.warnings.map((w) => (
                          <li
                            key={w.id}
                            className={`border-l-2 pl-2.5 py-0.5 ${
                              w.severity === 'error'
                                ? 'border-rose-500 text-rose-800 dark:text-rose-200'
                                : w.severity === 'warning'
                                  ? 'border-amber-500 text-amber-900 dark:text-amber-200'
                                  : 'border-sky-500 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {w.messageVi}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {parsed.ctaText && (
                    <div className="md:col-span-2 rounded-xl border border-slate-200 dark:border-[#30363D] p-4">
                      <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-1">
                        Đoạn nói với khán giả → Tự ánh xạ vào script.cta
                      </h3>
                      <p className="text-xs text-slate-700 dark:text-slate-300">{parsed.ctaText}</p>
                    </div>
                  )}
                </div>
              )}

              {/* Characters Tab */}
              {previewTab === 'characters' && (
                <div className="space-y-3">
                  {parsed.characters.map((ch) => {
                    const isMatched = Boolean(ch.matchedCharacterId);
                    return (
                      <div
                        key={ch.draftKey}
                        className="rounded-xl border border-slate-200 dark:border-[#30363D] p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={ch.includeInSync}
                              onChange={(e) =>
                                setParsed(
                                  reconcileCharacterCodeChange(parsed, ch.draftKey, {
                                    includeInSync: e.target.checked
                                  })
                                )
                              }
                              className="rounded border-slate-300"
                            />
                            <input
                              type="text"
                              value={ch.code}
                              onChange={(e) =>
                                setParsed(
                                  reconcileCharacterCodeChange(parsed, ch.draftKey, {
                                    code: e.target.value
                                  })
                                )
                              }
                              className="w-24 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] px-2 py-1 text-xs font-mono font-semibold text-slate-900 dark:text-slate-100"
                              title="Đổi mã sẽ tự động đồng bộ lại toàn bộ speaker_code trong bảng lời thoại"
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {ch.name}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {ch.voiceAccentVi || 'Chưa khóa giọng vùng'} · Bí danh: {ch.aliases.join(', ')}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-col items-end gap-1 max-w-sm">
                            <select
                              value={ch.matchedCharacterId || ''}
                              onChange={(e) => handleChangeCharMatch(ch.draftKey, e.target.value)}
                              className="rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 max-w-sm"
                            >
                              <option value="">+ Tạo nhân vật mới ({ch.code})</option>
                              {channelCharacters.map((existing) => (
                                <option key={existing.id} value={existing.id}>
                                  {formatExistingCharacterOptionLabel(existing)}
                                </option>
                              ))}
                            </select>
                            {isMatched && (() => {
                              const matchedChar = channelCharacters.find((c) => c.id === ch.matchedCharacterId);
                              const summary = matchedChar ? formatCharacterOutfitSummaryVi(matchedChar) : '';
                              return matchedChar && summary ? (
                                <p className="text-[11px] text-amber-800 dark:text-amber-300 text-right leading-snug">
                                  Hồ sơ cũ ({matchedChar.code}): {summary}
                                </p>
                              ) : null;
                            })()}
                          </div>
                        </div>

                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {ch.visualDnaVi}
                        </p>

                        {ch.visualDnaEn && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 rounded-lg px-3 py-2">
                            <span className="font-semibold">DNA (EN):</span> {ch.visualDnaEn}
                          </div>
                        )}

                        {isMatched && ch.includeInSync && (
                          <div className="pt-2 border-t border-slate-200 dark:border-[#30363D]">
                            <p className="text-[11px] font-medium text-amber-800 dark:text-amber-200 mb-2">
                              Đã khớp thư viện ({ch.matchReasonVi}). Không tích trường nào = giữ nguyên 100% ảnh chuẩn, mã & dữ liệu cũ (bỏ qua lệnh update):
                            </p>
                            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                              {CHAR_UPDATABLE_FIELD_LABELS.map((f) => (
                                <label
                                  key={f.key}
                                  className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={ch.updateFields.includes(f.key)}
                                    onChange={() => toggleCharUpdateField(ch.draftKey, f.key)}
                                    className="rounded border-slate-300"
                                  />
                                  <span>{f.label}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Locations Tab */}
              {previewTab === 'locations' && (
                <div className="space-y-3">
                  {parsed.locations.map((loc) => {
                    const isMatched = Boolean(loc.matchedLocationId);
                    return (
                      <div
                        key={loc.draftKey}
                        className="rounded-xl border border-slate-200 dark:border-[#30363D] p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={loc.includeInSync}
                              onChange={(e) =>
                                setParsed(
                                  reconcileLocationCodeChange(parsed, loc.draftKey, {
                                    includeInSync: e.target.checked
                                  })
                                )
                              }
                              className="rounded border-slate-300"
                            />
                            <input
                              type="text"
                              value={loc.code}
                              onChange={(e) =>
                                setParsed(
                                  reconcileLocationCodeChange(parsed, loc.draftKey, {
                                    code: e.target.value
                                  })
                                )
                              }
                              className="w-24 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] px-2 py-1 text-xs font-mono font-semibold text-slate-900 dark:text-slate-100"
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {loc.nameVi}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {loc.sceneNumbers.length > 0
                                  ? `Dùng ở cảnh: ${loc.sceneNumbers.join(', ')}`
                                  : 'Bối cảnh chung'}
                              </p>
                            </div>
                          </div>

                          <select
                            value={loc.matchedLocationId || ''}
                            onChange={(e) => handleChangeLocMatch(loc.draftKey, e.target.value)}
                            className="rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 max-w-xs"
                          >
                            <option value="">Tạo bối cảnh mới ({loc.code})</option>
                            {channelLocations.map((existing) => (
                              <option key={existing.id} value={existing.id}>
                                Ghép: {existing.code} — {existing.nameVi}
                              </option>
                            ))}
                          </select>
                        </div>

                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {loc.settingDnaVi}
                        </p>

                        {loc.settingDnaEn && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 rounded-lg px-3 py-2">
                            <span className="font-semibold">Setting DNA (EN):</span> {loc.settingDnaEn}
                          </div>
                        )}

                        {isMatched && loc.includeInSync && (
                          <div className="pt-2 border-t border-slate-200 dark:border-[#30363D]">
                            <p className="text-[11px] font-medium text-amber-800 dark:text-amber-200 mb-2">
                              Đã khớp thư viện ({loc.matchReasonVi}). Không tích trường nào = giữ nguyên ảnh Plate, mã & dữ liệu cũ (bỏ qua lệnh update):
                            </p>
                            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                              {LOC_UPDATABLE_FIELD_LABELS.map((f) => (
                                <label
                                  key={f.key}
                                  className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={loc.updateFields.includes(f.key)}
                                    onChange={() => toggleLocUpdateField(loc.draftKey, f.key)}
                                    className="rounded border-slate-300"
                                  />
                                  <span>{f.label}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Scenes & Dialogue Lines Tab */}
              {previewTab === 'lines' && (
                <div className="space-y-4">
                  {parsed.scenes.map((scene) => {
                    const sceneLines = parsed.dialogueLines.filter((l) => l.scene_no === scene.sceneNo);
                    return (
                      <div
                        key={scene.sceneNo}
                        className="rounded-xl border border-slate-200 dark:border-[#30363D] overflow-hidden"
                      >
                        <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#161B22] border-b border-slate-200 dark:border-[#30363D] flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Cảnh {scene.sceneNo}
                            {scene.originalSceneNo !== scene.sceneNo
                              ? ` (gốc: Cảnh ${scene.originalSceneNo})`
                              : ''}{' '}
                            — {scene.locationName} ({scene.locationCode})
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {scene.isDirectToCamera ? 'Nói với khán giả (CTA)' : scene.timeLabel || 'Cảnh truyện'}
                          </span>
                        </div>

                        <div className="divide-y divide-slate-200 dark:divide-[#30363D]">
                          {sceneLines.map((ln) => (
                            <div
                              key={ln.index}
                              className={`p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-start ${
                                ln.isSilent ? 'bg-slate-50/50 dark:bg-[#161B22]/40' : ''
                              }`}
                            >
                              <div className="sm:col-span-2">
                                <input
                                  type="text"
                                  value={ln.speaker_code}
                                  onChange={(e) =>
                                    updateDialogueLine(ln.index, {
                                      speaker_code: e.target.value.toUpperCase()
                                    })
                                  }
                                  className="w-full rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#0D1117] px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
                                />
                                <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                                  {ln.isSilent ? 'Beat câm (bỏ qua TTS)' : ln.speaker_name}
                                </div>
                              </div>
                              <div className="sm:col-span-3 space-y-1">
                                <input
                                  type="text"
                                  value={ln.emotion_tone}
                                  onChange={(e) =>
                                    updateDialogueLine(ln.index, { emotion_tone: e.target.value })
                                  }
                                  placeholder="Cảm xúc / giọng điệu"
                                  className="w-full rounded-md border border-slate-200 dark:border-[#30363D] bg-white dark:bg-[#0D1117] px-2 py-1 text-xs text-slate-700 dark:text-slate-300"
                                />
                                <input
                                  type="text"
                                  value={ln.stage_direction}
                                  onChange={(e) =>
                                    updateDialogueLine(ln.index, { stage_direction: e.target.value })
                                  }
                                  placeholder="Chỉ dẫn hành động"
                                  className="w-full rounded-md border border-slate-200 dark:border-[#30363D] bg-white dark:bg-[#0D1117] px-2 py-1 text-[11px] text-slate-600 dark:text-slate-400"
                                />
                              </div>
                              <div className="sm:col-span-7">
                                <textarea
                                  value={ln.line_vi}
                                  rows={2}
                                  disabled={ln.isSilent}
                                  onChange={(e) =>
                                    updateDialogueLine(ln.index, { line_vi: e.target.value })
                                  }
                                  placeholder={
                                    ln.isSilent
                                      ? 'Beat hành động câm — không gọi TTS đọc rỗng'
                                      : 'Lời thoại tiếng Việt...'
                                  }
                                  className="w-full rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#0D1117] disabled:bg-slate-100 dark:disabled:bg-[#161B22] disabled:text-slate-400 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {step === 'confirm' && parsed && syncPlan && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 dark:border-[#30363D] p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <ShieldCheck className="w-4.5 h-4.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Tóm tắt lệnh ghi nguyên tử (WriteBatch — An toàn khi thử lại)</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-lg bg-slate-50 dark:bg-[#161B22] p-3 border border-slate-200 dark:border-[#30363D]">
                    <div className="text-slate-500 dark:text-slate-400">Nhân vật</div>
                    <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                      {syncPlan.summary.newCharactersCount} tạo mới (set) · {syncPlan.summary.updatedCharactersCount} cập nhật (update)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {syncPlan.summary.skippedCharactersCount} giữ nguyên (bỏ qua ghi đè)
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-[#161B22] p-3 border border-slate-200 dark:border-[#30363D]">
                    <div className="text-slate-500 dark:text-slate-400">Bối cảnh</div>
                    <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                      {syncPlan.summary.newLocationsCount} tạo mới (set) · {syncPlan.summary.updatedLocationsCount} cập nhật (update)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {syncPlan.summary.skippedLocationsCount} giữ nguyên (bỏ qua ghi đè)
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-[#161B22] p-3 border border-slate-200 dark:border-[#30363D]">
                    <div className="text-slate-500 dark:text-slate-400">Bước 4 (Kịch bản)</div>
                    <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                      Phiên bản v{syncPlan.scriptOutput.version} (set)
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate" title={syncPlan.scriptOutput.id}>
                      ID cố định: {syncPlan.scriptOutput.id}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Tổng cộng {syncPlan.summary.totalWriteOps} lệnh ghi trong cùng 1 WriteBatch. Khi xảy ra lỗi mạng, bấm Thử lại sẽ ghi đè đúng các ID cố định này và không sinh bản trùng.
                  </span>
                </p>
              </div>

              {commitError && (
                <div className="rounded-lg border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
                  {commitError}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#30363D] bg-slate-50/80 dark:bg-[#161B22] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              if (step === 'paste') requestClose();
              else if (step === 'preview') setStep('paste');
              else setStep('preview');
            }}
            disabled={isCommitting || isEnriching}
            className="px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#0D1117] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#21262D] disabled:opacity-40"
          >
            {step === 'paste' ? 'Hủy' : 'Quay lại'}
          </button>

          <div className="flex items-center gap-2">
            {step === 'paste' && (
              <button
                type="button"
                onClick={handleRunOfflineParse}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white transition-colors"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Tách nhanh Offline (0đ)</span>
              </button>
            )}
            {step === 'preview' && (
              <button
                type="button"
                onClick={() => setStep('confirm')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white transition-colors"
              >
                <span>Tiếp tục xác nhận lưu</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
            {step === 'confirm' && (
              <button
                type="button"
                onClick={() => void handleCommit()}
                disabled={isCommitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-xs font-medium text-white transition-colors"
              >
                {isCommitting ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {isCommitting
                    ? 'Đang lưu đồng bộ...'
                    : commitError
                      ? 'Thử lại lưu đồng bộ'
                      : 'Lưu vào Bước 4 & Đồng bộ'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
