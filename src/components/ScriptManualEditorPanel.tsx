import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import {
  AgentId,
  AgentOutput,
  AgentResultPayload,
  ChannelCharacter,
  ContentGenreId,
  ScriptMode
} from '../types/domain';
import {
  ALL_CONTENT_GENRE_IDS,
  CONTENT_GENRE_PRESETS,
  SCRIPT_MODE_LABELS_VI
} from '../config/contentGenres.config';
import {
  applyScriptEditDraftToResult,
  computeScriptEditDiff,
  extractScriptEditDraft,
  ScriptDialogueLineDraft,
  ScriptEditDraft,
  ScriptManualEditMeta,
  synthesizeVoiceoverCleanFromDraft
} from '../utils/scriptManualEditor';

const STEP_SHORT_VI: Record<AgentId, string> = {
  research: '1. Research',
  strategy: '2. Strategy',
  planner: '3. Planner',
  script: '4. Script',
  packaging: '5. Packaging',
  production: '6. Production',
  image_gen: '6a. Ảnh & Canvas',
  video_gen: '6b. Video & Audio',
  video_edit: '6c. Edit Video',
  qa: '7. QA',
  post_publisher: '7b. Bài đăng',
  analytics: '8. Analytics',
  adapter: '9. Adapter'
};

export interface ScriptManualEditorPanelProps {
  baseOutput: AgentOutput;
  fallbackGenreId: ContentGenreId;
  fallbackFormatId?: string;
  channelCharacters: ChannelCharacter[];
  affectedDownstreamSteps: AgentId[];
  existingMediaAssetsCount?: number;
  isSaving?: boolean;
  onCancel: () => void;
  onSave: (payload: {
    nextResult: AgentResultPayload;
    meta: ScriptManualEditMeta;
    summaryVi: string;
    suggestedSyncNoteVi: string;
  }) => Promise<void> | void;
}

