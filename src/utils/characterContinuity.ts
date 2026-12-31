import {
  CameraAngleId,
  CastSheetProposal,
  ChannelCharacter,
  ChannelLocation,
  ChannelStyleLock,
  SCHEMA_VERSION
} from '../types/domain';
import {
  CleanFrameEngineProvider,
  CleanSceneFrame,
  extractRawCastSheetFromResult,
  normalizeLocationId,
  normalizeRawCastSheetEntries,
  RawCastSheetEntry,
  sanitizeBasePrompt,
  SceneBibleEntry,
  SupportedAspectRatio,
  TEXT_NEGATIVE_GUARD,
  VIDEO_NEGATIVE_GUARD
} from './cleanFrameStoryboard';
import { normalizePronounsByCast } from './translateOfflineService';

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
  medium_wide: {
    id: 'medium_wide',
    labelVi: 'Trung toàn cảnh (Medium Wide)',
    shortLabelVi: 'Trung toàn cảnh',
    promptHintEn:
      'Medium-wide shot capturing full upper-to-lower body movement and surrounding room/doorway context while preserving character screen positions and eye-lines',
    continuityNoteEn:
      'Preserve exact doorway/furniture geometry, screen positions, and eye-lines from the Scene Master Anchor.'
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
  if (key.includes('medium_wide') || key.includes('med_wide')) return 'medium_wide';
  if (key.includes('two') || key.includes('medium')) return 'medium_two_shot';
  if (key.includes('low')) return 'low_angle';
  if (key.includes('high') || key.includes('top')) return 'high_angle';
  if (key.includes('insert') || key.includes('detail') || key.includes('macro')) {
    return 'insert_detail';
  }
  return 'establishing_wide';
}

export function stripTrailingPeriod(text?: string | null): string {
  return String(text || '')
    .trim()
    .replace(/\.{2,}/g, '.')
    .replace(/\.+$/, '')
    .trim();
}

/**
 * Chọn mô tả cỡ cảnh khớp chính xác số lượng nhân vật trong khung hình
 * (tránh lỗi hardcode "two-shot framing both characters" cho cảnh 1 hoặc 3 nhân vật).
 */
export function resolveFramingHintForCharacterCount(
  angleId: CameraAngleId,
  matchedCharCount: number
): string {
  if (angleId === 'medium_two_shot') {
    if (matchedCharCount === 1) {
      return 'Waist-up medium shot framing the single character clearly in natural posture, preserving exact screen position and eye-line from the Scene Master Anchor';
    }
    if (matchedCharCount >= 3) {
      return `Waist-up medium group shot framing all ${matchedCharCount} characters in natural interaction, preserving their exact left-to-center-to-right screen positions and eye-lines`;
    }
    return CAMERA_ANGLE_PRESETS.medium_two_shot.promptHintEn;
  }
  return CAMERA_ANGLE_PRESETS[angleId].promptHintEn;
}

const INTERACTIVE_HANDHELD_PROP_RE =
  /^(?:a\s+|an\s+|the\s+)?(?:(?:black|white|silver|dark|modern|sleek|old|cracked|screen-lit)\s+)*(?:smartphone|smartphones|mobile\s+phone|cell\s*phone|iphone|android\s+phone|phone(?:\s+on\s+(?:the\s+)?table)?|handheld\s+phone)$/i;

/**
 * Loại bỏ các đạo cụ cầm tay tương tác (như smartphone) khỏi danh sách FIXED SET PROPS của LOC_XX
 * để tránh AI nhân đôi điện thoại (vừa nằm trên bàn vừa trên tay nhân vật).
 */
export function stripInteractiveHandheldPropsFromFixedSet(propsEn?: string | null): string {
  const raw = String(propsEn || '').trim();
  if (!raw) return '';
  const items = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .filter((item) => !INTERACTIVE_HANDHELD_PROP_RE.test(item.replace(/\.+$/, '').trim()));
  return items.join(', ');
}

