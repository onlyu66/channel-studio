import {
  CameraAngleId,
  CastSheetProposal,
  ChannelCharacter
} from '../types/domain';
import {
  CleanFrameEngineProvider,
  CleanSceneFrame,
  SupportedAspectRatio,
  TEXT_NEGATIVE_GUARD,
  VIDEO_NEGATIVE_GUARD
} from './cleanFrameStoryboard';

export const MAX_IMAGE_CONDITIONING_REFS = 4;
export const MAX_VIDEO_CONDITIONING_REFS = 6;

export interface CameraAnglePreset {
  id: CameraAngleId;
  labelVi: string;
  shortLabelVi: string;
  promptHintEn: string;
  continuityNoteEn: string;
}

export const CAMERA_ANGLE_PRESETS: Record<CameraAngleId, CameraAnglePreset> = {
  establishing_wide: {
    id: 'establishing_wide',
    labelVi: 'Toàn cảnh thiết lập (Establishing Wide)',
    shortLabelVi: 'Toàn cảnh (1A)',
    promptHintEn:
      'Wide establishing master shot showing the entire environment layout, full character bodies, exact lighting direction, and clear left-to-right spatial positions',
    continuityNoteEn:
      'Establishes the canonical 180-degree spatial axis, set geometry, props, and wardrobe for all subsequent angles.'
  },
  medium_two_shot: {
    id: 'medium_two_shot',
    labelVi: 'Trung cảnh 2 nhân vật (Medium Two-Shot)',
    shortLabelVi: 'Trung cảnh 2 người',
    promptHintEn:
      'Waist-up medium two-shot framing both characters in natural interaction, preserving their exact relative left-to-right screen positions and eye-lines',
    continuityNoteEn:
      'Keep left/right screen placement identical to the Scene Master Anchor.'
  },
  over_the_shoulder: {
    id: 'over_the_shoulder',
    labelVi: 'Qua vai (Over-the-Shoulder / OTS)',
    shortLabelVi: 'Qua vai (OTS)',
    promptHintEn:
      'Over-the-shoulder shot from behind the foreground character (softly blurred shoulder and back of head in foreground edge) focusing sharply on the facing character',
    continuityNoteEn:
      'Respect the 180-degree rule: maintain the exact foreground/background side and eye-line direction from the Scene Master Anchor.'
  },
  closeup_reaction: {
    id: 'closeup_reaction',
    labelVi: 'Cận cảnh biểu cảm (Close-Up Reaction)',
    shortLabelVi: 'Cận cảnh biểu cảm',
    promptHintEn:
      'Intimate close-up portrait framing head and shoulders with shallow depth of field, capturing crisp facial expression while keeping identical hair, skin tone, collar/outfit, and ambient background bokeh',
    continuityNoteEn:
      'Face identity, hairstyle, accessories, and rim lighting must match the Character Reference Sheet and Scene Master Anchor.'
  },
  reverse_shot: {
    id: 'reverse_shot',
    labelVi: 'Góc đảo chiều (Reverse Shot)',
    shortLabelVi: 'Góc đảo chiều',
    promptHintEn:
      'Reverse angle shot from the opposite side along the same 180-degree camera axis, revealing the opposite wall of the same room with matching color temperature and practical lights',
    continuityNoteEn:
      'Reverse camera direction without crossing the 180-degree line; preserve identical room palette and lighting motivation.'
  },
  low_angle: {
    id: 'low_angle',
    labelVi: 'Góc thấp ngước lên (Low Angle)',
    shortLabelVi: 'Góc thấp',
    promptHintEn:
      'Dynamic low-angle camera looking upward at the subject to convey authority and scale, preserving exact ceiling, lighting, and costume continuity',
    continuityNoteEn:
      'Keep wardrobe, face structure, and room lighting direction unchanged from the Scene Master Anchor.'
  },
  high_angle: {
    id: 'high_angle',
    labelVi: 'Góc cao nhìn xuống (High Angle)',
    shortLabelVi: 'Góc cao',
    promptHintEn:
      'Elevated high-angle shot looking down into the scene, clearly showing tabletop props, spatial layout, and character posture matching the master shot',
    continuityNoteEn:
      'Props on surfaces and character positions must strictly match the Scene Master Anchor.'
  },
  insert_detail: {
    id: 'insert_detail',
    labelVi: 'Cận cảnh chi tiết / Đạo cụ (Insert Detail)',
    shortLabelVi: 'Chi tiết đạo cụ',
    promptHintEn:
      'Tight macro insert shot focusing on hands, key prop, or specific action detail, matching sleeves, jewelry, table surface, and lighting color temperature',
    continuityNoteEn:
      'Hands, sleeves, accessories, and prop surface must match the Scene Master Anchor.'
  }
};

