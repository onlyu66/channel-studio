import {
  AgentOutput,
  AgentResultPayload,
  ContentGenreId,
  ScriptMode
} from '../types/domain';
import { normalizeContentGenreId } from '../config/contentGenres.config';

export interface ScriptDialogueLineDraft {
  scene_no: number;
  speaker_code: string;
  speaker_name: string;
  emotion_tone: string;
  stage_direction: string;
  line_vi: string;
}

export interface ScriptEditDraft {
  key_message: string;
  content_genre: ContentGenreId;
  script_mode: ScriptMode;
  story_beats: string[];
  evidence: string[];
  hooks: string[];
  script: {
    hook: string;
    problem: string;
    main: string;
    climax: string;
    cta: string;
  };
  dialogue_lines: ScriptDialogueLineDraft[];
  voiceover_clean: string;
  on_screen_captions: string[];
  format_id: string;
}

export interface ScriptManualEditDiff {
  hasChanges: boolean;
  changedFields: string[];
  changedFieldLabelsVi: string[];
  summaryVi: string;
  suggestedSyncNoteVi: string;
}

export interface ScriptManualEditMeta {
  isManualEdit: true;
  editedAt: string;
  previousVersion: number;
  changedFields: string[];
  summaryVi: string;
  suggestedSyncNoteVi: string;
}

const VALID_SCRIPT_MODES: ScriptMode[] = ['dialogue_screenplay', 'narrator_voiceover', 'hybrid'];

function normalizeScriptMode(raw: unknown): ScriptMode {
  const s = String(raw || '').trim();
  if ((VALID_SCRIPT_MODES as string[]).includes(s)) {
    return s as ScriptMode;
  }
  return 'narrator_voiceover';
}

function toStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => String(item ?? '').trim()).filter((v) => v.length > 0);
}

function toEditableStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => String(item ?? ''));
}

export function normalizeSpeakerCodeInput(raw: string): string {
  const trimmed = String(raw || '').trim().toUpperCase();
  if (!trimmed) return 'NARRATOR';
  if (trimmed === 'NARRATOR' || trimmed === 'HOST' || trimmed === 'VOICEOVER') {
    return 'NARRATOR';
  }
  const charMatch = trimmed.match(/^CHAR[_\s-]?0*(\d+)$/);
  if (charMatch) {
    const num = Number.parseInt(charMatch[1], 10);
    return `CHAR_${String(num).padStart(2, '0')}`;
  }
  return trimmed.replace(/\s+/g, '_');
}

/**
 * Trích xuất bản nháp có cấu trúc từ kết quả Bước 4 (Script) để hiển thị trong trình chỉnh sửa thủ công.
 */
export function extractScriptEditDraft(
  result: AgentResultPayload | undefined | null,
  fallbackGenreId: ContentGenreId = 'auto_from_profile',
  fallbackFormatId: string = 'standard'
): ScriptEditDraft {
  const core = (result?.core || {}) as Record<string, unknown>;
  const platform = (result?.platform || {}) as Record<string, unknown>;
  const rawScript =
    platform.script && typeof platform.script === 'object' && !Array.isArray(platform.script)
      ? (platform.script as Record<string, unknown>)
      : {};

  const rawDialogues = Array.isArray(platform.dialogue_lines)
    ? (platform.dialogue_lines as Array<Record<string, unknown>>)
    : [];

  const dialogue_lines: ScriptDialogueLineDraft[] = rawDialogues.map((row, idx) => ({
    scene_no: Math.max(1, Math.round(Number(row.scene_no) || idx + 1)),
    speaker_code: String(row.speaker_code || 'CHAR_01').trim(),
    speaker_name: String(row.speaker_name || '').trim(),
    emotion_tone: String(row.emotion_tone || '').trim(),
    stage_direction: String(row.stage_direction || '').trim(),
    line_vi: String(row.line_vi || '')
  }));

  const normalizedGenre =
    normalizeContentGenreId(core.content_genre) || fallbackGenreId || 'auto_from_profile';

  const hooks = toEditableStringArray(platform.hooks);
  return {
    key_message: String(core.key_message || ''),
    content_genre: normalizedGenre,
    script_mode: normalizeScriptMode(
      core.script_mode || (dialogue_lines.length > 0 ? 'dialogue_screenplay' : 'narrator_voiceover')
    ),
    story_beats: toEditableStringArray(core.story_beats),
    evidence: toEditableStringArray(core.evidence),
    hooks: hooks.length > 0 ? hooks : [''],
    script: {
      hook: String(rawScript.hook || ''),
      problem: String(rawScript.problem || ''),
      main: String(rawScript.main || ''),
      climax: String(rawScript.climax || ''),
      cta: String(rawScript.cta || '')
    },
    dialogue_lines,
    voiceover_clean: String(platform.voiceover_clean || ''),
    on_screen_captions: toEditableStringArray(platform.on_screen_captions),
    format_id: String(platform.format_id || fallbackFormatId || 'standard')
  };
}