function cleanupEnglishListPunctuation(text: string): string {
  return text
    .replace(/\s+,/g, ',')
    .replace(/,\s*,+/g, ',')
    .replace(/\b(?:with|and|plus|under|underneath|beneath)\s*(?=[,.;]|$)/gi, '')
    .replace(/,\s*(?:and|with|plus)\s*(?=[,.;]|$)/gi, '')
    .replace(/(?:^|,\s*)(?:and|with|plus)\s*,/gi, ',')
    .replace(/^\s*[,;]+\s*/, '')
    .replace(/\s*[,;]+\s*$/, '')
    .replace(/,\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Thay sạch cụm mô tả màn hình điện thoại hiển thị sao kê/UI + hành động chỉ vào chữ/số trên màn hình
 * thành 1 mệnh đề tiếng Anh đúng ngữ pháp (không còn lỗi "displaying a holding..." hay "pointing at red expense figures").
 */
export function sanitizePhoneScreenUiParadox(
  textEn: string,
  forceHideScreen = false
): string {
  const raw = String(textEn || '').trim();
  if (!raw) return '';

  const hasScreenUiCue =
    forceHideScreen ||
    /\b(?:banking\s+(?:app\s+)?statement|bank\s+statement|expense\s+(?:statement|sheet|list|tracker)|transaction\s+(?:list|history|screen|log)|receipt\s+screen|chat\s+messages?\s+on\s+(?:the\s+)?screen|text\s+messages?\s+on\s+(?:the\s+)?screen|readable\s+phone\s+screen)\b/i.test(
      raw
    ) ||
    /\b(?:smartphone|mobile\s+phone|cell\s*phone|phone)(?:\s+screen)?\s+(?:displaying|showing|featuring|revealing)\b/i.test(
      raw
    );

  if (!hasScreenUiCue) return raw;

  let out = raw;

  // 1. Thay trọn cụm "[a glowing] smartphone displaying/showing [a clean] banking statement interface/screen"
  out = out.replace(
    /\b((?:a|an|the|her|his|their)\s+)?(?:(?:glowing|lit|bright|illuminated|modern|sleek|black|white|silver|dark|open)\s+)*(?:smartphone|mobile\s+phone|cell\s*phone|iphone|phone)(?:\s+screen)?\s+(?:displaying|showing|featuring|revealing|with)\s+(?:a\s+|an\s+|the\s+)?(?:(?:clean|clear|detailed|readable|bright|glowing|mobile|digital|open)\s+)*(?:banking\s+(?:app\s+)?statement|bank\s+statement|expense\s+(?:statement|sheet|list|tracker)|transaction\s+(?:list|history|screen|log)|receipt|chat\s+messages?|text\s+messages?|sms\s+messages?|financial\s+(?:statement|breakdown)|phone\s+screen)(?:\s+(?:interface|screen|ui|page|app|layout|view))?\b/gi,
    (_match, det: string | undefined) =>
      `${det ? det : ''}smartphone angled away from the camera with its screen hidden from view for post-production overlay`
  );

  // 2. Bỏ mệnh đề mâu thuẫn mô tả chỉ ngón tay vào chữ/số/tiền trên màn hình đã giấu
  out = out.replace(
    /,?\s*(?:with\s+|and\s+)?(?:(?:her|his|their|one's)\s+)?(?:(?:index|fore|right|left)\s+)?finger\s+pointing\s+(?:(?:firmly|sharply|directly|angrily|calmly|tensely|emphatically|closely)\s+)*(?:at|to|toward|towards)\s+(?:a\s+|an\s+|the\s+)?(?:(?:red|highlighted|bold|specific|visible|glowing|screen|on-screen|listed|itemized|expense|cost|price|bank|banking|statement|transaction|account)\s+)*(?:figures?|numbers?|digits?|amounts?|totals?|text|words?|lines?|entries?|items?|prices?|values?|screen(?:\s+contents?)?|interface)\b/gi,
    ''
  );
  out = out.replace(
    /,?\s*(?:and\s+)?pointing\s+(?:(?:firmly|sharply|directly|angrily|calmly|tensely|emphatically)\s+)*(?:at|to|toward|towards)\s+(?:a\s+|an\s+|the\s+)?(?:(?:red|highlighted|bold|specific|visible|glowing|screen|on-screen|listed|itemized|expense|cost|price|bank|banking|statement|transaction|account)\s+)*(?:figures?|numbers?|digits?|amounts?|totals?|text|words?|lines?|entries?|items?|prices?|values?|screen(?:\s+contents?)?|interface)\b/gi,
    ''
  );

  // 3. Fallback cho cụm UI/sao kê đứng lẻ (không đi kèm "smartphone displaying" phía trước)
  out = out.replace(
    /\b(?:displaying|showing|featuring|revealing)\s+(?:a\s+|an\s+|the\s+)?(?:(?:clean|clear|detailed|readable|bright|glowing|mobile)\s+)*(?:banking\s+(?:app\s+)?statement|bank\s+statement|expense\s+statement|transaction\s+(?:list|history|screen)|receipt\s+screen|chat\s+messages?\s+on\s+(?:the\s+)?screen|readable\s+phone\s+screen)(?:\s+(?:interface|screen|ui|page|app|layout|view))?\b/gi,
    'angled away from the camera with its screen hidden from view for post-production overlay'
  );
  out = out.replace(
    /\b(?:a\s+|an\s+|the\s+)?(?:(?:clean|clear|detailed|readable|bright|glowing|mobile)\s+)*(?:banking\s+(?:app\s+)?statement\s+(?:interface|screen|ui|page|app)|bank\s+statement\s+(?:interface|screen)|receipt\s+screen|readable\s+phone\s+screen|chat\s+messages?\s+on\s+(?:the\s+)?screen)\b/gi,
    'a smartphone angled away from the camera with its screen hidden from view for post-production overlay'
  );

  return out
    .replace(/\s+,/g, ',')
    .replace(/,\s*,+/g, ',')
    .replace(/,\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .replace(/,\s*$/, '')
    .trim();
}

const MICRO_ACCESSORY_ITEM_RE =
  /\b(?:wrist\s*watch(?:es)?|watch(?:es)?|earrings?|studs?|necklaces?|bracelets?)\b/i;

const GARMENT_WORD_RE =
  /\b(?:blouse|shirt|t-shirt|tee|top|dress|trousers|pants|jeans|skirt|jacket|cardigan|sweater|polo|coat|vest|shorts|shoes|slippers|sandals|sneakers|loafers|apron|collar|sleeves?)\b/i;

/**
 * Tách chuỗi props/accessories theo dấu phẩy/chấm phẩy (clause-level filtering) và loại bỏ
 * toàn bộ item là phụ kiện vi mô dễ nhấp nháy (wristwatch, watch, earrings, studs, necklace, bracelet).
 * Không bao giờ để sót mảnh tính từ lẻ như "slim" hay "minimalist silver analog".
 */
export function stripFlickerProneMicroAccessories(textEn?: string | null): string {
  const raw = String(textEn || '').trim();
  if (!raw) return '';
  const items = raw
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const kept: string[] = [];
  for (const item of items) {
    if (!MICRO_ACCESSORY_ITEM_RE.test(item)) {
      kept.push(item);
      continue;
    }
    // Nếu là cụm trang phục có gắn thêm "with/and <phụ kiện>" trong cùng 1 mệnh đề, giữ lại trang phục
    if (GARMENT_WORD_RE.test(item)) {
      const strippedItem = item
        .replace(
          /\s+(?:with|and|plus)\s+[^,;]*?\b(?:wrist\s*watch(?:es)?|watch(?:es)?|earrings?|studs?|necklaces?|bracelets?)\b[^,;]*/gi,
          ''
        )
        .trim();
      if (strippedItem && !MICRO_ACCESSORY_ITEM_RE.test(strippedItem)) {
        kept.push(strippedItem);
      }
    }
    // Ngược lại: toàn bộ item là phụ kiện vi mô -> bỏ nguyên item
  }
  return cleanupEnglishListPunctuation(kept.join(', '));
}

const COOL_OR_TV_LIGHT_CLAUSE_RE =
  /\b(?:(?:cooler|cool|cold|blue(?:ish)?|bluish|ambient|flickering|distant)?\s*(?:television|tv)\s+(?:screen\s+)?(?:glow|light|lighting|flicker|reflection|cast|spill)|cool(?:er)?\s+ambient(?:\s+evening)?\s+(?:light|lighting|glow|tv|television)|cool\s+evening\s+light\s+from\s+(?:the\s+)?living\s+room)\b/i;

const WARM_CONTRAST_COOL_CLAUSE_RE =
  /\b(?:contrasts?\s+(?:against|with)|contrasting\s+(?:against|with)|mixed\s+with|balanced\s+against|clashes?\s+with)\s+[^,;.!?]*?\b(?:cool(?:er)?\s+ambient(?:\s+evening)?\s+(?:light|lighting|glow|tv|television)|(?:television|tv)\s+(?:screen\s+)?(?:glow|light|lighting))\b/i;

/**
 * Tách mệnh đề theo dấu chấm & dấu phẩy để loại bỏ NGUYÊN MỆNH ĐỀ chứa TV glow / cooler ambient light
 * (không bao giờ rơi mảnh vụn như "sofa area,") và chuẩn hóa về nguồn sáng ấm 3000K, TV tắt.
 */
export function sanitizeConflictingTvGlowLighting(
  textEn?: string | null
): { text: string; hadConflict: boolean } {
  const raw = String(textEn || '').trim();
  if (!raw) return { text: '', hadConflict: false };
  if (!COOL_OR_TV_LIGHT_CLAUSE_RE.test(raw) && !WARM_CONTRAST_COOL_CLAUSE_RE.test(raw)) {
    return { text: raw, hadConflict: false };
  }

  let hadConflict = false;
  const sentences = raw
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const rebuiltSentences: string[] = [];

  for (const sentence of sentences) {
    const trailingPunct = /[.!?]$/.test(sentence) ? sentence.slice(-1) : '';
    const body = trailingPunct ? sentence.slice(0, -1) : sentence;
    const clauses = body
      .split(/[,;]+/)
      .map((c) => c.trim())
      .filter(Boolean);

    const keptClauses: string[] = [];
    for (const clause of clauses) {
      if (WARM_CONTRAST_COOL_CLAUSE_RE.test(clause)) {
        hadConflict = true;
        keptClauses.push(
          'Consistent warm tungsten 3000K overhead dining light throughout the open-plan space with TV switched off'
        );
        continue;
      }
      if (COOL_OR_TV_LIGHT_CLAUSE_RE.test(clause)) {
        hadConflict = true;
        // Bỏ nguyên mệnh đề chứa TV glow / cooler ambient (bao gồm cả "from the living room sofa area")
        continue;
      }
      keptClauses.push(clause);
    }

    const joinedSentence = cleanupEnglishListPunctuation(keptClauses.join(', '));
    if (joinedSentence) {
      rebuiltSentences.push(`${stripTrailingPeriod(joinedSentence)}${trailingPunct}`);
    }
  }

  const cleaned = stripTrailingPeriod(rebuiltSentences.join(' ').trim());

  if (!cleaned) {
    return {
      text: 'consistent warm tungsten 3000K indoor lighting, TV switched off',
      hadConflict: true
    };
  }
  const has3000K = /\b3000\s*k\b/i.test(cleaned);
  const hasTvOff = /\btv\s+switched\s+off\b/i.test(cleaned);
  if (has3000K && hasTvOff) {
    return { text: cleaned, hadConflict };
  }
  if (has3000K) {
    return { text: `${cleaned}, TV switched off`, hadConflict };
  }
  return {
    text: `${cleaned}, consistent warm tungsten 3000K indoor lighting, TV switched off`,
    hadConflict
  };
}

/**
 * Chuẩn hóa mệnh đề ánh sáng TV glow / ánh sáng lạnh lọt trong `SCENE & ACTION` của từng shot khi xuất Muse AI
 * (ví dụ: "Cooler TV glow foreground, warm tungsten dining background" -> "Soft warm indoor foreground, warm tungsten dining background").
 */
export function sanitizeSceneActionLightingForMuseAi(textEn?: string | null): string {
  const raw = String(textEn || '').trim();
  if (!raw) return '';
  if (!COOL_OR_TV_LIGHT_CLAUSE_RE.test(raw) && !WARM_CONTRAST_COOL_CLAUSE_RE.test(raw)) {
    return raw;
  }

  const sentences = raw
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const rebuiltSentences: string[] = [];
  for (const sentence of sentences) {
    const trailingPunct = /[.!?]$/.test(sentence) ? sentence.slice(-1) : '';
    const body = trailingPunct ? sentence.slice(0, -1) : sentence;
    const clauses = body
      .split(/[,;]+/)
      .map((c) => c.trim())
      .filter(Boolean);

    const nextClauses: string[] = [];
    for (let idx = 0; idx < clauses.length; idx++) {
      const clause = clauses[idx];
      if (WARM_CONTRAST_COOL_CLAUSE_RE.test(clause)) {
        nextClauses.push(
          'Consistent warm tungsten 3000K indoor lighting throughout the open-plan space with TV switched off'
        );
        continue;
      }
      if (COOL_OR_TV_LIGHT_CLAUSE_RE.test(clause)) {
        if (/\bforeground\b/i.test(clause)) {
          nextClauses.push(idx === 0 ? 'Soft warm indoor foreground' : 'soft warm indoor foreground');
          continue;
        }
        if (/\bbackground\b/i.test(clause)) {
          nextClauses.push(idx === 0 ? 'Soft warm indoor background' : 'soft warm indoor background');
          continue;
        }
        // Nếu mệnh đề có chủ ngữ/hành động nhân vật (VD: "CHAR_03 lit by cooler TV glow"), thay cụm sáng thay vì xóa hành động
        const hasCharacterOrAction =
          /\b(?:CHAR_\d+|sits?|sitting|stands?|standing|looks?|looking|holds?|holding|speaks?|speaking|turns?|turning|watches?|watching|leans?|leaning|face|eyes)\b/i.test(
            clause
          );
        if (hasCharacterOrAction) {
          nextClauses.push(
            clause.replace(COOL_OR_TV_LIGHT_CLAUSE_RE, 'soft warm indoor light')
          );
        }
        // Ngược lại: mệnh đề thuần mô tả ánh sáng TV lạnh -> bỏ trọn mệnh đề
        continue;
      }
      nextClauses.push(clause);
    }

    const joined = cleanupEnglishListPunctuation(nextClauses.join(', '));
    if (joined) {
      rebuiltSentences.push(`${stripTrailingPeriod(joined)}${trailingPunct}`);
    }
  }

  return rebuiltSentences.join(' ').trim();
}

/**
 * Tách chuỗi trang phục theo dấu phẩy/chấm phẩy và loại bỏ NGUYÊN CỤM chứa `apron`
 * (ví dụ "gray-blue linen apron" bị xóa sạch cả cụm, tuyệt đối không để sót "gray-").
 */
export function stripApronFromOutfitEn(outfitEn?: string | null): string {
  const raw = String(outfitEn || '').trim();
  if (!raw || !/\bapron\b/i.test(raw)) return raw;

  const clauses = raw
    .split(/[,;]+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const kept: string[] = [];

  for (const clause of clauses) {
    if (!/\bapron\b/i.test(clause)) {
      kept.push(clause);
      continue;
    }
    // Trường hợp "gray-blue linen apron over a soft ivory cotton blouse" -> giữ lại "soft ivory cotton blouse"
    if (/\bapron\s+over\b/i.test(clause)) {
      const afterOver = clause
        .replace(/^.*?\bapron\s+over\s+(?:a\s+|an\s+|the\s+)?/i, '')
        .trim();
      if (afterOver && !/\bapron\b/i.test(afterOver)) {
        kept.push(afterOver);
      }
      continue;
    }
    // Trường hợp "cream cotton blouse with/under/and gray-blue linen apron" -> giữ lại "cream cotton blouse"
    if (/\b(?:with|under|underneath|beneath|and|plus)\s+[^,;]*?\bapron\b/i.test(clause)) {
      const beforeApron = clause
        .replace(/\s+(?:with|under|underneath|beneath|and|plus)\s+[^,;]*?\bapron\b[^,;]*/i, '')
        .trim();
      if (beforeApron && !/\bapron\b/i.test(beforeApron)) {
        kept.push(beforeApron);
      }
      continue;
    }
    // Toàn bộ cụm là tạp dề (VD: "gray-blue linen apron") -> bỏ trọn cụm
  }

  return cleanupEnglishListPunctuation(kept.join(', '));
}

const LOWER_BODY_GARMENT_RE =
  /\b(?:trousers?|pants|slacks|jeans|chinos|shorts|skirts?|leggings?|culottes|capris|shoes?|sneakers?|loafers?|sandals?|slippers?|boots?|heels?|low-heels?|footwear|socks?|stockings?|barefoot)\b/i;

const UPPER_BODY_GARMENT_RE =
  /\b(?:blouse|shirt|t-shirt|tee|top|collar|sleeves?|jacket|blazer|cardigan|sweater|vest|coat|tunic|ao\s+dai|ao\s+ba\s+ba|polo|hoodie|camisole|neck(?:line)?|bodice|shoulder)\b/i;

const INLINE_LOWER_BODY_RE =
  /\s+(?:with|and|paired\s+with|over|plus)\s+[^,;]*?\b(?:trousers?|pants|slacks|jeans|chinos|shorts|skirts?|leggings?|culottes|capris|shoes?|sneakers?|loafers?|sandals?|slippers?|boots?|heels?|low-heels?|footwear|socks?|stockings?)\b[^,;]*/gi;

/**
 * Lọc bỏ quần/váy/giày dép/tất khỏi mô tả trang phục khi xuất PHẦN 1 (Phần A — CD cận mặt/ngực),
 * giữ nguyên áo, cổ áo, áo khoác và màu sắc/chất liệu phần thân trên, không để lại dấu câu hay liên từ mồ côi.
 */
export function stripLowerBodyGarmentsForPortrait(outfitEn?: string | null): string {
  const raw = String(outfitEn || '').trim();
  if (!raw || !LOWER_BODY_GARMENT_RE.test(raw)) return raw;

  const clauses = raw
    .split(/[,;]+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const kept: string[] = [];

  for (const rawClause of clauses) {
    const clause = rawClause.replace(/^(?:and|plus)\s+/i, '').trim();
    if (!clause) continue;
    if (!LOWER_BODY_GARMENT_RE.test(clause)) {
      kept.push(clause);
      continue;
    }
    if (UPPER_BODY_GARMENT_RE.test(clause)) {
      const upperOnly = clause
        .replace(INLINE_LOWER_BODY_RE, '')
        .replace(/\s+(?:and|with|plus)$/i, '')
        .trim();
      if (upperOnly && !LOWER_BODY_GARMENT_RE.test(upperOnly)) {
        kept.push(upperOnly);
      }
    }
  }

  return cleanupEnglishListPunctuation(kept.join(', '));
}

const BELOW_CHEST_ACCESSORY_RE =
  /\b(?:shoulder\s+bags?|crossbody\s+bags?|tote\s+bags?|handbags?|messenger\s+bags?|clutch\s+bags?|canvas\s+bags?|plastic\s+bags?|bags?|backpacks?|purses?|satchels?|briefcases?|suitcases?|wallets?|belts?|waistbands?|waist\s+pouches?|fanny\s+packs?|aprons?|wristwatch(?:es)?|watch(?:es)?|bracelets?|bangles?|rings?|anklets?)\b/i;

const HEAD_NECK_ACCESSORY_RE =
  /\b(?:glasses|spectacles|eyeglasses|sunglasses|hairpins?|hair\s+clips?|headscarf|scarf|scarves|shawls?|earrings?|studs?|necklaces?|pendants?|chokers?|collar\s+pins?|brooches?|headbands?|combs?|hats?|caps?|non\s+la)\b/i;

const INLINE_BELOW_CHEST_ACCESSORY_RE =
  /\s+(?:with|and|plus)\s+[^,;]*?\b(?:shoulder\s+bags?|crossbody\s+bags?|tote\s+bags?|handbags?|messenger\s+bags?|clutch\s+bags?|canvas\s+bags?|plastic\s+bags?|bags?|backpacks?|purses?|satchels?|briefcases?|suitcases?|wallets?|belts?|waistbands?|waist\s+pouches?|fanny\s+packs?|aprons?|wristwatch(?:es)?|watch(?:es)?|bracelets?|bangles?|rings?|anklets?)\b[^,;]*/gi;

/**
 * Lọc bỏ túi xách/thắt lưng/phụ kiện dưới ngực khi xuất PHẦN 1 (Phần A — CD cận mặt),
 * chỉ giữ phụ kiện vùng đầu, mặt, tai và cổ (kính, kẹp tóc, khăn quàng, hoa tai, dây chuyền).
 */
export function stripBelowChestAccessoriesForPortrait(propsEn?: string | null): string {
  const raw = String(propsEn || '').trim();
  if (!raw || !BELOW_CHEST_ACCESSORY_RE.test(raw)) return raw;

  const clauses = raw
    .split(/[,;]+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const kept: string[] = [];

  for (const rawClause of clauses) {
    const clause = rawClause.replace(/^(?:and|plus)\s+/i, '').trim();
    if (!clause) continue;
    if (!BELOW_CHEST_ACCESSORY_RE.test(clause)) {
      kept.push(clause);
      continue;
    }
    if (HEAD_NECK_ACCESSORY_RE.test(clause)) {
      const headNeckOnly = clause
        .replace(INLINE_BELOW_CHEST_ACCESSORY_RE, '')
        .replace(/\s+(?:and|with|plus)$/i, '')
        .trim();
      if (headNeckOnly && !BELOW_CHEST_ACCESSORY_RE.test(headNeckOnly)) {
        kept.push(headNeckOnly);
      }
    }
  }

  return cleanupEnglishListPunctuation(kept.join(', '));
}

// Hành động ĐANG tháo tạp dề trong shot hiện tại (như 3A): shot này vẫn giữ tạp dề, chỉ strip ở các shot ĐỨNG SAU
const APRON_ACTIVE_REMOVAL_RE =
  /\b(?:removes?|removing|takes?\s+off|taking\s+off|unties?|untying|hangs?\s+up|hanging\s+up|sets?\s+aside|setting\s+aside|slips?\s+off|slipping\s+off|pulls?\s+off|pulling\s+off)\b[^.;]{0,60}\bapron\b|\btakes?\s+(?:her|his|the)\s+(?:[\w-]+\s+){0,3}apron\s+off\b/i;

// Trạng thái ĐÃ không mặc tạp dề ngay ở shot hiện tại (VD: "without apron", "no apron")
const APRON_ALREADY_OFF_RE =
  /\b(?:without\s+(?:a\s+|an\s+|the\s+|her\s+|his\s+)?(?:[\w-]+\s+){0,3}apron|no\s+apron|apronless)\b/i;

const APRON_RESTORE_RE = /\b(?:puts?\s+on|putting\s+on|ties?\s+on|tying\s+on)\b[^.;]{0,60}\bapron\b/i;

/**
 * Phát hiện trạng thái tháo / không mặc / mặc lại tạp dề trong SCENE & ACTION / outfit_override_en:
 * - `removedAfterShotCodes`: nhân vật đang thực hiện hành động tháo tạp dề trong shot này -> GIỮ tạp dề ở shot hiện tại, strip ở các shot kế tiếp.
 * - `removedNowCodes`: nhân vật đã được chỉ định rõ là không mặc tạp dề ngay trong shot này -> strip ngay và giữ tiếp ở các shot sau.
 * - `restoredCodes`: nhân vật mặc lại tạp dề.
 */
export function detectApronStateTransition(
  actionText: string,
  matchedCharacters: Array<{ code: string; name?: string; defaultOutfitEn?: string }>
): { removedNowCodes: string[]; removedAfterShotCodes: string[]; restoredCodes: string[] } {
  const raw = String(actionText || '').trim();
  if (!raw || matchedCharacters.length === 0) {
    return { removedNowCodes: [], removedAfterShotCodes: [], restoredCodes: [] };
  }

  const isAlreadyOff = APRON_ALREADY_OFF_RE.test(raw);
  const isActiveRemoval = !isAlreadyOff && APRON_ACTIVE_REMOVAL_RE.test(raw);
  const isRestore = !isAlreadyOff && !isActiveRemoval && APRON_RESTORE_RE.test(raw);
  if (!isAlreadyOff && !isActiveRemoval && !isRestore) {
    return { removedNowCodes: [], removedAfterShotCodes: [], restoredCodes: [] };
  }

  const apronWearers = matchedCharacters.filter((c) =>
    /\bapron\b/i.test(String(c.defaultOutfitEn || ''))
  );

  const sentencesWithApron = raw
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((s) => /\bapron\b/i.test(s))
    .join(' ');
  const explicitlyMentioned = matchedCharacters.filter((c) => {
    const codeRe = new RegExp(`\\b${c.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    const nameMatch =
      c.name && c.name.trim().length >= 2
        ? sentencesWithApron.toLowerCase().includes(c.name.trim().toLowerCase())
        : false;
    return codeRe.test(sentencesWithApron) || nameMatch;
  });

  const explicitApronWearers = explicitlyMentioned.filter((c) =>
    apronWearers.some((w) => w.code === c.code)
  );
  const targets =
    explicitApronWearers.length > 0
      ? explicitApronWearers
      : apronWearers.length > 0
        ? apronWearers
        : explicitlyMentioned.length > 0
          ? explicitlyMentioned
          : matchedCharacters.length === 1
            ? matchedCharacters
            : [];

  const codes = targets.map((c) => c.code.trim().toUpperCase());
  if (isAlreadyOff) {
    return { removedNowCodes: codes, removedAfterShotCodes: [], restoredCodes: [] };
  }
  if (isActiveRemoval) {
    return { removedNowCodes: [], removedAfterShotCodes: codes, restoredCodes: [] };
  }
  return { removedNowCodes: [], removedAfterShotCodes: [], restoredCodes: codes };
}

/**
 * Đồng bộ cụm cỡ cảnh trong `SCENE & ACTION` theo đúng số lượng nhân vật in_frame
 * để tránh đá nhau với dòng `Framing` ở dưới (ví dụ 3 nhân vật không được ghi "medium two-shot").
 */
export function syncSceneActionFramingForCharacterCount(
  textEn: string,
  characterCount: number
): string {
  const raw = String(textEn || '').trim();
  if (!raw) return '';
  if (characterCount >= 3) {
    return raw
      .replace(/\bmedium\s+two[-\s]shot\b/gi, 'medium group shot')
      .replace(/\bwide\s+two[-\s]shot\b/gi, 'wide group shot')
      .replace(/\btwo[-\s]shot\b/gi, 'group shot')
      .replace(/\bframing\s+both\s+characters\b/gi, `framing all ${characterCount} characters`);
  }
  if (characterCount === 1) {
    return raw
      .replace(/\bmedium\s+two[-\s]shot\b/gi, 'medium single shot')
      .replace(/\bwide\s+two[-\s]shot\b/gi, 'wide single shot')
      .replace(/\bframing\s+both\s+characters\b/gi, 'framing the single character');
  }
  return raw;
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

export interface ConcreteCharacterVisualSpec {
  visualDnaEn: string;
  visualDnaVi: string;
  defaultOutfitEn: string;
  signaturePropsEn?: string;
  isSynthesizedFallback: boolean;
}

interface CharacterRoleVisualArchetype {
  id: string;
  viKeywords: string[];
  enAliases: string[];
  visualDnaVi: string;
  visualDnaEn: string;
  defaultOutfitEn: string;
  signaturePropsEn?: string;
}

const CHARACTER_ROLE_VISUAL_ARCHETYPES: CharacterRoleVisualArchetype[] = [
  {
    id: 'mother_in_law',
    viKeywords: ['me chong', 'ba me chong', 'ma chong'],
    enAliases: [
      'mother-in-law',
      'mother in law',
      'older vietnamese woman',
      'middle-aged vietnamese woman',
      'older woman',
      'elderly woman',
      'senior woman',
      'matriarch'
    ],
    visualDnaVi:
      'Phụ nữ Việt Nam khoảng 56 tuổi, khuôn mặt hơi vuông có nét nghiêm nghị, tóc đen pha vài sợi bạc búi gọn sau gáy, đôi mắt sắc sảo có nếp nhăn đuôi mắt tự nhiên, làn da ngăm sáng tự nhiên, vóc dáng trung bình hơi đậm người',
    visualDnaEn:
      '56-year-old Vietnamese woman with a composed slightly angular face, sharp observant dark brown eyes with natural crow-feet lines, neatly combed dark hair streaked with subtle silver tied into a tidy low bun, warm light-tan natural skin, medium-set posture and build (~158cm)',
    defaultOutfitEn:
      'traditional dark emerald-green Vietnamese floral silk blouse (ao ba ba style), dark loose-fit wide-leg trousers, low-heel black indoor slip-on sandals',
    signaturePropsEn: 'classic pale jade bangle on left wrist, small pearl stud earrings'
  },
  {
    id: 'daughter_in_law',
    viKeywords: ['con dau', 'nang dau', 'co dau'],
    enAliases: [
      'daughter-in-law',
      'daughter in law',
      'young vietnamese woman',
      'young wife',
      'young woman',
      'wife'
    ],
    visualDnaVi:
      'Phụ nữ Việt Nam khoảng 28 tuổi, khuôn mặt trái xoan hiền hòa nhưng kiên định, tóc đen dài ngang vai buộc đuôi ngựa thấp gọn gàng, mắt nâu đậm biểu cảm rõ nét, làn da sáng mịn tự nhiên, vóc dáng thanh mảnh cân đối',
    visualDnaEn:
      '28-year-old Vietnamese woman with a gentle yet resolute oval face, expressive dark brown eyes, natural straight eyebrows, shoulder-length jet-black hair tied in a neat low ponytail with soft side wisps, clear natural fair-warm skin, slender balanced build (~162cm)',
    defaultOutfitEn:
      'soft cream cotton linen button-up shirt with sleeves neatly rolled to forearms, tailored beige straight-leg trousers, minimalist nude flat loafers',
    signaturePropsEn: 'thin silver wristwatch on left wrist, small minimalist hoop earrings'
  },
  {
    id: 'father_in_law',
    viKeywords: ['bo chong', 'ba chong', 'cha chong'],
    enAliases: [
      'father-in-law',
      'father in law',
      'older vietnamese man',
      'elderly man',
      'senior man',
      'older man'
    ],
    visualDnaVi:
      'Đàn ông Việt Nam khoảng 60 tuổi, gương mặt điềm đạm góc cạnh, tóc ngắn hoa râm chải gọn, lông mày rậm, ánh mắt trầm tĩnh, làn da rám nắng nhẹ, dáng người cao vừa hơi gầy',
    visualDnaEn:
      '60-year-old Vietnamese man with a calm weathered rectangular face, short salt-and-pepper hair neatly parted, thick eyebrows, steady dark eyes, light sun-tanned skin, lean upright medium build (~168cm)',
    defaultOutfitEn:
      'light-blue short-sleeve collared cotton polo shirt, charcoal-gray pressed trousers, dark brown leather slip-on loafers',
    signaturePropsEn: 'thin metal-frame reading glasses, classic steel-band wristwatch'
  },
  {
    id: 'husband',
    viKeywords: ['chong', 'anh chong', 'nguoi chong'],
    enAliases: [
      'husband',
      'young vietnamese man',
      'young man',
      'adult man',
      'vietnamese man'
    ],
    visualDnaVi:
      'Nam giới Việt Nam khoảng 31 tuổi, khuôn mặt cân đối nam tính, tóc đen cắt ngắn gọn gàng hai bên, mắt đen sáng, làn da trung bình khỏe khoắn, dáng người cao ráo cân đối',
    visualDnaEn:
      '31-year-old Vietnamese man with a balanced masculine jawline, short neatly styled black hair with clean tapered sides, natural dark brown eyes, healthy medium-warm skin tone, athletic average build (~173cm)',
    defaultOutfitEn:
      'navy-blue short-sleeve casual cotton shirt over white undershirt, khaki chino pants, clean dark leather casual sneakers',
    signaturePropsEn: 'dark leather-strap analog wristwatch'
  },
  {
    id: 'mother',
    viKeywords: ['me ruot', 'me de', 'me', 'ma', 'ba me'],
    enAliases: ['mother', 'mom', 'middle-aged woman', 'older woman', 'vietnamese mother'],
    visualDnaVi:
      'Phụ nữ Việt Nam khoảng 52 tuổi, khuôn mặt hiền hậu nhân từ, tóc đen ngang vai uốn nhẹ gọn gàng, ánh mắt ấm áp, làn da tự nhiên có vài nếp nhăn nhẹ, vóc dáng trung bình',
    visualDnaEn:
      '52-year-old Vietnamese woman with a warm kind round-oval face, gentle dark brown eyes with soft smile lines, neat chin-to-shoulder length dark hair with subtle wave, natural warm light-tan skin, average build (~158cm)',
    defaultOutfitEn:
      'soft dusty-rose patterned linen blouse, dark navy straight-cut trousers, comfortable beige flat shoes',
    signaturePropsEn: 'delicate thin gold necklace'
  },
  {
    id: 'father',
    viKeywords: ['bo ruot', 'bo de', 'bo', 'cha', 'ba'],
    enAliases: ['father', 'dad', 'middle-aged man', 'older man', 'vietnamese father'],
    visualDnaVi:
      'Đàn ông Việt Nam khoảng 55 tuổi, gương mặt chững chạc hiền lành, tóc đen điểm bạc cắt ngắn gọn, ánh mắt sâu ấm áp, vóc dáng trung bình vững chãi',
    visualDnaEn:
      '55-year-old Vietnamese man with a steady trustworthy face, short dark hair with light graying at the temples, warm deep-set eyes, light tanned skin, sturdy average build (~169cm)',
    defaultOutfitEn:
      'muted olive-gray collared cotton shirt, dark slate casual trousers, brown leather loafers',
    signaturePropsEn: 'classic silver wristwatch'
  },
  {
    id: 'boss',
    viKeywords: ['sep', 'giam doc', 'quan ly', 'truong phong', 'ceo', 'founder'],
    enAliases: ['boss', 'manager', 'director', 'executive', 'ceo', 'supervisor', 'leader'],
    visualDnaVi:
      'Người Việt Nam khoảng 38 tuổi, thần thái tự tin quyết đoán, khuôn mặt sắc nét, tóc chải gọn chuyên nghiệp, dáng đứng thẳng đĩnh đạc',
    visualDnaEn:
      '38-year-old Vietnamese executive with sharp confident facial features, neatly groomed dark hair, focused eyes, clear natural complexion, upright confident posture and tailored medium build (~172cm)',
    defaultOutfitEn:
      'tailored charcoal blazer over crisp white dress shirt, slim dark trousers, polished black leather dress shoes',
    signaturePropsEn: 'sleek metallic wristwatch, minimalist leather portfolio'
  },
  {
    id: 'employee',
    viKeywords: ['nhan vien', 'dong nghiep', 'thuc tap', 'van phong', 'ke toan'],
    enAliases: ['employee', 'office worker', 'colleague', 'coworker', 'staff', 'intern'],
    visualDnaVi:
      'Nhân viên văn phòng Việt Nam khoảng 26 tuổi, khuôn mặt trẻ trung năng động, tóc đen gọn gàng, ánh mắt nhanh nhẹn, vóc dáng thanh thoát',
    visualDnaEn:
      '26-year-old Vietnamese office professional with youthful alert facial features, neat dark hair, attentive dark brown eyes, natural fair-warm skin, slim average build (~166cm)',
    defaultOutfitEn:
      'crisp light-blue oxford button-down shirt tucked into dark navy office trousers, clean white minimalist leather sneakers',
    signaturePropsEn: 'lanyard office ID badge, slim laptop notebook'
  },
  {
    id: 'doctor',
    viKeywords: ['bac si', 'duoc si', 'y ta', 'chuyen gia y te'],
    enAliases: ['doctor', 'physician', 'pharmacist', 'nurse', 'medical expert'],
    visualDnaVi:
      'Bác sĩ Việt Nam khoảng 36 tuổi, gương mặt điềm tĩnh đáng tin cậy, đeo kính gọng mảnh, tóc gọn gàng, phong thái chuyên nghiệp',
    visualDnaEn:
      '36-year-old Vietnamese medical doctor with a calm trustworthy face, thin-rimmed glasses, neatly styled black hair, warm reassuring eyes, natural light skin, balanced medium build (~170cm)',
    defaultOutfitEn:
      'crisp white medical lab coat worn over light-blue collared shirt, dark trousers, clean closed-toe leather shoes',
    signaturePropsEn: 'black stethoscope draped naturally around neck'
  },
  {
    id: 'teacher',
    viKeywords: ['giao vien', 'co giao', 'thay giao', 'giang vien'],
    enAliases: ['teacher', 'instructor', 'professor', 'tutor', 'lecturer'],
    visualDnaVi:
      'Giáo viên Việt Nam khoảng 32 tuổi, gương mặt thân thiện sáng sủa, ánh mắt tận tâm, tóc gọn gàng, dáng người thanh lịch',
    visualDnaEn:
      '32-year-old Vietnamese teacher with a friendly approachable face, warm clear eyes, neatly styled black hair, natural light complexion, slender poised build (~164cm)',
    defaultOutfitEn:
      'neat ivory collared blouse with subtle pleats, dark navy tailored trousers, low-heel black dress shoes',
    signaturePropsEn: 'thin eyeglasses, wooden pointer or notebook'
  },
  {
    id: 'shop_owner',
    viKeywords: ['chu quan', 'barista', 'dau bep', 'nguoi ban', 'tieu thuong', 'chu shop'],
    enAliases: ['barista', 'shop owner', 'cafe owner', 'chef', 'vendor', 'seller', 'shopkeeper'],
    visualDnaVi:
      'Chủ quán Việt Nam khoảng 30 tuổi, khuôn mặt thân thiện cởi mở, nụ cười tự nhiên, tóc buộc/cắt gọn gàng, phong thái năng động',
    visualDnaEn:
      '30-year-old Vietnamese cafe or shop owner with a warm approachable face, friendly dark eyes, neatly tied or cropped black hair, natural warm skin, energetic medium build (~167cm)',
    defaultOutfitEn:
      'earth-tone cotton t-shirt layered under a clean dark-brown canvas barista apron, dark denim jeans, comfortable dark canvas sneakers',
    signaturePropsEn: 'canvas apron with front pocket'
  },
  {
    id: 'sibling_sister',
    viKeywords: ['em gai', 'chi gai', 'em chong', 'chi chong', 'con gai', 'ban than nu', 'co ban'],
    enAliases: ['sister', 'sister-in-law', 'daughter', 'young girl', 'female friend', 'young woman'],
    visualDnaVi:
      'Cô gái Việt Nam khoảng 24 tuổi, khuôn mặt trẻ trung sắc sảo, tóc đen uốn lơi ngang lưng, mắt to biểu cảm, vóc dáng nhỏ nhắn hiện đại',
    visualDnaEn:
      '24-year-old Vietnamese woman with youthful lively facial features, expressive dark eyes, softly layered dark-brown/black shoulder-length hair, clear natural skin, petite slim build (~160cm)',
    defaultOutfitEn:
      'pastel sage knit cardigan over white ribbed tank top, high-waisted light-wash denim jeans, white casual sneakers',
    signaturePropsEn: 'small crossbody mini bag, delicate silver earrings'
  },
  {
    id: 'sibling_brother',
    viKeywords: ['em trai', 'anh trai', 'em re', 'anh re', 'con trai', 'ban than nam'],
    enAliases: ['brother', 'brother-in-law', 'son', 'young boy', 'male friend', 'young man'],
    visualDnaVi:
      'Chàng trai Việt Nam khoảng 25 tuổi, gương mặt sáng sủa trẻ trung, tóc đen cắt layer gọn, ánh mắt lanh lợi, dáng người cao thanh mảnh',
    visualDnaEn:
      '25-year-old Vietnamese young man with a bright youthful face, neat modern short layered black hair, expressive dark eyes, natural light-warm skin, lean tall build (~174cm)',
    defaultOutfitEn:
      'relaxed oatmeal cotton crewneck t-shirt with open olive overshirt, charcoal straight-leg pants, clean white low-top sneakers',
    signaturePropsEn: 'minimalist sport watch'
  },
  {
    id: 'neighbor_friend',
    viKeywords: ['hang xom', 'co hang xom', 'ba hang xom', 'ban be', 'khach hang', 'khach'],
    enAliases: ['neighbor', 'neighbour', 'friend', 'guest', 'customer', 'visitor', 'client'],
    visualDnaVi:
      'Người Việt Nam khoảng 35 tuổi, khuôn mặt gần gũi đời thường, ánh mắt tự nhiên dễ mến, tóc đen gọn gàng, dáng người trung bình',
    visualDnaEn:
      '35-year-old Vietnamese adult with an authentic everyday friendly face, natural dark brown eyes, neatly groomed black hair, warm natural skin tone, average build (~164cm)',
    defaultOutfitEn:
      'casual warm-beige collared cotton top, dark navy comfortable trousers, simple everyday flat shoes'
  },
  {
    id: 'host_creator',
    viKeywords: ['host', 'mc', 'chuyen gia', 'nguoi chia se', 'reviewer', 'creator', 'nhan vat chinh'],
    enAliases: ['host', 'presenter', 'speaker', 'creator', 'reviewer', 'expert', 'narrator on camera'],
    visualDnaVi:
      'Host/Chuyên gia Việt Nam khoảng 29 tuổi, gương mặt sáng ăn hình, ánh mắt tự tin gần gũi, tóc đen cắt tỉa gọn gàng hiện đại, dáng người cân đối năng động',
    visualDnaEn:
      '29-year-old Vietnamese on-camera host with a charismatic camera-friendly face, clear confident dark brown eyes, neatly styled modern dark hair, healthy natural skin, balanced poised build (~167cm)',
    defaultOutfitEn:
      'smart-casual warm camel knit overshirt over clean white crew-neck tee, dark tailored chinos, crisp minimalist leather sneakers',
    signaturePropsEn: 'compact clip-on lapel mic, minimalist wristwatch'
  }
];

const PHYSICAL_CUE_REGEX =
  /\b(age|years?\s*old|\d{2}\s*yo\b|tuổi|woman|man|male|female|nữ|nam|phụ nữ|đàn ông|hair|tóc|bun|ponytail|bob|face|mặt|eyes|mắt|skin|da|slim|tall|build|posture|dáng|vóc dáng|wearing|mặc|shirt|blouse|jacket|blazer|coat|dress|pants|trousers|jeans|ao ba ba|áo|váy|quần|glasses|kính|beard|râu|older|young|trẻ|trung niên|già|elderly|middle-aged)\b/i;

const WARDROBE_CUE_REGEX =
  /\b(wearing|outfit|wardrobe|shirt|blouse|jacket|blazer|coat|dress|pants|trousers|jeans|skirt|cardigan|hoodie|sweater|t-shirt|tee|polo|suit|uniform|apron|ao ba ba|ao dai|shoes|sneakers|loafers|sandals|boots|heels|áo|váy|quần|giày|dép)\b/i;

const SYNTHESIZED_DEFAULT_DNA_EN_SET = new Set<string>([
  ...CHARACTER_ROLE_VISUAL_ARCHETYPES.map((a) => a.visualDnaEn),
  '30-year-old Vietnamese man with balanced natural facial features, short neatly styled black hair, clear dark brown eyes, healthy medium-warm natural skin, fit average build (~172cm)',
  '28-year-old Vietnamese woman with a natural harmonious oval face, warm expressive dark brown eyes, neat shoulder-length dark black hair, clear natural fair-warm skin, slender balanced build (~162cm)'
]);

const SYNTHESIZED_DEFAULT_OUTFIT_EN_SET = new Set<string>([
  ...CHARACTER_ROLE_VISUAL_ARCHETYPES.map((a) => a.defaultOutfitEn),
  'smart-casual slate-blue collared cotton shirt with sleeves neatly cuffed, charcoal slim-straight trousers, clean dark leather casual shoes',
  'soft ivory cotton blouse with clean collar, tailored warm-taupe straight-leg trousers, minimalist low-heel loafers'
]);

const SYNTHESIZED_DEFAULT_PROPS_EN_SET = new Set<string>([
  ...CHARACTER_ROLE_VISUAL_ARCHETYPES.map((a) => a.signaturePropsEn || '').filter(Boolean),
  'minimalist silver analog wristwatch',
  'delicate small stud earrings, slim wristwatch'
]);

function isSynthesizedDefaultDnaEn(val?: string | null): boolean {
  return SYNTHESIZED_DEFAULT_DNA_EN_SET.has(String(val || '').trim());
}

function isSynthesizedDefaultOutfitEn(val?: string | null): boolean {
  return SYNTHESIZED_DEFAULT_OUTFIT_EN_SET.has(String(val || '').trim());
}

function isSynthesizedDefaultPropsEn(val?: string | null): boolean {
  return SYNTHESIZED_DEFAULT_PROPS_EN_SET.has(String(val || '').trim());
}

/**
 * Kiểm tra xem mô tả Visual DNA hiện tại có đang rỗng hoặc chỉ là chuỗi placeholder tự sinh
 * (không chứa mô tả ngoại hình thật nào như tuổi, gương mặt, tóc, vóc dáng, trang phục).
 */
export function isGenericPlaceholderCharacterDna(
  dna?: string | null,
  name?: string | null
): boolean {
  const raw = String(dna || '').trim();
  if (!raw) return true;
  if (/^nhân vật\b.*(?:xuất hiện trong kịch bản|trong kịch bản|kênh)\.?$/i.test(raw)) {
    return true;
  }
  const normRaw = normalizeCharacterNameForMatch(raw);
  const normName = normalizeCharacterNameForMatch(name);
  if (!normRaw) return true;
  if (normName && normRaw === normName) return true;
  if (normName && normRaw === `nhan vat ${normName}`) return true;
  if (/^(nhan vat|character|char \d+|host|person)$/.test(normRaw)) return true;

  // Chuỗi quá ngắn và hoàn toàn không chứa bất kỳ từ khóa ngoại hình nào -> coi là placeholder
  if (raw.length < 28 && !PHYSICAL_CUE_REGEX.test(raw)) {
    return true;
  }
  return false;
}

const FEMALE_NAME_HINTS =
  /\b(co|ba|chi|me|ma|em gai|nu|dau|vo|lan|linh|mai|huong|thao|trang|ngoc|hoa|my|nhi|vy|ha|tam|phuong|anh|yen|trinh|uyen|quynh|nhung|hanh|hang|van|thuy|tuyet|loan|nga|chi|diep|thu)\b/;
const MALE_NAME_HINTS =
  /\b(ong|chu|bac|anh|bo|cha|chong|nam|minh|hung|tuan|dung|hoang|khanh|quan|duc|long|phuc|son|tung|viet|huy|khoa|kien|cuong|dat|phong|hai|trung|thang|tai|toan|vinh|bao)\b/;

function detectExplicitVietnameseGenderAndAge(
  name?: string | null,
  roleVi?: string | null
): { gender: 'female' | 'male' | null; age: number | null } {
  const rawName = String(name || '').toLocaleLowerCase('vi-VN');
  const rawRole = String(roleVi || '').toLocaleLowerCase('vi-VN');
  const combinedRaw = `${rawName} ${rawRole}`;

  const ageMatch = combinedRaw.match(/\b(\d{1,3})\s*(?:tuổi|tuoi|yo|y\/o|-?year-?old)\b/i);
  const age =
    ageMatch?.[1] && Number.parseInt(ageMatch[1], 10) >= 1 && Number.parseInt(ageMatch[1], 10) <= 120
      ? Number.parseInt(ageMatch[1], 10)
      : null;

  // Kiểm tra giới tính tường minh TRƯỚC (giữ nguyên dấu tiếng Việt để phân biệt "bà" != "ba", loại "việt nam", "miền nam", "mẹ chồng")
  const sanitizedRole = rawRole
    .replace(/việt\s*nam|viet\s*nam/g, ' ')
    .replace(/giọng\s*(?:miền\s*)?nam|miền\s*nam|phía\s*nam/g, ' ')
    .replace(/(?:mẹ|chị|em|nhà|cô|bà)\s*chồng/g, ' $& ')
    .replace(/chồng(?=\s|$|,|\.)/g, (match, offset, str) => {
      const prefix = str.slice(Math.max(0, offset - 8), offset);
      return /(?:mẹ|chị|em|nhà|cô|bà)\s*$/.test(prefix) ? ' ' : match;
    });

  const explicitRoleFemale = /(?:^|[\s,(;/])(nữ|phụ\s*nữ|con\s*dâu|mẹ\s*chồng|female|woman|mang\s*thai|bầu)(?=$|[\s,);/])/.test(rawRole);
  const explicitRoleMale = /(?:^|[\s,(;/])(nam|đàn\s*ông|bố\s*chồng|cha\s*chồng|male|man)(?=$|[\s,);/])/.test(sanitizedRole);
  if (explicitRoleFemale && !explicitRoleMale) return { gender: 'female', age };
  if (explicitRoleMale && !explicitRoleFemale) return { gender: 'male', age };

  // Kính ngữ giữ nguyên dấu ở đầu tên nhân vật
  const firstNameToken = rawName.trim().split(/\s+/)[0] || '';
  if (['bà', 'cô', 'chị', 'mẹ', 'má', 'dì', 'mợ'].includes(firstNameToken)) {
    return { gender: 'female', age };
  }
  if (['ông', 'chú', 'anh', 'bố', 'cha', 'ba', 'cậu'].includes(firstNameToken)) {
    return { gender: 'male', age };
  }

  if (/(?:^|\s)(mẹ\s*chồng|con\s*dâu|cô\s*dâu|nàng\s*dâu|mẹ|má|em\s*gái|chị\s*gái)(?:\s|$)/.test(combinedRaw)) {
    return { gender: 'female', age };
  }
  if (/(?:^|\s)(bố\s*chồng|cha\s*chồng|em\s*trai|anh\s*trai|bố|cha)(?:\s|$)/.test(sanitizedRole)) {
    return { gender: 'male', age };
  }

  return { gender: null, age };
}

const MALE_ARCHETYPE_IDS = new Set(['father_in_law', 'husband', 'father', 'sibling_brother']);
const FEMALE_ARCHETYPE_IDS = new Set(['mother_in_law', 'daughter_in_law', 'mother', 'sibling_sister']);

function matchCharacterArchetype(
  name?: string | null,
  roleVi?: string | null
): CharacterRoleVisualArchetype | null {
  const combinedNorm = normalizeCharacterNameForMatch(`${name || ''} ${roleVi || ''}`);
  if (!combinedNorm) return null;

  const { gender: explicitGender } = detectExplicitVietnameseGenderAndAge(name, roleVi);
  const rawLower = `${name || ''} ${roleVi || ''}`.toLocaleLowerCase('vi-VN');
  const hasVietnameseBaHonorific = /(?:^|[\s,(])bà(?=$|[\s,)])/.test(rawLower);

  // Match longer / more specific Vietnamese phrases first (e.g. "me chong" before "me")
  let bestMatch: { archetype: CharacterRoleVisualArchetype; score: number } | null = null;
  for (const arch of CHARACTER_ROLE_VISUAL_ARCHETYPES) {
    // Chặn tuyệt đối gán archetype sai giới tính tường minh (vd: "Bà Tuyết, nữ 58 tuổi" != "father")
    if (explicitGender === 'female' && MALE_ARCHETYPE_IDS.has(arch.id)) continue;
    if (explicitGender === 'male' && FEMALE_ARCHETYPE_IDS.has(arch.id)) continue;

    for (const kw of arch.viKeywords) {
      // Không để "bà" (phụ nữ lớn tuổi) khớp nhầm vào từ khóa "ba" (bố miền Nam) của father
      if (arch.id === 'father' && kw === 'ba' && hasVietnameseBaHonorific) continue;
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(combinedNorm)) {
        const score = kw.length + (normalizeCharacterNameForMatch(name).includes(kw) ? 20 : 0);
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { archetype: arch, score };
        }
      }
    }
    for (const alias of arch.enAliases) {
      const normAlias = normalizeCharacterNameForMatch(alias);
      if (normAlias && combinedNorm.includes(normAlias)) {
        const score = normAlias.length + 5;
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { archetype: arch, score };
        }
      }
    }
  }
  return bestMatch ? bestMatch.archetype : null;
}

/**
 * Lấy danh sách từ khóa song ngữ Việt/Anh đại diện cho một nhân vật
 * để đối chiếu chính xác với prompt cảnh tiếng Anh (khi Agent 6a cũ không có `characters_present`).
 */
export function getBilingualCharacterAliases(
  name?: string | null,
  roleVi?: string | null
): string[] {
  const aliases = new Set<string>();
  const normName = normalizeCharacterNameForMatch(name);
  if (normName && normName.length >= 2) aliases.add(normName);

  const arch = matchCharacterArchetype(name, roleVi);
  if (arch) {
    for (const en of arch.enAliases) {
      const normEn = normalizeCharacterNameForMatch(en);
      if (normEn) aliases.add(normEn);
    }
  }
  return Array.from(aliases);
}

/**
 * Tổng hợp hồ sơ ngoại hình + trang phục mặc định cụ thể (English + Vietnamese)
 * dựa trên tên/vai trò nhân vật khi chưa có mô tả chi tiết từ `cast_sheet` hoặc người dùng.
 * Đảm bảo mọi prompt copy sang AI ngoài KHÔNG BAO GIỜ bị trống mô tả nhân vật.
 */
export function synthesizeDefaultVisualProfile(params: {
  name: string;
  roleVi?: string;
  code?: string;
}): ConcreteCharacterVisualSpec {
  const { name, roleVi, code } = params;
  const { gender: explicitGender, age: explicitAge } = detectExplicitVietnameseGenderAndAge(name, roleVi);
  const arch = matchCharacterArchetype(name, roleVi);
  if (arch) {
    const dnaEn = explicitAge
      ? arch.visualDnaEn.replace(/\b\d{2}-year-old\b/, `${explicitAge}-year-old`)
      : arch.visualDnaEn;
    const dnaVi = explicitAge
      ? arch.visualDnaVi.replace(/khoảng\s+\d{2}\s+tuổi/, `${explicitAge} tuổi`)
      : arch.visualDnaVi;
    return {
      visualDnaVi: dnaVi,
      visualDnaEn: dnaEn,
      defaultOutfitEn: arch.defaultOutfitEn,
      signaturePropsEn: arch.signaturePropsEn,
      isSynthesizedFallback: true
    };
  }

  const normName = normalizeCharacterNameForMatch(`${name} ${roleVi || ''}`);
  const looksMale =
    explicitGender === 'male' ||
    (explicitGender === null && MALE_NAME_HINTS.test(normName) && !FEMALE_NAME_HINTS.test(normName));
  const looksFemale = explicitGender === 'female' || (explicitGender === null && FEMALE_NAME_HINTS.test(normName));
  const codeNumMatch = String(code || '').match(/(\d+)/);
  const slotParity = codeNumMatch ? Number.parseInt(codeNumMatch[1], 10) % 2 : 0;

  if (looksMale || (!looksFemale && slotParity === 0 && normName.length > 0)) {
    const ageNum = explicitAge || 30;
    return {
      visualDnaVi:
        `Nam giới Việt Nam khoảng ${ageNum} tuổi, khuôn mặt hài hòa nam tính, tóc đen cắt gọn hiện đại, mắt nâu đậm tự tin, làn da tự nhiên khỏe khoắn, vóc dáng cân đối (~172cm)`,
      visualDnaEn:
        `${ageNum}-year-old Vietnamese man with balanced natural facial features, short neatly styled black hair, clear dark brown eyes, healthy medium-warm natural skin, fit average build (~172cm)`,
      defaultOutfitEn:
        'smart-casual slate-blue collared cotton shirt with sleeves neatly cuffed, charcoal slim-straight trousers, clean dark leather casual shoes',
      signaturePropsEn: 'minimalist silver analog wristwatch',
      isSynthesizedFallback: true
    };
  }

  const ageNum = explicitAge || 28;
  return {
    visualDnaVi:
      `Phụ nữ Việt Nam khoảng ${ageNum} tuổi, khuôn mặt trái xoan hài hòa tự nhiên, tóc đen dài ngang vai gọn gàng, mắt nâu ấm biểu cảm, làn da sáng mịn tự nhiên, vóc dáng thanh thoát (~162cm)`,
    visualDnaEn:
      `${ageNum}-year-old Vietnamese woman with a natural harmonious oval face, warm expressive dark brown eyes, neat shoulder-length dark black hair, clear natural fair-warm skin, slender balanced build (~162cm)`,
    defaultOutfitEn:
      'soft ivory cotton blouse with clean collar, tailored warm-taupe straight-leg trousers, minimalist low-heel loafers',
    signaturePropsEn: 'delicate small stud earrings, slim wristwatch',
    isSynthesizedFallback: true
  };
}

/**
 * Gỡ xung đột tính từ khuôn mặt (VD: "gentle kind face, stern sharp facial features" do bản cũ dịch nhầm "có nét khắc khổ").
 */
export function sanitizeConflictingFacialTraitsEn(
  visualDnaEn?: string | null,
  visualDnaVi?: string | null
): string {
  let text = String(visualDnaEn || '').trim();
  if (!text) return '';
  const hasGentle = /\bgentle\s+kind\s+face\b/i.test(text);
  const hasSternSharp = /\bstern\s+sharp\s+facial\s+features\b/i.test(text);
  const viLower = String(visualDnaVi || '').toLocaleLowerCase('vi-VN');
  const hasWeatheredVi = /khắc\s*khổ|lam\s*lũ|tần\s*tảo|chịu\s*thương\s*chịu\s*khó/.test(viLower);

  if (hasGentle && hasSternSharp) {
    text = text.replace(
      /\bstern\s+sharp\s+facial\s+features\b/gi,
      hasWeatheredVi ? 'weathered humble features' : ''
    );
    text = text
      .replace(/\s*,\s*,+/g, ', ')
      .replace(/^,\s*|\s*,\s*$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
  return text;
}

const LEGACY_COLOR_VI_EN: Array<[string, string]> = [
  ['xanh\\s*than', 'navy-blue'],
  ['hồng\\s*đất', 'dusty-pink'],
  ['be\\s*nhạt', 'pale-beige'],
  ['xám\\s*tro|xám\\s*nhạt|xám', 'gray'],
  ['trắng\\s*ngà', 'off-white'],
  ['trắng', 'white'],
  ['đen', 'black'],
  ['be', 'beige'],
  ['nâu\\s*đậm', 'dark brown'],
  ['nâu', 'brown'],
  ['xanh\\s*lá', 'green'],
  ['xanh\\s*dương', 'blue']
];

function extractLegacyColorEn(clause: string): string {
  for (const [pat, en] of LEGACY_COLOR_VI_EN) {
    if (new RegExp(`(?:^|[\\s,.;:!?()\\-/])(?:${pat})(?=$|[\\s,.;:!?()\\-/])`, 'iu').test(clause)) {
      return en;
    }
  }
  return '';
}

/**
 * Tự động vá ngược các bản ghi nhân vật cũ đã lưu trong DB/localStorage nếu bị mất màu/dáng áo,
 * tóc buộc thấp, dép hoặc dính xung đột khuôn mặt ("gentle kind face, stern sharp facial features").
 * Không đụng vào hồ sơ hoàn chỉnh đã có đủ mô tả.
 */
export function repairLegacyCharacterRecord<
  T extends Pick<
    ChannelCharacter,
    'name' | 'code' | 'visualDnaEn' | 'visualDnaVi' | 'defaultOutfitEn' | 'signaturePropsEn'
  > & { roleVi?: string; upperOutfitEn?: string; hairEn?: string; footwearEn?: string }
>(character: T): T {
  const viRaw = String(character.visualDnaVi || '').normalize('NFC');
  const viLower = viRaw.toLocaleLowerCase('vi-VN');
  const repairedDnaEn = sanitizeConflictingFacialTraitsEn(character.visualDnaEn, viRaw);

  let nextDnaEn = repairedDnaEn;
  let nextOutfitEn = String(character.defaultOutfitEn || '').trim();
  let nextUpperEn = String(character.upperOutfitEn || '').trim();
  let nextHairEn = String(character.hairEn || '').trim();
  let nextFootwearEn = String(character.footwearEn || '').trim();

  if (viLower) {
    // 1. Khôi phục tóc đen buộc thấp nếu bản ghi cũ làm rơi
    const lowTiedMatch = viLower.match(/tóc(?:\s+\p{L}+){0,3}\s*buộc\s*thấp/iu);
    if (lowTiedMatch && !/\blow\s+tied(?:\s+black)?\s+hair\b/i.test(nextDnaEn)) {
      const hairPhrase = /đen/i.test(lowTiedMatch[0]) ? 'low tied black hair' : 'low tied hair';
      nextHairEn = nextHairEn || hairPhrase;
      nextDnaEn = nextDnaEn ? `${stripTrailingPeriod(nextDnaEn)}, ${hairPhrase}` : hairPhrase;
    }

    // 2. Quét mệnh đề trang phục gốc từ visualDnaVi để bổ sung phần áo/dép bị rơi
    const clauses = viLower
      .split(/[,;]+|\s+(?:và|cùng)\s+/iu)
      .map((s) => s.replace(/^(?:đang\s+)?(?:mặc|đi|mang|xỏ)\s+/iu, '').trim())
      .filter(Boolean);

    const hasUpperInOutfit =
      /\b(?:blouse|shirt|t-?shirt|tee|jacket|coat|dress|sweater|cardigan|tank\s+top|hoodie|top)\b/i.test(
        nextOutfitEn
      );
    const hasFootwearInOutfit =
      /\b(?:sandals?|slippers?|shoes?|sneakers?|heels?|boots?|loafers?)\b/i.test(nextOutfitEn);

    const recoveredTops: string[] = [];
    const recoveredFootwear: string[] = [];
    let upgradedTshirt = '';

    for (const clause of clauses) {
      const color = extractLegacyColorEn(clause);
      const prefix = color ? `${color} ` : '';
      const worn = /(?:^|[\s,.;:!?()\-/])(?:cũ|bạc\s*màu|sờn)(?=$|[\s,.;:!?()\-/])/u.test(clause)
        ? 'worn '
        : '';
      if (/áo\s*kiểu/.test(clause) && !hasUpperInOutfit) {
        const puff = /tay\s*bồng/.test(clause) ? 'puff-sleeve ' : '';
        recoveredTops.push(`${worn}${prefix}${puff}blouse`.replace(/\s{2,}/g, ' ').trim());
      } else if (/áo\s*(?:phông|thun)/.test(clause)) {
        const fit = /dáng\s*rộng|form\s*rộng|rộng\s*rãi/.test(clause) ? 'loose ' : '';
        const candidate = `${worn}${fit}${prefix}t-shirt`.replace(/\s{2,}/g, ' ').trim();
        if (!hasUpperInOutfit) {
          recoveredTops.push(candidate);
        } else if (
          /\bt-shirt\b/i.test(nextOutfitEn) &&
          color &&
          !nextOutfitEn.toLowerCase().includes(color.toLowerCase())
        ) {
          upgradedTshirt = candidate;
        }
      } else if (/áo\s*sơ\s*mi/.test(clause) && !hasUpperInOutfit) {
        recoveredTops.push(`${worn}${prefix}collared button-up shirt`.replace(/\s{2,}/g, ' ').trim());
      } else if (/dép(?:\s*(?:quai\s*hậu|lê|nhựa|tông|kẹp))?/.test(clause) && !hasFootwearInOutfit) {
        recoveredFootwear.push(`${worn}${prefix}sandals`.replace(/\s{2,}/g, ' ').trim());
      }
    }

    if (upgradedTshirt) {
      nextOutfitEn = nextOutfitEn.replace(/\b(?:loose\s+)?t-shirt\b/i, upgradedTshirt);
      if (!nextUpperEn || /\bt-shirt\b/i.test(nextUpperEn)) {
        nextUpperEn = upgradedTshirt;
      }
    }

    if (recoveredTops.length > 0) {
      const topJoined = Array.from(new Set(recoveredTops)).join(', ');
      nextOutfitEn = nextOutfitEn ? `${topJoined}, ${nextOutfitEn}` : topJoined;
      if (!nextUpperEn) nextUpperEn = topJoined;
    } else if (!nextUpperEn && hasUpperInOutfit) {
      const firstUpper = nextOutfitEn
        .split(/[,;]+/)
        .map((p) => p.trim())
        .find((p) =>
          /\b(?:blouse|shirt|t-?shirt|tee|jacket|coat|dress|sweater|cardigan|tank\s+top|hoodie)\b/i.test(
            p
          )
        );
      if (firstUpper) nextUpperEn = firstUpper;
    }

    if (recoveredFootwear.length > 0) {
      const footJoined = Array.from(new Set(recoveredFootwear)).join(', ');
      nextOutfitEn = nextOutfitEn ? `${nextOutfitEn}, ${footJoined}` : footJoined;
      if (!nextFootwearEn) nextFootwearEn = footJoined;
    }
  }

  return {
    ...character,
    visualDnaEn: nextDnaEn,
    defaultOutfitEn: nextOutfitEn,
    ...(nextUpperEn ? { upperOutfitEn: nextUpperEn } : {}),
    ...(nextHairEn ? { hairEn: nextHairEn } : {}),
    ...(nextFootwearEn ? { footwearEn: nextFootwearEn } : {})
  };
}

/**
 * Chuẩn hóa thông số ngoại hình thực tế dùng để bơm vào mọi Prompt (Chân dung, Cơ thể, Cảnh, Video).
 * - Giữ nguyên 100% mô tả thật của người dùng / `cast_sheet` nếu đã có.
 * - Chỉ tự động tổng hợp mô tả cụ thể khi `visualDnaEn` / `visualDnaVi` đang rỗng hoặc là chuỗi placeholder vô nghĩa.
 */
export function resolveConcreteCharacterVisualSpec(
  character: Pick<
    ChannelCharacter,
    'name' | 'code' | 'visualDnaEn' | 'visualDnaVi' | 'defaultOutfitEn' | 'signaturePropsEn'
  > & { roleVi?: string }
): ConcreteCharacterVisualSpec {
  const rawEn = String(character.visualDnaEn || '').trim();
  const rawVi = String(character.visualDnaVi || '').trim();
  const rawOutfit = String(character.defaultOutfitEn || '').trim();
  const rawProps = String(character.signaturePropsEn || '').trim() || undefined;

  const cleanEnCandidate = sanitizeEnglishPromptSegment(rawEn);
  const enWordCount = (cleanEnCandidate.match(/[A-Za-z]{2,}/g) || []).length;
  const enIsUsableEnglish =
    !isGenericPlaceholderCharacterDna(cleanEnCandidate, character.name) &&
    cleanEnCandidate.length >= 18 &&
    enWordCount >= 3;

  const viIsPlaceholder = isGenericPlaceholderCharacterDna(rawVi, character.name);

  const cleanOutfitCandidate = sanitizeEnglishPromptSegment(rawOutfit);
  const outfitIsUsableEnglish =
    cleanOutfitCandidate.length >= 6 &&
    (cleanOutfitCandidate.match(/[A-Za-z]{2,}/g) || []).length >= 2;

  const cleanPropsCandidate = rawProps ? sanitizeEnglishPromptSegment(rawProps) : '';

  if (enIsUsableEnglish) {
    const synthesized = !outfitIsUsableEnglish
      ? synthesizeDefaultVisualProfile({
          name: character.name,
          roleVi: character.roleVi,
          code: character.code
        })
      : null;
    const resolvedOutfit = outfitIsUsableEnglish
      ? cleanOutfitCandidate
      : !WARDROBE_CUE_REGEX.test(cleanEnCandidate)
        ? synthesized?.defaultOutfitEn || ''
        : '';
    return {
      visualDnaEn: sanitizeConflictingFacialTraitsEn(cleanEnCandidate, character.visualDnaVi),
      visualDnaVi: !viIsPlaceholder ? rawVi : cleanEnCandidate,
      defaultOutfitEn: resolvedOutfit,
      signaturePropsEn: cleanPropsCandidate || undefined,
      isSynthesizedFallback: false
    };
  }

  // Fallback when visualDnaEn is empty, placeholder, or Vietnamese-only so render prompts never lose Character DNA
  const synthesized = synthesizeDefaultVisualProfile({
    name: character.name,
    roleVi: character.roleVi,
    code: character.code
  });
  return {
    visualDnaEn: synthesized.visualDnaEn,
    visualDnaVi: !viIsPlaceholder ? rawVi : synthesized.visualDnaVi,
    defaultOutfitEn: outfitIsUsableEnglish ? cleanOutfitCandidate : synthesized.defaultOutfitEn,
    signaturePropsEn: cleanPropsCandidate || synthesized.signaturePropsEn,
    isSynthesizedFallback: true
  };
}

const PROMPT_VN_CHAR_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;

const PROMPT_VN_TOKEN_RE =
  /[A-Za-zÀ-ỹ]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][A-Za-zÀ-ỹ]*/g;

/**
 * Chuyển chuỗi tiếng Việt có dấu sang không dấu (ASCII), xử lý chuẩn chữ `đ/Đ -> d/D`.
 */
export function transliterateVietnameseToAscii(text: string): string {
  return String(text || '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const NON_NAME_VN_BLOCKING_PREFIX_RE =
  /^(?:qua\s+vai|ben\s+trai|ben\s+phai|o\s+giua|truoc\s+mat|dang\s+sau|ngoi\s+canh|dung\s+canh|doi\s+dien)$/i;

/**
 * Chuyển tên nhân vật tiếng Việt có dấu trong các trường prompt tiếng Anh & spatial blocking sang không dấu
 * (VD "Bà Hạnh" -> "Ba Hanh") trước khi chạy sanitize tiếng Việt để không bị xóa mất tên nhân vật.
 * Hỗ trợ cả tên đầy đủ lẫn tên ngắn sau khi tách phần chú thích trong ngoặc đơn (VD "Bà Hạnh (Mẹ chồng)" -> "Bà Hạnh").
 */
export function transliterateCharacterNamesToAscii(
  text?: string | null,
  characters?: Array<Pick<ChannelCharacter, 'name'> | string>
): string {
  const input = String(text || '');
  if (!input || !PROMPT_VN_CHAR_RE.test(input)) return input;

  const candidateSet = new Set<string>();
  for (const item of characters || []) {
    const fullName = (typeof item === 'string' ? item : item?.name || '').trim();
    if (!fullName) continue;
    if (PROMPT_VN_CHAR_RE.test(fullName) && fullName.length >= 2) {
      candidateSet.add(fullName);
    }
    const shortName = fullName.replace(/\s*\([^)]*\)/g, '').trim();
    if (shortName && PROMPT_VN_CHAR_RE.test(shortName) && shortName.length >= 2) {
      candidateSet.add(shortName);
    }
  }

  let out = input;
  const candidates = Array.from(candidateSet).sort((a, b) => b.length - a.length);
  for (const candidate of candidates) {
    const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    const re = new RegExp(`(?<![A-Za-zÀ-ỹ])${escaped}(?![A-Za-zÀ-ỹ])`, 'gi');
    out = out.replace(re, (match) => transliterateVietnameseToAscii(match));
  }

  // Fallback an toàn: nếu vẫn còn tên riêng có dấu đứng ngay trước "(CHAR_xx)" (VD "Bà Hạnh (CHAR_06)"), chuyển sang không dấu
  out = out.replace(
    /\b([A-ZÀ-Ỹ][A-Za-zÀ-ỹ]*(?:\s+[A-ZÀ-Ỹa-zà-ỹ][A-Za-zÀ-ỹ]*){0,3})(?=\s*\(CHAR_\d+\))/g,
    (match) => {
      if (!PROMPT_VN_CHAR_RE.test(match)) return match;
      const asciiCheck = transliterateVietnameseToAscii(match).trim();
      if (NON_NAME_VN_BLOCKING_PREFIX_RE.test(asciiCheck)) return match;
      return asciiCheck;
    }
  );

  return out;
}

export function sanitizeEnglishPromptSegment(raw?: string | null): string {
  const input = String(raw || '').trim();
  if (!input) return '';
  let out = input
    .replace(/clean background space for text overlay,?\s*/gi, '')
    .replace(
      /,?\s*(?:zero text|no text),?\s*(?:no words,?\s*)?(?:no letters,?\s*)?(?:no captions,?\s*)?(?:no watermark(?:s)?,?\s*)?(?:no typography)?\.?/gi,
      ''
    )
    .replace(
      /\s*\([^)]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][^)]*\)/g,
      ''
    );

  out = out
    .replace(/(?<![A-Za-zÀ-ỹ])áo\s+dài(?![A-Za-zÀ-ỹ])/gi, 'ao dai')
    .replace(/(?<![A-Za-zÀ-ỹ])áo\s+bà\s+ba(?![A-Za-zÀ-ỹ])/gi, 'ao ba ba')
    .replace(/(?<![A-Za-zÀ-ỹ])nón\s+lá(?![A-Za-zÀ-ỹ])/gi, 'conical non la hat')
    .replace(/(?<![A-Za-zÀ-ỹ])cà\s+phê\s+phin(?![A-Za-zÀ-ỹ])/gi, 'Vietnamese phin coffee')
    .replace(/(?<![A-Za-zÀ-ỹ])phở\s+bò(?![A-Za-zÀ-ỹ])/gi, 'beef pho')
    .replace(/(?<![A-Za-zÀ-ỹ])phở(?![A-Za-zÀ-ỹ])/gi, 'pho')
    .replace(/(?<![A-Za-zÀ-ỹ])bánh\s+mì(?![A-Za-zÀ-ỹ])/gi, 'banh mi')
    .replace(/(?<![A-Za-zÀ-ỹ])Hồ\s+Hoàn\s+Kiếm(?![A-Za-zÀ-ỹ])/gi, 'Hoan Kiem Lake')
    .replace(/(?<![A-Za-zÀ-ỹ])Hồ\s+Gươm(?![A-Za-zÀ-ỹ])/gi, 'Hoan Kiem Lake')
    .replace(/(?<![A-Za-zÀ-ỹ])Hà\s+Nội(?![A-Za-zÀ-ỹ])/gi, 'Hanoi')
    .replace(/(?<![A-Za-zÀ-ỹ])Sài\s+Gòn(?![A-Za-zÀ-ỹ])/gi, 'Saigon')
    .replace(/(?<![A-Za-zÀ-ỹ])Đà\s+Lạt(?![A-Za-zÀ-ỹ])/gi, 'Da Lat')
    .replace(/(?<![A-Za-zÀ-ỹ])Đà\s+Nẵng(?![A-Za-zÀ-ỹ])/gi, 'Da Nang')
    .replace(/(?<![A-Za-zÀ-ỹ])Hội\s+An(?![A-Za-zÀ-ỹ])/gi, 'Hoi An');

  if (PROMPT_VN_CHAR_RE.test(out)) {
    const kept: string[] = [];
    for (const sentence of out.split(/(?<=[.!?;])\s+|\n+/)) {
      const trimmed = sentence.trim();
      if (!trimmed) continue;
      if (!PROMPT_VN_CHAR_RE.test(trimmed)) {
        if (trimmed.length >= 6) kept.push(trimmed);
        continue;
      }
      // Drop purely-Vietnamese prose sentences while preserving English action sentences that contain 1-3 accented nouns
      const totalTokens = (trimmed.match(/[A-Za-zÀ-ỹ]{2,}/g) || []).length;
      const vnTokens = (trimmed.match(PROMPT_VN_TOKEN_RE) || []).length;
      const nonVnEnglishTokens = Math.max(0, totalTokens - vnTokens);
      if (
        totalTokens > 0 &&
        ((vnTokens / totalTokens >= 0.45) ||
          (vnTokens / totalTokens >= 0.25 && nonVnEnglishTokens < 8))
      ) {
        continue;
      }

      // Strip isolated Vietnamese-diacritic tokens from mostly-English sentences
      const stripped = trimmed
        .replace(PROMPT_VN_TOKEN_RE, ' ')
        .replace(/\b(?:phong cach|doi thuong|chan thuc|chong|dau|me|con)\b/gi, (m) =>
          /^(?:me|con)$/i.test(m) ? m : ' '
        )
        .replace(/\s+([,.;:])/g, '$1')
        .replace(/(?:,\s*){2,}/g, ', ')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/^[,;:\s-]+|[,;:\s-]+$/g, '')
        .trim();
      const englishWords = (stripped.match(/[A-Za-z]{2,}/g) || []).length;
      if (englishWords >= 4) {
        kept.push(stripped);
      }
    }
    out = kept.join(' ');
  }

  return out
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[,;\s]+$/, '')
    .trim();
}

export function normalizeBlockingToEnglish(
  rawBlocking?: string | null,
  charCodes: string[] = [],
  characters: Array<Pick<ChannelCharacter, 'name'> | string> = []
): string {
  const text = String(rawBlocking || '').trim();
  if (!text) return '';
  const withAsciiNames = transliterateCharacterNamesToAscii(text, characters);
  if (!PROMPT_VN_CHAR_RE.test(withAsciiNames)) return withAsciiNames;

  const translated = withAsciiNames
    .replace(/qua vai\s+(CHAR_\d+)/gi, 'over the shoulder of $1')
    .replace(/đứng bên trái|ngồi bên trái|ở bên trái|phía bên trái|bên trái khung hình|bên trái/gi, 'on frame left')
    .replace(/đứng bên phải|ngồi bên phải|ở bên phải|phía bên phải|bên phải khung hình|bên phải/gi, 'on frame right')
    .replace(/ở giữa khung hình|ở chính giữa|ở giữa/gi, 'center frame')
    .replace(/nhìn sang phải|hướng nhìn sang phải|quay mặt sang phải/gi, 'looking toward frame right')
    .replace(/nhìn sang trái|hướng nhìn sang trái|quay mặt sang trái/gi, 'looking toward frame left')
    .replace(/nhìn thẳng ống kính|nhìn vào máy quay|nhìn thẳng camera/gi, 'looking directly into the camera')
    .replace(/nhìn về phía|nhìn sang|hướng về phía|hướng nhìn về/gi, 'looking toward')
    .replace(/đối diện nhau|ngồi đối diện|đứng đối diện/gi, 'facing each other across the frame')
    .replace(/cạnh nhau|ngồi cạnh|đứng cạnh/gi, 'side by side')
    .replace(/theo trục 180 độ|trục 180 độ|trục 180°/gi, 'preserving 180-degree eyeline continuity');

  const cleaned = sanitizeEnglishPromptSegment(translated);
  if (cleaned.length >= 16 && !PROMPT_VN_CHAR_RE.test(cleaned)) {
    return cleaned;
  }
  if (charCodes.length >= 2) {
    return `${charCodes[0]} on frame left looking right toward ${charCodes[1]} on frame right, preserving 180-degree continuity`;
  }
  if (charCodes.length === 1) {
    return `${charCodes[0]} framed cleanly preserving 180-degree eyeline continuity`;
  }
  return 'Consistent left-to-right positioning preserving 180-degree eyeline continuity';
}

/**
 * Tạo prompt chuẩn Ảnh Cơ thể / Toàn thân (Full-Body 3-angle Turnaround Sheet · 16:9)
 * để khóa tỷ lệ chiều cao, vóc dáng, tư thế, trang phục từ đầu đến chân và giày dép.
 */
const PLACEHOLDER_EMPTY_PROPS_RE =
  /^(?:none|n\/a|na|null|nil|nothing|no\s+props?|no\s+accessories|no\s+signature\s+props?|-+|—)$/i;

/**
 * Chuẩn hóa chuỗi đạo cụ đặc trưng của nhân vật và loại bỏ các giá trị rỗng/placeholder như "none", "N/A", "-".
 */
export function normalizeMeaningfulPropsEn(props?: string | null): string {
  const cleaned = stripTrailingPeriod(sanitizeEnglishPromptSegment(props))
    .replace(/^[,;:\s]+|[,;:\s]+$/g, '')
    .trim();
  if (!cleaned || PLACEHOLDER_EMPTY_PROPS_RE.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function buildCharacterBodyTurnaroundPromptEn(
  character: Pick<
    ChannelCharacter,
    'name' | 'code' | 'visualDnaEn' | 'visualDnaVi' | 'defaultOutfitEn' | 'signaturePropsEn' | 'negativeTraitsEn'
  > & { roleVi?: string },
  _channelVisualStyleGuide?: string,
  options?: { museAiMode?: boolean }
): string {
  const spec = resolveConcreteCharacterVisualSpec(character);
  const neg = stripTrailingPeriod(sanitizeEnglishPromptSegment(character.negativeTraitsEn));
  const museAiMode = Boolean(options?.museAiMode);
  const rawDna = stripTrailingPeriod(
    sanitizeEnglishPromptSegment(spec.visualDnaEn) || spec.visualDnaEn
  );
  const rawOutfit = stripTrailingPeriod(
    sanitizeEnglishPromptSegment(spec.defaultOutfitEn) || spec.defaultOutfitEn
  );
  const rawProps = normalizeMeaningfulPropsEn(spec.signaturePropsEn);
  const cleanDna = museAiMode ? stripFlickerProneMicroAccessories(rawDna) : rawDna;
  const cleanOutfit = museAiMode ? stripFlickerProneMicroAccessories(rawOutfit) : rawOutfit;
  const cleanProps = museAiMode
    ? normalizeMeaningfulPropsEn(stripFlickerProneMicroAccessories(rawProps))
    : rawProps;

  // Phần 1 (Character Sheet nền xám studio) cố tình TÁCH RỜI ánh sáng Studio trung tính —
  // KHÔNG chèn Channel Visual Style (đèn vàng phòng ăn / ánh sáng TV...) để tránh ám màu lên ảnh gốc nhân vật.
  const parts: string[] = [
    `Photorealistic film character FULL-BODY turnaround reference sheet showing the exact same person head-to-toe from 3 consistent standing views side-by-side horizontally: (1) front standing view on the left, (2) three-quarter 45-degree standing view in the center, and (3) clean side-profile standing view on the right.`,
    `Character Identity (${character.code}): ${cleanDna}.`
  ];
  if (cleanOutfit) {
    parts.push(`Locked Full-Body Wardrobe & Footwear (head-to-toe): ${cleanOutfit}.`);
  }
  if (cleanProps) {
    parts.push(`Signature Props & Accessories: ${cleanProps}.`);
  }
  parts.push(
    `Studio Setup: Neutral light-gray seamless backdrop, pure even neutral 5500K studio softbox lighting with zero warm/cool ambient color cast, full head-to-toe framing with feet and shoes clearly visible, identical height, build, and clothing across all 3 views.`
  );
  if (neg && !museAiMode) {
    parts.push(`Avoid: ${neg}.`);
  }
  if (museAiMode) {
    parts.push(
      `Clean studio full-body reference sheet on pure seamless light-gray background with natural unbranded wardrobe.`
    );
  } else {
    parts.push(
      `Strictly clean visual reference sheet only: zero text, no labels, no arrows, no watermarks, no measurement numbers, no typography anywhere.`
    );
  }
  return parts.join('\n\n');
}

/**
 * Alias tương thích ngược cho `buildCharacterBodyTurnaroundPromptEn`.
 */
export function buildCharacterTurnaroundPromptEn(
  character: Pick<
    ChannelCharacter,
    'name' | 'code' | 'visualDnaEn' | 'visualDnaVi' | 'defaultOutfitEn' | 'signaturePropsEn' | 'negativeTraitsEn'
  >,
  channelVisualStyleGuide?: string
): string {
  return buildCharacterBodyTurnaroundPromptEn(character, channelVisualStyleGuide);
}

/**
 * Trích xuất danh sách đề xuất nhân vật (`core.cast_sheet`) từ kết quả Agent 6a
 * và đối chiếu với Thư viện Nhân vật của kênh.
 */
export function extractCastProposalsFromImageOutput(
  imageResult: Record<string, unknown> | null | undefined,
  existingCharacters: ChannelCharacter[],
  imageOutputUpdatedAt?: string | null
): CastSheetProposal[] {
  const extracted = extractRawCastSheetFromResult(imageResult);
  if (!extracted.hasAuthoritativeCastSheet || extracted.entries.length === 0) return [];

  const byCode = new Map<string, ChannelCharacter>();
  const byNormName = new Map<string, ChannelCharacter>();
  for (const ch of existingCharacters) {
    byCode.set(ch.code.trim().toUpperCase(), ch);
    const norm = normalizeCharacterNameForMatch(ch.name);
    if (norm && !byNormName.has(norm)) byNormName.set(norm, ch);
  }

  const proposals: CastSheetProposal[] = [];
  extracted.entries.forEach((item, idx) => {
    const code = normalizeCharacterCode(String(item.code || ''), idx + 1);
    const name = String(item.name || `Nhân vật ${idx + 1}`).trim();
    if (isNarratorOrNonVisualSpeaker(code, name)) return;
    const roleVi = String(item.role_vi || 'Nhân vật trong kịch bản').trim();
    const visualDnaVi = String(item.visual_dna_vi || '').trim();
    const visualDnaEn = String(item.visual_dna_en || visualDnaVi).trim();
    const defaultOutfitEn = String(item.default_outfit_en || '').trim();
    const signaturePropsEn = String(item.signature_props_en || '').trim() || undefined;

    const candidateByCode = byCode.get(code.toUpperCase());
    const matched =
      (candidateByCode &&
      (areCharacterNamesCompatible(name, candidateByCode.name) ||
        isCharacterEditedAfterOutput(candidateByCode, imageOutputUpdatedAt))
        ? candidateByCode
        : null) ||
      byNormName.get(normalizeCharacterNameForMatch(name)) ||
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

export function normalizeCharacterNameForMatch(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isNarratorSpeakerToken(raw?: string | null): boolean {
  const norm = normalizeCharacterNameForMatch(raw);
  if (!norm) return false;
  return (
    /^(narrator|voiceover|voice over|vo|mc|dan chuyen|nguoi dan|nguoi dan chuyen|nguoi ke|nguoi ke chuyen|thuyet minh|giong doc|loi dan|off camera|offscreen|off screen)$/.test(
      norm
    ) ||
    norm.includes('nguoi dan chuyen') ||
    norm.includes('voiceover') ||
    norm.includes('thuyet minh') ||
    norm.includes('giong doc')
  );
}

/**
 * Đối chiếu một chuỗi mã hoặc tên nhân vật (VD: "CHAR_2", "CHAR_02", "Tuấn", "CHAR_02 (Tuấn)", "Mẹ chồng")
 * về đúng bản ghi `ChannelCharacter` trong danh sách nhân vật chuẩn hóa.
 */
export function resolveCharacterFromPool(
  rawQuery: string | null | undefined,
  pool: ChannelCharacter[]
): ChannelCharacter | null {
  const query = String(rawQuery || '').trim();
  if (!query || pool.length === 0) return null;
  if (isNarratorSpeakerToken(query)) return null;

  // 1. Direct or embedded CHAR_XX code match (normalizing CHAR_2 / CHAR-2 / CHAR 02 -> CHAR_02)
  const exactCodeMatch = query.match(/^CHAR[\s_-]*(\d{1,3})$/i);
  if (exactCodeMatch) {
    const normCode = `CHAR_${String(Number.parseInt(exactCodeMatch[1], 10)).padStart(2, '0')}`;
    const found = pool.find((ch) => ch.code.trim().toUpperCase() === normCode);
    if (found) return found;
  }

  // Extract optional embedded code & name parts like "CHAR_02 (Tuấn)" or "CHAR_2 - Tuấn"
  const embeddedCodeMatch = query.match(/\bCHAR[\s_-]*(\d{1,3})\b/i);
  const embeddedCode = embeddedCodeMatch
    ? `CHAR_${String(Number.parseInt(embeddedCodeMatch[1], 10)).padStart(2, '0')}`
    : null;
  const nameRemainder = embeddedCodeMatch
    ? query
        .replace(/\bCHAR[\s_-]*\d{1,3}\b/gi, ' ')
        .replace(/[()[\]:–—-]+/g, ' ')
        .trim()
    : query;

  if (embeddedCode && nameRemainder) {
    return resolveCharacterByCodeAndName({ code: embeddedCode, name: nameRemainder, pool });
  }
  if (embeddedCode) {
    const foundByCode = pool.find((ch) => ch.code.trim().toUpperCase() === embeddedCode);
    if (foundByCode) return foundByCode;
  }

  // 2. Exact normalized name match
  const normQuery = normalizeCharacterNameForMatch(nameRemainder || query);
  if (!normQuery) return null;

  const exactName = pool.find((ch) => normalizeCharacterNameForMatch(ch.name) === normQuery);
  if (exactName) return exactName;

  // 3. Compatible name match (e.g. "Bà Lan" <-> "Bà Lan (Mẹ chồng)", "Tuấn" <-> "Anh Tuấn")
  let bestCompat: { ch: ChannelCharacter; score: number } | null = null;
  for (const ch of pool) {
    const normChName = normalizeCharacterNameForMatch(ch.name);
    if (!normChName) continue;
    if (areCharacterNamesCompatible(nameRemainder || query, ch.name)) {
      const score = Math.min(normQuery.length, normChName.length) + (normChName === normQuery ? 50 : 10);
      if (!bestCompat || score > bestCompat.score) {
        bestCompat = { ch, score };
      }
      continue;
    }
    // Check last-name / given-name token match for Vietnamese names ("Tuấn" matching "Nguyễn Văn Tuấn" or "Anh Tuấn")
    const chTokens = normChName.split(' ').filter((t) => t.length >= 2);
    const qTokens = normQuery.split(' ').filter((t) => t.length >= 2);
    if (
      qTokens.length === 1 &&
      qTokens[0].length >= 3 &&
      chTokens.length >= 2 &&
      chTokens[chTokens.length - 1] === qTokens[0]
    ) {
      const score = qTokens[0].length;
      if (!bestCompat || score > bestCompat.score) {
        bestCompat = { ch, score };
      }
    }
  }
  if (bestCompat) return bestCompat.ch;

  // 4. Role / bilingual alias match (e.g. "Mẹ chồng", "Con dâu")
  for (const ch of pool) {
    const aliases = getBilingualCharacterAliases(ch.name, ch.roleVi);
    const normRole = normalizeCharacterNameForMatch(ch.roleVi);
    if (normRole && normRole.length >= 3 && (normQuery === normRole || normRole === normQuery)) {
      return ch;
    }
    if (aliases.some((al) => al.length >= 3 && al === normQuery)) {
      return ch;
    }
  }

  return null;
}

/**
 * Đối chiếu cặp (speaker_code, speaker_name) vào pool nhân vật chuẩn hóa.
 * Xử lý cả trường hợp Bước 4 đánh số mã lệch với Thư viện Nhân vật kênh (VD: Bước 4 ghi CHAR_01 Tuấn
 * nhưng Thư viện Kênh khóa CHAR_02 = Tuấn -> ưu tiên đúng danh tính tên nhân vật thay vì gán nhầm người!).
 */
export function resolveCharacterByCodeAndName(params: {
  code?: string | null;
  name?: string | null;
  pool: ChannelCharacter[];
}): ChannelCharacter | null {
  const { code, name, pool } = params;
  if (pool.length === 0) return null;
  if (isNarratorSpeakerToken(code) || isNarratorSpeakerToken(name)) return null;

  const trimmedCode = String(code || '').trim();
  const trimmedName = String(name || '').trim();

  const byCode = trimmedCode ? resolveCharacterFromPool(trimmedCode, pool) : null;
  const byName = trimmedName ? resolveCharacterFromPool(trimmedName, pool) : null;

  if (byCode && byName) {
    if (byCode.code.toUpperCase() === byName.code.toUpperCase()) return byCode;
    // Swapped code conflict: code points to someone else, while name unambiguously matches a character in pool -> trust identity!
    if (areCharacterNamesCompatible(trimmedName, byName.name)) {
      return byName;
    }
    return byCode;
  }
  return byName || byCode || null;
}

function isNarratorOrNonVisualSpeaker(codeRaw: string, nameRaw: string): boolean {
  if (isNarratorSpeakerToken(codeRaw) || isNarratorSpeakerToken(nameRaw)) return true;
  const code = codeRaw.trim().toUpperCase();
  const nameNorm = normalizeCharacterNameForMatch(nameRaw);
  if (
    code === 'NARRATOR' ||
    code === 'VO' ||
    code === 'VOICEOVER' ||
    code === 'VOICE_OVER' ||
    code === 'OFFSCREEN' ||
    code === 'SFX' ||
    code === 'SILENT'
  ) {
    return true;
  }
  if (!/^CHAR_\d+$/.test(code)) {
    if (
      /^(nguoi dan|giong doc|thuyet minh|loi dan|narrator|voiceover|vo|mc offscreen)$/.test(
        nameNorm
      )
    ) {
      return true;
    }
  }
  return false;
}

const NON_CHARACTER_NOTE_HEADINGS = new Set([
  'anh sang',
  'boi canh',
  'khong gian',
  'mau sac',
  'bang mau',
  'ong kinh',
  'phong cach',
  'goc may',
  'dao cu',
  'lighting',
  'background',
  'setting',
  'scene',
  'location',
  'color palette',
  'camera',
  'style',
  'tone',
  'mood',
  'wardrobe',
  'outfit',
  'props'
]);

function parseCharactersFromConsistencyNotes(
  notesRaw?: string | null
): Array<{
  code?: string;
  name: string;
  visualDnaVi: string;
  visualDnaEn: string;
  defaultOutfitEn: string;
}> {
  const text = String(notesRaw || '').trim();
  if (!text) return [];

  const found: Array<{
    code?: string;
    name: string;
    visualDnaVi: string;
    visualDnaEn: string;
    defaultOutfitEn: string;
  }> = [];
  const seenNames = new Set<string>();

  // Pattern 1: CHAR_01 (Tên) : mô tả  OR  CHAR_01 - Tên: mô tả (dừng trước mã CHAR_XX tiếp theo kể cả trên cùng 1 dòng)
  const charCodeRegex =
    /\b(CHAR_\d{1,3})\s*(?:\(([^)\n]{1,42})\)|[-–—]\s*([^:\n–—]{2,36}))?\s*[:–—-]\s*((?:(?!\bCHAR_\d{1,3}\b)[^\n;])+)/gi;
  let match: RegExpExecArray | null;
  while ((match = charCodeRegex.exec(text)) !== null) {
    const code = normalizeCharacterCode(match[1], found.length + 1);
    const rawName = (match[2] || match[3] || code).trim();
    const desc = (match[4] || '').trim().replace(/[.\s]+$/, '').replace(/\s+/g, ' ');
    const normName = normalizeCharacterNameForMatch(rawName);
    if (!desc || seenNames.has(normName)) continue;
    seenNames.add(normName);
    found.push({
      code,
      name: rawName,
      visualDnaVi: desc,
      visualDnaEn: desc,
      defaultOutfitEn: ''
    });
  }

  if (found.length > 0) return found;

  // Pattern 2: Bullet or semicolon segments like "- Mẹ chồng (55 tuổi...): mặc áo bà ba..."
  const lines = text
    .split(/\n|(?:\s*[•;]\s*)/)
    .map((l) => l.replace(/^[\s\-*•\d.)]+/, '').trim())
    .filter(Boolean);

  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx < 2 || colonIdx > 44) continue;
    const rawLabel = line.slice(0, colonIdx).trim();
    const desc = line.slice(colonIdx + 1).trim();
    if (!desc || desc.length < 8) continue;

    // Strip parenthetical age/role suffix from name for clean display
    const nameClean = rawLabel.replace(/\s*\([^)]*\)\s*$/, '').trim();
    const normName = normalizeCharacterNameForMatch(nameClean);
    if (!normName || normName.length < 2 || normName.length > 34) continue;
    if (NON_CHARACTER_NOTE_HEADINGS.has(normName)) continue;
    if (normName.split(' ').length > 5) continue;
    if (seenNames.has(normName)) continue;
    seenNames.add(normName);

    found.push({
      name: nameClean,
      visualDnaVi: `${rawLabel}: ${desc}`,
      visualDnaEn: `${rawLabel}: ${desc}`,
      defaultOutfitEn: ''
    });
  }

  if (found.length > 0) return found;

  // Pattern 3: Prose sentences with parenthetical appearance cues, e.g.
  // "Mẹ chồng (55 tuổi, tóc búi gọn, mặc áo bà ba xanh đậm) luôn giữ ánh mắt sắc sảo."
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[\s\-*•\d.)]+/, '').trim())
    .filter(Boolean);
  const appearanceCueRegex =
    /\b(tuổi|years?\s*old|yo\b|tóc|hair|mặc|wearing|áo|váy|quần|kính|glasses|gương mặt|face|skin|nữ|nam|woman|man|male|female|trung niên|trẻ)\b/i;

  for (const sentence of sentences) {
    const parenMatch = sentence.match(/^([^(\n.,;:]{2,34})\s*\(([^)\n]{6,180})\)/);
    if (!parenMatch) continue;
    const rawName = parenMatch[1].trim();
    const parenBody = parenMatch[2].trim();
    if (!appearanceCueRegex.test(parenBody)) continue;
    const normName = normalizeCharacterNameForMatch(rawName);
    if (!normName || normName.length < 2 || normName.length > 34) continue;
    if (NON_CHARACTER_NOTE_HEADINGS.has(normName)) continue;
    if (normName.split(' ').length > 5) continue;
    if (seenNames.has(normName)) continue;
    seenNames.add(normName);

    found.push({
      name: rawName,
      visualDnaVi: sentence,
      visualDnaEn: sentence,
      defaultOutfitEn: ''
    });
  }

  return found;
}

export interface AutoSyncCharactersResult {
  toUpsert: ChannelCharacter[];
  mergedCharacters: ChannelCharacter[];
  newlyAddedCount: number;
  enrichedCount: number;
}

/**
 * Tự động trích xuất và đồng bộ toàn bộ nhân vật từ:
 * 1) Agent 6a (`core.cast_sheet` — nguồn đầy đủ nhất)
 * 2) Agent 4 Script (`platform.dialogue_lines` — bỏ qua NARRATOR/VO)
 * 3) Fallback từ `core.character_consistency_notes` (cho output 6a cũ chưa có `cast_sheet`)
 *
 * Quy tắc an toàn:
 * - Không bao giờ tạo trùng nhân vật (so khớp theo mã CHAR_XX hoặc tên bỏ dấu).
 * - Không bao giờ ghi đè Ảnh Chuẩn (`referenceSheetLocalKey` / Drive) hay mô tả đã khóa thủ công;
 *   chỉ bổ sung các trường ngoại hình/trang phục đang còn trống.
 */
export function extractAutoSyncCharactersFromOutputs(params: {
  imageResult?: Record<string, unknown> | null;
  scriptResult?: Record<string, unknown> | null;
  existingCharacters: ChannelCharacter[];
  channelId: string;
  ownerId: string;
  nowIso?: string;
  imageOutputUpdatedAt?: string | null;
}): AutoSyncCharactersResult {
  const {
    imageResult,
    scriptResult,
    existingCharacters,
    channelId,
    ownerId,
    nowIso = new Date().toISOString(),
    imageOutputUpdatedAt = null
  } = params;
  const syncStampIso =
    imageOutputUpdatedAt && Number.isFinite(Date.parse(imageOutputUpdatedAt))
      ? imageOutputUpdatedAt
      : nowIso;

  interface CandidateSpec {
    code?: string;
    name: string;
    roleVi: string;
    visualDnaVi: string;
    visualDnaEn: string;
    defaultOutfitEn: string;
    signaturePropsEn?: string;
    fromAuthoritativeCastSheet?: boolean;
  }

  const candidates: CandidateSpec[] = [];
  const candidateByCode = new Map<string, CandidateSpec>();
  const candidateByName = new Map<string, CandidateSpec>();

  const registerCandidate = (spec: CandidateSpec) => {
    const normCode = spec.code ? normalizeCharacterCode(spec.code, candidates.length + 1) : undefined;
    const normName = normalizeCharacterNameForMatch(spec.name);
    if (!normName && !normCode) return;

    const existing =
      (normCode ? candidateByCode.get(normCode) : undefined) ||
      (normName ? candidateByName.get(normName) : undefined);

    if (existing) {
      if (!existing.visualDnaEn && spec.visualDnaEn) existing.visualDnaEn = spec.visualDnaEn;
      if (!existing.visualDnaVi && spec.visualDnaVi) existing.visualDnaVi = spec.visualDnaVi;
      if (!existing.defaultOutfitEn && spec.defaultOutfitEn) {
        existing.defaultOutfitEn = spec.defaultOutfitEn;
      }
      if (!existing.signaturePropsEn && spec.signaturePropsEn) {
        existing.signaturePropsEn = spec.signaturePropsEn;
      }
      if (spec.fromAuthoritativeCastSheet) {
        existing.fromAuthoritativeCastSheet = true;
      }
      if (
        (!existing.roleVi || existing.roleVi === 'Nhân vật trong kịch bản') &&
        spec.roleVi &&
        spec.roleVi !== 'Nhân vật trong kịch bản'
      ) {
        existing.roleVi = spec.roleVi;
      }
      return;
    }

    const entry: CandidateSpec = { ...spec, ...(normCode ? { code: normCode } : {}) };
    candidates.push(entry);
    if (normCode) candidateByCode.set(normCode, entry);
    if (normName) candidateByName.set(normName, entry);
  };

  // 1. Nguồn ưu tiên #1: cast_sheet từ Agent 6a (hỗ trợ core, platform, root và các tên trường thay thế)
  const imgCore = (imageResult?.core || {}) as Record<string, unknown>;
  const castExtraction = extractRawCastSheetFromResult(imageResult);
  const hasAuthoritativeCastSheet = castExtraction.hasAuthoritativeCastSheet;
  const rawCast = castExtraction.entries;
  rawCast.forEach((item, idx) => {
    const rawCode = String(item.code || '').trim();
    const rawName = String(item.name || '').trim();
    if (!rawName && !rawCode) return;
    if (isNarratorOrNonVisualSpeaker(rawCode, rawName)) return;

    const code = normalizeCharacterCode(rawCode, idx + 1);
    const name = rawName || code;
    const roleVi = String(item.role_vi || 'Nhân vật trong kịch bản').trim();
    const visualDnaVi = String(item.visual_dna_vi || '').trim();
    const visualDnaEn = String(item.visual_dna_en || visualDnaVi).trim();
    const defaultOutfitEn = String(item.default_outfit_en || '').trim();
    const signaturePropsEn = String(item.signature_props_en || '').trim() || undefined;

    registerCandidate({
      code,
      name,
      roleVi,
      visualDnaVi,
      visualDnaEn,
      defaultOutfitEn,
      signaturePropsEn,
      fromAuthoritativeCastSheet: true
    });
  });

  const collectStoryboardTextSnippets = (): string[] => {
    const snippets: string[] = [];
    const notes = String(imgCore.character_consistency_notes || '').trim();
    if (notes) {
      snippets.push(
        ...notes
          .split(/(?<=[.!?])\s+|\n+|[;•]/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 16)
      );
    }
    const imgPlat = (imageResult?.platform || {}) as Record<string, unknown>;
    const coverObj =
      imgPlat.cover_image && typeof imgPlat.cover_image === 'object'
        ? (imgPlat.cover_image as Record<string, unknown>)
        : null;
    if (coverObj?.base_prompt_en) {
      snippets.push(String(coverObj.base_prompt_en).trim());
    }
    const rawScenes = Array.isArray(imgPlat.scene_images) ? imgPlat.scene_images : [];
    for (const sc of rawScenes) {
      if (!sc || typeof sc !== 'object') continue;
      const scObj = sc as Record<string, unknown>;
      if (scObj.base_prompt_en) {
        snippets.push(String(scObj.base_prompt_en).trim());
      }
    }
    return snippets;
  };

  const storyboardSnippets = collectStoryboardTextSnippets();

  const extractAppearanceFromSnippets = (
    name: string,
    roleVi: string,
    code?: string
  ): string | null => {
    if (storyboardSnippets.length === 0) return null;
    const aliases = getBilingualCharacterAliases(name, roleVi);
    const codeUpper = code ? code.trim().toUpperCase() : '';

    for (const snippet of storyboardSnippets) {
      if (!PHYSICAL_CUE_REGEX.test(snippet)) continue;
      const snippetNorm = normalizeCharacterNameForMatch(snippet);
      const snippetUpper = snippet.toUpperCase();
      const mentionsChar =
        (codeUpper && snippetUpper.includes(codeUpper)) ||
        aliases.some((al) => {
          if (al.length < 3) return false;
          const escaped = al.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(snippetNorm);
        });
      if (!mentionsChar) continue;

      // Narrow to the specific clause/sentence describing this character if possible
      const clauses = snippet
        .split(/(?<=[.!?;])\s+|\s+while\s+|\s+opposite\s+|\s+across from\s+/i)
        .map((c) => c.trim())
        .filter(Boolean);
      const bestClause =
        clauses.find((cl) => {
          if (!PHYSICAL_CUE_REGEX.test(cl)) return false;
          const clNorm = normalizeCharacterNameForMatch(cl);
          const clUpper = cl.toUpperCase();
          return (
            (codeUpper && clUpper.includes(codeUpper)) ||
            aliases.some((al) => al.length >= 3 && clNorm.includes(al))
          );
        }) || snippet;

      const cleaned = bestClause.replace(/\s+/g, ' ').trim();
      if (cleaned.length >= 22 && cleaned.length <= 280) {
        return cleaned;
      }
      if (cleaned.length > 280) {
        return `${cleaned.slice(0, 277).trim()}...`;
      }
    }
    return null;
  };

  // 2. Nguồn #2: platform.dialogue_lines từ Agent 4 Script
  // Khi Agent 6a đã xuất `cast_sheet` chính thức (kể cả `[]`), KHÔNG tự thêm nhân vật ngoài `cast_sheet` từ Agent 4
  // để Dàn nhân vật khóa đồng nhất luôn khớp đúng những gì Agent 6a vừa render.
  const scriptPlat = (scriptResult?.platform || {}) as Record<string, unknown>;
  const rawDialogue =
    !hasAuthoritativeCastSheet && Array.isArray(scriptPlat.dialogue_lines)
      ? scriptPlat.dialogue_lines
      : [];
  const notesText = String(imgCore.character_consistency_notes || '').trim();
  const parsedNoteChars = parseCharactersFromConsistencyNotes(notesText);

  rawDialogue.forEach((rawLine) => {
    if (!rawLine || typeof rawLine !== 'object') return;
    const line = rawLine as Record<string, unknown>;
    const speakerCode = String(line.speaker_code || '').trim();
    const speakerName = String(line.speaker_name || '').trim();
    if (!speakerName && !speakerCode) return;
    if (isNarratorOrNonVisualSpeaker(speakerCode, speakerName)) return;

    const code = /^CHAR_\d{1,3}$/i.test(speakerCode)
      ? normalizeCharacterCode(speakerCode, candidates.length + 1)
      : undefined;
    const name = speakerName || code || 'Nhân vật';
    const normName = normalizeCharacterNameForMatch(name);

    // Enrich from consistency notes if available
    const noteMatch = parsedNoteChars.find(
      (n) =>
        (code && n.code === code) ||
        normalizeCharacterNameForMatch(n.name) === normName ||
        (normName.length >= 3 && normalizeCharacterNameForMatch(n.name).includes(normName))
    );

    const emotionHint = String(line.emotion_tone || '').trim();
    const roleVi = emotionHint ? `Nhân vật thoại (${emotionHint})` : 'Nhân vật trong kịch bản';

    const snippetHint =
      !noteMatch || isGenericPlaceholderCharacterDna(noteMatch.visualDnaEn, name)
        ? extractAppearanceFromSnippets(name, roleVi, code)
        : null;
    const synthesized = synthesizeDefaultVisualProfile({ name, roleVi, code });

    const resolvedDnaVi =
      (noteMatch?.visualDnaVi && !isGenericPlaceholderCharacterDna(noteMatch.visualDnaVi, name)
        ? noteMatch.visualDnaVi
        : '') || synthesized.visualDnaVi;
    const resolvedDnaEn =
      (noteMatch?.visualDnaEn && !isGenericPlaceholderCharacterDna(noteMatch.visualDnaEn, name)
        ? noteMatch.visualDnaEn
        : '') ||
      snippetHint ||
      synthesized.visualDnaEn;
    const resolvedOutfitEn = noteMatch?.defaultOutfitEn?.trim() || synthesized.defaultOutfitEn;

    registerCandidate({
      code,
      name,
      roleVi,
      visualDnaVi: resolvedDnaVi,
      visualDnaEn: resolvedDnaEn,
      defaultOutfitEn: resolvedOutfitEn,
      signaturePropsEn: synthesized.signaturePropsEn
    });
  });

  // 3. Nguồn #3 (Fallback cho bản 6a cũ chưa có cast_sheet & không có dialogue_lines): character_consistency_notes
  if (candidates.length === 0 && parsedNoteChars.length > 0) {
    parsedNoteChars.forEach((entry, idx) => {
      if (isNarratorOrNonVisualSpeaker(entry.code || '', entry.name)) return;
      const fallbackSynth = synthesizeDefaultVisualProfile({
        name: entry.name,
        code: entry.code || normalizeCharacterCode('', idx + 1)
      });
      registerCandidate({
        code: entry.code || normalizeCharacterCode('', idx + 1),
        name: entry.name,
        roleVi: 'Nhân vật trong kịch bản',
        visualDnaVi: isGenericPlaceholderCharacterDna(entry.visualDnaVi, entry.name)
          ? fallbackSynth.visualDnaVi
          : entry.visualDnaVi,
        visualDnaEn: isGenericPlaceholderCharacterDna(entry.visualDnaEn, entry.name)
          ? fallbackSynth.visualDnaEn
          : entry.visualDnaEn,
        defaultOutfitEn: entry.defaultOutfitEn || fallbackSynth.defaultOutfitEn,
        signaturePropsEn: fallbackSynth.signaturePropsEn
      });
    });
  }

  // 4. Nâng cấp cho các nhân vật ĐÃ TỒN TẠI trong kênh nhưng còn lưu mô tả placeholder cũ
  // (ví dụ từng sync từ dialogue_lines bản cũ: "Nhân vật Mẹ chồng xuất hiện trong kịch bản kênh")
  for (const existing of existingCharacters) {
    const needsDnaUpgrade = isGenericPlaceholderCharacterDna(existing.visualDnaEn, existing.name);
    const needsOutfitUpgrade = !existing.defaultOutfitEn?.trim();
    if (!needsDnaUpgrade && !needsOutfitUpgrade) continue;

    const alreadyCandidate = candidates.some(
      (c) =>
        (c.code && c.code.toUpperCase() === existing.code.toUpperCase()) ||
        normalizeCharacterNameForMatch(c.name) === normalizeCharacterNameForMatch(existing.name)
    );
    if (alreadyCandidate) continue;

    const snippetHint = extractAppearanceFromSnippets(
      existing.name,
      existing.roleVi,
      existing.code
    );
    const synth = synthesizeDefaultVisualProfile({
      name: existing.name,
      roleVi: existing.roleVi,
      code: existing.code
    });
    registerCandidate({
      code: existing.code,
      name: existing.name,
      roleVi: existing.roleVi || 'Nhân vật trong kịch bản',
      visualDnaVi: synth.visualDnaVi,
      visualDnaEn: snippetHint || synth.visualDnaEn,
      defaultOutfitEn: synth.defaultOutfitEn,
      signaturePropsEn: synth.signaturePropsEn
    });
  }

  // Đảm bảo không ứng viên nào còn bị trống hoặc mang chuỗi placeholder vô nghĩa
  for (const cand of candidates) {
    if (isGenericPlaceholderCharacterDna(cand.visualDnaEn, cand.name)) {
      const snippetHint = extractAppearanceFromSnippets(cand.name, cand.roleVi, cand.code);
      const synth = synthesizeDefaultVisualProfile({
        name: cand.name,
        roleVi: cand.roleVi,
        code: cand.code
      });
      cand.visualDnaEn = snippetHint || synth.visualDnaEn;
      if (isGenericPlaceholderCharacterDna(cand.visualDnaVi, cand.name)) {
        cand.visualDnaVi = synth.visualDnaVi;
      }
      if (!cand.defaultOutfitEn.trim()) {
        cand.defaultOutfitEn = synth.defaultOutfitEn;
      }
      if (!cand.signaturePropsEn && synth.signaturePropsEn) {
        cand.signaturePropsEn = synth.signaturePropsEn;
      }
    } else if (!cand.defaultOutfitEn.trim() && !WARDROBE_CUE_REGEX.test(cand.visualDnaEn)) {
      const synth = synthesizeDefaultVisualProfile({
        name: cand.name,
        roleVi: cand.roleVi,
        code: cand.code
      });
      cand.defaultOutfitEn = synth.defaultOutfitEn;
    }
  }

  if (candidates.length === 0) {
    return {
      toUpsert: [],
      mergedCharacters: [...existingCharacters],
      newlyAddedCount: 0,
      enrichedCount: 0
    };
  }

  const working = existingCharacters.map((c) => ({ ...c }));
  const toUpsert: ChannelCharacter[] = [];
  let newlyAddedCount = 0;
  let enrichedCount = 0;

  for (const cand of candidates) {
    const normCandName = normalizeCharacterNameForMatch(cand.name);
    const matchedIdx = working.findIndex((existing) => {
      const existingNormName = normalizeCharacterNameForMatch(existing.name);
      if (normCandName && existingNormName && existingNormName === normCandName) {
        return true;
      }
      if (
        cand.code &&
        existing.code.trim().toUpperCase() === cand.code.trim().toUpperCase() &&
        (areCharacterNamesCompatible(cand.name, existing.name) ||
          isCharacterEditedAfterOutput(existing, imageOutputUpdatedAt))
      ) {
        return true;
      }
      return false;
    });

    if (matchedIdx >= 0) {
      const existing = working[matchedIdx];
      // Nếu người dùng vừa chỉnh sửa nhân vật SAU thời điểm bản Agent 6a này được tạo ra,
      // giữ nguyên 100% thông tin người dùng đã chỉnh — không để auto-sync ghi đè ngược lại bản cũ!
      if (isCharacterEditedAfterOutput(existing, imageOutputUpdatedAt)) {
        continue;
      }

      let changed = false;
      const updated: ChannelCharacter = { ...existing };

      const hasLockedVisualSheet = Boolean(
        existing.portraitSheetLocalKey || existing.referenceSheetLocalKey
      );

      // Chỉ bảo vệ tuyệt đối mô tả đã gắn Ảnh Chuẩn thủ công; với bản auto-sync chưa khóa ảnh,
      // luôn cập nhật theo `cast_sheet` mới nhất từ Agent 6a để tránh bám dính mô tả/trang phục cũ.
      const existingDnaReplaceable =
        isGenericPlaceholderCharacterDna(existing.visualDnaEn, existing.name) ||
        (Boolean(cand.fromAuthoritativeCastSheet) &&
          (!hasLockedVisualSheet || isSynthesizedDefaultDnaEn(existing.visualDnaEn)));

      if (
        Boolean(cand.fromAuthoritativeCastSheet) &&
        !hasLockedVisualSheet &&
        cand.name.trim() &&
        !/^CHAR_\d+$/i.test(cand.name.trim()) &&
        cand.name.trim() !== existing.name.trim()
      ) {
        updated.name = cand.name.trim();
        changed = true;
      }

      if (
        Boolean(cand.fromAuthoritativeCastSheet) &&
        !hasLockedVisualSheet &&
        cand.roleVi.trim() &&
        cand.roleVi.trim() !== 'Nhân vật trong kịch bản' &&
        cand.roleVi.trim() !== existing.roleVi?.trim()
      ) {
        updated.roleVi = cand.roleVi.trim();
        changed = true;
      }

      if (
        existingDnaReplaceable &&
        cand.visualDnaEn.trim() &&
        !isGenericPlaceholderCharacterDna(cand.visualDnaEn, cand.name) &&
        cand.visualDnaEn.trim() !== existing.visualDnaEn?.trim()
      ) {
        updated.visualDnaEn = cand.visualDnaEn.trim();
        if (cand.visualDnaVi.trim() && !isGenericPlaceholderCharacterDna(cand.visualDnaVi, cand.name)) {
          updated.visualDnaVi = cand.visualDnaVi.trim();
        }
        changed = true;
      }

      const existingOutfitReplaceable =
        !existing.defaultOutfitEn?.trim() ||
        (Boolean(cand.fromAuthoritativeCastSheet) &&
          (!hasLockedVisualSheet || isSynthesizedDefaultOutfitEn(existing.defaultOutfitEn)));

      if (
        existingOutfitReplaceable &&
        cand.defaultOutfitEn.trim() &&
        cand.defaultOutfitEn.trim() !== existing.defaultOutfitEn?.trim()
      ) {
        updated.defaultOutfitEn = cand.defaultOutfitEn.trim();
        changed = true;
      }

      const existingPropsReplaceable =
        !existing.signaturePropsEn?.trim() ||
        (Boolean(cand.fromAuthoritativeCastSheet) &&
          (!hasLockedVisualSheet || isSynthesizedDefaultPropsEn(existing.signaturePropsEn)));

      if (
        existingPropsReplaceable &&
        cand.signaturePropsEn?.trim() &&
        cand.signaturePropsEn.trim() !== existing.signaturePropsEn?.trim()
      ) {
        updated.signaturePropsEn = cand.signaturePropsEn.trim();
        changed = true;
      }

      if (changed) {
        updated.updatedAt = syncStampIso;
        working[matchedIdx] = updated;
        toUpsert.push(updated);
        enrichedCount += 1;
      }
      continue;
    }

    const assignedCode =
      cand.code && !working.some((w) => w.code.toUpperCase() === cand.code!.toUpperCase())
        ? cand.code
        : generateNextCharacterCode(working);

    const safeSlug = assignedCode.toLowerCase().replace(/[^a-z0-9_]/g, '');
    const safeChan = channelId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'ch';
    const created: ChannelCharacter = {
      id: `char_auto_${safeChan}_${safeSlug}`,
      ownerId,
      channelId,
      code: assignedCode,
      name: cand.name.trim(),
      roleVi: cand.roleVi || 'Nhân vật trong kịch bản',
      visualDnaVi: cand.visualDnaVi.trim(),
      visualDnaEn: cand.visualDnaEn.trim() || cand.visualDnaVi.trim(),
      defaultOutfitEn: cand.defaultOutfitEn.trim(),
      ...(cand.signaturePropsEn ? { signaturePropsEn: cand.signaturePropsEn } : {}),
      portraitSheetLocalKey: null,
      portraitSheetMimeType: null,
      portraitSheetSource: null,
      referenceSheetLocalKey: null,
      referenceSheetDriveFileId: null,
      referenceSheetDriveUrl: null,
      referenceSheetMimeType: null,
      referenceSheetSource: null,
      isLocked: true,
      schemaVersion: SCHEMA_VERSION,
      createdAt: syncStampIso,
      updatedAt: syncStampIso
    };

    working.push(created);
    toUpsert.push(created);
    newlyAddedCount += 1;
  }

  working.sort((a, b) => a.code.localeCompare(b.code));

  return {
    toUpsert,
    mergedCharacters: working,
    newlyAddedCount,
    enrichedCount
  };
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
  role: 'scene_anchor' | 'character_sheet' | 'location_plate' | 'style_ref' | 'prev_shot';
  sheetKind?: 'portrait' | 'body';
  code: string;
  labelVi: string;
  labelEn: string;
  available: boolean;
  isLocked?: boolean;
  isLocationAnchor?: boolean;
  characterId?: string;
  locationId?: string;
  slotKey?: string;
}

export interface ShotContinuityPlan {
  shotCode: string;
  isChildShot: boolean;
  provider: CleanFrameEngineProvider;
  matchedCharacterCodes: string[];
  matchedLocation: SceneBibleEntry | null;
  matchedChannelLocation?: ChannelLocation | null;
  styleLockApplied?: boolean;
  previousShotApplied?: boolean;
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
 * Tìm khung hình Neo bối cảnh (Location Master Anchor) ở cảnh trước có cùng `locationId`
 * (ví dụ: Cảnh 2A và Cảnh 1A đều diễn ra ở LOC_01 -> Cảnh 2A tự động lấy ảnh 1A làm Neo bối cảnh).
 */
export function findCrossSceneLocationAnchor(
  frame: CleanSceneFrame,
  allFrames: CleanSceneFrame[]
): CleanSceneFrame | null {
  if (frame.kind !== 'scene' || frame.sceneNumber === null || !frame.locationId) {
    return null;
  }
  const targetLoc = normalizeLocationId(frame.locationId);
  if (!targetLoc) return null;

  const earlierSameLocation = allFrames
    .filter(
      (candidate) =>
        candidate.kind === 'scene' &&
        candidate.id !== frame.id &&
        candidate.sceneNumber !== null &&
        candidate.sceneNumber < frame.sceneNumber! &&
        candidate.isSceneAnchor !== false &&
        normalizeLocationId(candidate.locationId) === targetLoc
    )
    .sort((a, b) => (a.sceneNumber ?? 0) - (b.sceneNumber ?? 0));

  return earlierSameLocation[0] || null;
}

const LOCATION_ARCHETYPES: Array<{
  pattern: RegExp;
  nameVi: string;
  settingDnaEn: string;
  lightingTimeEn: string;
  keyPropsEn: string;
  colorPaletteEn: string;
  keywords: string[];
}> = [
  {
    pattern: /\b(phong an|ban an|bua com|dining|dinner table|family meal|an com)\b/i,
    nameVi: 'Phòng ăn gia đình',
    settingDnaEn:
      'Contemporary Vietnamese family dining room with a dark teak wooden dining table, warm cream plaster walls, subtle family decor, and tiled floor',
    lightingTimeEn: 'Warm overhead pendant light blended with soft directional window daylight',
    keyPropsEn: 'ceramic dinnerware, chopsticks, teapot and cups, woven table mat',
    colorPaletteEn: 'warm wood brown, soft cream ivory, subtle muted teal accents',
    keywords: ['dining', 'dinner', 'table', 'meal', 'com', 'ban an', 'phong an']
  },
  {
    pattern: /\b(nha bep|gian bep|bep|kitchen|cooking|stove|counter)\b/i,
    nameVi: 'Nhà bếp gia đình',
    settingDnaEn:
      'Realistic lived-in contemporary Vietnamese home kitchen with tiled backsplash, wooden cabinets, stone countertop, and natural window ventilation',
    lightingTimeEn: 'Soft natural side window daylight paired with warm under-cabinet practical lights',
    keyPropsEn: 'ceramic bowls, wooden cutting board, stainless cookware, fresh herbs',
    colorPaletteEn: 'warm beige tile, walnut cabinet tones, crisp porcelain white',
    keywords: ['kitchen', 'cooking', 'stove', 'counter', 'bep', 'nha bep']
  },
  {
    pattern: /\b(phong khach|sofa|living room|lounge|ban tra)\b/i,
    nameVi: 'Phòng khách gia đình',
    settingDnaEn:
      'Contemporary Vietnamese home living room with wooden sofa set, low tea table, and indoor potted plants',
    lightingTimeEn: 'Soft diffused natural indoor daylight',
    keyPropsEn: 'wooden coffee table, porcelain tea set, framed family photos, potted plant',
    colorPaletteEn: 'warm ivory, natural oak, muted sage green',
    keywords: ['living room', 'sofa', 'lounge', 'phong khach']
  },
  {
    pattern: /\b(quan ca phe|ca phe|coffee shop|cafe|barista|espresso)\b/i,
    nameVi: 'Quán cà phê hiện đại',
    settingDnaEn:
      'Sunlit modern Vietnamese neighborhood coffee shop with warm wood tables, large street-facing glass windows, greenery accents, and minimalist pendant lamps',
    lightingTimeEn: 'Bright soft morning window sunlight with warm natural interior bounce',
    keyPropsEn: 'iced coffee glasses, ceramic coffee cups, notebook, wooden table',
    colorPaletteEn: 'warm espresso brown, sunlit cream, botanical green',
    keywords: ['cafe', 'coffee', 'barista', 'espresso', 'ca phe']
  },
  {
    pattern: /\b(van phong|cong ty|ban lam viec|office|desk|workspace|meeting room|studio desk)\b/i,
    nameVi: 'Văn phòng làm việc hiện đại',
    settingDnaEn:
      'Clean contemporary Vietnamese office interior with natural wood desk, ergonomic chairs, glass partition, bookshelves, and soft city window backdrop',
    lightingTimeEn: 'Balanced natural daylight from side windows with clean soft overhead fill',
    keyPropsEn: 'open laptop, spiral notebook, pen, ceramic mug, organized folders',
    colorPaletteEn: 'crisp slate gray, natural oak, muted navy accents',
    keywords: ['office', 'desk', 'workspace', 'laptop', 'meeting', 'van phong', 'cong ty']
  },
  {
    pattern: /\b(phong ngu|giuong|bedroom|bedside)\b/i,
    nameVi: 'Phòng ngủ ấm cúng',
    settingDnaEn:
      'Cozy contemporary Vietnamese bedroom with neutral linen bedding, warm wooden nightstand, soft curtains, and tidy personal shelf',
    lightingTimeEn: 'Warm bedside lamp glow balanced with soft cool evening window ambient light',
    keyPropsEn: 'bedside table lamp, smartphone, folded blanket, framed mirror',
    colorPaletteEn: 'warm sand beige, soft charcoal, amber lamplight',
    keywords: ['bedroom', 'bed', 'bedside', 'pillow', 'phong ngu']
  },
  {
    pattern: /\b(hien\s*truoc|hien\s*nha|mai\s*hien|hien|bac\s*them|san\s*truoc|porch|veranda|front\s*porch|doorstep)\b/i,
    nameVi: 'Hiên trước / Không gian bán ngoài trời',
    settingDnaEn:
      'Quiet contemporary Vietnamese semi-outdoor front porch under eaves outside the closed main doorway, tiled porch floor and weathered exterior wall',
    lightingTimeEn: 'Soft natural outdoor daylight and gentle shade under porch eaves',
    keyPropsEn: 'closed wooden main door, low porch step, subtle exterior wall detail',
    colorPaletteEn: 'warm natural plaster, muted tile gray, soft daylight neutral',
    keywords: ['porch', 'veranda', 'doorstep', 'exterior', 'hien', 'hien truoc', 'mai hien', 'bac them']
  },
  {
    pattern: /\b(cho|duong pho|ngoai troi|via he|street|market|outdoor|alley|sidewalk|park)\b/i,
    nameVi: 'Đường phố / Không gian ngoài trời Việt Nam',
    settingDnaEn:
      'Authentic contemporary Vietnamese neighborhood street exterior with lush roadside trees, warm stucco shophouses, natural pavement, and realistic shallow-depth urban background',
    lightingTimeEn: 'Natural late-afternoon golden-hour sunlight with soft architectural shadows',
    keyPropsEn: 'street trees, parked scooters in soft background blur, local shopfront details',
    colorPaletteEn: 'warm sunlit ochre, natural foliage green, soft asphalt gray',
    keywords: ['street', 'market', 'outdoor', 'sidewalk', 'park', 'alley', 'duong pho', 'cho', 'ngoai troi']
  },
  {
    pattern: /\b(studio|backdrop|podcast|interview|mic)\b/i,
    nameVi: 'Bối cảnh Studio chuyên nghiệp',
    settingDnaEn:
      'Clean editorial creator studio interior with subtle warm textured wall backdrop, soft depth-of-field practical lamps, and tidy wooden table',
    lightingTimeEn: 'Soft directional key light at 45 degrees with gentle rim light and clean shadow falloff',
    keyPropsEn: 'wooden studio desk, minimalist decor, warm practical accent lamp',
    colorPaletteEn: 'warm neutral charcoal, soft amber accent, natural wood',
    keywords: ['studio', 'backdrop', 'podcast', 'interview']
  }
];

const LOCATION_SCENE_NOTE_RE =
  /\s*(?:\(\s*(?:cảnh|phân\s*cảnh|scene)\s*\d+[^)]*\)|\[\s*(?:cảnh|phân\s*cảnh|scene)\s*\d+[^\]]*\])\s*/giu;

const FULL_STYLE_LOCK_SIGNATURE_RE =
  /\b(?:Visual Style|Camera\s*&\s*Lens|Lighting\s*&\s*Color\s*Grade|MASTER\s*STYLE)\s*:/i;

export function stripLocationSceneNotes(text?: string | null): string {
  return String(text || '')
    .normalize('NFC')
    .replace(LOCATION_SCENE_NOTE_RE, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,;.\-\s]+|[,;.\-\s]+$/g, '')
    .trim();
}

function synthesizeLocationDetailsFromVi(rawVi: string): {
  settingEn: string;
  propsEn: string;
  isPorch: boolean;
  isNight: boolean;
} {
  const cleaned = stripLocationSceneNotes(rawVi).toLocaleLowerCase('vi-VN');
  const norm = normalizeCharacterNameForMatch(cleaned);
  const isPorch = /\b(hien\s*truoc|hien\s*nha|mai\s*hien|hien|bac\s*them|san\s*truoc|porch|veranda|doorstep)\b/i.test(norm);
  const hasDayCue = /\b(trua|sang|chieu|ban\s*ngay|nang|binh\s*minh|cuoi\s*tuan|daylight|noon|morning|afternoon)\b/i.test(norm);
  const hasNightCue = /\b(dem|toi|khuya|giao\s*thua|night|midnight|evening)\b/i.test(norm);
  const isNight = hasNightCue && !/\b(trua|sang|ban\s*ngay|nang)\b/i.test(norm) ? true : hasDayCue ? false : false;

  const archParts: string[] = [];
  const propParts: string[] = [];

  if (isPorch) {
    archParts.push('semi-outdoor Vietnamese front porch under eaves outside the main doorway');
    if (/cửa\s*chính.*khép|khép.*cửa\s*chính|cửa\s*đã\s*khép|cửa\s*khép/.test(cleaned)) {
      propParts.push('closed wooden main door');
    } else if (/cửa\s*chính/.test(cleaned)) {
      propParts.push('wooden main entrance door');
    }
    if (/bậc\s*thềm/.test(cleaned)) propParts.push('low concrete porch step');
    if (/hiên\s*ngoài|ngoài\s*hiên/.test(cleaned)) propParts.push('weathered exterior porch wall');
  } else {
    if (/nhà\s*cấp\s*4/.test(cleaned)) archParts.push('modest single-story rural Vietnamese house');
    if (/phòng\s*khách/.test(cleaned)) archParts.push('contemporary Vietnamese home living room');
    else if (/phòng\s*ăn/.test(cleaned)) archParts.push('contemporary Vietnamese family dining room');
    else if (/nhà\s*bếp|gian\s*bếp/.test(cleaned)) archParts.push('everyday Vietnamese home kitchen');
    if (/sàn\s*gạch|nền\s*gạch/.test(cleaned)) archParts.push('ceramic tiled floor');
  }

  // Nội thất thật trích từ kịch bản — tuyệt đối không ghi đè bằng preset sofa/ấm trà
  if (!isPorch) {
    const hasMarbleTableVi =
      /bàn\s*ăn[\s\S]{0,60}(?:đá\s*(?:marble\s*)?trắng|marble\s*trắng|white\s*marble|đá\s*cẩm\s*thạch|đá\s*hoa\s*cương)/iu.test(
        cleaned
      );
    if (hasMarbleTableVi) {
      const hasGrayVeins = /vân\s*xám|gray\s*veins?|grey\s*veins?/iu.test(cleaned);
      const hasBronzeLegs = /chân\s*(?:mạ\s*)?(?:vàng(?:\s*đồng)?|đồng)|gold-?bronze\s*legs?|bronze\s*legs?/iu.test(cleaned);
      const parts = ['white marble dining table'];
      if (hasGrayVeins && hasBronzeLegs) {
        parts.push('with gray veins and gold-bronze legs');
      } else if (hasGrayVeins) {
        parts.push('with gray veins');
      } else if (hasBronzeLegs) {
        parts.push('with gold-bronze legs');
      }
      propParts.push(parts.join(' '));
    } else if (/bàn\s*ăn/.test(cleaned)) {
      propParts.push('family dining table');
    }
    if (/mâm\s*cơm/.test(cleaned)) propParts.push('Vietnamese meal tray with bowls and chopsticks');
    if (/tivi|ti\s*vi/.test(cleaned)) propParts.push('wall-mounted television');
    if (/tủ\s*gỗ[^,.;]*cửa|tủ\s*gỗ/.test(cleaned)) propParts.push('wooden cabinet near the door');
    if (/sofa\s*gỗ|bộ\s*sofa/.test(cleaned)) propParts.push('wooden sofa set');
    if (/bàn\s*trà/.test(cleaned)) propParts.push('low tea table');
  }

  let settingEn = '';
  if (isPorch) {
    settingEn = [archParts[0], ...propParts].filter(Boolean).join(', ');
  } else if (propParts.length > 0) {
    const baseRoom = archParts.join(' with ') || 'Vietnamese residential interior';
    settingEn = `${baseRoom}, featuring ${propParts.join(', ')}`;
  }

  return {
    settingEn,
    propsEn: propParts.join(', '),
    isPorch,
    isNight
  };
}

/**
 * Chuẩn hóa thông số bối cảnh (LOC_XX) thành tiếng Anh thị giác cụ thể 100%,
 * đảm bảo không bao giờ bị rỗng, không rò rỉ ghi chú `(Cảnh N: ...)`,
 * ưu tiên nội thất thực từ kịch bản thay vì preset sofa/ấm trà,
 * và không bao giờ dán nguyên khối MASTER STYLE vào trường LIGHTING & TIME OF DAY.
 */
export function resolveConcreteLocationSpec(
  location: SceneBibleEntry,
  fallbackVisualStyleGuide?: string
): {
  settingDnaEn: string;
  lightingTimeEn: string;
  keyPropsEn?: string;
  colorPaletteEn?: string;
} {
  const cleanSettingRaw = stripLocationSceneNotes(sanitizeEnglishPromptSegment(location.settingDnaEn));
  const cleanSetting = cleanSettingRaw
    .replace(/\(\s*front\s*porch[^)]*\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,;.\-\s]+|[,;.\-\s]+$/g, '')
    .trim();
  const cleanLightRaw = stripLocationSceneNotes(sanitizeEnglishPromptSegment(location.lightingTimeEn));
  const cleanLight = FULL_STYLE_LOCK_SIGNATURE_RE.test(cleanLightRaw) ? '' : cleanLightRaw;
  const cleanProps = sanitizeEnglishPromptSegment(location.keyPropsEn);
  const cleanPalette = sanitizeEnglishPromptSegment(location.colorPaletteEn);
  const cleanStyleRaw = sanitizeEnglishPromptSegment(fallbackVisualStyleGuide);
  const cleanStyle = FULL_STYLE_LOCK_SIGNATURE_RE.test(cleanStyleRaw) ? '' : cleanStyleRaw;

  const cleanNameVi = stripLocationSceneNotes(location.nameVi);
  const cleanSettingDnaVi = stripLocationSceneNotes(
    (location as { settingDnaVi?: string }).settingDnaVi || ''
  );
  const rawViContext = `${cleanNameVi || ''} ${cleanSettingDnaVi} ${cleanSetting}`;
  const viSynthesized = synthesizeLocationDetailsFromVi(rawViContext);
  const hintHaystack = normalizeCharacterNameForMatch(
    `${cleanNameVi || ''} ${cleanSettingDnaVi} ${cleanSetting} ${cleanLight}`
  );
  const matchedArch = LOCATION_ARCHETYPES.find((arch) => arch.pattern.test(hintHaystack));

  const settingWordCount = (cleanSetting.match(/[A-Za-z]{2,}/g) || []).length;
  let resolvedSetting =
    cleanSetting.length >= 16 && settingWordCount >= 3
      ? cleanSetting
      : viSynthesized.settingEn ||
        matchedArch?.settingDnaEn ||
        'Realistic contemporary Vietnamese indoor living space with natural architectural details, warm wood furniture, and authentic everyday atmosphere';

  // Khử trùng lặp nếu dữ liệu cũ từng bị nối kép "white marble white marble dining table ... with gray veins ... with gray veins"
  resolvedSetting = resolvedSetting
    .replace(
      /\bwhite\s+marble\s+white\s+marble\s+dining\s+table(?:\s+with\s+gray\s+veins(?:\s+and\s+gold-bronze\s+legs)?){1,2}/gi,
      'white marble dining table with gray veins and gold-bronze legs'
    )
    .replace(
      /(with\s+gray\s+veins\s+and\s+gold-bronze\s+legs)(?:\s+\1)+/gi,
      '$1'
    );

  const isPorchOrOutdoorLocation =
    viSynthesized.isPorch ||
    /\b(porch|veranda|doorstep|courtyard|outdoor|exterior|garden|street|hien|san\s*truoc|ngoai\s*troi|bac\s*them)\b/i.test(
      `${hintHaystack} ${resolvedSetting}`
    );

  // Chỉ làm giàu chi tiết bàn ăn đá marble cho bối cảnh NỘI THẤT có nhắc đến bàn ăn / phòng ăn trong chính location này
  const ownViMentionsMarbleDiningTable =
    /bàn\s*ăn[\s\S]{0,60}(?:đá\s*(?:marble\s*)?trắng|marble\s*trắng|white\s*marble|đá\s*cẩm\s*thạch|đá\s*hoa\s*cương)|marble\s+(?:dining\s+)?table/iu.test(
      `${cleanNameVi || ''} ${cleanSettingDnaVi} ${cleanSetting}`
    );
  // Kiểm tra idempotent trên `resolvedSetting` (không chỉ `cleanSetting`) để không bao giờ replace lần 2
  const resolvedAlreadyHasMarble = /\bmarble\b/i.test(resolvedSetting);
  if (!isPorchOrOutdoorLocation && ownViMentionsMarbleDiningTable && !resolvedAlreadyHasMarble) {
    const ownViText = `${cleanNameVi || ''} ${cleanSettingDnaVi} ${cleanSetting}`;
    const hasBronzeLegs = /chân\s*(?:mạ\s*)?(?:vàng(?:\s*đồng)?|đồng)|gold-?bronze|bronze/iu.test(
      ownViText
    );
    const hasGrayVeins = /vân\s*xám|gray\s*veins?|grey\s*veins?/iu.test(ownViText);
    const marblePhrase =
      hasGrayVeins && hasBronzeLegs
        ? 'white marble dining table with gray veins and gold-bronze legs'
        : hasBronzeLegs
          ? 'white marble dining table with gold-bronze legs'
          : 'white marble dining table with gray veins';
    if (
      /\b(?:(?:modern|contemporary|warm|wooden|wood|simple|large|round|rectangular)\s+)*(?:family\s+)?dining\s+table\b/i.test(
        resolvedSetting
      )
    ) {
      resolvedSetting = resolvedSetting.replace(
        /\b(?:(?:modern|contemporary|warm|wooden|wood|simple|large|round|rectangular)\s+)*(?:family\s+)?dining\s+table\b/i,
        marblePhrase
      );
    } else if (resolvedSetting) {
      resolvedSetting = `${stripTrailingPeriod(resolvedSetting)}, featuring ${marblePhrase}`;
    } else {
      resolvedSetting = marblePhrase;
    }
  }

  const lightWordCount = (cleanLight.match(/[A-Za-z]{2,}/g) || []).length;
  const styleWordCount = (cleanStyle.match(/[A-Za-z]{2,}/g) || []).length;
  const isPorchLocation = isPorchOrOutdoorLocation;

  let defaultContextualLighting =
    matchedArch?.lightingTimeEn ||
    'Soft natural directional window daylight with balanced warm highlights and realistic skin tones';
  if (isPorchLocation) {
    defaultContextualLighting = viSynthesized.isNight
      ? 'Warm dim porch light with cool dark night exterior'
      : 'Soft natural outdoor daylight and gentle shade under porch eaves';
  } else if (viSynthesized.isNight) {
    defaultContextualLighting =
      'Warm overhead indoor light balanced with dark night exterior';
  }

  const resolvedLighting =
    cleanLight.length >= 10 && lightWordCount >= 2
      ? cleanLight
      : cleanStyle &&
          styleWordCount <= 12 &&
          !FULL_STYLE_LOCK_SIGNATURE_RE.test(cleanStyle) &&
          /\b(light|sunlight|daylight|warm|cool|golden|moody|soft|natural)\b/i.test(cleanStyle) &&
          !isPorchLocation
        ? cleanStyle
        : defaultContextualLighting;

  const resolvedProps = cleanProps || viSynthesized.propsEn || matchedArch?.keyPropsEn;
  const resolvedPalette =
    cleanPalette ||
    (isPorchLocation
      ? 'warm natural plaster, muted tile gray, soft daylight neutral'
      : matchedArch?.colorPaletteEn);

  return {
    settingDnaEn: resolvedSetting,
    lightingTimeEn: resolvedLighting,
    ...(resolvedProps ? { keyPropsEn: resolvedProps } : {}),
    ...(resolvedPalette ? { colorPaletteEn: resolvedPalette } : {})
  };
}

/**
 * Đảm bảo mọi storyboard luôn có ít nhất 1 bối cảnh khóa chuẩn (`LOC_01`) sạch tiếng Anh,
 * kể cả với output Agent 6a cũ không có `core.scene_bible`.
 */
export function resolveEffectiveSceneBible(params: {
  sceneBible?: SceneBibleEntry[];
  frames?: CleanSceneFrame[];
  visualStyleGuide?: string;
  characterConsistencyNotes?: string;
}): SceneBibleEntry[] {
  const { sceneBible = [], frames = [], visualStyleGuide, characterConsistencyNotes } = params;

  if (sceneBible.length > 0) {
    return sceneBible.map((loc) => {
      const concrete = resolveConcreteLocationSpec(loc, visualStyleGuide);
      return {
        ...loc,
        settingDnaEn: concrete.settingDnaEn,
        lightingTimeEn: concrete.lightingTimeEn,
        ...(concrete.keyPropsEn ? { keyPropsEn: concrete.keyPropsEn } : {}),
        ...(concrete.colorPaletteEn ? { colorPaletteEn: concrete.colorPaletteEn } : {})
      };
    });
  }

  // Synthesize LOC_01 from frames + visualStyleGuide + characterConsistencyNotes
  const combinedHints = [
    visualStyleGuide || '',
    characterConsistencyNotes || '',
    ...frames.map((f) => `${f.basePromptEn || ''} ${f.overlayTextVi || ''}`)
  ].join(' ');

  const normHints = normalizeCharacterNameForMatch(combinedHints);
  const matchedArch = LOCATION_ARCHETYPES.find((arch) => arch.pattern.test(normHints));

  const cleanStyle = sanitizeEnglishPromptSegment(visualStyleGuide);
  const synthesizedBase: SceneBibleEntry = matchedArch
    ? {
        id: 'LOC_01',
        nameVi: matchedArch.nameVi,
        settingDnaEn: matchedArch.settingDnaEn,
        lightingTimeEn: matchedArch.lightingTimeEn,
        keyPropsEn: matchedArch.keyPropsEn,
        colorPaletteEn: matchedArch.colorPaletteEn
      }
    : {
        id: 'LOC_01',
        nameVi: 'Bối cảnh chính đồng nhất',
        settingDnaEn:
          'Realistic contemporary Vietnamese interior setting with clean architectural depth, natural warm wood surfaces, and authentic everyday props',
        lightingTimeEn:
          cleanStyle && /\b(light|sunlight|daylight|warm|cool|golden|moody|soft|cinematic|natural)\b/i.test(cleanStyle)
            ? cleanStyle
            : 'Soft natural directional window daylight with balanced shadows and realistic natural color grading',
        colorPaletteEn: 'warm natural neutral tones, soft wood brown, clean ivory'
      };

  return [synthesizedBase];
}

/**
 * Khớp bối cảnh khóa (LOC_XX) cho từng khung hình:
 * 1) Ưu tiên `frame.locationId` hoặc `anchorFrame.locationId`
 * 2) Nếu `sceneBible` chỉ có 1 bối cảnh -> dùng luôn
 * 3) Nếu `sceneBible` có >= 2 bối cảnh và khung hình không ghi `location_id` -> tự chấm điểm theo từ khóa song ngữ trong prompt cảnh
 * 4) Fallback an toàn về `sceneBible[0]` để không bao giờ rớt bối cảnh.
 */
export function resolveLocationForFrame(params: {
  frame: CleanSceneFrame;
  anchorFrame?: CleanSceneFrame | null;
  sceneBible: SceneBibleEntry[];
  visualStyleGuide?: string;
}): SceneBibleEntry | null {
  const { frame, anchorFrame, sceneBible, visualStyleGuide } = params;
  const effectiveBible =
    sceneBible.length > 0
      ? sceneBible
      : resolveEffectiveSceneBible({ frames: [frame], visualStyleGuide });

  if (effectiveBible.length === 0) return null;

  const explicitId =
    normalizeLocationId(frame.locationId) || normalizeLocationId(anchorFrame?.locationId);
  if (explicitId) {
    const exact = effectiveBible.find((loc) => normalizeLocationId(loc.id) === explicitId);
    if (exact) return exact;
  }

  if (effectiveBible.length === 1) {
    return effectiveBible[0];
  }

  // Score each location against bilingual keywords in frame prompt/blocking
  const frameHaystack = normalizeCharacterNameForMatch(
    `${frame.basePromptEn || ''} ${frame.spatialBlocking || ''} ${frame.overlayTextVi || ''} ${anchorFrame?.basePromptEn || ''}`
  );
  let bestLoc: SceneBibleEntry | null = null;
  let bestScore = 0;

  for (const loc of effectiveBible) {
    const locNorm = normalizeCharacterNameForMatch(
      `${loc.nameVi || ''} ${loc.settingDnaEn || ''} ${loc.keyPropsEn || ''}`
    );
    const tokens = Array.from(
      new Set(
        locNorm
          .split(/\s+/)
          .filter(
            (w) =>
              w.length >= 4 &&
              !/^(with|from|that|this|into|over|near|warm|soft|clean|light|natural|vietnamese|contemporary|modern|realistic|indoor|interior|background|setting)$/.test(
                w
              )
          )
      )
    );
    let score = 0;
    for (const tok of tokens) {
      if (frameHaystack.includes(tok)) score += 2;
    }
    // Check bilingual archetype aliases for this location
    for (const arch of LOCATION_ARCHETYPES) {
      if (arch.pattern.test(locNorm)) {
        for (const kw of arch.keywords) {
          if (frameHaystack.includes(kw)) score += 3;
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestLoc = loc;
    }
  }

  return bestLoc || effectiveBible[0];
}

const EXPLICIT_EMPTY_SCENE_REGEX =
  /\b(empty room|unoccupied|no people|without people|landscape only|cityscape only|still life only|aerial view of|product shot only|empty street|empty table with no)\b/i;

function isGenericCharacterDisplayName(name?: string): boolean {
  const norm = normalizeCharacterNameForMatch(name || '');
  if (!norm) return true;
  return /^(?:char_?\d+|nhan vat|character|speaker|actor|person)\b/.test(norm);
}

/**
 * Kiểm tra hai tên nhân vật có khớp nhau (hoặc một bên là tên chung chung) hay không,
 * tránh tình trạng CHAR_01 của video trước (vd: "Chị Lan") đè nhầm CHAR_01 hoàn toàn khác
 * trong `core.cast_sheet` của Agent 6a ở video hiện tại (vd: "Anh Hùng").
 */
export function areCharacterNamesCompatible(nameA?: string, nameB?: string): boolean {
  if (isGenericCharacterDisplayName(nameA) || isGenericCharacterDisplayName(nameB)) {
    return true;
  }
  const a = normalizeCharacterNameForMatch(nameA || '');
  const b = normalizeCharacterNameForMatch(nameB || '');
  if (!a || !b) return true;
  if (a === b) return true;
  if (a.length >= 2 && b.includes(a)) return true;
  if (b.length >= 2 && a.includes(b)) return true;
  return false;
}

/**
 * Kiểm tra hồ sơ nhân vật trong Thư viện Kênh đã được người dùng chỉnh sửa
 * SAU thời điểm bản Agent 6a hiện tại được render hay chưa.
 * Khi trả về `true`, toàn bộ thay đổi thủ công của người dùng được ưu tiên tuyệt đối
 * và tự động lan truyền sang Dàn nhân vật, Prompt CD/CT, Prompt từng cảnh và Gói Prompt.
 */
export function isCharacterEditedAfterOutput(
  character: Pick<ChannelCharacter, 'updatedAt'>,
  outputTimestamp?: string | null
): boolean {
  if (!outputTimestamp) return false;
  const charTs = Date.parse(character.updatedAt || '');
  const outTs = Date.parse(outputTimestamp);
  if (!Number.isFinite(charTs) || charTs <= 0) return false;
  if (!Number.isFinite(outTs) || outTs <= 0) return false;
  return charTs > outTs;
}

/**
 * Hợp nhất thư viện nhân vật của kênh với `core.cast_sheet` của bản Agent 6a hiện tại:
 * - Nếu người dùng vừa chỉnh sửa nhân vật SAU bản Agent 6a này -> tôn trọng tuyệt đối mọi thay đổi của người dùng!
 * - Nếu cùng mã & cùng nhân vật -> giữ ảnh tham chiếu đã khóa của kênh (và nâng cấp DNA nếu kênh còn trống/placeholder).
 * - Nếu cùng mã `CHAR_01` nhưng `cast_sheet` của Agent 6a định nghĩa nhân vật KHÁC hẳn tên (ở bản render mới hơn) -> ưu tiên nhân vật từ `cast_sheet` của Agent 6a để prompt ảnh khớp 100% với bản 6a vừa render!
 */
export function buildEffectiveCharacterPoolForStoryboard(params: {
  characters: ChannelCharacter[];
  castSheetFallback?: RawCastSheetEntry[];
  hasAuthoritativeCastSheet?: boolean;
  imageOutputUpdatedAt?: string | null;
}): {
  pool: ChannelCharacter[];
  authoritativeCastCodes: Set<string>;
} {
  const {
    characters,
    castSheetFallback = [],
    hasAuthoritativeCastSheet = false,
    imageOutputUpdatedAt = null
  } = params;
  const normalizedCast = normalizeRawCastSheetEntries(castSheetFallback) ?? [];

  const byCode = new Map<string, ChannelCharacter>();
  for (const ch of characters) {
    const code = ch.code.trim().toUpperCase();
    if (code && !byCode.has(code)) {
      byCode.set(code, ch);
    }
  }

  const authoritativeCastCodes = new Set<string>();

  const applyCastFieldsToMatchedCharacter = (
    base: ChannelCharacter,
    code: string,
    cast: {
      name: string;
      roleVi: string;
      visualDnaVi: string;
      visualDnaEn: string;
      defaultOutfitEn: string;
      signaturePropsEn?: string;
    }
  ): ChannelCharacter => {
    // Người dùng vừa chỉnh sửa hồ sơ nhân vật sau thời điểm Agent 6a render -> giữ nguyên 100% thông tin mới sửa!
    if (isCharacterEditedAfterOutput(base, imageOutputUpdatedAt)) {
      return { ...base, code };
    }

    const hasLockedVisualSheet = Boolean(
      base.portraitSheetLocalKey || base.referenceSheetLocalKey
    );
    const merged: ChannelCharacter = { ...base, code };

    if (
      cast.name &&
      !/^CHAR_\d+$/i.test(cast.name) &&
      (!hasLockedVisualSheet || isGenericCharacterDisplayName(base.name))
    ) {
      merged.name = cast.name;
    }
    if (
      cast.roleVi &&
      cast.roleVi !== 'Nhân vật trong kịch bản' &&
      (!hasLockedVisualSheet || !base.roleVi?.trim() || base.roleVi === 'Nhân vật trong kịch bản')
    ) {
      merged.roleVi = cast.roleVi;
    }

    const canOverrideDna =
      !hasLockedVisualSheet ||
      isGenericPlaceholderCharacterDna(base.visualDnaEn, base.name) ||
      isSynthesizedDefaultDnaEn(base.visualDnaEn);

    if (
      canOverrideDna &&
      cast.visualDnaEn &&
      !isGenericPlaceholderCharacterDna(cast.visualDnaEn, cast.name)
    ) {
      merged.visualDnaEn = cast.visualDnaEn;
      if (cast.visualDnaVi && !isGenericPlaceholderCharacterDna(cast.visualDnaVi, cast.name)) {
        merged.visualDnaVi = cast.visualDnaVi;
      }
    } else if (
      cast.visualDnaVi &&
      !base.visualDnaVi?.trim() &&
      !isGenericPlaceholderCharacterDna(cast.visualDnaVi, cast.name)
    ) {
      merged.visualDnaVi = cast.visualDnaVi;
    }

    const canOverrideOutfit =
      !hasLockedVisualSheet ||
      !base.defaultOutfitEn?.trim() ||
      isSynthesizedDefaultOutfitEn(base.defaultOutfitEn);

    if (canOverrideOutfit && cast.defaultOutfitEn) {
      merged.defaultOutfitEn = cast.defaultOutfitEn;
    }

    const canOverrideProps =
      !hasLockedVisualSheet ||
      !base.signaturePropsEn?.trim() ||
      isSynthesizedDefaultPropsEn(base.signaturePropsEn);

    if (canOverrideProps && cast.signaturePropsEn) {
      merged.signaturePropsEn = cast.signaturePropsEn;
    }

    return merged;
  };

  normalizedCast.forEach((raw, idx) => {
    const code = normalizeCharacterCode(raw.code, idx + 1);
    const name = String(raw.name || code).trim();
    const normName = normalizeCharacterNameForMatch(name);
    if (isNarratorOrNonVisualSpeaker(code, name)) return;
    authoritativeCastCodes.add(code);

    const castPayload = {
      name,
      roleVi: String(raw.role_vi || 'Nhân vật trong kịch bản').trim(),
      visualDnaVi: String(raw.visual_dna_vi || '').trim(),
      visualDnaEn: String(raw.visual_dna_en || raw.visual_dna_vi || '').trim(),
      defaultOutfitEn: String(raw.default_outfit_en || '').trim(),
      signaturePropsEn: String(raw.signature_props_en || '').trim() || undefined
    };

    const existingByCode = byCode.get(code);
    const existingByName = normName
      ? characters.find(
          (c) =>
            normalizeCharacterNameForMatch(c.name) === normName ||
            (normName.length >= 3 &&
              areCharacterNamesCompatible(c.name, name) &&
              c.code.trim().toUpperCase() === code)
        )
      : undefined;

    if (
      existingByCode &&
      (areCharacterNamesCompatible(name, existingByCode.name) ||
        isCharacterEditedAfterOutput(existingByCode, imageOutputUpdatedAt))
    ) {
      byCode.set(code, applyCastFieldsToMatchedCharacter(existingByCode, code, castPayload));
      return;
    }

    if (existingByName && areCharacterNamesCompatible(name, existingByName.name)) {
      byCode.set(code, applyCastFieldsToMatchedCharacter(existingByName, code, castPayload));
      return;
    }

    // Either brand-new character from Agent 6a cast_sheet OR same code with a completely different character name:
    // Authoritatively bind Agent 6a's cast_sheet entry to `code` so prompts & cast bar match Agent 6a 100%.
    byCode.set(code, {
      id: `virtual_cast_${code.toLowerCase()}`,
      ownerId: 'local',
      channelId: 'local',
      code,
      name: castPayload.name,
      roleVi: castPayload.roleVi,
      visualDnaVi: castPayload.visualDnaVi,
      visualDnaEn: castPayload.visualDnaEn || castPayload.name,
      defaultOutfitEn: castPayload.defaultOutfitEn,
      ...(castPayload.signaturePropsEn ? { signaturePropsEn: castPayload.signaturePropsEn } : {}),
      isLocked: true,
      createdAt: '',
      updatedAt: ''
    });
  });

  if (hasAuthoritativeCastSheet && normalizedCast.length === 0) {
    return { pool: [], authoritativeCastCodes };
  }

  return {
    pool: Array.from(byCode.values()),
    authoritativeCastCodes
  };
}

/**
 * Xác định chính xác danh sách nhân vật hiển thị trên thanh "Dàn nhân vật khóa đồng nhất"
 * sao cho khớp 100% với dữ liệu Agent 6a vừa render (hỗ trợ cả bản mới có `cast_sheet`
 * lẫn bản cũ chỉ có `character_consistency_notes` hoặc `characters_present` trên từng cảnh).
 */
export function resolveDisplayedStoryboardCast(params: {
  storyboardCharacterPool: ChannelCharacter[];
  castSheetFallback?: RawCastSheetEntry[];
  hasAuthoritativeCastSheet?: boolean;
  characterConsistencyNotes?: string;
  frames?: CleanSceneFrame[];
  imageOutputUpdatedAt?: string | null;
}): ChannelCharacter[] {
  const {
    storyboardCharacterPool,
    castSheetFallback = [],
    hasAuthoritativeCastSheet = false,
    characterConsistencyNotes = '',
    frames = [],
    imageOutputUpdatedAt = null
  } = params;

  const byCode = new Map<string, ChannelCharacter>();
  const byNormName = new Map<string, ChannelCharacter>();
  for (const ch of storyboardCharacterPool) {
    const code = ch.code.trim().toUpperCase();
    if (code && !byCode.has(code)) byCode.set(code, ch);
    const norm = normalizeCharacterNameForMatch(ch.name);
    if (norm && !byNormName.has(norm)) byNormName.set(norm, ch);
  }

  // Trường hợp 1: Agent 6a có `cast_sheet` chính thức (kể cả rỗng `[]` cho video không nhân vật)
  if (hasAuthoritativeCastSheet) {
    const normalizedCast = normalizeRawCastSheetEntries(castSheetFallback) ?? [];
    if (normalizedCast.length === 0) return [];
    const ordered: ChannelCharacter[] = [];
    const seen = new Set<string>();
    normalizedCast.forEach((entry, idx) => {
      const code = normalizeCharacterCode(entry.code, idx + 1);
      const name = String(entry.name || code).trim();
      if (isNarratorOrNonVisualSpeaker(code, name)) return;
      if (seen.has(code)) return;
      const matched = byCode.get(code);
      if (matched) {
        seen.add(code);
        ordered.push(matched);
      }
    });
    return ordered;
  }

  // Trường hợp 2: Bản Agent 6a cũ không có `cast_sheet` nhưng đã có khung hình hoặc ghi chú đồng nhất
  if (frames.length > 0 || characterConsistencyNotes.trim().length > 0) {
    const parsedNotes = parseCharactersFromConsistencyNotes(characterConsistencyNotes);
    const frameExplicitCodes: string[] = [];
    const frameCodeSet = new Set<string>();
    let framesWithExplicitField = 0;

    for (const frame of frames) {
      if (frame.charactersPresent !== undefined) {
        framesWithExplicitField += 1;
        for (const rawCode of frame.charactersPresent) {
          const code = rawCode.trim().toUpperCase();
          if (code && !frameCodeSet.has(code)) {
            frameCodeSet.add(code);
            frameExplicitCodes.push(code);
          }
        }
      }
    }

    // Mọi khung hình đều khai báo rõ `characters_present: []` và notes không có nhân vật -> video không người
    if (
      frames.length > 0 &&
      framesWithExplicitField === frames.length &&
      frameExplicitCodes.length === 0 &&
      parsedNotes.length === 0
    ) {
      return [];
    }

    // Nếu có danh sách nhân vật rõ ràng trong `character_consistency_notes` hoặc `characters_present`
    if (parsedNotes.length > 0 || frameExplicitCodes.length > 0) {
      const resolved: ChannelCharacter[] = [];
      const seenCodes = new Set<string>();

      parsedNotes.forEach((noteChar, idx) => {
        if (isNarratorOrNonVisualSpeaker(noteChar.code || '', noteChar.name)) return;
        const code = noteChar.code
          ? normalizeCharacterCode(noteChar.code, idx + 1)
          : normalizeCharacterCode('', idx + 1);
        if (seenCodes.has(code)) return;
        const normName = normalizeCharacterNameForMatch(noteChar.name);
        const byCodeMatch = byCode.get(code);
        const matched =
          (byCodeMatch &&
          (areCharacterNamesCompatible(noteChar.name, byCodeMatch.name) ||
            isCharacterEditedAfterOutput(byCodeMatch, imageOutputUpdatedAt))
            ? byCodeMatch
            : undefined) ||
          (normName ? byNormName.get(normName) : undefined);

        seenCodes.add(code);
        if (matched) {
          const preserveMatchedName =
            isCharacterEditedAfterOutput(matched, imageOutputUpdatedAt) ||
            Boolean(matched.portraitSheetLocalKey || matched.referenceSheetLocalKey) ||
            !isGenericCharacterDisplayName(matched.name);
          resolved.push({
            ...matched,
            code,
            ...(!preserveMatchedName && noteChar.name && !/^CHAR_\d+$/i.test(noteChar.name)
              ? { name: noteChar.name }
              : {})
          });
        } else {
          resolved.push({
            id: `virtual_cast_${code.toLowerCase()}`,
            ownerId: 'local',
            channelId: 'local',
            code,
            name: noteChar.name || code,
            roleVi: 'Nhân vật trong bản Agent 6a',
            visualDnaVi: noteChar.visualDnaVi,
            visualDnaEn: noteChar.visualDnaEn || noteChar.name || code,
            defaultOutfitEn: noteChar.defaultOutfitEn || '',
            isLocked: true,
            createdAt: '',
            updatedAt: ''
          });
        }
      });

      for (const code of frameExplicitCodes) {
        if (seenCodes.has(code)) continue;
        const matched = byCode.get(code);
        seenCodes.add(code);
        if (matched) {
          resolved.push(matched);
        } else {
          resolved.push({
            id: `virtual_cast_${code.toLowerCase()}`,
            ownerId: 'local',
            channelId: 'local',
            code,
            name: code,
            roleVi: 'Nhân vật trong bản Agent 6a',
            visualDnaVi: '',
            visualDnaEn: code,
            defaultOutfitEn: '',
            isLocked: true,
            createdAt: '',
            updatedAt: ''
          });
        }
      }

      return resolved;
    }
  }

  return storyboardCharacterPool;
}

export function resolveCharactersForFrame(params: {
  frame: CleanSceneFrame;
  anchorFrame?: CleanSceneFrame | null;
  characters: ChannelCharacter[];
  castSheetFallback?: RawCastSheetEntry[];
  hasAuthoritativeCastSheet?: boolean;
  imageOutputUpdatedAt?: string | null;
  extraRequiredCharacterCodes?: string[];
}): ChannelCharacter[] {
  const {
    frame,
    anchorFrame,
    characters,
    castSheetFallback = [],
    hasAuthoritativeCastSheet = false,
    imageOutputUpdatedAt = null,
    extraRequiredCharacterCodes = []
  } = params;

  const { pool, authoritativeCastCodes } = buildEffectiveCharacterPoolForStoryboard({
    characters,
    castSheetFallback,
    hasAuthoritativeCastSheet,
    imageOutputUpdatedAt
  });

  if (pool.length === 0) return [];

  const appendRequiredSpeakers = (baseList: ChannelCharacter[]): ChannelCharacter[] => {
    if (!extraRequiredCharacterCodes || extraRequiredCharacterCodes.length === 0) {
      return baseList;
    }
    const seen = new Set(baseList.map((c) => c.code.trim().toUpperCase()));
    const merged = [...baseList];
    for (const rawReq of extraRequiredCharacterCodes) {
      const resolved = resolveCharacterFromPool(rawReq, pool);
      if (resolved && !seen.has(resolved.code.trim().toUpperCase())) {
        seen.add(resolved.code.trim().toUpperCase());
        merged.push(resolved);
      }
    }
    return merged;
  };

  // 0. Nếu Agent 6a tường minh trả `characters_present: []` (mảng rỗng -> khung hình không có nhân vật),
  // tôn trọng tuyệt đối TRỪ KHI có nhân vật bắt buộc phải xuất hiện trên hình để nói Lip-Sync (extraRequiredCharacterCodes).
  if (Array.isArray(frame.charactersPresent) && frame.charactersPresent.length === 0) {
    return appendRequiredSpeakers([]);
  }

  // 1. Explicit charactersPresent on frame, or inherited from scene anchor on child shots,
  // or fallback to paired Step 6b clip charactersPresent when Step 6a omitted the field
  const rawCodes =
    frame.charactersPresent && frame.charactersPresent.length > 0
      ? frame.charactersPresent
      : frame.isSceneAnchor === false && anchorFrame?.charactersPresent?.length
        ? anchorFrame.charactersPresent
        : frame.videoPrompt?.charactersPresent && frame.videoPrompt.charactersPresent.length > 0
          ? frame.videoPrompt.charactersPresent
          : [];

  if (rawCodes.length > 0) {
    const resolvedExplicit: ChannelCharacter[] = [];
    const seenCodes = new Set<string>();
    for (const rawToken of rawCodes) {
      const matched = resolveCharacterFromPool(rawToken, pool);
      if (matched && !seenCodes.has(matched.code.trim().toUpperCase())) {
        seenCodes.add(matched.code.trim().toUpperCase());
        resolvedExplicit.push(matched);
      }
    }
    if (resolvedExplicit.length > 0) {
      return appendRequiredSpeakers(resolvedExplicit);
    }
  }

  // Khi Agent 6a có `cast_sheet` chính thức nhưng khung hình không liệt kê `characters_present`,
  // chỉ suy luận trong phạm vi dàn nhân vật của bản 6a này (không kéo nhân vật lạ từ video khác vào).
  const inferencePool =
    authoritativeCastCodes.size > 0
      ? pool.filter((ch) => authoritativeCastCodes.has(ch.code.trim().toUpperCase()))
      : pool;

  // 2. Auto-infer from prompt text & spatialBlocking using code, Vietnamese name, AND bilingual English role aliases
  // (handles legacy 6a outputs written in English that omitted `characters_present`)
  const haystackRaw = `${frame.basePromptEn || ''} ${frame.spatialBlocking || ''} ${frame.overlayTextVi || ''}`;
  const haystackUpper = haystackRaw.toUpperCase();
  const haystackNorm = normalizeCharacterNameForMatch(haystackRaw);

  const inferred = inferencePool.filter((ch) => {
    const codeUpper = ch.code.trim().toUpperCase();
    if (codeUpper && haystackUpper.includes(codeUpper)) {
      return true;
    }
    const aliases = getBilingualCharacterAliases(ch.name, ch.roleVi);
    for (const alias of aliases) {
      if (alias.length < 2) continue;
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(haystackNorm)) {
        return true;
      }
    }
    return false;
  });

  if (inferred.length > 0) {
    return appendRequiredSpeakers(inferred);
  }

  // 2b. Child shot without explicit codes inherits inferred characters from its scene anchor
  if (frame.isSceneAnchor === false && anchorFrame && anchorFrame.id !== frame.id) {
    const anchorChars = resolveCharactersForFrame({
      frame: anchorFrame,
      anchorFrame: null,
      characters: inferencePool,
      hasAuthoritativeCastSheet,
      imageOutputUpdatedAt
    });
    if (anchorChars.length > 0) {
      return appendRequiredSpeakers(anchorChars);
    }
  }

  // 3. Fallback when a shot depicts human subject(s) or is a narrative/cover frame with locked channel cast
  const isExplicitlyEmpty = EXPLICIT_EMPTY_SCENE_REGEX.test(haystackRaw);
  const depictsHumans =
    /\b(woman|women|man|men|person|people|couple|family|mother|daughter|father|son|wife|husband|host|speaker|lady|girl|boy|character|presenter|she|he|her|his|they|hands?|face|eyes|sitting|standing|holding|talking|arguing|smiling|looking|confrontation|conversation|dialogue|dinner|portrait|reaction)\b/i.test(
      haystackRaw
    );

  if (depictsHumans && !isExplicitlyEmpty) {
    const lockedPool = inferencePool.filter((c) => c.isLocked);
    const chosen = lockedPool.length > 0 ? lockedPool : inferencePool;
    return appendRequiredSpeakers(chosen.slice(0, Math.min(3, chosen.length)));
  }

  // 4. Cover & non-insert narrative shots default to the primary locked cast unless explicitly marked empty/object-only
  if (
    !isExplicitlyEmpty &&
    frame.cameraAngle !== 'insert_detail' &&
    (frame.kind === 'cover' || frame.kind === 'scene')
  ) {
    const lockedPool = inferencePool.filter((c) => c.isLocked);
    const chosen = lockedPool.length > 0 ? lockedPool : inferencePool;
    return appendRequiredSpeakers(chosen.slice(0, Math.min(2, chosen.length)));
  }

  return appendRequiredSpeakers([]);
}

/**
 * Xây dựng kế hoạch đồng nhất 2 tầng cho 1 khung hình (Nhân vật + Bối cảnh):
 * - Tầng 1 (Master Anchor 1A): Tối đa 4 Character Reference Sheets (hoặc 1 Neo bối cảnh LOC_XX từ cảnh trước + tối đa 3 Nhân vật).
 * - Tầng 2 (Child Angle 1B/1C): 1 Scene Master Anchor (1A) + tối đa 3 Character Sheets (tổng <= 4 ảnh).
 * - Tự động khóa mô tả Bối cảnh (`scene_bible` LOC_XX) và Ngoại hình Nhân vật (Character Bible + `cast_sheet`).
 * - Khi dùng AI Horde ($0): tự động bơm Visual DNA & Location DNA khóa cứng vào prompt văn bản kèm giải thích rõ.
 */
export function buildShotContinuityPlan(params: {
  frame: CleanSceneFrame;
  anchorFrame?: CleanSceneFrame | null;
  anchorSlotKey?: string | null;
  anchorAssetAvailable?: boolean;
  anchorAssetUpdatedAt?: string | null;
  currentShotUpdatedAt?: string | null;
  locationAnchorFrame?: CleanSceneFrame | null;
  locationAnchorSlotKey?: string | null;
  locationAnchorAssetAvailable?: boolean;
  characters: ChannelCharacter[];
  channelLocations?: ChannelLocation[];
  availableLocationPlateIds?: ReadonlySet<string>;
  styleLock?: ChannelStyleLock | null;
  styleAnchorAvailable?: boolean;
  previousShotFrame?: CleanSceneFrame | null;
  previousShotSlotKey?: string | null;
  previousShotAssetAvailable?: boolean;
  continuityNoteEn?: string;
  visionFixPatchEn?: string;
  castSheetFallback?: RawCastSheetEntry[];
  hasAuthoritativeCastSheet?: boolean;
  imageOutputUpdatedAt?: string | null;
  sceneBible?: SceneBibleEntry[];
  availableCharacterSheetIds: ReadonlySet<string>;
  availablePortraitSheetIds?: ReadonlySet<string>;
  disabledRefIds?: ReadonlySet<string>;
  provider: CleanFrameEngineProvider;
  visualStyleGuide?: string;
  extraRequiredCharacterCodes?: string[];
}): ShotContinuityPlan {
  const {
    frame,
    anchorFrame,
    anchorSlotKey,
    anchorAssetAvailable = false,
    locationAnchorFrame,
    locationAnchorSlotKey,
    locationAnchorAssetAvailable = false,
    characters,
    channelLocations = [],
    availableLocationPlateIds,
    styleLock = null,
    styleAnchorAvailable = false,
    previousShotFrame = null,
    previousShotSlotKey = null,
    previousShotAssetAvailable = false,
    continuityNoteEn = '',
    visionFixPatchEn = '',
    castSheetFallback = [],
    hasAuthoritativeCastSheet = false,
    imageOutputUpdatedAt = null,
    sceneBible = [],
    availableCharacterSheetIds,
    availablePortraitSheetIds,
    disabledRefIds,
    provider,
    visualStyleGuide,
    extraRequiredCharacterCodes = []
  } = params;

  const isChildShot =
    frame.kind === 'scene' &&
    Boolean(anchorFrame && anchorFrame.id !== frame.id) &&
    frame.isSceneAnchor !== true;

  const shotCode =
    frame.shotCode ||
    (frame.sceneNumber !== null ? `${frame.sceneNumber}A` : 'COVER');

  const matchedCharacters = resolveCharactersForFrame({
    frame,
    anchorFrame,
    characters,
    castSheetFallback,
    hasAuthoritativeCastSheet,
    imageOutputUpdatedAt,
    extraRequiredCharacterCodes
  });

  // Resolve locked Location / Scene entry from scene_bible (with bilingual matching + LOC_01 fallback)
  const effectiveSceneBible = resolveEffectiveSceneBible({
    sceneBible,
    frames: anchorFrame ? [anchorFrame, frame] : [frame],
    visualStyleGuide
  });
  const matchedLocation = resolveLocationForFrame({
    frame,
    anchorFrame,
    sceneBible: effectiveSceneBible,
    visualStyleGuide
  });
  const resolvedLocationId = matchedLocation?.id || normalizeLocationId(frame.locationId);
  const matchedChannelLocation = resolvedLocationId
    ? channelLocations.find(
        (loc) => normalizeLocationId(loc.code) === normalizeLocationId(resolvedLocationId)
      ) || null
    : null;
  const hasLockedLocationPlate = Boolean(
    matchedChannelLocation &&
      availableLocationPlateIds &&
      availableLocationPlateIds.has(matchedChannelLocation.id)
  );

  // Build inline Master Style Lock block (kept local to prevent circular imports)
  const styleLockParts: string[] = [];
  let negativeStyleLockEn = '';
  if (styleLock && styleLock.enabled) {
    const vs = sanitizeEnglishPromptSegment(styleLock.visualStyleEn);
    const cl = sanitizeEnglishPromptSegment(styleLock.cameraLensEn);
    const lg = sanitizeEnglishPromptSegment(styleLock.lightingColorGradeEn);
    negativeStyleLockEn = sanitizeEnglishPromptSegment(styleLock.negativeStyleEn);
    if (vs) styleLockParts.push(`Visual Style: ${vs}`);
    if (cl) styleLockParts.push(`Camera & Lens: ${cl}`);
    if (lg) styleLockParts.push(`Lighting & Color Grade: ${lg}`);
  }
  const styleLockApplied = Boolean(styleLock?.enabled && styleLockParts.length > 0);
  const styleLockBlockEn = styleLockApplied ? `${styleLockParts.join('. ')}.` : '';

  const references: ShotContinuityRefDescriptor[] = [];
  let missingAnchorWarningVi: string | null = null;
  const missingCharacterSheetCodes: string[] = [];
  const truncatedCharacterCodes: string[] = [];

  const usesCrossSceneLocationAnchor =
    !isChildShot &&
    !hasLockedLocationPlate &&
    Boolean(locationAnchorFrame && locationAnchorFrame.id !== frame.id && resolvedLocationId);

  let usedNonCharActiveSlots = 0;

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
    if (!(disabledRefIds && disabledRefIds.has(`anchor:${anchorFrame.id}`))) {
      usedNonCharActiveSlots += 1;
    }
    if (!anchorAssetAvailable) {
      missingAnchorWarningVi = `Nên tạo ảnh Neo ${anchorCode} trước để khóa bối cảnh, ánh sáng và vị trí trái/phải cho góc ${shotCode}.`;
    }
  } else if (hasLockedLocationPlate && matchedChannelLocation) {
    const locPlateRefId = `loc_plate:${matchedChannelLocation.id}`;
    references.push({
      id: locPlateRefId,
      role: 'location_plate',
      code: matchedChannelLocation.code,
      labelVi: `Bối cảnh trống ${matchedChannelLocation.code} (${matchedChannelLocation.nameVi})`,
      labelEn: `Empty Location Establishing Plate (${matchedChannelLocation.code})`,
      available: true,
      isLocked: matchedChannelLocation.isLocked,
      isLocationAnchor: true,
      locationId: matchedChannelLocation.id
    });
    if (!(disabledRefIds && disabledRefIds.has(locPlateRefId))) {
      usedNonCharActiveSlots += 1;
    }
  } else if (usesCrossSceneLocationAnchor && locationAnchorFrame) {
    const locAnchorCode =
      locationAnchorFrame.shotCode || `${locationAnchorFrame.sceneNumber}A`;
    const locAnchorRefId = `loc_anchor:${locationAnchorFrame.id}`;
    references.push({
      id: locAnchorRefId,
      role: 'scene_anchor',
      code: `${resolvedLocationId}·${locAnchorCode}`,
      labelVi: `Neo bối cảnh ${resolvedLocationId} (từ ${locAnchorCode})`,
      labelEn: `Location Master Anchor ${resolvedLocationId} (from ${locAnchorCode})`,
      available: locationAnchorAssetAvailable,
      isLocationAnchor: true,
      slotKey: locationAnchorSlotKey || undefined
    });
    if (locationAnchorAssetAvailable && !(disabledRefIds && disabledRefIds.has(locAnchorRefId))) {
      usedNonCharActiveSlots += 1;
    }
  }

  // Previous-Shot Continuity reference (N-1), skipped if identical to frame or Master 1A anchor
  const validPrevShot =
    previousShotFrame &&
    previousShotFrame.id !== frame.id &&
    (!isChildShot || !anchorFrame || previousShotFrame.id !== anchorFrame.id)
      ? previousShotFrame
      : null;
  let previousShotApplied = false;
  if (validPrevShot) {
    const prevCode = validPrevShot.shotCode || `${validPrevShot.sceneNumber}A`;
    const prevRefId = `prev_shot:${validPrevShot.id}`;
    references.push({
      id: prevRefId,
      role: 'prev_shot',
      code: `PREV_${prevCode}`,
      labelVi: `Cảnh trước ${prevCode}`,
      labelEn: `Previous Shot Continuity Frame (${prevCode})`,
      available: previousShotAssetAvailable,
      slotKey: previousShotSlotKey || undefined
    });
    if (previousShotAssetAvailable && !(disabledRefIds && disabledRefIds.has(prevRefId))) {
      usedNonCharActiveSlots += 1;
      previousShotApplied = true;
    }
  }

  // Reserve 1 slot for Channel Style Anchor when enabled, available, and characters fit comfortably
  const wantsStyleAnchorRef = Boolean(styleLock?.enabled && styleAnchorAvailable);
  const styleAnchorRefId = 'style_anchor:channel';
  const reserveStyleSlot =
    wantsStyleAnchorRef &&
    !(disabledRefIds && disabledRefIds.has(styleAnchorRefId)) &&
    usedNonCharActiveSlots + Math.min(matchedCharacters.length, 2) < MAX_IMAGE_CONDITIONING_REFS;

  const maxCharRefSlots = Math.max(
    1,
    MAX_IMAGE_CONDITIONING_REFS - usedNonCharActiveSlots - (reserveStyleSlot ? 1 : 0)
  );

  const isPortraitPriorityAngle =
    frame.cameraAngle === 'closeup_reaction' ||
    frame.cameraAngle === 'over_the_shoulder' ||
    frame.cameraAngle === 'reverse_shot' ||
    frame.cameraAngle === 'insert_detail';

  const portraitSet = availablePortraitSheetIds || new Set<string>();

  // Pass 1: Ensure every present character gets at least 1 primary reference within budget
  const includedChars: Array<{
    ch: ChannelCharacter;
    hasPortrait: boolean;
    hasBody: boolean;
    primaryKind: 'portrait' | 'body';
  }> = [];

  matchedCharacters.forEach((ch, idx) => {
    const hasPortrait = portraitSet.has(ch.id);
    const hasBody = availableCharacterSheetIds.has(ch.id);
    const hasAnySheet = hasPortrait || hasBody;
    if (!hasAnySheet) {
      missingCharacterSheetCodes.push(ch.code);
    }
    if (idx >= maxCharRefSlots) {
      truncatedCharacterCodes.push(ch.code);
      return;
    }

    const primaryKind: 'portrait' | 'body' =
      hasPortrait && hasBody
        ? isPortraitPriorityAngle
          ? 'portrait'
          : 'body'
        : hasPortrait
          ? 'portrait'
          : 'body';

    includedChars.push({ ch, hasPortrait, hasBody, primaryKind });

    references.push({
      id: primaryKind === 'portrait' ? `char_portrait:${ch.id}` : `char:${ch.id}`,
      role: 'character_sheet',
      sheetKind: primaryKind,
      code: ch.code,
      labelVi:
        primaryKind === 'portrait'
          ? `${ch.code} · Chân dung (${ch.name})`
          : `${ch.code} · Cơ thể (${ch.name})`,
      labelEn:
        primaryKind === 'portrait'
          ? `Portrait Reference Sheet (3-angle close-up face) for ${ch.code}`
          : `Full-Body Reference Sheet (3-angle head-to-toe) for ${ch.code}`,
      available: primaryKind === 'portrait' ? hasPortrait : hasBody,
      isLocked: ch.isLocked,
      characterId: ch.id
    });
  });

  // Attach Master Style Anchor reference if enabled
  if (styleLock?.enabled && styleAnchorAvailable) {
    references.push({
      id: styleAnchorRefId,
      role: 'style_ref',
      code: 'STYLE_LOCK',
      labelVi: `Neo Phong cách (${styleLock.styleNameVi || 'Kênh'})`,
      labelEn: 'Channel Master Style & Color Anchor',
      available: true,
      isLocked: true
    });
  }

  // Pass 2: If free conditioning slots remain (e.g. 1-2 chars in a 4-slot shot),
  // attach each character's complementary sheet (Portrait + Body BOTH attached!)
  let usedCharSlots = includedChars.length;
  for (const entry of includedChars) {
    if (usedCharSlots >= maxCharRefSlots) break;
    if (!entry.hasPortrait || !entry.hasBody) continue;
    const secondaryKind: 'portrait' | 'body' =
      entry.primaryKind === 'portrait' ? 'body' : 'portrait';
    references.push({
      id: secondaryKind === 'portrait' ? `char_portrait:${entry.ch.id}` : `char:${entry.ch.id}`,
      role: 'character_sheet',
      sheetKind: secondaryKind,
      code: entry.ch.code,
      labelVi:
        secondaryKind === 'portrait'
          ? `${entry.ch.code} · Chân dung (${entry.ch.name})`
          : `${entry.ch.code} · Cơ thể (${entry.ch.name})`,
      labelEn:
        secondaryKind === 'portrait'
          ? `Portrait Reference Sheet (3-angle close-up face) for ${entry.ch.code}`
          : `Full-Body Reference Sheet (3-angle head-to-toe) for ${entry.ch.code}`,
      available: true,
      isLocked: entry.ch.isLocked,
      characterId: entry.ch.id
    });
    usedCharSlots += 1;
  }

  const activeReferences = references
    .filter((ref) => ref.available && !(disabledRefIds && disabledRefIds.has(ref.id)))
    .slice(0, MAX_IMAGE_CONDITIONING_REFS);

  const anglePreset = frame.cameraAngle
    ? CAMERA_ANGLE_PRESETS[normalizeCameraAngleId(frame.cameraAngle)]
    : null;

  // Build clean English text DNA fallback block (zero Vietnamese names or notes)
  const dnaLines: string[] = [];
  for (const ch of matchedCharacters) {
    const spec = resolveConcreteCharacterVisualSpec(ch);
    const cleanDna = sanitizeEnglishPromptSegment(spec.visualDnaEn) || spec.visualDnaEn;
    const cleanOutfit = sanitizeEnglishPromptSegment(spec.defaultOutfitEn);
    const cleanProps = normalizeMeaningfulPropsEn(spec.signaturePropsEn);
    const segments = [cleanDna];
    if (cleanOutfit) segments.push(`wearing ${cleanOutfit}`);
    if (cleanProps) segments.push(`props: ${cleanProps}`);
    if (segments.filter(Boolean).length > 0) {
      dnaLines.push(`- ${ch.code}: ${segments.filter(Boolean).join(', ')}.`);
    }
  }

  const locationLockParts: string[] = [];
  if (matchedLocation) {
    const concreteLoc = resolveConcreteLocationSpec(
      matchedChannelLocation
        ? {
            id: matchedLocation.id,
            nameVi: matchedChannelLocation.nameVi || matchedLocation.nameVi,
            settingDnaEn: matchedChannelLocation.settingDnaEn || matchedLocation.settingDnaEn,
            lightingTimeEn: matchedChannelLocation.lightingTimeEn || matchedLocation.lightingTimeEn,
            keyPropsEn: matchedChannelLocation.keyPropsEn || matchedLocation.keyPropsEn,
            colorPaletteEn: matchedChannelLocation.colorPaletteEn || matchedLocation.colorPaletteEn
          }
        : matchedLocation,
      styleLockApplied ? styleLockBlockEn : visualStyleGuide
    );
    const fixedProps = stripInteractiveHandheldPropsFromFixedSet(concreteLoc.keyPropsEn);
    if (concreteLoc.settingDnaEn) locationLockParts.push(stripTrailingPeriod(concreteLoc.settingDnaEn));
    if (concreteLoc.lightingTimeEn) {
      locationLockParts.push(`Lighting & Time: ${stripTrailingPeriod(concreteLoc.lightingTimeEn)}`);
    }
    if (fixedProps) locationLockParts.push(`Key Props: ${stripTrailingPeriod(fixedProps)}`);
    if (concreteLoc.colorPaletteEn) {
      locationLockParts.push(`Palette: ${stripTrailingPeriod(concreteLoc.colorPaletteEn)}`);
    }
  }
  const locationLockLine =
    matchedLocation && locationLockParts.length > 0
      ? `Locked Environment (${matchedLocation.id}): ${locationLockParts.join('. ')}.`
      : '';

  const baseRaw = sanitizeBasePrompt(
    sanitizeEnglishPromptSegment(
      frame.basePromptEn || frame.cleanPrompt.replace(TEXT_NEGATIVE_GUARD, '')
    )
  );
  const cleanStyle = stripTrailingPeriod(sanitizeEnglishPromptSegment(visualStyleGuide));
  const cleanBlockingEn = stripTrailingPeriod(
    normalizeBlockingToEnglish(
      frame.spatialBlocking,
      matchedCharacters.map((c) => c.code)
    )
  );
  const cleanContinuityNote = stripTrailingPeriod(sanitizeEnglishPromptSegment(continuityNoteEn));
  const cleanVisionFixPatch = sanitizeEnglishPromptSegment(visionFixPatchEn);

  const fallbackParts: string[] = [];
  if (anglePreset) {
    const dynamicFraming = resolveFramingHintForCharacterCount(
      anglePreset.id,
      matchedCharacters.length
    );
    fallbackParts.push(`Camera Framing (${shotCode}): ${stripTrailingPeriod(dynamicFraming)}.`);
  }
  if (baseRaw) {
    fallbackParts.push(baseRaw);
  }
  if (cleanBlockingEn) {
    fallbackParts.push(`Spatial Blocking (180-degree continuity): ${cleanBlockingEn}.`);
  }
  if (locationLockLine) {
    fallbackParts.push(locationLockLine);
  }
  if (dnaLines.length > 0) {
    fallbackParts.push(`Locked Character Visual DNA:\n${dnaLines.join('\n')}`);
  }
  if (validPrevShot) {
    const prevCode = validPrevShot.shotCode || `${validPrevShot.sceneNumber}A`;
    fallbackParts.push(
      `PREVIOUS-SHOT CONTINUITY (FROM ${prevCode}): Preserve exact lighting direction, wardrobe state, and prop layout from Shot ${prevCode}.${cleanContinuityNote ? ` Continuity state: ${cleanContinuityNote}.` : ''}`
    );
  } else if (cleanContinuityNote) {
    fallbackParts.push(`CONTINUITY STATE NOTE: ${cleanContinuityNote}.`);
  }
  if (styleLockApplied) {
    fallbackParts.push(`MASTER STYLE & COLOR LOCK:\n${styleLockBlockEn}`);
  } else if (cleanStyle && !baseRaw.toLowerCase().includes(cleanStyle.toLowerCase().slice(0, 24))) {
    fallbackParts.push(`Visual Style: ${cleanStyle}.`);
  }
  if (cleanVisionFixPatch) {
    fallbackParts.push(`CONTINUITY CORRECTION PATCH:\n${cleanVisionFixPatch}`);
  }
  const avoidTraits = [
    ...matchedCharacters.map((ch) => stripTrailingPeriod(sanitizeEnglishPromptSegment(ch.negativeTraitsEn))),
    stripTrailingPeriod(sanitizeEnglishPromptSegment(matchedChannelLocation?.negativeTraitsEn)),
    stripTrailingPeriod(negativeStyleLockEn)
  ]
    .filter(Boolean)
    .join('; ');
  const negativeGuardLine = `${TEXT_NEGATIVE_GUARD}${avoidTraits ? ` Avoid: ${avoidTraits}.` : ''}`;

  fallbackParts.push(negativeGuardLine);
  const textDnaFallbackPromptEn = fallbackParts.filter(Boolean).join('\n\n');

  // Build concise Gemini multimodal conditioning prompt referencing exact image numbers
  let finalPromptEn = textDnaFallbackPromptEn;
  if (provider === 'gemini' && activeReferences.length > 0) {
    const refMappingLines = activeReferences.map((ref, idx) => {
      const refNum = idx + 1;
      if (ref.role === 'location_plate') {
        return `Reference Image ${refNum} = ${ref.labelEn}: Place the characters INSIDE this exact empty room/location. Preserve walls, furniture layout, fixed props, window light, and architectural geometry identically.`;
      }
      if (ref.role === 'prev_shot') {
        return `Reference Image ${refNum} = ${ref.labelEn}: Continue seamlessly from this immediately preceding shot, preserving lighting direction, costume state, held props, and visual atmosphere.`;
      }
      if (ref.role === 'style_ref') {
        return `Reference Image ${refNum} = ${ref.labelEn}: Match ONLY the cinematography, lens texture, color grading, shadow contrast, and lighting palette from this style anchor — do not copy its objects.`;
      }
      if (ref.role === 'scene_anchor') {
        if (ref.isLocationAnchor) {
          return `Reference Image ${refNum} = ${ref.labelEn}: Match exact room architecture, props, lighting direction, and color grading from this location anchor.`;
        }
        return `Reference Image ${refNum} = ${ref.labelEn}: Match exact room layout, background props, lighting, and outfits from this master anchor; move only camera angle without breaking 180-degree continuity.`;
      }
      const ch = matchedCharacters.find((c) => c.id === ref.characterId) ||
        characters.find((c) => c.id === ref.characterId);
      const outfitNote = ch?.defaultOutfitEn?.trim()
        ? ` Wearing: ${sanitizeEnglishPromptSegment(ch.defaultOutfitEn)}.`
        : '';
      if (ref.sheetKind === 'portrait') {
        return `Reference Image ${refNum} = ${ref.labelEn}: Lock exact facial structure, eyes, hair, and skin tone identically.`;
      }
      return `Reference Image ${refNum} = ${ref.labelEn}: Keep exact height, build, posture, and full outfit consistent.${outfitNote}`;
    });

    const multimodalParts: string[] = [
      `CONTINUITY REFERENCES:\n${refMappingLines.join('\n')}`,
      `TARGET SHOT (${shotCode}): ${baseRaw || sanitizeEnglishPromptSegment(frame.cleanPrompt)}`
    ];
    if (anglePreset) {
      multimodalParts.push(`CAMERA ANGLE: ${anglePreset.promptHintEn}.`);
    }
    if (cleanBlockingEn) {
      multimodalParts.push(`SPATIAL BLOCKING: ${cleanBlockingEn}.`);
    }
    if (locationLockLine) {
      multimodalParts.push(locationLockLine);
    }
    if (dnaLines.length > 0) {
      multimodalParts.push(`CHARACTER DNA:\n${dnaLines.join('\n')}`);
    }
    if (cleanContinuityNote) {
      multimodalParts.push(`CONTINUITY STATE NOTE: ${cleanContinuityNote}.`);
    }
    if (styleLockApplied) {
      multimodalParts.push(`MASTER STYLE & COLOR LOCK:\n${styleLockBlockEn}`);
    }
    if (cleanVisionFixPatch) {
      multimodalParts.push(`CONTINUITY CORRECTION PATCH:\n${cleanVisionFixPatch}`);
    }
    multimodalParts.push(negativeGuardLine);
    finalPromptEn = multimodalParts.join('\n\n');
  }

  const hordeFallbackNoteVi =
    provider === 'free-horde'
      ? 'Chế độ AI Horde ($0) chỉ nhận prompt văn bản nên hệ thống tự bơm Visual DNA nhân vật, bối cảnh & khóa phong cách. Muốn khóa chuẩn pixel từ ảnh Bối cảnh Trống + Ảnh Nhân vật + Cảnh liền trước, hãy chuyển sang Gemini Image.'
      : null;

  return {
    shotCode,
    isChildShot,
    provider,
    matchedCharacterCodes: matchedCharacters.map((c) => c.code),
    matchedLocation,
    matchedChannelLocation,
    styleLockApplied,
    previousShotApplied,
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
  speechMode?: 'on_camera_lipsync' | 'off_camera_voiceover' | 'silent';
  speakerCode?: string | null;
  spokenLineVi?: string | null;
  deliveryToneEn?: string | null;
  languageLabelEn?: string | null;
  audioMode?: 'veo3_native_lipsync' | 'external_dubbing';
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
    previousInteractionId,
    speechMode,
    speakerCode,
    spokenLineVi,
    deliveryToneEn,
    languageLabelEn = 'Vietnamese',
    audioMode = 'veo3_native_lipsync'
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
  if (speechMode) {
    const cleanLine = String(spokenLineVi || '').replace(/"/g, "'").trim();
    const normSpeaker = speakerCode ? speakerCode.trim().toUpperCase() : null;
    const speakerObj = normSpeaker
      ? charactersInShot.find((c) => c.code.toUpperCase() === normSpeaker) || null
      : charactersInShot[0] || null;
    const speakerLabel = speakerObj
      ? `${speakerObj.code} (${speakerObj.name})`
      : normSpeaker || 'the speaking character';
    const listenerCodes = charactersInShot
      .map((c) => c.code.toUpperCase())
      .filter((code) => !speakerObj || code !== speakerObj.code.toUpperCase());
    const tone = deliveryToneEn?.trim() || 'natural conversational tone';

    if (audioMode === 'veo3_native_lipsync') {
      if (speechMode === 'on_camera_lipsync' && cleanLine) {
        promptParts.push(
          `DIALOGUE & LIP-SYNC (NATIVE AUDIO): ${speakerLabel} speaks directly in ${languageLabelEn} (${tone}) with accurate synchronized lip movement: "${cleanLine}".${
            listenerCodes.length > 0
              ? ` LISTENER LOCK: ${listenerCodes.join(', ')} listens attentively with mouth naturally closed.`
              : ''
          } Strictly zero on-screen subtitles or captions.`
        );
      } else if (speechMode === 'off_camera_voiceover') {
        promptParts.push(
          'OFF-CAMERA VOICEOVER LOCK: All on-screen characters keep mouths naturally closed with zero talking or lip movement for external narration. Strictly zero on-screen subtitles or captions.'
        );
      } else {
        promptParts.push(
          'SILENT ACTION: Natural physical acting and realistic ambient sound only; characters keep mouths naturally closed. Zero on-screen text or subtitles.'
        );
      }
    } else if (speechMode === 'on_camera_lipsync' && cleanLine) {
      promptParts.push(
        `EXTERNAL LIP-SYNC READY: ${speakerLabel} faces clearly toward camera/listener (${tone}) with mouth area well-lit and completely unobstructed for external lip-sync alignment.${
          listenerCodes.length > 0
            ? ` LISTENER LOCK: ${listenerCodes.join(', ')} keeps mouth naturally closed.`
            : ''
        }`
      );
    } else {
      promptParts.push(
        'VOICEOVER / NON-SPEAKING LOCK: All on-screen characters keep mouths naturally closed with zero lip movement so external voiceover aligns cleanly.'
      );
    }
  }
  if (charactersInShot.length > 0) {
    const dnaBlock = charactersInShot
      .map((ch) => {
        const spec = resolveConcreteCharacterVisualSpec(ch);
        return `- ${ch.code} (${ch.name}): ${spec.visualDnaEn}${spec.defaultOutfitEn ? ` | Outfit: ${spec.defaultOutfitEn}` : ''}`;
      })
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

export type ExternalImagePromptFormat = 'standard' | 'midjourney';

export function buildExternalCharacterPromptEn(
  character: Pick<
    ChannelCharacter,
    | 'name'
    | 'code'
    | 'visualDnaEn'
    | 'visualDnaVi'
    | 'defaultOutfitEn'
    | 'signaturePropsEn'
    | 'negativeTraitsEn'
  > & { roleVi?: string },
  options?: {
    format?: ExternalImagePromptFormat;
    visualStyleGuide?: string;
    part?: 'portrait' | 'body';
    museAiMode?: boolean;
  }
): string {
  const format = options?.format || 'standard';
  const museAiMode = Boolean(options?.museAiMode);
  if (options?.part === 'portrait') {
    return buildCharacterPortraitPromptEn(character, {
      format,
      visualStyleGuide: options?.visualStyleGuide,
      museAiMode
    });
  }
  const base = buildCharacterBodyTurnaroundPromptEn(character, options?.visualStyleGuide, {
    museAiMode
  });
  if (format === 'midjourney' && !museAiMode) {
    const oneLine = base
      .replace(/\s*\n+\s*/g, ' ')
      .replace(/Strictly clean visual reference sheet only:.*$/i, '')
      .trim();
    const negExtra = character.negativeTraitsEn?.trim() ? `, ${character.negativeTraitsEn.trim()}` : '';
    return `${oneLine} --ar 16:9 --style raw --no text, typography, labels, arrows, watermark, logo, measurement numbers${negExtra}`;
  }
  return `${base}\n\nAspect Ratio: 16:9 (horizontal 3-angle FULL-BODY turnaround reference sheet).`;
}

/**
 * Tạo prompt chuẩn Ảnh Chân dung (3 góc cận mặt: chính diện · góc 3/4 · góc nghiêng · 16:9)
 * dành riêng cho phần Ảnh Chân dung của nhân vật để khóa 100% cấu trúc khuôn mặt, mắt, tóc & phụ kiện.
 */
export function buildCharacterPortraitPromptEn(
  character: Pick<
    ChannelCharacter,
    | 'name'
    | 'code'
    | 'visualDnaEn'
    | 'visualDnaVi'
    | 'defaultOutfitEn'
    | 'signaturePropsEn'
    | 'negativeTraitsEn'
  > & { roleVi?: string; upperOutfitEn?: string },
  options?: {
    format?: ExternalImagePromptFormat;
    visualStyleGuide?: string;
    museAiMode?: boolean;
  }
): string {
  const format = options?.format || 'standard';
  const museAiMode = Boolean(options?.museAiMode);
  const spec = resolveConcreteCharacterVisualSpec(character);
  const neg = stripTrailingPeriod(sanitizeEnglishPromptSegment(character.negativeTraitsEn));
  const rawDna = stripTrailingPeriod(
    sanitizeConflictingFacialTraitsEn(
      sanitizeEnglishPromptSegment(spec.visualDnaEn) || spec.visualDnaEn,
      character.visualDnaVi
    )
  );
  const strippedTopOutfit = stripLowerBodyGarmentsForPortrait(
    sanitizeEnglishPromptSegment(spec.defaultOutfitEn) || spec.defaultOutfitEn
  );
  const upperFallback = sanitizeEnglishPromptSegment(character.upperOutfitEn);
  const rawOutfit = stripTrailingPeriod(
    strippedTopOutfit ||
      upperFallback ||
      stripLowerBodyGarmentsForPortrait(
        synthesizeDefaultVisualProfile({
          name: character.name,
          roleVi: character.roleVi,
          code: character.code
        }).defaultOutfitEn
      )
  );
  const rawProps = stripBelowChestAccessoriesForPortrait(
    normalizeMeaningfulPropsEn(spec.signaturePropsEn)
  );
  const cleanDna = museAiMode ? stripFlickerProneMicroAccessories(rawDna) : rawDna;
  const cleanOutfit = museAiMode ? stripFlickerProneMicroAccessories(rawOutfit) : rawOutfit;
  const cleanProps = museAiMode
    ? stripBelowChestAccessoriesForPortrait(
        normalizeMeaningfulPropsEn(stripFlickerProneMicroAccessories(rawProps))
      )
    : rawProps;

  // Tách ánh sáng Studio trung tính cho Ảnh Chân dung Phần 1 — KHÔNG nhúng ánh sáng bối cảnh (Channel Visual Style)
  const parts: string[] = [
    `Photorealistic film character CLOSE-UP PORTRAIT reference sheet (head-and-shoulders framing) showing the exact same person from 3 consistent facial angles side-by-side horizontally: (1) straight-on front close-up portrait on the left, (2) three-quarter 45-degree portrait in the center, and (3) clean side-profile portrait on the right.`,
    `Character Identity (${character.code}): ${cleanDna}.`
  ];
  if (cleanOutfit) {
    parts.push(`Visible Collar & Upper Outfit: ${cleanOutfit}.`);
  }
  if (cleanProps) {
    parts.push(`Facial / Ear / Neck Accessories: ${cleanProps}.`);
  }
  parts.push(
    `Studio Setup: Shot on 85mm portrait lens, neutral light-gray seamless backdrop, pure even neutral 5500K studio softbox portrait lighting with zero ambient color tint, sharp facial geometry, realistic skin texture, and 100% identical face across all 3 angles.`
  );

  if (format === 'midjourney' && !museAiMode) {
    const oneLine = parts.join(' ').replace(/\s+/g, ' ').trim();
    const negExtra = neg ? `, ${neg}` : '';
    return `${oneLine} --ar 16:9 --style raw --no text, typography, labels, arrows, watermark, logo, measurement numbers, full body${negExtra}`;
  }

  if (museAiMode) {
    parts.push(
      `Clean studio portrait reference sheet on pure seamless light-gray background.\n\nAspect Ratio: 16:9 (horizontal 3-angle head-and-shoulders close-up portrait sheet).`
    );
    return parts.join('\n\n');
  }

  if (neg) {
    parts.push(`Avoid: ${neg}.`);
  }
  parts.push(
    `Strictly clean portrait reference sheet only: zero text, no labels, no arrows, no watermarks, no measurement numbers, no typography anywhere.\n\nAspect Ratio: 16:9 (horizontal 3-angle head-and-shoulders close-up portrait sheet).`
  );
  return parts.join('\n\n');
}

export interface ExternalShotPromptResult {
  frameId: string;
  shotCode: string;
  label: string;
  matchedCharacterCodes: string[];
  matchedLocation: SceneBibleEntry | null;
  promptEn: string;
}

/**
 * Tạo prompt chuẩn chỉnh, tự đầy đủ 100% (kèm toàn bộ Visual DNA nhân vật, trang phục, đạo cụ,
 * bối cảnh LOC_XX, góc máy & luật không chữ) để người dùng dán thẳng sang AI tạo ảnh bên ngoài
 * (Gemini Web, Google Whisk, ImageFX, ChatGPT Image, Flux, Midjourney, Grok...).
 */
export function buildExternalRenderPromptForFrame(params: {
  frame: CleanSceneFrame;
  anchorFrame?: CleanSceneFrame | null;
  characters: ChannelCharacter[];
  castSheetFallback?: RawCastSheetEntry[];
  hasAuthoritativeCastSheet?: boolean;
  imageOutputUpdatedAt?: string | null;
  sceneBible?: SceneBibleEntry[];
  aspectRatio?: SupportedAspectRatio;
  visualStyleGuide?: string;
  format?: ExternalImagePromptFormat;
  museAiMode?: boolean;
  /** Khi bật cùng museAiMode: rút gọn từng shot sang dòng INHERITED LOCKS để dán 1 cục vào Muse AI Agent */
  museCompactAgentMode?: boolean;
  extraRequiredCharacterCodes?: string[];
  /** Danh sách mã nhân vật đã tháo tạp dề ở shot hiện tại hoặc shot trước trong cùng bối cảnh */
  stripApronForCharacterCodes?: string[];
}): ExternalShotPromptResult {
  const {
    frame,
    anchorFrame,
    characters,
    castSheetFallback = [],
    hasAuthoritativeCastSheet = false,
    imageOutputUpdatedAt = null,
    sceneBible = [],
    aspectRatio = frame.aspectRatio,
    visualStyleGuide,
    format = 'standard',
    museAiMode = false,
    museCompactAgentMode = false,
    extraRequiredCharacterCodes = [],
    stripApronForCharacterCodes = []
  } = params;

  const shotCode =
    frame.shotCode || (frame.sceneNumber !== null ? `${frame.sceneNumber}A` : 'COVER');

  const matchedCharacters = resolveCharactersForFrame({
    frame,
    anchorFrame,
    characters,
    castSheetFallback,
    hasAuthoritativeCastSheet,
    imageOutputUpdatedAt,
    extraRequiredCharacterCodes
  });

  const effectiveSceneBible = resolveEffectiveSceneBible({
    sceneBible,
    frames: anchorFrame ? [anchorFrame, frame] : [frame],
    visualStyleGuide
  });
  const matchedLocation = resolveLocationForFrame({
    frame,
    anchorFrame,
    sceneBible: effectiveSceneBible,
    visualStyleGuide
  });

  const knownNamePool = [...matchedCharacters, ...characters];
  let baseClean = sanitizeBasePrompt(
    sanitizeEnglishPromptSegment(
      transliterateCharacterNamesToAscii(
        frame.basePromptEn || frame.cleanPrompt.replace(TEXT_NEGATIVE_GUARD, ''),
        knownNamePool
      )
    )
  );

  // 0. Đồng bộ framing thực tế nếu basePromptEn đã ghi rõ "medium wide shot" nhưng cameraAngle cũ lưu sai (VD 4C)
  let normalizedAngleId = frame.cameraAngle ? normalizeCameraAngleId(frame.cameraAngle) : null;
  if (
    /\bmedium[\s-]wide\s+shot\b/i.test(baseClean) &&
    normalizedAngleId !== 'closeup_reaction' &&
    normalizedAngleId !== 'insert_detail'
  ) {
    normalizedAngleId = 'medium_wide';
  }
  const framingHintEn = normalizedAngleId
    ? resolveFramingHintForCharacterCount(normalizedAngleId, matchedCharacters.length)
    : null;
  const isTightShot =
    normalizedAngleId === 'closeup_reaction' || normalizedAngleId === 'insert_detail';

  // 1. Vá bẫy chữ AI trên màn hình điện thoại/sao kê thành 1 mệnh đề tiếng Anh đúng ngữ pháp (không cắt ghép gãy câu)
  baseClean = sanitizePhoneScreenUiParadox(baseClean, Boolean(frame.staticOverlayInPost));

  // 2. Đồng bộ text "medium two-shot" trong SCENE & ACTION theo đúng số lượng nhân vật in_frame
  baseClean = syncSceneActionFramingForCharacterCount(baseClean, matchedCharacters.length);

  // 2b. Khôi phục hành động thật từ Motion Prompt (`6b`) nếu `SCENE & ACTION` bị dính câu fallback chung từ ACTION_DICTIONARY
  //     (đặc biệt lỗi `holding a small personal prop in tight focus` do từ khóa `bàn tay` trên shot medium/wide)
  const GENERIC_FALLBACK_ACTION_RE =
    /\b(?:holding a small personal prop in tight focus|sitting tensely on the wooden chair|holding a tense silent pause in the room|furrowed brows with tense stern expression|standing up abruptly in urgency)\b/i;
  if (GENERIC_FALLBACK_ACTION_RE.test(baseClean)) {
    const rawMotionSrc = String(frame.videoPrompt?.motionPromptEn || '').trim();
    let extractedMotionAction = '';
    if (rawMotionSrc) {
      extractedMotionAction = rawMotionSrc
        .split(/\b(?:DIALOGUE & LIP-SYNC|LISTENER LOCK|Clean close-mic|OFF-CAMERA VOICEOVER|SILENT ACTION|EXTERNAL LIP-SYNC|VOICEOVER \/ NON-SPEAKING|Keep\s+CHAR_\d+|Maintain fixed|Continuity state:|Preserve exact lighting)/i)[0]
        .replace(
          /^(?:Slow gentle push-in|Steady subtle breathing camera|Subtle tense handheld push-in|Static tripod|Slow pan|Gentle tracking shot|Subtle pull-back|Slow pull-back|Camera\s+[^,]+)\s*(?:,\s*|on\s+)/i,
          ''
        )
        .replace(/\b(CHAR_\d+)\s+speaking\s+naturally\s*(?:\([^)]*\))?\s*,?\s*/i, '$1 ')
        .replace(/,?\s*(?:realistic lip movement and blinking|ambient natural motion|stable lighting|no dialogue|mouths closed)\s*/gi, '')
        .replace(/\s{2,}/g, ' ')
        .replace(/^[,;.\s]+|[,;.\s]+$/g, '')
        .trim();
      if (
        extractedMotionAction.length < 10 ||
        GENERIC_FALLBACK_ACTION_RE.test(extractedMotionAction)
      ) {
        extractedMotionAction = '';
      }
    }
    if (extractedMotionAction) {
      baseClean = baseClean.replace(GENERIC_FALLBACK_ACTION_RE, extractedMotionAction);
    } else if (normalizedAngleId !== 'insert_detail') {
      baseClean = baseClean
        .replace(/,?\s*\bholding a small personal prop in tight focus\b\s*,?/gi, ', ')
        .replace(/\s*,\s*,+/g, ', ')
        .replace(/^[,;\s]+|[,;\s]+$/g, '')
        .trim();
    }
  }

  // 3. Trong chế độ Muse AI: dọn cụm ánh sáng TV glow / cooler ambient lọt trong SCENE & ACTION (VD: 2A)
  if (museAiMode) {
    baseClean = sanitizeSceneActionLightingForMuseAi(baseClean);
  }

  const rawStyleClean = stripTrailingPeriod(sanitizeEnglishPromptSegment(visualStyleGuide));
  const cleanStyle = museAiMode
    ? stripTrailingPeriod(sanitizeConflictingTvGlowLighting(rawStyleClean).text)
    : rawStyleClean;
  const cleanBlockingEn = stripTrailingPeriod(
    normalizeBlockingToEnglish(
      frame.spatialBlocking,
      matchedCharacters.map((c) => c.code),
      knownNamePool
    )
  );

  // Parse per-shot outfit_override_en (e.g. "CHAR_02: cream blouse without apron" or global override)
  const rawOutfitOverride = stripTrailingPeriod(
    sanitizeEnglishPromptSegment(frame.outfitOverrideEn)
  );
  const outfitOverrideByCode = new Map<string, string>();
  let globalOutfitOverride = '';
  if (rawOutfitOverride) {
    const taggedMatches = rawOutfitOverride.match(/CHAR_\d+\s*:\s*[^;]+/gi);
    if (taggedMatches && taggedMatches.length > 0) {
      for (const seg of taggedMatches) {
        const [rawCode, ...rest] = seg.split(':');
        const code = rawCode.trim().toUpperCase();
        const val = stripTrailingPeriod(rest.join(':'));
        if (code && val) outfitOverrideByCode.set(code, val);
      }
    } else {
      globalOutfitOverride = rawOutfitOverride;
    }
  }

  // Theo dõi trạng thái tạp dề:
  // - Chỉ áp dụng `removedNowCodes` (VD "without apron") cho shot hiện tại + `stripApronForCharacterCodes` từ các shot ĐỨNG TRƯỚC.
  // - Shot đang thực hiện hành động tháo tạp dề (VD 3A "removes ... apron") GIỮ NGUYÊN tạp dề để khớp SCENE & ACTION; các shot sau mới strip.
  const apronStateNow =
    frame.kind === 'cover'
      ? { removedNowCodes: [], removedAfterShotCodes: [], restoredCodes: [] }
      : detectApronStateTransition(
          [baseClean, rawOutfitOverride].filter(Boolean).join('. '),
          matchedCharacters
        );
  const stripApronSet = new Set<string>(
    frame.kind === 'cover'
      ? []
      : stripApronForCharacterCodes.map((c) => c.trim().toUpperCase())
  );
  for (const code of apronStateNow.removedNowCodes) stripApronSet.add(code);
  for (const code of apronStateNow.restoredCodes) stripApronSet.delete(code);

  const UPPER_GARMENT_RE =
    /\b(?:blouse|shirt|t-?shirt|tee|jacket|coat|dress|sweater|cardigan|tank\s+top|hoodie|top)\b/i;
  const FOOTWEAR_RE =
    /\b(?:sandals?|slippers?|shoes?|sneakers?|heels?|boots?|loafers?)\b/i;
  const BARE_COLORLESS_TSHIRT_RE = /\b(?:wearing\s+)?(?:a\s+)?(?:simple\s+|plain\s+|loose\s+)?t-shirt\b/i;
  const HAS_COLOR_WORD_RE =
    /\b(?:navy(?:-blue)?|dusty-pink|pale-beige|beige|gray|grey|black|white|off-white|ivory|cream|brown|dark|light|blue|green|red|pink|yellow|orange|purple|maroon|olive|khaki|charcoal|teal)\b/i;

  const mergeSyncedOutfit = (
    outfitRaw: string,
    upperRaw: string,
    footwearRaw: string
  ): string => {
    let outfit = stripTrailingPeriod(outfitRaw);
    const upper = stripTrailingPeriod(upperRaw);
    const footwear = stripTrailingPeriod(footwearRaw);
    if (upper) {
      if (!outfit) {
        outfit = upper;
      } else if (!UPPER_GARMENT_RE.test(outfit)) {
        outfit = `${upper}, ${outfit}`;
      } else if (
        /\bt-shirt\b/i.test(outfit) &&
        /\bt-shirt\b/i.test(upper) &&
        HAS_COLOR_WORD_RE.test(upper) &&
        !HAS_COLOR_WORD_RE.test(outfit.match(/(?:[\w-]+\s+){0,2}t-shirt/i)?.[0] || '')
      ) {
        outfit = outfit.replace(/\b(?:loose\s+|plain\s+|simple\s+)?t-shirt\b/i, upper);
      }
    }
    if (footwear && !FOOTWEAR_RE.test(outfit)) {
      outfit = outfit ? `${outfit}, ${footwear}` : footwear;
    }
    return stripTrailingPeriod(outfit.replace(/\s*,\s*,+/g, ', ').trim());
  };

  const characterSpecs = matchedCharacters.map((rawCh) => {
    const ch = repairLegacyCharacterRecord(
      rawCh as ChannelCharacter & {
        upperOutfitEn?: string;
        hairEn?: string;
        footwearEn?: string;
      }
    );
    const spec = resolveConcreteCharacterVisualSpec(ch);
    const upperCode = ch.code.trim().toUpperCase();
    let cleanDna = stripTrailingPeriod(
      sanitizeConflictingFacialTraitsEn(
        sanitizeEnglishPromptSegment(spec.visualDnaEn) || spec.visualDnaEn,
        ch.visualDnaVi
      )
    );
    const hairEn = stripTrailingPeriod(sanitizeEnglishPromptSegment(ch.hairEn));
    if (hairEn && !/\bhair\b/i.test(cleanDna)) {
      cleanDna = cleanDna ? `${cleanDna}, ${hairEn}` : hairEn;
    }

    const overriddenOutfit =
      outfitOverrideByCode.get(upperCode) ||
      (matchedCharacters.length === 1 ? globalOutfitOverride : '');
    let cleanOutfit = stripTrailingPeriod(
      overriddenOutfit ||
        mergeSyncedOutfit(
          sanitizeEnglishPromptSegment(spec.defaultOutfitEn),
          sanitizeEnglishPromptSegment(ch.upperOutfitEn),
          sanitizeEnglishPromptSegment(ch.footwearEn)
        )
    );
    let cleanProps = normalizeMeaningfulPropsEn(spec.signaturePropsEn);

    // Nếu nhân vật đã tháo/không mặc tạp dề (ở shot hiện tại hoặc shot trước cùng location), strip cụm apron khỏi outfit & props
    if (stripApronSet.has(upperCode) && !overriddenOutfit) {
      cleanOutfit = stripTrailingPeriod(stripApronFromOutfitEn(cleanOutfit));
      cleanProps = normalizeMeaningfulPropsEn(stripApronFromOutfitEn(cleanProps));
    }

    // Chế độ ổn định AI Video (Muse AI): gỡ phụ kiện vi mô dễ nhấp nháy (wristwatch, stud earrings)
    if (museAiMode) {
      cleanDna = stripTrailingPeriod(stripFlickerProneMicroAccessories(cleanDna));
      cleanOutfit = stripTrailingPeriod(stripFlickerProneMicroAccessories(cleanOutfit));
      cleanProps = normalizeMeaningfulPropsEn(stripFlickerProneMicroAccessories(cleanProps));
    }

    const parts = [cleanDna];
    if (cleanOutfit) parts.push(`wearing ${cleanOutfit}`);
    if (cleanProps) parts.push(`props: ${cleanProps}`);
    return {
      code: ch.code,
      name: ch.name,
      visualDnaVi: ch.visualDnaVi,
      hairEn,
      upperOutfitEn: stripTrailingPeriod(sanitizeEnglishPromptSegment(ch.upperOutfitEn)),
      cleanOutfit,
      summary: stripTrailingPeriod(parts.filter(Boolean).join(', ')),
      negativeTraits: stripTrailingPeriod(sanitizeEnglishPromptSegment(ch.negativeTraitsEn))
    };
  });

  // Đồng bộ lại các cụm mô tả inline `CHAR_XX (...)` cũ bị cache trong SCENE & ACTION
  // (VD: rơi áo kiểu hồng đất trước quần xám, rơi màu xanh than của t-shirt, thiếu tóc buộc thấp, hoặc còn "stern sharp facial features")
  for (const spec of characterSpecs) {
    const codeUpper = spec.code.trim().toUpperCase();
    const inlineRe = new RegExp(`\\b(${codeUpper})\\s*\\(([^)]{1,420})\\)`, 'gi');
    baseClean = baseClean.replace(inlineRe, (_full, matchedCode: string, inner: string) => {
      let updated = sanitizeConflictingFacialTraitsEn(inner, spec.visualDnaVi);
      if (/\bstern\s+sharp\s+facial\s+features\b/i.test(updated) && /\bgentle\s+kind\s+face\b/i.test(updated)) {
        updated = updated.replace(/\bstern\s+sharp\s+facial\s+features\b/gi, 'weathered humble features');
      }
      if (spec.hairEn && !/\bhair\b/i.test(updated)) {
        if (/\bwearing\s+/i.test(updated)) {
          updated = updated.replace(/,?\s*\bwearing\s+/i, `, ${spec.hairEn}, wearing `);
        } else {
          updated = `${stripTrailingPeriod(updated)}, ${spec.hairEn}`;
        }
      }
      if (spec.upperOutfitEn && /\bwearing\s+/i.test(updated)) {
        updated = updated.replace(/(\bwearing\s+)([^;)]+)/i, (_m, prefix: string, outfitPart: string) => {
          const synced = mergeSyncedOutfit(outfitPart, spec.upperOutfitEn, '');
          // Nếu bản cũ chỉ có "wearing t-shirt" trơ trụi, luôn ưu tiên cụm đầy đủ có màu/form
          if (
            BARE_COLORLESS_TSHIRT_RE.test(outfitPart.trim()) &&
            !HAS_COLOR_WORD_RE.test(outfitPart) &&
            HAS_COLOR_WORD_RE.test(spec.upperOutfitEn)
          ) {
            return `${prefix}${outfitPart.replace(/\b(?:loose\s+|plain\s+|simple\s+)?t-shirt\b/i, spec.upperOutfitEn)}`;
          }
          return `${prefix}${synced}`;
        });
      }
      updated = updated
        .replace(/\s*,\s*,+/g, ', ')
        .replace(/\s{2,}/g, ' ')
        .replace(/^[,;\s]+|[,;\s]+$/g, '')
        .trim();
      return `${matchedCode.toUpperCase()} (${updated})`;
    });
  }
  baseClean = sanitizeConflictingFacialTraitsEn(baseClean);

  const concreteLoc = matchedLocation
    ? resolveConcreteLocationSpec(matchedLocation, visualStyleGuide)
    : null;
  const fixedLocationProps = stripInteractiveHandheldPropsFromFixedSet(concreteLoc?.keyPropsEn);
  const effectiveLocSettingEn = concreteLoc?.settingDnaEn
    ? museAiMode
      ? stripTrailingPeriod(sanitizeConflictingTvGlowLighting(concreteLoc.settingDnaEn).text)
      : stripTrailingPeriod(concreteLoc.settingDnaEn)
    : '';
  const effectiveLocLightingEn = concreteLoc?.lightingTimeEn
    ? museAiMode
      ? stripTrailingPeriod(sanitizeConflictingTvGlowLighting(concreteLoc.lightingTimeEn).text)
      : stripTrailingPeriod(concreteLoc.lightingTimeEn)
    : '';

  const locationSegments: string[] = [];
  if (matchedLocation && concreteLoc) {
    if (museAiMode && isTightShot) {
      // Muse AI Close-Up / Macro Insert: chỉ giữ ánh sáng + phông nền bokeh ngắn gọn để không loãng trọng số
      if (effectiveLocLightingEn) {
        locationSegments.push(`lighting: ${effectiveLocLightingEn}`);
      }
      if (concreteLoc.colorPaletteEn) {
        locationSegments.push(`soft bokeh background tones: ${stripTrailingPeriod(concreteLoc.colorPaletteEn)}`);
      }
      if (locationSegments.length === 0 && effectiveLocSettingEn) {
        locationSegments.push(
          `softly blurred background matching ${effectiveLocSettingEn.slice(0, 90)}`
        );
      }
    } else {
      if (effectiveLocSettingEn) {
        locationSegments.push(effectiveLocSettingEn);
      }
      if (effectiveLocLightingEn) {
        locationSegments.push(`lighting & time: ${effectiveLocLightingEn}`);
      }
      if (fixedLocationProps) {
        locationSegments.push(`key props: ${stripTrailingPeriod(fixedLocationProps)}`);
      }
      if (concreteLoc.colorPaletteEn) {
        locationSegments.push(`palette: ${stripTrailingPeriod(concreteLoc.colorPaletteEn)}`);
      }
    }
  }

  if (format === 'midjourney' && !museAiMode) {
    const mjParts: string[] = [];
    if (framingHintEn) {
      mjParts.push(stripTrailingPeriod(framingHintEn));
    }
    if (baseClean) {
      mjParts.push(stripTrailingPeriod(baseClean));
    }
    if (characterSpecs.length > 0) {
      mjParts.push(
        `Characters: ${characterSpecs.map((c) => `${c.code}: ${c.summary}`).join('; ')}`
      );
    }
    if (matchedLocation && locationSegments.length > 0) {
      mjParts.push(`Setting (${matchedLocation.id}): ${locationSegments.join(', ')}`);
    }
    if (cleanBlockingEn) {
      mjParts.push(`Blocking: ${cleanBlockingEn}`);
    }
    if (cleanStyle && !baseClean.toLowerCase().includes(cleanStyle.toLowerCase().slice(0, 24))) {
      mjParts.push(`Style: ${cleanStyle}`);
    }
    const extraNeg = characterSpecs
      .map((c) => c.negativeTraits)
      .filter(Boolean)
      .join(', ');
    const noClause = `text, typography, letters, captions, subtitles, watermark, logo, UI overlay${extraNeg ? `, ${extraNeg}` : ''}`;
    const flatBody = mjParts
      .filter(Boolean)
      .join('. ')
      .replace(/,?\s*(?:zero text|no text)[^.]*/gi, '')
      .replace(/\s+/g, ' ')
      .replace(/\.{2,}/g, '.')
      .replace(/\.\s*\./g, '.')
      .replace(/[.,;\s]+$/, '')
      .trim();
    const rawMjPrompt = `${flatBody} --ar ${aspectRatio} --style raw --no ${noClause.replace(/\s+/g, ' ').trim()}`;
    return {
      frameId: frame.id,
      shotCode,
      label: frame.label,
      matchedCharacterCodes: matchedCharacters.map((c) => c.code),
      matchedLocation,
      promptEn: normalizePronounsByCast(
        rawMjPrompt,
        matchedCharacters.map((c) => c.code),
        knownNamePool,
        frame.videoPrompt?.speakerCode || undefined
      )
    };
  }

  // Muse AI hoặc Standard structured prompt
  const sections: string[] = [
    `SCENE & ACTION (${shotCode} · Aspect Ratio ${aspectRatio}):\n${baseClean}`
  ];

  const isCompactMuseAgent = museAiMode && museCompactAgentMode;

  if (isCompactMuseAgent) {
    const charList =
      characterSpecs.length > 0 ? characterSpecs.map((c) => c.code).join(', ') : 'None';
    const locText = matchedLocation
      ? `${matchedLocation.id} empty plate (PHẦN 2)`
      : 'As described in SCENE & ACTION';
    const inheritedSegments: string[] = [
      `Cast DNA & outfits per PHẦN 1 (${charList}) — overridden by any state/wardrobe change in SCENE & ACTION`,
      `Environment: ${locText}`,
      'Style & Lighting: Master Lock (PHẦN 3)'
    ];
    const explicitOverrideParts: string[] = [];
    for (const [code, overrideText] of outfitOverrideByCode.entries()) {
      explicitOverrideParts.push(`${code}: ${overrideText}`);
    }
    if (globalOutfitOverride && explicitOverrideParts.length === 0) {
      explicitOverrideParts.push(globalOutfitOverride);
    }
    if (explicitOverrideParts.length > 0) {
      inheritedSegments.push(`Shot Wardrobe Override: ${explicitOverrideParts.join('; ')}`);
    }
    sections.push(`INHERITED LOCKS: ${inheritedSegments.join(' | ')}.`);
  } else {
    if (characterSpecs.length > 0) {
      const charLines = characterSpecs.map((c) => `- ${c.code}: ${c.summary}.`);
      if (globalOutfitOverride && matchedCharacters.length > 1) {
        charLines.push(`- Shot Wardrobe State Override: ${globalOutfitOverride}.`);
      }
      sections.push(
        `CHARACTERS IN FRAME (LOCKED IDENTITY & OUTFIT):\n${charLines.join('\n')}`
      );
    }

    if (matchedLocation && locationSegments.length > 0) {
      const envHeader =
        museAiMode && isTightShot
          ? `LIGHTING & BOKEH BACKGROUND (${matchedLocation.id}):`
          : `LOCKED ENVIRONMENT (${matchedLocation.id}):`;
      sections.push(`${envHeader}\n${locationSegments.join('. ')}.`);
    }
  }

  const cameraLines: string[] = [];
  if (framingHintEn) cameraLines.push(`Framing: ${stripTrailingPeriod(framingHintEn)}.`);
  if (cleanBlockingEn) {
    cameraLines.push(`Spatial Blocking (180-degree continuity): ${cleanBlockingEn}.`);
  }
  if (frame.staticOverlayInPost) {
    cameraLines.push(
      'Post-Production Note: Keep phone/document screens angled away from camera (static UI overlay will be composited in CapCut).'
    );
  }
  if (cameraLines.length > 0) {
    sections.push(`CAMERA & BLOCKING:\n${cameraLines.join('\n')}`);
  }

  if (
    !isCompactMuseAgent &&
    cleanStyle &&
    !baseClean.toLowerCase().includes(cleanStyle.toLowerCase().slice(0, 24))
  ) {
    if (cleanStyle) {
      sections.push(`VISUAL STYLE & LIGHTING:\n${cleanStyle}.`);
    }
  }

  if (museAiMode) {
    sections.push(
      `Clean uncropped cinematic still frame with natural unbranded surfaces and authentic film texture. Aspect ratio ${aspectRatio}.`
    );
  } else {
    const avoidTraits = characterSpecs
      .map((c) => c.negativeTraits)
      .filter(Boolean)
      .join('; ');
    sections.push(
      `${TEXT_NEGATIVE_GUARD}${avoidTraits ? ` Avoid: ${avoidTraits}.` : ''} Aspect ratio ${aspectRatio}.`
    );
  }

  const finalPromptEn = normalizePronounsByCast(
    sections.join('\n\n').replace(/\.{2,}/g, '.'),
    matchedCharacters.map((c) => c.code),
    knownNamePool,
    frame.videoPrompt?.speakerCode || undefined
  );
  return {
    frameId: frame.id,
    shotCode,
    label: frame.label,
    matchedCharacterCodes: matchedCharacters.map((c) => c.code),
    matchedLocation,
    promptEn: finalPromptEn
  };
}

export interface ExternalRenderPackResult {
  format: ExternalImagePromptFormat;
  aspectRatio: SupportedAspectRatio;
  characters: Array<{
    id: string;
    code: string;
    name: string;
    roleVi: string;
    portraitPromptEn: string;
    bodyPromptEn: string;
    promptEn: string;
  }>;
  locations: SceneBibleEntry[];
  shots: ExternalShotPromptResult[];
  fullText: string;
}

/**
 * Đóng gói trọn bộ Prompt chuẩn chỉnh cho AI tạo ảnh bên ngoài gồm 3 phần:
 * 1) Prompt nhân vật tách riêng 2 ảnh chuẩn: (A) Ảnh Chân dung 3 góc cận mặt & (B) Ảnh Cơ thể 3 góc toàn thân
 * 2) Từ điển Bối cảnh khóa đồng nhất (Scene Bible LOC_XX)
 * 3) Prompt từng cảnh (đã nhúng sẵn Visual DNA nhân vật + Bối cảnh + Góc máy + Zero-Text)
 */
export function buildFullExternalRenderPack(params: {
  topicTitle?: string;
  frames: CleanSceneFrame[];
  characters: ChannelCharacter[];
  castSheetFallback?: RawCastSheetEntry[];
  hasAuthoritativeCastSheet?: boolean;
  imageOutputUpdatedAt?: string | null;
  sceneBible?: SceneBibleEntry[];
  aspectRatio: SupportedAspectRatio;
  visualStyleGuide?: string;
  format?: ExternalImagePromptFormat;
  extraRequiredCharacterCodesByFrameId?: Record<string, string[]>;
}): ExternalRenderPackResult {
  const {
    topicTitle,
    frames,
    characters,
    castSheetFallback = [],
    hasAuthoritativeCastSheet = false,
    imageOutputUpdatedAt = null,
    sceneBible = [],
    aspectRatio,
    visualStyleGuide,
    format = 'standard',
    extraRequiredCharacterCodesByFrameId
  } = params;

  // Build unified cast list prioritizing user edits after 6a render, and Agent 6a's cast_sheet when a code conflicts with an older unrelated channel character
  const { pool: unifiedPool, authoritativeCastCodes } = buildEffectiveCharacterPoolForStoryboard({
    characters,
    castSheetFallback,
    hasAuthoritativeCastSheet,
    imageOutputUpdatedAt
  });

  const explicitFrameCodes = new Set<string>();
  for (const fr of frames) {
    for (const c of fr.charactersPresent || []) {
      const code = c.trim().toUpperCase();
      if (code) explicitFrameCodes.add(code);
    }
    for (const c of extraRequiredCharacterCodesByFrameId?.[fr.id] || []) {
      const code = c.trim().toUpperCase();
      if (code) explicitFrameCodes.add(code);
    }
  }

  const mergedCast: ChannelCharacter[] =
    hasAuthoritativeCastSheet && authoritativeCastCodes.size > 0
      ? unifiedPool.filter(
          (ch) =>
            authoritativeCastCodes.has(ch.code.trim().toUpperCase()) ||
            explicitFrameCodes.has(ch.code.trim().toUpperCase())
        )
      : unifiedPool;

  const grouped = groupFramesBySceneWithAnchors(frames);
  const anchorByScene = new Map<number, CleanSceneFrame>();
  for (const s of grouped.scenes) {
    anchorByScene.set(s.sceneNumber, s.anchorFrame);
  }

  const charEntries = mergedCast.map((ch) => {
    const portraitPromptEn = buildCharacterPortraitPromptEn(ch, { format, visualStyleGuide });
    const bodyPromptEn = buildExternalCharacterPromptEn(ch, {
      format,
      visualStyleGuide,
      part: 'body'
    });
    return {
      id: ch.id,
      code: ch.code,
      name: ch.name,
      roleVi: ch.roleVi || 'Nhân vật kênh',
      portraitPromptEn,
      bodyPromptEn,
      promptEn: bodyPromptEn
    };
  });

  const effectiveSceneBible = resolveEffectiveSceneBible({
    sceneBible,
    frames,
    visualStyleGuide
  });

  const shotEntries = frames.map((frame) => {
    const anchorFrame =
      frame.kind === 'scene' && frame.sceneNumber !== null
        ? anchorByScene.get(frame.sceneNumber) || null
        : null;
    return buildExternalRenderPromptForFrame({
      frame,
      anchorFrame,
      characters: mergedCast,
      castSheetFallback,
      hasAuthoritativeCastSheet,
      imageOutputUpdatedAt,
      sceneBible: effectiveSceneBible,
      aspectRatio,
      visualStyleGuide,
      format,
      extraRequiredCharacterCodes: extraRequiredCharacterCodesByFrameId?.[frame.id]
    });
  });

  const formatLabel =
    format === 'midjourney'
      ? 'Midjourney (--ar / --style raw / --no)'
      : 'Chuẩn đa nền tảng (Gemini Web / Google Whisk / ImageFX / ChatGPT / Flux)';

  const blocks: string[] = [
    `====================================================================`,
    `GÓI PROMPT RENDER ẢNH ĐỒNG NHẤT NHÂN VẬT & BỐI CẢNH${topicTitle ? ` — ${topicTitle}` : ''}`,
    `Định dạng: ${formatLabel} | Tỉ lệ khung hình: ${aspectRatio}`,
    `Hướng dẫn nhanh: Render Phần 1 gồm 2 ảnh tách biệt cho từng nhân vật (1. Ảnh Chân dung 3 góc cận mặt để khóa khuôn mặt + 2. Ảnh Cơ thể 3 góc toàn thân để khóa vóc dáng & trang phục), đính kèm làm ảnh tham chiếu (Whisk Subject / Midjourney --cref / Gemini Web), sau đó dán lần lượt từng Prompt ở Phần 3.`,
    `====================================================================`
  ];

  if (charEntries.length > 0) {
    blocks.push(
      `\n### PHẦN 1: PROMPT 2 ẢNH CHUẨN NHÂN VẬT — CHÂN DUNG & CƠ THỂ (${charEntries.length} NHÂN VẬT)\n`
    );
    charEntries.forEach((ch, idx) => {
      blocks.push(
        `[NV ${idx + 1} · Phần A: ẢNH CHÂN DUNG (3 góc cận mặt) · ${ch.code} — ${ch.name} (${ch.roleVi})]\n${ch.portraitPromptEn}\n\n[NV ${idx + 1} · Phần B: ẢNH CƠ THỂ / TOÀN THÂN (3 góc toàn thân) · ${ch.code} — ${ch.name}]\n${ch.bodyPromptEn}`
      );
    });
  }

  if (effectiveSceneBible.length > 0) {
    blocks.push(`\n### PHẦN 2: BỐI CẢNH KHÓA ĐỒNG NHẤT (${effectiveSceneBible.length} ĐỊA ĐIỂM)\n`);
    effectiveSceneBible.forEach((loc) => {
      const parts = [loc.settingDnaEn];
      if (loc.lightingTimeEn) parts.push(`Lighting: ${loc.lightingTimeEn}`);
      if (loc.keyPropsEn) parts.push(`Props: ${loc.keyPropsEn}`);
      if (loc.colorPaletteEn) parts.push(`Palette: ${loc.colorPaletteEn}`);
      blocks.push(`- ${loc.id} (${loc.nameVi}): ${parts.filter(Boolean).join(' | ')}`);
    });
  }

  if (shotEntries.length > 0) {
    blocks.push(`\n### PHẦN 3: PROMPT TỪNG KHUNG HÌNH (${shotEntries.length} KHUNG HÌNH — ĐÃ NHÚNG NHÂN VẬT & BỐI CẢNH)\n`);
    shotEntries.forEach((shot, idx) => {
      const charTag =
        shot.matchedCharacterCodes.length > 0
          ? ` | Nhân vật: ${shot.matchedCharacterCodes.join(', ')}`
          : '';
      const locTag = shot.matchedLocation ? ` | Bối cảnh: ${shot.matchedLocation.id}` : '';
      blocks.push(
        `[${idx + 1}. ${shot.label} (${shot.shotCode}) | ${aspectRatio}${charTag}${locTag}]\n${shot.promptEn}`
      );
    });
  }

  return {
    format,
    aspectRatio,
    characters: charEntries,
    locations: effectiveSceneBible,
    shots: shotEntries,
    fullText: blocks.join('\n\n---\n\n')
  };
}