export const ScriptManualEditorPanel: React.FC<ScriptManualEditorPanelProps> = ({
  baseOutput,
  fallbackGenreId,
  fallbackFormatId = 'standard',
  channelCharacters,
  affectedDownstreamSteps,
  existingMediaAssetsCount = 0,
  isSaving = false,
  onCancel,
  onSave
}) => {
  const [draft, setDraft] = useState<ScriptEditDraft>(() =>
    extractScriptEditDraft(baseOutput.result, fallbackGenreId, fallbackFormatId)
  );
  const [synthesizedNotice, setSynthesizedNotice] = useState(false);

  const genrePreset =
    CONTENT_GENRE_PRESETS[draft.content_genre] || CONTENT_GENRE_PRESETS.auto_from_profile;
  const partLabels = genrePreset.scriptPartLabelsVi;

  const diff = useMemo(
    () => computeScriptEditDiff(baseOutput.result, draft),
    [baseOutput.result, draft]
  );

  const characterMap = useMemo(() => {
    const map = new Map<string, ChannelCharacter>();
    for (const c of channelCharacters) {
      map.set(c.code.toUpperCase(), c);
    }
    return map;
  }, [channelCharacters]);

  const updateScriptPart = (key: keyof ScriptEditDraft['script'], value: string) => {
    setDraft((prev) => ({
      ...prev,
      script: {
        ...prev.script,
        [key]: value
      }
    }));
  };

  const updateDialogueRow = (
    index: number,
    patch: Partial<ScriptDialogueLineDraft>
  ) => {
    setDraft((prev) => {
      const next = [...prev.dialogue_lines];
      const current = next[index];
      if (!current) return prev;
      const merged = { ...current, ...patch };
      if (patch.speaker_code !== undefined) {
        const upper = patch.speaker_code.toUpperCase();
        if (upper === 'NARRATOR' && !patch.speaker_name) {
          merged.speaker_name = 'Người dẫn chuyện';
        } else if (characterMap.has(upper) && !patch.speaker_name) {
          merged.speaker_name = characterMap.get(upper)!.name;
        }
      }
      next[index] = merged;
      return { ...prev, dialogue_lines: next };
    });
  };

  const addDialogueRow = () => {
    setDraft((prev) => {
      const lastScene =
        prev.dialogue_lines.length > 0
          ? prev.dialogue_lines[prev.dialogue_lines.length - 1].scene_no
          : 1;
      const defaultChar = channelCharacters[0];
      return {
        ...prev,
        dialogue_lines: [
          ...prev.dialogue_lines,
          {
            scene_no: lastScene,
            speaker_code: defaultChar ? defaultChar.code : 'CHAR_01',
            speaker_name: defaultChar ? defaultChar.name : 'Nhân vật 1',
            emotion_tone: 'Tự nhiên',
            stage_direction: '',
            line_vi: ''
          }
        ]
      };
    });
  };

  const removeDialogueRow = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      dialogue_lines: prev.dialogue_lines.filter((_, i) => i !== index)
    }));
  };

  const moveDialogueRow = (index: number, direction: -1 | 1) => {
    setDraft((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.dialogue_lines.length) return prev;
      const next = [...prev.dialogue_lines];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...prev, dialogue_lines: next };
    });
  };

  const handleSynthesizeVoiceover = () => {
    const synthesized = synthesizeVoiceoverCleanFromDraft(draft);
    setDraft((prev) => ({ ...prev, voiceover_clean: synthesized }));
    setSynthesizedNotice(true);
    window.setTimeout(() => setSynthesizedNotice(false), 2200);
  };

  const handleArrayTextChange = (
    field: 'hooks' | 'on_screen_captions' | 'evidence',
    rawMultiline: string
  ) => {
    const lines = rawMultiline.split('\n');
    setDraft((prev) => ({ ...prev, [field]: lines }));
  };

  const handleSubmit = async () => {
    if (!diff.hasChanges || isSaving) return;
    const applied = applyScriptEditDraftToResult({
      prevResult: baseOutput.result,
      draft,
      previousVersion: baseOutput.version
    });
    await onSave({
      nextResult: applied.result,
      meta: applied.meta,
      summaryVi: applied.diff.summaryVi,
      suggestedSyncNoteVi: applied.diff.suggestedSyncNoteVi
    });
  };

  const nextVersionNumber = baseOutput.version + 1;

  return (
    <div
      data-testid="script-manual-editor"
      className="rounded-xl border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#131820] overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-[#2A3240] bg-slate-50/80 dark:bg-[#0F141B]">
        <div>
          <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Chỉnh sửa kịch bản trực tiếp (từ v{baseOutput.version} → v{nextVersionNumber})
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Bản cũ v{baseOutput.version} vẫn được giữ nguyên trong lịch sử phiên bản. Khi lưu, toàn bộ các bước phía sau và Media Studio sẽ tự động nhận cảnh báo yêu cầu đồng bộ lại.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          aria-label="Đóng trình chỉnh sửa kịch bản"
          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-[#1E2530] transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="p-4 space-y-5">
        {/* Hàng 1: Thông điệp chính, Thể loại & Chế độ thoại */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="md:col-span-1">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1.5">
              Thể loại nội dung
            </label>
            <select
              value={draft.content_genre}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  content_genre: e.target.value as ContentGenreId
                }))
              }
              className="w-full rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#0D1117] px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
            >
              {ALL_CONTENT_GENRE_IDS.map((gid) => (
                <option key={gid} value={gid}>
                  {CONTENT_GENRE_PRESETS[gid].shortLabelVi}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-1">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1.5">
              Chế độ lời thoại
            </label>
            <select
              value={draft.script_mode}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  script_mode: e.target.value as ScriptMode
                }))
              }
              className="w-full rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#0D1117] px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
            >
              {(Object.keys(SCRIPT_MODE_LABELS_VI) as ScriptMode[]).map((mode) => (
                <option key={mode} value={mode}>
                  {SCRIPT_MODE_LABELS_VI[mode]}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-1">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1.5">
              Thông điệp cốt lõi (Key Message)
            </label>
            <input
              type="text"
              data-testid="script-edit-key-message"
              value={draft.key_message}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, key_message: e.target.value }))
              }
              placeholder="Thông điệp trọng tâm khán giả nhớ sau khi xem..."
              className="w-full rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#0D1117] px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
            />
          </div>
        </div>

        {/* Hàng 2: 5 phần kịch bản chính */}
        <div className="space-y-3">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            Nội dung kịch bản 5 phần
          </div>
          <div className="grid grid-cols-1 gap-3">
            {(
              [
                { key: 'hook', label: partLabels.hook, rows: 2 },
                { key: 'problem', label: partLabels.problem, rows: 2 },
                { key: 'main', label: partLabels.main, rows: 4 },
                { key: 'climax', label: partLabels.climax, rows: 3 },
                { key: 'cta', label: partLabels.cta, rows: 2 }
              ] as const
            ).map((part) => (
              <div key={part.key}>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {part.label}
                </label>
                <textarea
                  data-testid={`script-edit-part-${part.key}`}
                  rows={part.rows}
                  value={draft.script[part.key]}
                  onChange={(e) => updateScriptPart(part.key, e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#0D1117] px-3 py-2 text-xs text-slate-800 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                />
              </div>
            ))}
          </div>
        </div>

        {/* Hàng 3: Bảng lời thoại phân cảnh & nhân vật (CHAR_XX) */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Bảng thoại nhân vật theo cảnh (dialogue_lines · {draft.dialogue_lines.length} câu)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Dùng mã nhân vật chuẩn (CHAR_01, CHAR_02 hoặc NARRATOR) để 6a chia khung hình và 6b gán đúng giọng Phonic TTS.
              </p>
            </div>
            <button
              type="button"
              data-testid="script-edit-add-dialogue"
              onClick={addDialogueRow}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161C26] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1E2530] transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm câu thoại</span>
            </button>
          </div>

          {draft.dialogue_lines.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 dark:border-[#2A3240] px-3.5 py-3 text-xs text-slate-500 dark:text-slate-400">
              Chưa có câu thoại phân vai riêng (chế độ lời dẫn 1 người). Bấm <strong>Thêm câu thoại</strong> nếu muốn chia cảnh đối thoại giữa nhiều nhân vật.
            </div>
          ) : (
            <div className="space-y-2">
              {draft.dialogue_lines.map((row, idx) => {
                const knownCodes = channelCharacters.map((c) => c.code.toUpperCase());
                const upperCode = row.speaker_code.toUpperCase();
                const isCustomCode =
                  upperCode !== 'NARRATOR' && !knownCodes.includes(upperCode);

                return (
                  <div
                    key={idx}
                    data-testid={`script-edit-dialogue-row-${idx}`}
                    className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/50 dark:bg-[#0D1117]/80 p-2.5 space-y-2"
                  >
                    <div className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-3 sm:col-span-2">
                        <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                          Cảnh số
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={row.scene_no}
                          onChange={(e) =>
                            updateDialogueRow(idx, {
                              scene_no: Math.max(1, Number.parseInt(e.target.value, 10) || 1)
                            })
                          }
                          className="w-full rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#131820] px-2 py-1 text-xs tabular-nums text-slate-800 dark:text-slate-100"
                        />
                      </div>

                      <div className="col-span-9 sm:col-span-3">
                        <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                          Mã nhân vật
                        </label>
                        <select
                          value={isCustomCode ? '__custom__' : upperCode}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val !== '__custom__') {
                              updateDialogueRow(idx, { speaker_code: val });
                            }
                          }}
                          className="w-full rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#131820] px-2 py-1 text-xs text-slate-800 dark:text-slate-100"
                        >
                          {channelCharacters.map((ch) => (
                            <option key={ch.code} value={ch.code.toUpperCase()}>
                              {ch.code} · {ch.name}
                            </option>
                          ))}
                          <option value="NARRATOR">NARRATOR · Người dẫn</option>
                          {isCustomCode && (
                            <option value="__custom__">{row.speaker_code} (Tùy chỉnh)</option>
                          )}
                        </select>
                      </div>

                      <div className="col-span-6 sm:col-span-3">
                        <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                          Tên hiển thị
                        </label>
                        <input
                          type="text"
                          value={row.speaker_name}
                          onChange={(e) =>
                            updateDialogueRow(idx, { speaker_name: e.target.value })
                          }
                          placeholder="VD: Minh"
                          className="w-full rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#131820] px-2 py-1 text-xs text-slate-800 dark:text-slate-100"
                        />
                      </div>

                      <div className="col-span-6 sm:col-span-3">
                        <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                          Cảm xúc / Giọng điệu
                        </label>
                        <input
                          type="text"
                          value={row.emotion_tone}
                          onChange={(e) =>
                            updateDialogueRow(idx, { emotion_tone: e.target.value })
                          }
                          placeholder="VD: Ngạc nhiên, nghiêm nghị"
                          className="w-full rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#131820] px-2 py-1 text-xs text-slate-800 dark:text-slate-100"
                        />
                      </div>

                      <div className="col-span-12 sm:col-span-1 flex items-end justify-end gap-1 pt-3 sm:pt-4">
                        <button
                          type="button"
                          onClick={() => moveDialogueRow(idx, -1)}
                          disabled={idx === 0}
                          title="Đưa lên"
                          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveDialogueRow(idx, 1)}
                          disabled={idx === draft.dialogue_lines.length - 1}
                          title="Đưa xuống"
                          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeDialogueRow(idx)}
                          title="Xóa câu thoại"
                          className="p-1 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <div className="sm:col-span-8">
                        <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                          Lời thoại tiếng Việt (line_vi)
                        </label>
                        <textarea
                          rows={2}
                          data-testid={`script-edit-dialogue-line-${idx}`}
                          value={row.line_vi}
                          onChange={(e) =>
                            updateDialogueRow(idx, { line_vi: e.target.value })
                          }
                          placeholder="Nhập đúng câu thoại nhân vật sẽ nói..."
                          className="w-full rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 leading-relaxed"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                          Chỉ dẫn diễn xuất (stage_direction)
                        </label>
                        <textarea
                          rows={2}
                          value={row.stage_direction}
                          onChange={(e) =>
                            updateDialogueRow(idx, { stage_direction: e.target.value })
                          }
                          placeholder="VD: Quay sang nhìn thẳng đối phương..."
                          className="w-full rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 leading-relaxed"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Hàng 4: Lời đọc sạch TTS (voiceover_clean) */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              Lời đọc sạch cho thu âm / TTS (voiceover_clean)
            </label>
            <button
              type="button"
              data-testid="script-edit-synthesize-voiceover"
              onClick={handleSynthesizeVoiceover}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#161C26] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1E2530] transition-colors"
            >
              {synthesizedNotice ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-emerald-700 dark:text-emerald-300">
                    Đã tổng hợp sạch
                  </span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Tổng hợp lại từ lời thoại / kịch bản</span>
                </>
              )}
            </button>
          </div>
          <textarea
            rows={4}
            data-testid="script-edit-voiceover-clean"
            value={draft.voiceover_clean}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, voiceover_clean: e.target.value }))
            }
            placeholder="Văn bản đọc sạch không chứa ký hiệu ngoặc vuông hay chỉ dẫn cảnh..."
            className="w-full rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#0D1117] px-3 py-2 text-xs text-slate-800 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500/40"
          />
        </div>

        {/* Hàng 5: Hooks, Chữ hiển thị màn hình & Dẫn chứng */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Phương án Hook (mỗi dòng 1 câu)
            </label>
            <textarea
              rows={3}
              value={draft.hooks.join('\n')}
              onChange={(e) => handleArrayTextChange('hooks', e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#0D1117] px-3 py-2 text-xs text-slate-800 dark:text-slate-100 leading-relaxed"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Chữ hiển thị màn hình (mỗi dòng 1 thẻ)
            </label>
            <textarea
              rows={3}
              data-testid="script-edit-captions"
              value={draft.on_screen_captions.join('\n')}
              onChange={(e) =>
                handleArrayTextChange('on_screen_captions', e.target.value)
              }
              className="w-full rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#0D1117] px-3 py-2 text-xs text-slate-800 dark:text-slate-100 leading-relaxed"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              {partLabels.evidence} (mỗi dòng 1 ý)
            </label>
            <textarea
              rows={3}
              value={draft.evidence.join('\n')}
              onChange={(e) => handleArrayTextChange('evidence', e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#0D1117] px-3 py-2 text-xs text-slate-800 dark:text-slate-100 leading-relaxed"
            />
          </div>
        </div>
      </div>

      {/* Footer xem trước thay đổi & phạm vi cần đồng bộ */}
      <div className="px-4 py-3 border-t border-slate-200 dark:border-[#2A3240] bg-slate-50/90 dark:bg-[#0F141B] space-y-2.5">
        <div
          data-testid="script-edit-diff-summary"
          className="flex flex-col gap-1 text-xs"
        >
          <div className="flex items-start gap-2 text-slate-700 dark:text-slate-200">
            <RefreshCw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            <span>{diff.summaryVi}</span>
          </div>

          {diff.hasChanges &&
            (affectedDownstreamSteps.length > 0 || existingMediaAssetsCount > 0) && (
              <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-500/30 rounded-lg px-2.5 py-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span className="text-[11px] leading-relaxed">
                  Sau khi lưu phiên bản mới v{nextVersionNumber}, hệ thống sẽ đánh dấu cần đồng bộ lại{' '}
                  {affectedDownstreamSteps.length > 0 && (
                    <strong>
                      {affectedDownstreamSteps.length} bước đã có dữ liệu (
                      {affectedDownstreamSteps.map((s) => STEP_SHORT_VI[s]).join(', ')})
                    </strong>
                  )}
                  {affectedDownstreamSteps.length > 0 && existingMediaAssetsCount > 0
                    ? ' và '
                    : ''}
                  {existingMediaAssetsCount > 0 && (
                    <strong>{existingMediaAssetsCount} tài sản Media đã tạo</strong>
                  )}{' '}
                  để tránh sai lệch lời thoại/hình ảnh.
                </span>
              </div>
            )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSaving}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161C26] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1E2530] transition-colors"
          >
            Hủy
          </button>
          <button
            type="button"
            data-testid="script-edit-save-button"
            onClick={handleSubmit}
            disabled={!diff.hasChanges || isSaving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-xs font-semibold text-white disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {isSaving
                ? 'Đang lưu kịch bản...'
                : `Lưu & Áp dụng kịch bản mới (v${nextVersionNumber})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