/**
 * Làm sạch 1 đoạn văn bản thành lời đọc TTS không ngoặc vuông, không ký hiệu thừa.
 */
function cleanSpokenSegment(text: string): string {
  return String(text || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[*_`#~>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tự động tổng hợp lại `voiceover_clean` từ bảng `dialogue_lines` (nếu có thoại) hoặc từ 5 phần kịch bản chuẩn.
 */
export function synthesizeVoiceoverCleanFromDraft(draft: ScriptEditDraft): string {
  const nonEmptyDialogues = draft.dialogue_lines
    .filter((row) => normalizeSpeakerCodeInput(row.speaker_code) !== 'SILENT')
    .map((row) => cleanSpokenSegment(row.line_vi))
    .filter((line) => line.length > 0);

  if (
    nonEmptyDialogues.length > 0 &&
    (draft.script_mode === 'dialogue_screenplay' || draft.script_mode === 'hybrid')
  ) {
    return nonEmptyDialogues.join(' ');
  }

  const parts = [
    draft.script.hook,
    draft.script.problem,
    draft.script.main,
    draft.script.climax,
    draft.script.cta
  ]
    .map(cleanSpokenSegment)
    .filter((p) => p.length > 0);

  if (parts.length > 0) {
    return parts.join(' ');
  }

  return nonEmptyDialogues.join(' ');
}

function normalizeStringForDiff(v: string): string {
  return String(v || '').trim().replace(/\s+/g, ' ');
}

function areStringArraysEqual(a: string[], b: string[]): boolean {
  const normA = a.map(normalizeStringForDiff).filter(Boolean);
  const normB = b.map(normalizeStringForDiff).filter(Boolean);
  if (normA.length !== normB.length) return false;
  return normA.every((val, i) => val === normB[i]);
}

function areDialogueLinesEqual(
  a: ScriptDialogueLineDraft[],
  b: ScriptDialogueLineDraft[]
): { equal: boolean; changedScenes: number[]; addedOrRemoved: boolean } {
  const cleanA = a.filter((d) => normalizeStringForDiff(d.line_vi).length > 0);
  const cleanB = b.filter((d) => normalizeStringForDiff(d.line_vi).length > 0);
  const changedScenes = new Set<number>();
  const maxLen = Math.max(cleanA.length, cleanB.length);
  for (let i = 0; i < maxLen; i += 1) {
    const rowA = cleanA[i];
    const rowB = cleanB[i];
    if (!rowA || !rowB) {
      if (rowA) changedScenes.add(rowA.scene_no);
      if (rowB) changedScenes.add(rowB.scene_no);
      continue;
    }
    const diff =
      rowA.scene_no !== rowB.scene_no ||
      normalizeSpeakerCodeInput(rowA.speaker_code) !== normalizeSpeakerCodeInput(rowB.speaker_code) ||
      normalizeStringForDiff(rowA.speaker_name) !== normalizeStringForDiff(rowB.speaker_name) ||
      normalizeStringForDiff(rowA.emotion_tone) !== normalizeStringForDiff(rowB.emotion_tone) ||
      normalizeStringForDiff(rowA.stage_direction) !== normalizeStringForDiff(rowB.stage_direction) ||
      normalizeStringForDiff(rowA.line_vi) !== normalizeStringForDiff(rowB.line_vi);
    if (diff) {
      changedScenes.add(rowB.scene_no);
      if (rowA.scene_no !== rowB.scene_no) changedScenes.add(rowA.scene_no);
    }
  }
  const sortedScenes = Array.from(changedScenes).sort((x, y) => x - y);
  return {
    equal: sortedScenes.length === 0 && cleanA.length === cleanB.length,
    changedScenes: sortedScenes,
    addedOrRemoved: cleanA.length !== cleanB.length
  };
}

/**
 * So sánh bản kịch bản đang chỉnh sửa với bản gốc để sinh báo cáo thay đổi chi tiết bằng tiếng Việt.
 */
export function computeScriptEditDiff(
  prevResult: AgentResultPayload | undefined | null,
  nextDraft: ScriptEditDraft
): ScriptManualEditDiff {
  const prevDraft = extractScriptEditDraft(prevResult, nextDraft.content_genre, nextDraft.format_id);
  const changedFields: string[] = [];
  const changedFieldLabelsVi: string[] = [];

  const pushChange = (fieldKey: string, labelVi: string) => {
    changedFields.push(fieldKey);
    changedFieldLabelsVi.push(labelVi);
  };

  if (normalizeStringForDiff(prevDraft.key_message) !== normalizeStringForDiff(nextDraft.key_message)) {
    pushChange('core.key_message', 'Thông điệp chính');
  }
  if (prevDraft.content_genre !== nextDraft.content_genre) {
    pushChange('core.content_genre', 'Thể loại nội dung');
  }
  if (prevDraft.script_mode !== nextDraft.script_mode) {
    pushChange('core.script_mode', 'Chế độ thoại');
  }
  if (!areStringArraysEqual(prevDraft.story_beats, nextDraft.story_beats)) {
    pushChange('core.story_beats', 'Nhịp câu chuyện');
  }
  if (!areStringArraysEqual(prevDraft.evidence, nextDraft.evidence)) {
    pushChange('core.evidence', 'Dẫn chứng / Chi tiết thị giác');
  }
  if (!areStringArraysEqual(prevDraft.hooks, nextDraft.hooks)) {
    pushChange('platform.hooks', 'Phương án Hook mở đầu');
  }

  const scriptPartLabels: Array<{ key: keyof ScriptEditDraft['script']; label: string }> = [
    { key: 'hook', label: 'Phần 1 (Hook)' },
    { key: 'problem', label: 'Phần 2 (Vấn đề/Xung đột)' },
    { key: 'main', label: 'Phần 3 (Nội dung chính)' },
    { key: 'climax', label: 'Phần 4 (Cao trào/Twist)' },
    { key: 'cta', label: 'Phần 5 (Kết thúc/CTA)' }
  ];
  for (const part of scriptPartLabels) {
    if (normalizeStringForDiff(prevDraft.script[part.key]) !== normalizeStringForDiff(nextDraft.script[part.key])) {
      pushChange(`platform.script.${part.key}`, part.label);
    }
  }

  const dialogueDiff = areDialogueLinesEqual(prevDraft.dialogue_lines, nextDraft.dialogue_lines);
  if (!dialogueDiff.equal) {
    const scenesStr =
      dialogueDiff.changedScenes.length > 0
        ? `Cảnh ${dialogueDiff.changedScenes.join(', ')}`
        : 'danh sách thoại';
    pushChange('platform.dialogue_lines', `Thoại nhân vật (${scenesStr})`);
  }

  if (normalizeStringForDiff(prevDraft.voiceover_clean) !== normalizeStringForDiff(nextDraft.voiceover_clean)) {
    pushChange('platform.voiceover_clean', 'Lời đọc sạch (TTS)');
  }
  if (!areStringArraysEqual(prevDraft.on_screen_captions, nextDraft.on_screen_captions)) {
    pushChange('platform.on_screen_captions', 'Chữ hiển thị màn hình');
  }

  const hasChanges = changedFields.length > 0;
  const summaryVi = hasChanges
    ? `Đã chỉnh sửa: ${changedFieldLabelsVi.join(', ')}.`
    : 'Chưa có thay đổi so với bản kịch bản hiện tại.';

  const suggestedSyncNoteVi = hasChanges
    ? `Đồng bộ lại toàn bộ nội dung bám sát phiên bản Kịch bản (Bước 4) vừa được người dùng chỉnh sửa thủ công. Các mục vừa thay đổi: ${changedFieldLabelsVi.join(', ')}. Giữ nguyên văn lời thoại, nhân vật (CHAR_XX) và chữ màn hình theo bản kịch bản mới nhất.`
    : '';

  return {
    hasChanges,
    changedFields,
    changedFieldLabelsVi,
    summaryVi,
    suggestedSyncNoteVi
  };
}

/**
 * Áp dụng bản chỉnh sửa kịch bản vào cấu trúc AgentResultPayload hợp lệ,
 * bảo toàn assumptions/verify_next/sources và ghi nhận metadata chỉnh sửa vào `core.manual_edit_meta`.
 */
export function applyScriptEditDraftToResult(params: {
  prevResult: AgentResultPayload;
  draft: ScriptEditDraft;
  previousVersion: number;
  editedAtIso?: string;
}): {
  result: AgentResultPayload;
  diff: ScriptManualEditDiff;
  meta: ScriptManualEditMeta;
} {
  const { prevResult, draft, previousVersion } = params;
  const editedAt = params.editedAtIso || new Date().toISOString();
  const diff = computeScriptEditDiff(prevResult, draft);

  const cleanedDialogueLines = draft.dialogue_lines
    .map((row) => ({
      scene_no: Math.max(1, Math.round(Number(row.scene_no) || 1)),
      speaker_code: normalizeSpeakerCodeInput(row.speaker_code),
      speaker_name: String(row.speaker_name || '').trim() || normalizeSpeakerCodeInput(row.speaker_code),
      emotion_tone: String(row.emotion_tone || '').trim(),
      stage_direction: String(row.stage_direction || '').trim(),
      line_vi: String(row.line_vi || '').trim()
    }))
    .filter((row) => row.line_vi.length > 0);

  const cleanedHooks = toStringArray(draft.hooks);
  const cleanedStoryBeats = toStringArray(draft.story_beats);
  const cleanedEvidence = toStringArray(draft.evidence);
  const cleanedCaptions = toStringArray(draft.on_screen_captions);

  const meta: ScriptManualEditMeta = {
    isManualEdit: true,
    editedAt,
    previousVersion,
    changedFields: diff.changedFields,
    summaryVi: diff.summaryVi,
    suggestedSyncNoteVi: diff.suggestedSyncNoteVi
  };

  const nextCore: Record<string, unknown> = {
    ...(prevResult.core || {}),
    key_message: draft.key_message.trim(),
    content_genre: draft.content_genre,
    script_mode: draft.script_mode,
    story_beats: cleanedStoryBeats,
    evidence: cleanedEvidence,
    manual_edit_meta: meta
  };

  const nextPlatform: Record<string, unknown> = {
    ...(prevResult.platform || {}),
    hooks: cleanedHooks.length > 0 ? cleanedHooks : [draft.script.hook.trim()].filter(Boolean),
    script: {
      hook: draft.script.hook.trim(),
      problem: draft.script.problem.trim(),
      main: draft.script.main.trim(),
      climax: draft.script.climax.trim(),
      cta: draft.script.cta.trim()
    },
    voiceover_clean: draft.voiceover_clean.trim() || synthesizeVoiceoverCleanFromDraft(draft),
    on_screen_captions: cleanedCaptions,
    format_id: draft.format_id.trim() || String(prevResult.platform?.format_id || 'standard')
  };

  if (cleanedDialogueLines.length > 0) {
    nextPlatform.dialogue_lines = cleanedDialogueLines;
  } else {
    delete nextPlatform.dialogue_lines;
  }

  return {
    result: {
      ...prevResult,
      core: nextCore,
      platform: nextPlatform
    },
    diff,
    meta
  };
}

/**
 * Đổi mã nhân vật hàng loạt (Từ CHAR_XX -> Sang CHAR_YY) trong `platform.dialogue_lines` của Bước 4.
 * Bảo toàn nguyên vẹn toàn bộ beat hành động câm (`SILENT`), không lọc bỏ dòng `line_vi` rỗng.
 */
export function reassignSpeakerCodeInScriptResult(params: {
  prevResult: AgentResultPayload;
  fromCode: string;
  toCode: string;
  toName?: string;
  previousVersion: number;
  editedAtIso?: string;
}): {
  result: AgentResultPayload;
  replacedCount: number;
  meta: ScriptManualEditMeta;
  summaryVi: string;
  suggestedSyncNoteVi: string;
} {
  const { prevResult, previousVersion } = params;
  const fromNorm = normalizeSpeakerCodeInput(params.fromCode);
  const toNorm = normalizeSpeakerCodeInput(params.toCode);
  const rawLines = Array.isArray(prevResult.platform?.dialogue_lines)
    ? (prevResult.platform!.dialogue_lines as Array<Record<string, unknown>>)
    : [];

  const resolvedToName =
    String(params.toName || '').trim() ||
    (toNorm === 'NARRATOR' ? 'Người dẫn chuyện' : toNorm);

  let replacedCount = 0;
  const nextLines = rawLines.map((row) => {
    const rawSpeaker = String(row.speaker_code || '').trim().toUpperCase();
    // Tuyệt đối bảo toàn beat SILENT
    if (rawSpeaker === 'SILENT') return row;
    const rowNorm = normalizeSpeakerCodeInput(rawSpeaker);
    if (rowNorm !== fromNorm || fromNorm === 'SILENT' || toNorm === 'SILENT') {
      return row;
    }
    replacedCount += 1;
    return {
      ...row,
      speaker_code: toNorm,
      speaker_name: resolvedToName
    };
  });

  const editedAt = params.editedAtIso || new Date().toISOString();
  const summaryVi = `Đổi mã nhân vật hàng loạt ${fromNorm} → ${toNorm} (${replacedCount} dòng thoại).`;
  const suggestedSyncNoteVi = `Kịch bản vừa đổi mã nhân vật ${fromNorm} → ${toNorm} (${resolvedToName}) trên ${replacedCount} dòng thoại. Hãy đồng bộ lại Bước 6a (cast_sheet/characters_present), 6b (speaker_code/giọng TTS) và 6c.`;

  const meta: ScriptManualEditMeta = {
    isManualEdit: true,
    editedAt,
    previousVersion,
    changedFields: ['dialogue_lines'],
    summaryVi,
    suggestedSyncNoteVi
  };

  return {
    result: {
      ...prevResult,
      core: {
        ...(prevResult.core || {}),
        manual_edit_meta: meta
      },
      platform: {
        ...(prevResult.platform || {}),
        dialogue_lines: nextLines
      }
    },
    replacedCount,
    meta,
    summaryVi,
    suggestedSyncNoteVi
  };
}

/**
 * Đọc dấu vết chỉnh sửa thủ công từ một AgentOutput của Bước 4 (tương thích bền vững qua reload & Firestore).
 */
export function extractScriptManualEditMeta(
  output: Pick<AgentOutput, 'agentId' | 'notes' | 'result' | 'createdAt' | 'approvedAt' | 'version'> | undefined | null
): ScriptManualEditMeta | null {
  if (!output || output.agentId !== 'script') return null;
  const rawMeta = (output.result?.core as Record<string, unknown> | undefined)?.manual_edit_meta;
  if (rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)) {
    const m = rawMeta as Record<string, unknown>;
    if (m.isManualEdit) {
      return {
        isManualEdit: true,
        editedAt: String(m.editedAt || output.approvedAt || output.createdAt || ''),
        previousVersion: Number(m.previousVersion) || Math.max(1, output.version - 1),
        changedFields: Array.isArray(m.changedFields)
          ? (m.changedFields as unknown[]).map((x) => String(x))
          : [],
        summaryVi: String(m.summaryVi || 'Người dùng đã chỉnh sửa thủ công kịch bản.'),
        suggestedSyncNoteVi: String(
          m.suggestedSyncNoteVi ||
            'Đồng bộ lại nội dung theo phiên bản kịch bản Bước 4 vừa chỉnh sửa thủ công.'
        )
      };
    }
  }
  if (typeof output.notes === 'string' && output.notes.startsWith('[Tự chỉnh sửa kịch bản]')) {
    const cleanSummary = output.notes.replace(/^\[Tự chỉnh sửa kịch bản\]\s*/i, '').trim();
    return {
      isManualEdit: true,
      editedAt: String(output.approvedAt || output.createdAt || ''),
      previousVersion: Math.max(1, output.version - 1),
      changedFields: [],
      summaryVi: cleanSummary || 'Người dùng đã chỉnh sửa thủ công kịch bản.',
      suggestedSyncNoteVi: `Đồng bộ lại nội dung bám sát phiên bản Kịch bản v${output.version} vừa chỉnh sửa (${cleanSummary || 'cập nhật thủ công'}).`
    };
  }
  return null;
}