export const CAMERA_ANGLE_LIST: CameraAnglePreset[] = Object.values(CAMERA_ANGLE_PRESETS);

export function normalizeCameraAngleId(raw?: string | null): CameraAngleId {
  const key = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (key in CAMERA_ANGLE_PRESETS) {
    return key as CameraAngleId;
  }
  if (key.includes('ots') || key.includes('shoulder')) return 'over_the_shoulder';
  if (key.includes('close') || key.includes('reaction') || key.includes('portrait')) {
    return 'closeup_reaction';
  }
  if (key.includes('reverse')) return 'reverse_shot';
  if (key.includes('two') || key.includes('medium')) return 'medium_two_shot';
  if (key.includes('low')) return 'low_angle';
  if (key.includes('high') || key.includes('top')) return 'high_angle';
  if (key.includes('insert') || key.includes('detail') || key.includes('macro')) {
    return 'insert_detail';
  }
  return 'establishing_wide';
}

export function normalizeCharacterCode(raw?: string | null, fallbackIndex = 1): string {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (/^CHAR_\d{1,3}$/.test(cleaned)) {
    const num = Number.parseInt(cleaned.replace('CHAR_', ''), 10);
    return `CHAR_${String(Number.isFinite(num) ? num : fallbackIndex).padStart(2, '0')}`;
  }
  if (cleaned && cleaned.length >= 2 && cleaned.length <= 24) {
    return cleaned;
  }
  return `CHAR_${String(Math.max(1, fallbackIndex)).padStart(2, '0')}`;
}

export function generateNextCharacterCode(existing: Array<{ code: string }>): string {
  let maxNum = 0;
  for (const item of existing) {
    const match = String(item.code || '').toUpperCase().match(/^CHAR_(\d+)$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return `CHAR_${String(maxNum + 1).padStart(2, '0')}`;
}

export interface CharacterValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateChannelCharacterInput(input: {
  name?: string;
  visualDnaEn?: string;
  visualDnaVi?: string;
  code?: string;
}): CharacterValidationResult {
  const errors: string[] = [];
  if (!input.name || !input.name.trim()) {
    errors.push('Tên nhân vật không được để trống.');
  }
  if (
    (!input.visualDnaEn || !input.visualDnaEn.trim()) &&
    (!input.visualDnaVi || !input.visualDnaVi.trim())
  ) {
    errors.push('Cần nhập mô tả ngoại hình cố định (Visual DNA tiếng Việt hoặc tiếng Anh).');
  }
  if (input.code && !/^[A-Za-z0-9_-]{2,32}$/.test(input.code.trim())) {
    errors.push('Mã nhân vật chỉ gồm chữ cái, số, dấu gạch dưới hoặc gạch ngang (2-32 ký tự).');
  }
  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Tạo prompt chuẩn 3 góc nhìn (Turnaround Character Reference Sheet) cho Gemini Image
 * để dùng làm nguồn neo ngoại hình cho toàn bộ các tập của kênh.
 */
export function buildCharacterTurnaroundPromptEn(
  character: Pick<
    ChannelCharacter,
    'name' | 'code' | 'visualDnaEn' | 'visualDnaVi' | 'defaultOutfitEn' | 'signaturePropsEn' | 'negativeTraitsEn'
  >,
  channelVisualStyleGuide?: string
): string {
  const dna = (character.visualDnaEn || character.visualDnaVi || character.name).trim();
  const outfit = character.defaultOutfitEn?.trim();
  const props = character.signaturePropsEn?.trim();
  const neg = character.negativeTraitsEn?.trim();

  const parts: string[] = [
    `Professional photorealistic film character turnaround reference sheet showing the exact same person from 3 consistent angles arranged cleanly side-by-side horizontally: (1) straight-on front full-body & face view on the left, (2) three-quarter 45-degree view in the center, and (3) clean side profile view on the right.`,
    `Character Identity (${character.code} - ${character.name}): ${dna}.`
  ];
  if (outfit) {
    parts.push(`Locked Wardrobe & Outfit: ${outfit}.`);
  }
  if (props) {
    parts.push(`Signature Props & Accessories: ${props}.`);
  }
  if (channelVisualStyleGuide?.trim()) {
    parts.push(`Channel Visual Style & Color Science: ${channelVisualStyleGuide.trim()}.`);
  }
  parts.push(
    `Studio Setup: Neutral light-gray seamless studio backdrop, even softbox lighting, natural true-to-life skin texture, consistent height and body proportions across all three poses, crisp facial clarity.`
  );
  if (neg) {
    parts.push(`Avoid: ${neg}.`);
  }
  parts.push(
    `Strictly clean visual reference sheet only: zero text, no labels, no arrows, no watermarks, no measurement numbers, no typography anywhere.`
  );
  return parts.join('\n\n');
}

/**
 * Trích xuất danh sách đề xuất nhân vật (`core.cast_sheet`) từ kết quả Agent 6a
 * và đối chiếu với Thư viện Nhân vật của kênh.
 */
export function extractCastProposalsFromImageOutput(
  imageResult: Record<string, unknown> | null | undefined,
  existingCharacters: ChannelCharacter[]
): CastSheetProposal[] {
  if (!imageResult || typeof imageResult !== 'object') return [];
  const core = (imageResult.core || {}) as Record<string, unknown>;
  const rawCast = Array.isArray(core.cast_sheet) ? core.cast_sheet : [];
  if (rawCast.length === 0) return [];

  const byCode = new Map<string, ChannelCharacter>();
  const byName = new Map<string, ChannelCharacter>();
  for (const ch of existingCharacters) {
    byCode.set(ch.code.trim().toUpperCase(), ch);
    byName.set(ch.name.trim().toLowerCase(), ch);
  }

  const proposals: CastSheetProposal[] = [];
  rawCast.forEach((rawItem, idx) => {
    if (!rawItem || typeof rawItem !== 'object') return;
    const item = rawItem as Record<string, unknown>;
    const code = normalizeCharacterCode(
      String(item.code || item.character_code || item.id || ''),
      idx + 1
    );
    const name = String(item.name || item.character_name || `Nhân vật ${idx + 1}`).trim();
    const roleVi = String(item.role_vi || item.role || 'Nhân vật trong kịch bản').trim();
    const visualDnaVi = String(
      item.visual_dna_vi || item.appearance_vi || item.description_vi || ''
    ).trim();
    const visualDnaEn = String(
      item.visual_dna_en || item.appearance_en || item.description_en || visualDnaVi
    ).trim();
    const defaultOutfitEn = String(
      item.default_outfit_en || item.outfit_en || item.wardrobe_en || ''
    ).trim();
    const signaturePropsEn = String(
      item.signature_props_en || item.props_en || ''
    ).trim() || undefined;

    const matched =
      byCode.get(code.toUpperCase()) ||
      byName.get(name.toLowerCase()) ||
      null;

    proposals.push({
      code: matched ? matched.code : code,
      name,
      roleVi,
      visualDnaVi,
      visualDnaEn,
      defaultOutfitEn,
      signaturePropsEn,
      matchedCharacterId: matched ? matched.id : null,
      isNewProposal: !matched
    });
  });

  return proposals;
}

export interface GroupedSceneStoryboard {
  coverFrame: CleanSceneFrame | null;
  scenes: Array<{
    sceneNumber: number;
    anchorFrame: CleanSceneFrame;
    childFrames: CleanSceneFrame[];
    allFrames: CleanSceneFrame[];
  }>;
}

/**
 * Gom danh sách khung hình CleanSceneFrame thành cấu trúc phân cấp:
 * Ảnh bìa (Cover) + từng Cảnh (Scene) gồm Master Anchor (1A) và các góc quay phụ (1B, 1C...).
 * Tương thích ngược 100% với kịch bản cũ chỉ có 1 shot/cảnh.
 */
export function groupFramesBySceneWithAnchors(
  frames: CleanSceneFrame[]
): GroupedSceneStoryboard {
  let coverFrame: CleanSceneFrame | null = null;
  const sceneMap = new Map<number, CleanSceneFrame[]>();

  for (const frame of frames) {
    if (frame.kind === 'cover' || frame.sceneNumber === null) {
      if (!coverFrame) coverFrame = frame;
      continue;
    }
    const list = sceneMap.get(frame.sceneNumber) || [];
    list.push(frame);
    sceneMap.set(frame.sceneNumber, list);
  }

  const sortedSceneNums = Array.from(sceneMap.keys()).sort((a, b) => a - b);
  const scenes = sortedSceneNums.map((sceneNumber) => {
    const list = sceneMap.get(sceneNumber) || [];
    const anchorIndex = list.findIndex((f) => f.isSceneAnchor === true);
    const resolvedAnchorIdx = anchorIndex >= 0 ? anchorIndex : 0;
    const anchorFrame = list[resolvedAnchorIdx];
    const childFrames = list.filter((_, idx) => idx !== resolvedAnchorIdx);
    return {
      sceneNumber,
      anchorFrame,
      childFrames,
      allFrames: [anchorFrame, ...childFrames]
    };
  });

  return { coverFrame, scenes };
}

export interface ShotContinuityRefDescriptor {
  id: string;
  role: 'scene_anchor' | 'character_sheet';
  code: string;
  labelVi: string;
  labelEn: string;
  available: boolean;
  isLocked?: boolean;
  characterId?: string;
  slotKey?: string;
}

export interface ShotContinuityPlan {
  shotCode: string;
  isChildShot: boolean;
  provider: CleanFrameEngineProvider;
  references: ShotContinuityRefDescriptor[];
  activeReferences: ShotContinuityRefDescriptor[];
  missingAnchorWarningVi: string | null;
  missingCharacterSheetCodes: string[];
  truncatedCharacterCodes: string[];
  finalPromptEn: string;
  textDnaFallbackPromptEn: string;
  hordeFallbackNoteVi: string | null;
}

/**
 * Xây dựng kế hoạch đồng nhất 2 tầng cho 1 khung hình:
 * - Tầng 1 (Master Anchor 1A): Tối đa 4 Character Reference Sheets.
 * - Tầng 2 (Child Angle 1B/1C): 1 Scene Master Anchor (1A) + tối đa 3 Character Sheets (tổng <= 4 ảnh).
 * - Khi dùng AI Horde ($0): tự động bơm Visual DNA khóa cứng vào prompt văn bản kèm giải thích rõ.
 */
export function buildShotContinuityPlan(params: {
  frame: CleanSceneFrame;
  anchorFrame?: CleanSceneFrame | null;
  anchorSlotKey?: string | null;
  anchorAssetAvailable?: boolean;
  anchorAssetUpdatedAt?: string | null;
  currentShotUpdatedAt?: string | null;
  characters: ChannelCharacter[];
  availableCharacterSheetIds: ReadonlySet<string>;
  disabledRefIds?: ReadonlySet<string>;
  provider: CleanFrameEngineProvider;
  visualStyleGuide?: string;
}): ShotContinuityPlan {
  const {
    frame,
    anchorFrame,
    anchorSlotKey,
    anchorAssetAvailable = false,
    characters,
    availableCharacterSheetIds,
    disabledRefIds,
    provider,
    visualStyleGuide
  } = params;

  const isChildShot =
    frame.kind === 'scene' &&
    Boolean(anchorFrame && anchorFrame.id !== frame.id) &&
    frame.isSceneAnchor !== true;

  const shotCode =
    frame.shotCode ||
    (frame.sceneNumber !== null ? `${frame.sceneNumber}A` : 'COVER');

  const presentCodes = new Set(
    (frame.charactersPresent || []).map((c) => c.trim().toUpperCase()).filter(Boolean)
  );

  // Match characters explicitly referenced in frame.charactersPresent;
  // if none listed on the shot, do not blindly attach unrelated characters unless locked & single-cast.
  const matchedCharacters = characters.filter((ch) =>
    presentCodes.has(ch.code.trim().toUpperCase())
  );

  const references: ShotContinuityRefDescriptor[] = [];
  let missingAnchorWarningVi: string | null = null;
  const missingCharacterSheetCodes: string[] = [];
  const truncatedCharacterCodes: string[] = [];

  if (isChildShot && anchorFrame) {
    const anchorCode = anchorFrame.shotCode || `${anchorFrame.sceneNumber}A`;
    references.push({
      id: `anchor:${anchorFrame.id}`,
      role: 'scene_anchor',
      code: anchorCode,
      labelVi: `Neo ${anchorCode}`,
      labelEn: `Scene Master Anchor (${anchorCode})`,
      available: anchorAssetAvailable,
      slotKey: anchorSlotKey || undefined
    });
    if (!anchorAssetAvailable) {
      missingAnchorWarningVi = `Nên tạo ảnh Neo ${anchorCode} trước để khóa bối cảnh, ánh sáng và vị trí trái/phải cho góc ${shotCode}.`;
    }
  }

  const maxCharsAllowed = isChildShot
    ? MAX_IMAGE_CONDITIONING_REFS - 1
    : MAX_IMAGE_CONDITIONING_REFS;

  matchedCharacters.forEach((ch, idx) => {
    const hasSheet = availableCharacterSheetIds.has(ch.id);
    if (!hasSheet) {
      missingCharacterSheetCodes.push(ch.code);
    }
    if (idx >= maxCharsAllowed) {
      truncatedCharacterCodes.push(ch.code);
      return;
    }
    references.push({
      id: `char:${ch.id}`,
      role: 'character_sheet',
      code: ch.code,
      labelVi: `${ch.code} · ${ch.name}`,
      labelEn: `Character Reference Sheet for ${ch.code} (${ch.name})`,
      available: hasSheet,
      isLocked: ch.isLocked,
      characterId: ch.id
    });
  });

  const activeReferences = references
    .filter((ref) => ref.available && !(disabledRefIds && disabledRefIds.has(ref.id)))
    .slice(0, MAX_IMAGE_CONDITIONING_REFS);

  const anglePreset = frame.cameraAngle
    ? CAMERA_ANGLE_PRESETS[normalizeCameraAngleId(frame.cameraAngle)]
    : null;

  // Build text DNA fallback block (always injected for AI Horde and as reinforcement for Gemini)
  const dnaLines: string[] = [];
  for (const ch of matchedCharacters) {
    const dna = (ch.visualDnaEn || ch.visualDnaVi || '').trim();
    const outfit = ch.defaultOutfitEn?.trim();
    const props = ch.signaturePropsEn?.trim();
    const segments = [dna];
    if (outfit) segments.push(`Outfit: ${outfit}`);
    if (props) segments.push(`Props: ${props}`);
    if (segments.filter(Boolean).length > 0) {
      dnaLines.push(`- ${ch.code} (${ch.name}): ${segments.filter(Boolean).join('. ')}.`);
    }
  }

  const baseClean = frame.cleanPrompt.replace(TEXT_NEGATIVE_GUARD, '').trim();
  const fallbackParts: string[] = [baseClean];
  if (anglePreset) {
    fallbackParts.push(`Camera Angle (${shotCode}): ${anglePreset.promptHintEn}.`);
  }
  if (frame.spatialBlocking?.trim()) {
    fallbackParts.push(`Spatial Blocking & 180-Degree Continuity: ${frame.spatialBlocking.trim()}.`);
  }
  if (dnaLines.length > 0) {
    fallbackParts.push(`Locked Character Visual DNA (must stay identical across all angles):\n${dnaLines.join('\n')}`);
  }
  if (visualStyleGuide?.trim() && !baseClean.includes(visualStyleGuide.trim().slice(0, 24))) {
    fallbackParts.push(`Visual Style Guide: ${visualStyleGuide.trim()}`);
  }
  fallbackParts.push(TEXT_NEGATIVE_GUARD);
  const textDnaFallbackPromptEn = fallbackParts.filter(Boolean).join('\n\n');

  // Build Gemini multimodal conditioning prompt referencing exact image numbers
  let finalPromptEn = textDnaFallbackPromptEn;
  if (provider === 'gemini' && activeReferences.length > 0) {
    const refMappingLines = activeReferences.map((ref, idx) => {
      const refNum = idx + 1;
      if (ref.role === 'scene_anchor') {
        return `Reference Image ${refNum} = ${ref.labelEn}: Preserve the EXACT same room geometry, background props, color grading, lighting direction, time of day, and character outfits/positions from this master shot. Only move the camera to the new angle requested below without breaking the 180-degree rule.`;
      }
      const ch = characters.find((c) => c.id === ref.characterId);
      const outfitNote = ch?.defaultOutfitEn?.trim() ? ` Wearing: ${ch.defaultOutfitEn.trim()}.` : '';
      return `Reference Image ${refNum} = ${ref.labelEn}: Keep this exact character's face structure, hair, age, skin tone, and proportions 100% consistent.${outfitNote}`;
    });

    const multimodalParts: string[] = [
      `STRICT MULTI-ANGLE CONTINUITY INSTRUCTIONS:\n${refMappingLines.join('\n')}`,
      `TARGET SHOT (${shotCode}): ${baseClean}`
    ];
    if (anglePreset) {
      multimodalParts.push(
        `NEW CAMERA ANGLE: ${anglePreset.promptHintEn}. ${anglePreset.continuityNoteEn}`
      );
    }
    if (frame.spatialBlocking?.trim()) {
      multimodalParts.push(`SPATIAL BLOCKING: ${frame.spatialBlocking.trim()}`);
    }
    if (dnaLines.length > 0) {
      multimodalParts.push(`CHARACTER DNA REINFORCEMENT:\n${dnaLines.join('\n')}`);
    }
    multimodalParts.push(TEXT_NEGATIVE_GUARD);
    finalPromptEn = multimodalParts.join('\n\n');
  }

  const hordeFallbackNoteVi =
    provider === 'free-horde'
      ? 'Chế độ AI Horde ($0) chỉ nhận prompt văn bản nên hệ thống tự bơm Visual DNA khóa cứng. Muốn khóa chuẩn pixel khuôn mặt & bối cảnh từ ảnh Neo 1A + Ảnh Nhân vật, hãy chuyển sang Gemini Image.'
      : null;

  return {
    shotCode,
    isChildShot,
    provider,
    references,
    activeReferences,
    missingAnchorWarningVi,
    missingCharacterSheetCodes,
    truncatedCharacterCodes,
    finalPromptEn,
    textDnaFallbackPromptEn,
    hordeFallbackNoteVi
  };
}

/**
 * Kiểm tra cảnh báo "Neo 1A vừa thay đổi" khi ảnh góc phụ được tạo trước thời điểm ảnh Neo 1A cập nhật.
 */
export function isChildShotStaleAgainstAnchor(
  anchorUpdatedAt?: string | null,
  childUpdatedAt?: string | null
): boolean {
  if (!anchorUpdatedAt || !childUpdatedAt) return false;
  const anchorMs = Date.parse(anchorUpdatedAt);
  const childMs = Date.parse(childUpdatedAt);
  if (!Number.isFinite(anchorMs) || !Number.isFinite(childMs)) return false;
  return anchorMs > childMs + 1000;
}

/**
 * Tạo một khung hình góc quay mới (1B, 1C, 2B...) trực tiếp trong CleanFrame Studio
 * mà không cần chạy lại Agent 6a.
 */
export function createCustomAngleShotForScene(params: {
  sceneNumber: number;
  existingSceneFrames: CleanSceneFrame[];
  cameraAngle: CameraAngleId;
  charactersPresent: string[];
  spatialBlocking?: string;
  actionNotesEn?: string;
  aspectRatio: SupportedAspectRatio;
  visualStyleGuide?: string;
  characterConsistencyNotes?: string;
}): CleanSceneFrame {
  const {
    sceneNumber,
    existingSceneFrames,
    cameraAngle,
    charactersPresent,
    spatialBlocking,
    actionNotesEn,
    aspectRatio,
    visualStyleGuide,
    characterConsistencyNotes
  } = params;

  const existingCodes = new Set(
    existingSceneFrames.map((f) => (f.shotCode || '').toUpperCase())
  );
  const letters = 'BCDEFGHIJKLMNOPQRSTUVWXYZ';
  let nextLetter = 'B';
  for (const ch of letters) {
    const candidate = `${sceneNumber}${ch}`;
    if (!existingCodes.has(candidate)) {
      nextLetter = ch;
      break;
    }
  }
  const shotCode = `${sceneNumber}${nextLetter}`;
  const preset = CAMERA_ANGLE_PRESETS[cameraAngle];
  const anchorFrame =
    existingSceneFrames.find((f) => f.isSceneAnchor) || existingSceneFrames[0] || null;

  const normalizedChars = charactersPresent
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);

  const promptChunks: string[] = [
    `${preset.promptHintEn}.`,
    actionNotesEn?.trim()
      ? actionNotesEn.trim()
      : anchorFrame?.basePromptEn
        ? `Same scene action and environment as shot ${anchorFrame.shotCode || `${sceneNumber}A`}: ${anchorFrame.basePromptEn}`
        : `Continuation of Scene ${sceneNumber} from a new camera angle.`
  ];
  if (normalizedChars.length > 0) {
    promptChunks.push(`Characters in frame: ${normalizedChars.join(', ')}.`);
  }
  if (spatialBlocking?.trim()) {
    promptChunks.push(`Spatial blocking: ${spatialBlocking.trim()}.`);
  }

  const basePromptEn = promptChunks.join(' ');
  const cleanParts = [basePromptEn];
  if (visualStyleGuide?.trim()) {
    cleanParts.push(`Visual Style: ${visualStyleGuide.trim()}`);
  }
  if (characterConsistencyNotes?.trim()) {
    cleanParts.push(`Subject & Lighting Consistency: ${characterConsistencyNotes.trim()}`);
  }
  cleanParts.push(TEXT_NEGATIVE_GUARD);

  return {
    id: `scene-${sceneNumber}-shot-${shotCode.toLowerCase()}`,
    kind: 'scene',
    label: `Cảnh ${sceneNumber} · Góc ${shotCode} (${preset.shortLabelVi})`,
    sceneNumber,
    shotCode,
    cameraAngle,
    isSceneAnchor: false,
    charactersPresent: normalizedChars,
    spatialBlocking: spatialBlocking?.trim() || undefined,
    anchorSlotKey: anchorFrame ? `scene_${sceneNumber}_image` : undefined,
    aspectRatio,
    basePromptEn,
    cleanPrompt: cleanParts.join('\n\n'),
    excludedFields: [],
    videoPrompt: null
  };
}

export interface VideoContinuityPlan {
  shotCode: string;
  totalReferenceImages: number;
  maxAllowedImages: number;
  hasStartFrame: boolean;
  hasEndFrame: boolean;
  includedCharacterCodes: string[];
  omittedCharacterCodes: string[];
  chainedPreviousInteractionId: string | null;
  omniPromptEn: string;
  googleFlowCopyPackage: string;
}

/**
 * Xây dựng gói Continuity cho Video 6b (Omni Flash Interactions API <= 6 ảnh
 * và gói sao chép 1 chạm cho Google Flow / quy trình thủ công).
 */
export function buildVideoContinuityPlan(params: {
  shotCode: string;
  sceneNumber: number;
  motionPromptEn: string;
  cameraMovement?: string;
  durationSec?: number;
  aspectRatio: string;
  hasStartFrame: boolean;
  hasEndFrame: boolean;
  charactersInShot: ChannelCharacter[];
  availableCharacterSheetIds: ReadonlySet<string>;
  previousInteractionId?: string | null;
}): VideoContinuityPlan {
  const {
    shotCode,
    sceneNumber,
    motionPromptEn,
    cameraMovement,
    durationSec = 5,
    aspectRatio,
    hasStartFrame,
    hasEndFrame,
    charactersInShot,
    availableCharacterSheetIds,
    previousInteractionId
  } = params;

  const fixedSlots = (hasStartFrame ? 1 : 0) + (hasEndFrame ? 1 : 0);
  const remainingForChars = Math.max(0, MAX_VIDEO_CONDITIONING_REFS - fixedSlots);

  const includedCharacters: ChannelCharacter[] = [];
  const omittedCharacterCodes: string[] = [];

  for (const ch of charactersInShot) {
    if (!availableCharacterSheetIds.has(ch.id)) continue;
    if (includedCharacters.length < remainingForChars) {
      includedCharacters.push(ch);
    } else {
      omittedCharacterCodes.push(ch.code);
    }
  }

  const totalReferenceImages = fixedSlots + includedCharacters.length;

  const refLegend: string[] = [];
  let imgIndex = 1;
  if (hasStartFrame) {
    refLegend.push(
      `Image ${imgIndex} (Start Frame): Begin the video seamlessly from this exact frame composition, lighting, and character pose.`
    );
    imgIndex += 1;
  }
  if (hasEndFrame) {
    refLegend.push(
      `Image ${imgIndex} (End Frame): Transition smoothly toward this target ending framing and pose by the end of the clip.`
    );
    imgIndex += 1;
  }
  for (const ch of includedCharacters) {
    refLegend.push(
      `Image ${imgIndex} (Character Reference ${ch.code} - ${ch.name}): Keep this character's exact facial identity, hair, and outfit (${ch.defaultOutfitEn || 'consistent wardrobe'}) locked throughout the motion.`
    );
    imgIndex += 1;
  }

  const promptParts: string[] = [];
  if (refLegend.length > 0) {
    promptParts.push(`VISUAL CONTINUITY REFERENCES:\n${refLegend.join('\n')}`);
  }
  promptParts.push(
    `SCENE ${sceneNumber} SHOT ${shotCode} MOTION (${durationSec}s, ${aspectRatio}): ${motionPromptEn.trim()}`
  );
  if (cameraMovement?.trim()) {
    promptParts.push(`Camera Movement: ${cameraMovement.trim()}`);
  }
  if (charactersInShot.length > 0) {
    const dnaBlock = charactersInShot
      .map(
        (ch) =>
          `- ${ch.code} (${ch.name}): ${ch.visualDnaEn || ch.visualDnaVi}${ch.defaultOutfitEn ? ` | Outfit: ${ch.defaultOutfitEn}` : ''}`
      )
      .join('\n');
    promptParts.push(`Character Identity Lock:\n${dnaBlock}`);
  }
  promptParts.push(VIDEO_NEGATIVE_GUARD);

  const omniPromptEn = promptParts.join('\n\n');

  const flowLines: string[] = [
    `=== GÓI CONTINUITY VIDEO · CẢNH ${sceneNumber} (${shotCode}) ===`,
    `Tỉ lệ khung hình: ${aspectRatio} | Thời lượng mục tiêu: ${durationSec}s`,
    `Khung đầu (Start Frame): ${hasStartFrame ? 'Đính kèm ảnh CleanFrame đã duyệt của góc ' + shotCode : 'Chưa có ảnh khung đầu'}`,
    `Khung cuối (End Frame): ${hasEndFrame ? 'Đính kèm ảnh khung kế tiếp (2-frame interpolation)' : 'Không dùng khung cuối'}`,
    `Nhân vật xuất hiện: ${
      charactersInShot.length > 0
        ? charactersInShot.map((c) => `${c.code} (${c.name})`).join(', ')
        : 'Không chỉ định nhân vật cụ thể'
    }`,
    '',
    '--- PROMPT VIDEO (DÁN VÀO GOOGLE FLOW / VEO / OMNI FLASH) ---',
    omniPromptEn
  ];

  return {
    shotCode,
    totalReferenceImages,
    maxAllowedImages: MAX_VIDEO_CONDITIONING_REFS,
    hasStartFrame,
    hasEndFrame,
    includedCharacterCodes: includedCharacters.map((c) => c.code),
    omittedCharacterCodes,
    chainedPreviousInteractionId: previousInteractionId?.trim() || null,
    omniPromptEn,
    googleFlowCopyPackage: flowLines.join('\n')
  };
}
