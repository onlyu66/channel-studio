import {
  buildWavHeader,
  concatenateGeminiWavBuffers,
  evaluateModeGateServer,
  getChannelBudgetSummaryServer,
  getMediaJobServer,
  listChannelMediaJobsServer,
  measureWavDurationFromBytes,
  releaseBudgetTransactional,
  reserveBudgetTransactional,
  saveChannelBudgetConfigServer,
  saveMediaJobServer,
  settleBudgetTransactional
} from "./chunk-AX4NS44V.js";
import {
  formatGeminiQuotaErrorMessage,
  isQuota429Error,
  parseGeminiQuotaErrorDetails
} from "./chunk-5TKRDPT4.js";
import {
  loadGenAiSdk,
  loadMsEdgeTts
} from "./chunk-VXDIUP6B.js";
import {
  CAMERA_ANGLE_PRESETS,
  MODEL_TTS_LITE,
  MODEL_TTS_PRO,
  MODEL_VIDEO_OMNI,
  PRODUCTION_MODES_CONFIG,
  chunkTextForTts,
  ensureNoTextPromptSuffix,
  estimateMediaCallCostUsd,
  getConfiguredImageModel,
  getConfiguredMusicModel,
  getConfiguredTtsModel,
  getPixelDimensions,
  hasExplicitTtsModelConfig,
  normalizeCameraAngleId,
  normalizeVisionAuditResponse,
  resolveConcreteCharacterVisualSpec,
  resolveConcreteLocationSpec,
  sanitizeScriptForTts,
  transliterateCharacterNamesToAscii,
  validateContinuityAuditPayload
} from "./chunk-ESWSTVLW.js";

// src/utils/imagePromptQuality.ts
var VIETNAMESE_CHAR_REGEX = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;
var VIETNAMESE_WORD_REGEX = /[a-zA-Z]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][a-zA-ZàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]*/g;
var POSITIVE_TEXT_TRIGGER_REGEX = /\b(clean background space for text overlay|space for text overlay|room for text overlay|leave space for (?:text|title|headline|caption)|text overlay area|caption space|subtitle area|headline space)\b/gi;
var ZERO_TEXT_CLAUSE_PATTERNS = [
  /Strictly clean photographic frame only:[^\n.]*\.?/gi,
  /Strictly clean (?:portrait |visual )?reference sheet only:[^\n.]*\.?/gi,
  /Zero text,\s*no words,\s*no letters(?:,?\s*no captions)?(?:,?\s*no titles)?(?:,?\s*no UI text overlays)?(?:,?\s*no watermarks)?(?:,?\s*no typography)?(?:\s*anywhere in the (?:image|frame))?\.?/gi,
  /(?:,?\s*)?no text,?\s*no letters(?:,?\s*no watermark(?:s)?)?(?:,?\s*no typography)?\.?/gi,
  /(?:,?\s*)?no text,?\s*no words,?\s*no letters(?:,?\s*no captions)?(?:,?\s*no titles)?(?:,?\s*no watermark(?:s)?)?(?:,?\s*no typography)?\.?/gi,
  /STRICT ZERO-TEXT(?:\s*&\s*QUALITY)? RULE:\s*/gi
];
function hasVietnameseText(text) {
  return VIETNAMESE_CHAR_REGEX.test(String(text || ""));
}
function splitMidjourneyPrompt(prompt) {
  const raw = String(prompt || "").trim();
  const flagIdx = raw.search(/\s--(?:ar|style|no|v|s|cref|sref)\b/i);
  if (flagIdx === -1) {
    return { positiveBody: raw, flagsSuffix: "", noClause: "" };
  }
  const positiveBody = raw.slice(0, flagIdx).trim();
  const flagsSuffix = raw.slice(flagIdx).trim();
  const noMatch = flagsSuffix.match(/--no\s+([^-\n]+(?:(?!--\w)[^-\n]*)*)/i);
  return {
    positiveBody,
    flagsSuffix,
    noClause: noMatch ? noMatch[1].trim() : ""
  };
}
function cleanReferenceLabelEn(rawLabel) {
  const cleaned = String(rawLabel || "").replace(/\([^)]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][^)]*\)/g, "").replace(/\s*[-–—·]\s*[^,;.\n]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][^,;.\n]*/g, "").replace(VIETNAMESE_WORD_REGEX, "").replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").replace(/\s+([,.;:)])/g, "$1").trim();
  return cleaned || "Reference Sheet";
}
function stripVietnameseFromEnglishPrompt(rawPrompt, knownCharacters) {
  const input = transliterateCharacterNamesToAscii(String(rawPrompt || ""), knownCharacters);
  if (!input.trim()) return "";
  let cleaned = input.replace(
    /\s*\([^)]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][^)]*\)/g,
    ""
  );
  cleaned = cleaned.replace(
    /(\b(?:LOC|CHAR)_\d+\b)\s*[-–—]\s*[^:()\n.,;]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][^:()\n.,;]*/g,
    "$1"
  );
  const lines = cleaned.split("\n");
  const keptLines = [];
  for (const line of lines) {
    if (!hasVietnameseText(line)) {
      keptLines.push(line);
      continue;
    }
    const colonIdx = line.indexOf(":");
    const hasHeading = colonIdx > 0 && colonIdx <= 48 && !hasVietnameseText(line.slice(0, colonIdx));
    const heading = hasHeading ? line.slice(0, colonIdx + 1) : "";
    const body = hasHeading ? line.slice(colonIdx + 1) : line;
    const subClauses = body.split(/(?<=[.!?;])\s+/);
    const keptSubClauses = subClauses.map((clause) => {
      const trimmedClause = clause.trim();
      if (!trimmedClause) return "";
      if (!hasVietnameseText(trimmedClause)) return trimmedClause;
      const words = trimmedClause.split(/\s+/).filter(Boolean);
      const vnWords = trimmedClause.match(VIETNAMESE_WORD_REGEX) || [];
      if (words.length === 0 || vnWords.length / words.length >= 0.2) {
        return "";
      }
      return trimmedClause.replace(VIETNAMESE_WORD_REGEX, "").replace(/\s{2,}/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
    }).filter(Boolean);
    if (keptSubClauses.length > 0) {
      keptLines.push(heading ? `${heading} ${keptSubClauses.join(" ")}` : keptSubClauses.join(" "));
    }
  }
  return keptLines.join("\n").replace(VIETNAMESE_WORD_REGEX, "").replace(/\(\s*\)/g, "").replace(/\s+([,.;:])/g, "$1").replace(/([,.;:])\s*([,.;:])+/g, "$1").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
function stripRedundantNoTextClauses(rawPrompt) {
  let text = String(rawPrompt || "");
  text = text.replace(POSITIVE_TEXT_TRIGGER_REGEX, " ");
  for (const pattern of ZERO_TEXT_CLAUSE_PATTERNS) {
    text = text.replace(pattern, " ");
  }
  text = text.replace(
    /(?:[,;.\s]*)\b(?:zero|no)\s+(?:on-screen\s+|burned-in\s+)?(?:text|words|letters|captions|titles|subtitles|ui\s+text\s+overlays?|text\s+overlays?|ui\s+overlays?|watermarks?|typography|labels?|logos?)\b(?:(?:\s*,\s*|\s+and\s+|\s+)\b(?:zero|no)\s+(?:on-screen\s+|burned-in\s+)?(?:text|words|letters|captions|titles|subtitles|ui\s+text\s+overlays?|text\s+overlays?|ui\s+overlays?|watermarks?|typography|labels?|logos?)\b)+(?:\s+anywhere(?:\s+in\s+the\s+image)?)?\.?/gi,
    " "
  );
  text = text.replace(
    /(?:[,;\s]*)\b(?:no\s+subtitles|no\s+captions|no\s+watermarks?|no\s+ui\s+text\s+overlays?|no\s+text\s+overlays?)\b\.?/gi,
    " "
  );
  return text.replace(/\s+([,.;:])/g, "$1").replace(/(?:,\s*){2,}/g, ", ").replace(/\.{2,}/g, ".").replace(/^\s*[,.;:\s]+/, "").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
function trimAtWordBoundary(text, maxChars) {
  const clean = String(text || "").trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars);
  const lastBreak = Math.max(sliced.lastIndexOf(","), sliced.lastIndexOf(" "));
  return (lastBreak > Math.floor(maxChars * 0.5) ? sliced.slice(0, lastBreak) : sliced).replace(/[,;:\s]+$/, "").trim();
}
function compactPromptForAiHorde(rawPrompt, maxChars = 560, context) {
  const { positiveBody } = splitMidjourneyPrompt(rawPrompt);
  const cleaned = stripRedundantNoTextClauses(stripVietnameseFromEnglishPrompt(positiveBody)).replace(/^STRICT MULTI-ANGLE CONTINUITY INSTRUCTIONS:[\s\S]*?(?=TARGET SHOT|SCENE & ACTION|$)/i, "").replace(/^CONTINUITY REFERENCES:[\s\S]*?(?=TARGET SHOT|SCENE & ACTION|$)/i, "").replace(/Reference Image \d+[^\n]*/gi, "").replace(
    /\b(?:SCENE & ACTION|TARGET SHOT|CHARACTERS IN FRAME|LOCKED ENVIRONMENT|CAMERA & BLOCKING|CAMERA FRAMING|SPATIAL BLOCKING|LIGHTING & TIME|VISUAL STYLE & LIGHTING|STRICT ZERO-TEXT & QUALITY RULE|Locked Character Visual DNA|CHARACTER DNA REINFORCEMENT|CHARACTER DNA|Subject & Lighting Consistency|Visual Style Guide|Visual Style|Framing|Setting|Lighting|Blocking)\b[^:\n]*:\s*/gi,
    ""
  ).replace(/\n+/g, ". ").replace(/\s*\.\s*\./g, ".").replace(/\s{2,}/g, " ").trim();
  const sentences = cleaned.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length >= 6);
  const cameraSeg = context?.cameraAngle ? trimAtWordBoundary(
    CAMERA_ANGLE_PRESETS[normalizeCameraAngleId(context.cameraAngle)].promptHintEn.split(",")[0].trim(),
    58
  ) : "";
  const chars = (context?.characters || []).slice(0, 2);
  let charSeg = "";
  if (chars.length > 0) {
    const perCharDnaMax = chars.length >= 2 ? 56 : 92;
    const perCharOutfitMax = chars.length >= 2 ? 44 : 68;
    const charBits = chars.map((ch) => {
      const spec = resolveConcreteCharacterVisualSpec(ch);
      const shortDna = trimAtWordBoundary(spec.visualDnaEn.split(/[.;]/)[0].trim(), perCharDnaMax);
      const shortOutfit = spec.defaultOutfitEn ? ` wearing ${trimAtWordBoundary(spec.defaultOutfitEn.split(/[.;]/)[0].trim(), perCharOutfitMax)}` : "";
      return `${ch.code}: ${shortDna}${shortOutfit}`;
    });
    charSeg = charBits.join("; ");
  }
  let locationSeg = "";
  if (context?.matchedLocation) {
    const concreteLoc = resolveConcreteLocationSpec(
      context.matchedLocation,
      context.visualStyleGuide
    );
    const locSetting = trimAtWordBoundary(
      concreteLoc.settingDnaEn.split(/[.;]/)[0].trim(),
      chars.length >= 2 ? 78 : 105
    );
    const locLight = trimAtWordBoundary(
      concreteLoc.lightingTimeEn.split(/[.;]/)[0].trim(),
      chars.length >= 2 ? 54 : 72
    );
    locationSeg = [locSetting, locLight].filter(Boolean).join(", ");
  }
  const reservedForEssentials = (cameraSeg ? cameraSeg.length + 2 : 0) + (charSeg ? charSeg.length + 2 : 0) + (locationSeg ? locationSeg.length + 2 : 0) + 2;
  const actionBudget = Math.max(72, maxChars - reservedForEssentials);
  const rawAction = sentences[0] || cleaned;
  const actionSeg = rawAction ? trimAtWordBoundary(rawAction, actionBudget) : "";
  const coreSegments = [cameraSeg, actionSeg, charSeg, locationSeg].filter(Boolean);
  const extraSegments = sentences.slice(1);
  const keptNorms = [];
  const kept = [];
  let currentLen = 0;
  const tryPush = (seg, allowTrimIfEssential) => {
    const cleanSeg = seg.replace(/[.;,\s]+$/, "").trim();
    if (!cleanSeg) return;
    const norm = cleanSeg.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    if (!norm) return;
    const isDuplicate = keptNorms.some(
      (prev) => prev === norm || norm.length >= 28 && prev.includes(norm) || prev.length >= 28 && norm.includes(prev)
    );
    if (isDuplicate) return;
    const sepLen = kept.length === 0 ? 0 : 2;
    const maxAllowed = maxChars - 1;
    if (currentLen + sepLen + cleanSeg.length <= maxAllowed) {
      keptNorms.push(norm);
      kept.push(cleanSeg);
      currentLen += sepLen + cleanSeg.length;
    } else if (allowTrimIfEssential) {
      const remaining = maxAllowed - currentLen - sepLen;
      if (remaining >= 32) {
        const fitted = trimAtWordBoundary(cleanSeg, remaining);
        if (fitted) {
          keptNorms.push(norm);
          kept.push(fitted);
          currentLen += sepLen + fitted.length;
        }
      }
    }
  };
  for (const seg of coreSegments) {
    tryPush(seg, true);
  }
  for (const seg of extraSegments) {
    tryPush(seg, false);
  }
  const joined = kept.join(". ").replace(/\.\s*\./g, ".").trim();
  if (!joined) {
    return `${trimAtWordBoundary(cleaned, maxChars - 1)}.`;
  }
  return joined.endsWith(".") ? joined : `${joined}.`;
}

// src/utils/phonicStudioEngine.ts
var VALID_PHONIC_VOICES = [
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
  "Zephyr"
];
var MAX_SCRIPT_CHARS = 5e3;
var MAX_STYLE_CHARS = 600;
var MAX_DUAL_TURNS = 24;
function stripVocalCues(text) {
  return text.replace(/<[a-z]+>/gi, " ").replace(/\|[a-z]+\|/gi, " ").replace(/\s+/g, " ").trim();
}
function splitSentences(text) {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  return cleaned.split(/(?<=[.!?…])\s+/).map((s) => s.trim()).filter(Boolean);
}
function analyzeScript(text, targetDurationSec) {
  const cleaned = stripVocalCues(text);
  const words = cleaned ? cleaned.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const characterCount = text.trim().length;
  const sentenceCount = splitSentences(cleaned).length;
  const estimatedDurationSec = wordCount > 0 ? Math.max(1, Math.round(wordCount / 3.33)) : 0;
  const safeTarget = Math.max(1, Math.round(targetDurationSec || 30));
  const targetWpm = wordCount > 0 ? Math.round(wordCount / safeTarget * 60) : 0;
  let pacingStatus = "on-target";
  let pacingLabel = "Kh\u1EDBp nh\u1ECBp";
  if (wordCount === 0) {
    pacingStatus = "slightly-slow";
    pacingLabel = "Ch\u01B0a c\xF3 l\u1EDDi tho\u1EA1i";
  } else if (targetWpm > 245) {
    pacingStatus = "too-dense";
    pacingLabel = "Qu\xE1 d\xE0y ch\u1EEF";
  } else if (targetWpm > 215) {
    pacingStatus = "slightly-fast";
    pacingLabel = "H\u01A1i nhanh";
  } else if (targetWpm < 140) {
    pacingStatus = "slightly-slow";
    pacingLabel = "Nh\u1ECBp th\u01B0 th\u1EA3";
  }
  return {
    wordCount,
    characterCount,
    sentenceCount,
    estimatedDurationSec,
    targetDurationSec: safeTarget,
    targetWpm,
    pacingStatus,
    pacingLabel
  };
}
function isValidVoice(value) {
  return typeof value === "string" && VALID_PHONIC_VOICES.includes(value);
}
function normalizeVoicePreset(raw, fallback = "Puck") {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const match = VALID_PHONIC_VOICES.find((v) => v.toLowerCase() === trimmed.toLowerCase());
    if (match) return match;
  }
  return fallback;
}
function validateTtsRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "D\u1EEF li\u1EC7u y\xEAu c\u1EA7u ph\u1EA3i l\xE0 \u0111\u1ED1i t\u01B0\u1EE3ng JSON." };
  }
  const raw = body;
  if (raw.mode === "single" || "clean_text_vi" in raw && !("mode" in raw) || "textVi" in raw && !("mode" in raw)) {
    const voiceRaw = raw.mode === "single" ? raw.voicePreset : raw.voice_preset ?? raw.voicePreset ?? "Kore";
    const textRaw = raw.mode === "single" ? raw.text : raw.clean_text_vi ?? raw.textVi;
    const styleRaw = raw.mode === "single" ? raw.speakingStylePrompt : raw.speaking_style_prompt ?? raw.speakingStylePrompt;
    const normalizedVoice = normalizeVoicePreset(voiceRaw, "Kore");
    if (raw.mode === "single" && !isValidVoice(voiceRaw)) {
      return {
        ok: false,
        error: `voicePreset ph\u1EA3i thu\u1ED9c danh s\xE1ch: ${VALID_PHONIC_VOICES.join(", ")}.`
      };
    }
    if (typeof textRaw !== "string" || textRaw.trim().length === 0) {
      return { ok: false, error: "N\u1ED9i dung l\u1EDDi tho\u1EA1i (clean_text_vi) kh\xF4ng \u0111\u01B0\u1EE3c \u0111\u1EC3 tr\u1ED1ng." };
    }
    if (textRaw.length > MAX_SCRIPT_CHARS) {
      return {
        ok: false,
        error: `L\u1EDDi tho\u1EA1i v\u01B0\u1EE3t qu\xE1 gi\u1EDBi h\u1EA1n ${MAX_SCRIPT_CHARS} k\xFD t\u1EF1.`
      };
    }
    const style = typeof styleRaw === "string" ? styleRaw.trim() : "";
    if (style.length > MAX_STYLE_CHARS) {
      return {
        ok: false,
        error: `M\xF4 t\u1EA3 phong c\xE1ch \u0111\u1ECDc v\u01B0\u1EE3t qu\xE1 gi\u1EDBi h\u1EA1n ${MAX_STYLE_CHARS} k\xFD t\u1EF1.`
      };
    }
    const rawDuration = raw.mode === "single" ? raw.estimatedDurationSec : raw.estimated_duration_sec;
    const estimatedDurationSec = typeof rawDuration === "number" && Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration) : void 0;
    const rawRateDelta = raw.rateDelta;
    const rateDelta = typeof rawRateDelta === "number" && Number.isFinite(rawRateDelta) ? Math.max(-35, Math.min(50, Math.round(rawRateDelta))) : void 0;
    const rawPitchHz = raw.pitchHz;
    const pitchHz = typeof rawPitchHz === "number" && Number.isFinite(rawPitchHz) ? Math.max(-20, Math.min(20, Math.round(rawPitchHz))) : void 0;
    const rawVoiceSeed = raw.voiceSeed;
    const voiceSeed = typeof rawVoiceSeed === "number" && Number.isFinite(rawVoiceSeed) && rawVoiceSeed >= 1 ? Math.max(1, Math.min(2147483646, Math.floor(rawVoiceSeed))) : void 0;
    const speakerLabel = typeof raw.speakerLabel === "string" && raw.speakerLabel.trim().length > 0 ? raw.speakerLabel.trim().slice(0, 80) : void 0;
    const strictVoiceConsistency = typeof raw.strictVoiceConsistency === "boolean" ? raw.strictVoiceConsistency : void 0;
    return {
      ok: true,
      data: {
        mode: "single",
        voicePreset: normalizedVoice,
        speakingStylePrompt: style,
        text: textRaw.trim(),
        ...estimatedDurationSec ? { estimatedDurationSec } : {},
        ...typeof rateDelta === "number" ? { rateDelta } : {},
        ...typeof pitchHz === "number" ? { pitchHz } : {},
        ...typeof voiceSeed === "number" ? { voiceSeed } : {},
        ...speakerLabel ? { speakerLabel } : {},
        ...typeof strictVoiceConsistency === "boolean" ? { strictVoiceConsistency } : {}
      }
    };
  }
  if (raw.mode === "dual") {
    const speakerA = raw.speakerA;
    const speakerB = raw.speakerB;
    if (!speakerA || !speakerB) {
      return { ok: false, error: "Ch\u1EBF \u0111\u1ED9 \u0111\u1ED1i tho\u1EA1i 2 ng\u01B0\u1EDDi c\u1EA7n c\u1EA5u h\xECnh c\u1EA3 speakerA v\xE0 speakerB." };
    }
    const nameA = typeof speakerA.name === "string" ? speakerA.name.trim() : "";
    const nameB = typeof speakerB.name === "string" ? speakerB.name.trim() : "";
    if (!nameA || !nameB) {
      return { ok: false, error: "T\xEAn 2 ng\u01B0\u1EDDi n\xF3i kh\xF4ng \u0111\u01B0\u1EE3c \u0111\u1EC3 tr\u1ED1ng." };
    }
    if (nameA.toLowerCase() === nameB.toLowerCase()) {
      return { ok: false, error: "T\xEAn Ng\u01B0\u1EDDi n\xF3i A v\xE0 Ng\u01B0\u1EDDi n\xF3i B ph\u1EA3i kh\xE1c nhau." };
    }
    if (!isValidVoice(speakerA.voicePreset) || !isValidVoice(speakerB.voicePreset)) {
      return {
        ok: false,
        error: `Gi\u1ECDng n\xF3i ph\u1EA3i thu\u1ED9c danh s\xE1ch: ${VALID_PHONIC_VOICES.join(", ")}.`
      };
    }
    if (!Array.isArray(raw.turns) || raw.turns.length === 0) {
      return { ok: false, error: "Ch\u1EBF \u0111\u1ED9 \u0111\u1ED1i tho\u1EA1i c\u1EA7n \xEDt nh\u1EA5t 1 l\u01B0\u1EE3t tho\u1EA1i." };
    }
    if (raw.turns.length > MAX_DUAL_TURNS) {
      return { ok: false, error: `S\u1ED1 l\u01B0\u1EE3t tho\u1EA1i kh\xF4ng v\u01B0\u1EE3t qu\xE1 ${MAX_DUAL_TURNS}.` };
    }
    const cleanedTurns = [];
    let totalChars = 0;
    for (const turn of raw.turns) {
      if (!turn || typeof turn !== "object") {
        return { ok: false, error: "M\u1ED7i l\u01B0\u1EE3t tho\u1EA1i ph\u1EA3i l\xE0 m\u1ED9t \u0111\u1ED1i t\u01B0\u1EE3ng h\u1EE3p l\u1EC7." };
      }
      const t = turn;
      if (t.speakerKey !== "A" && t.speakerKey !== "B") {
        return { ok: false, error: 'M\u1ED7i l\u01B0\u1EE3t tho\u1EA1i c\u1EA7n ch\u1EC9 r\xF5 speakerKey l\xE0 "A" ho\u1EB7c "B".' };
      }
      if (typeof t.text !== "string" || t.text.trim().length === 0) {
        return { ok: false, error: "L\u01B0\u1EE3t tho\u1EA1i kh\xF4ng \u0111\u01B0\u1EE3c \u0111\u1EC3 tr\u1ED1ng." };
      }
      const trimmedText = t.text.trim();
      totalChars += trimmedText.length;
      cleanedTurns.push({ speakerKey: t.speakerKey, text: trimmedText });
    }
    if (totalChars > MAX_SCRIPT_CHARS) {
      return {
        ok: false,
        error: `T\u1ED5ng \u0111\u1ED9 d\xE0i h\u1ED9i tho\u1EA1i v\u01B0\u1EE3t qu\xE1 ${MAX_SCRIPT_CHARS} k\xFD t\u1EF1.`
      };
    }
    const rawDualSeed = raw.voiceSeed;
    const voiceSeed = typeof rawDualSeed === "number" && Number.isFinite(rawDualSeed) && rawDualSeed >= 1 ? Math.max(1, Math.min(2147483646, Math.floor(rawDualSeed))) : void 0;
    const strictVoiceConsistency = typeof raw.strictVoiceConsistency === "boolean" ? raw.strictVoiceConsistency : void 0;
    return {
      ok: true,
      data: {
        mode: "dual",
        speakerA: {
          name: nameA,
          voicePreset: speakerA.voicePreset,
          style: typeof speakerA.style === "string" ? speakerA.style.trim() : ""
        },
        speakerB: {
          name: nameB,
          voicePreset: speakerB.voicePreset,
          style: typeof speakerB.style === "string" ? speakerB.style.trim() : ""
        },
        turns: cleanedTurns,
        ...typeof voiceSeed === "number" ? { voiceSeed } : {},
        ...typeof strictVoiceConsistency === "boolean" ? { strictVoiceConsistency } : {}
      }
    };
  }
  return { ok: false, error: 'mode ph\u1EA3i l\xE0 "single" ho\u1EB7c "dual".' };
}
function mapVoicePresetToEdgeVoice(preset) {
  switch (preset) {
    case "Puck":
      return {
        edgeVoice: "vi-VN-NamMinhNeural",
        shortLabel: "vi-VN-NamMinhNeural (Puck)",
        gender: "Male",
        baseRateDelta: 4
      };
    case "Charon":
      return {
        edgeVoice: "vi-VN-NamMinhNeural",
        shortLabel: "vi-VN-NamMinhNeural (Charon)",
        gender: "Male",
        baseRateDelta: -4
      };
    case "Fenrir":
      return {
        edgeVoice: "vi-VN-NamMinhNeural",
        shortLabel: "vi-VN-NamMinhNeural (Fenrir)",
        gender: "Male",
        baseRateDelta: 6
      };
    case "Kore":
      return {
        edgeVoice: "vi-VN-HoaiMyNeural",
        shortLabel: "vi-VN-HoaiMyNeural (Kore)",
        gender: "Female",
        baseRateDelta: -1
      };
    case "Zephyr":
      return {
        edgeVoice: "vi-VN-HoaiMyNeural",
        shortLabel: "vi-VN-HoaiMyNeural (Zephyr)",
        gender: "Female",
        baseRateDelta: 5
      };
  }
}
function formatEdgeRatePercent(rateDelta) {
  const clamped = Math.max(-35, Math.min(50, Math.round(rateDelta)));
  return clamped >= 0 ? `+${clamped}%` : `${clamped}%`;
}
function formatEdgePitchHz(pitchHz) {
  const clamped = Math.max(-20, Math.min(20, Math.round(pitchHz)));
  return clamped >= 0 ? `+${clamped}Hz` : `${clamped}Hz`;
}
function rateDeltaToPlaybackMultiplier(rateDelta) {
  const clamped = Math.max(-15, Math.min(24, rateDelta));
  return Math.round((1 + clamped / 100) * 100) / 100;
}
function escapeXmlForSsml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function splitTextForFreeTts(text, maxChars = 175) {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];
  const sentences = splitSentences(cleaned);
  const chunks = [];
  const pushLongClause = (clause) => {
    const words = clause.split(/\s+/).filter(Boolean);
    let line = "";
    for (const w of words) {
      if (line && line.length + 1 + w.length > maxChars) {
        chunks.push(line);
        line = w;
      } else {
        line = line ? `${line} ${w}` : w;
      }
    }
    if (line) chunks.push(line);
  };
  let current = "";
  for (const s of sentences) {
    if (s.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      const subClauses = s.split(/(?<=[,;:])\s+/);
      for (const sc of subClauses) {
        if (sc.length > maxChars) {
          pushLongClause(sc);
        } else if (current && current.length + 1 + sc.length > maxChars) {
          chunks.push(current);
          current = sc;
        } else {
          current = current ? `${current} ${sc}` : sc;
        }
      }
      continue;
    }
    if (current && current.length + 1 + s.length > maxChars) {
      chunks.push(current);
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
function analyzeStylePromptRates(stylePrompt) {
  const lower = stylePrompt.toLowerCase();
  const wantsUrgentOpening = lower.includes("h\u1ED1i h\u1EA3") || lower.includes("g\u1EA5p") || lower.includes("\u0111o\u1EA1n \u0111\u1EA7u") || lower.includes("urgent") || lower.includes("hook");
  const wantsConfidentBody = lower.includes("t\u1EF1 tin") || lower.includes("chuy\xEAn nghi\u1EC7p") || lower.includes("h\u01B0\u1EDBng d\u1EABn") || lower.includes("r\xF5") || lower.includes("confident");
  const wantsEnergetic = lower.includes("n\u0103ng \u0111\u1ED9ng") || lower.includes("tr\u1EBB trung") || lower.includes("nhanh") || lower.includes("energetic") || lower.includes("upbeat") || lower.includes("punchy");
  const wantsCalmSlow = lower.includes("ch\u1EADm") || lower.includes("\u0111i\u1EC1m t\u0129nh") || lower.includes("\u1EA5m \xE1p") || lower.includes("nh\u1EB9 nh\xE0ng") || lower.includes("calm") || lower.includes("slow");
  if (wantsUrgentOpening && wantsConfidentBody) {
    return { hasDynamicSplit: true, openingDelta: 12, bodyDelta: 2 };
  }
  if (wantsUrgentOpening || wantsEnergetic) {
    return { hasDynamicSplit: false, openingDelta: 8, bodyDelta: 8 };
  }
  if (wantsCalmSlow) {
    return { hasDynamicSplit: false, openingDelta: -6, bodyDelta: -6 };
  }
  return { hasDynamicSplit: false, openingDelta: 0, bodyDelta: 0 };
}
function planEdgeTtsSegments(req) {
  if (req.mode === "dual") {
    const mapA = mapVoicePresetToEdgeVoice(req.speakerA.voicePreset);
    const mapB = mapVoicePresetToEdgeVoice(req.speakerB.voicePreset);
    const segments = [];
    for (let i = 0; i < req.turns.length; i++) {
      const turn = req.turns[i];
      const speaker = turn.speakerKey === "A" ? req.speakerA : req.speakerB;
      const mapping2 = turn.speakerKey === "A" ? mapA : mapB;
      const styleRates2 = analyzeStylePromptRates(speaker.style);
      const cleaned = stripVocalCues(turn.text);
      if (!cleaned) continue;
      const delta = mapping2.baseRateDelta + styleRates2.openingDelta;
      const subChunks = splitTextForFreeTts(cleaned, 175);
      subChunks.forEach((chunkText, chunkIdx) => {
        const isLastTurnChunk = chunkIdx === subChunks.length - 1;
        segments.push({
          text: escapeXmlForSsml(chunkText),
          rawText: chunkText,
          edgeVoice: mapping2.edgeVoice,
          rate: formatEdgeRatePercent(delta),
          pitch: "+0Hz",
          playbackMultiplier: rateDeltaToPlaybackMultiplier(delta),
          pauseAfterMs: isLastTurnChunk ? i < req.turns.length - 1 ? 200 : 0 : 60,
          segmentRole: "turn"
        });
      });
    }
    return {
      voiceLabel: `${req.speakerA.name} (${mapA.edgeVoice}) & ${req.speakerB.name} (${mapB.edgeVoice})`,
      appliedRatesSummary: "\u0110\u1ED1i tho\u1EA1i ti\u1EBFng Vi\u1EC7t \u0111a gi\u1ECDng",
      segments
    };
  }
  const mapping = mapVoicePresetToEdgeVoice(req.voicePreset);
  const cleanedText = stripVocalCues(req.text);
  const styleRates = analyzeStylePromptRates(req.speakingStylePrompt);
  const explicitRateDelta = typeof req.rateDelta === "number" ? req.rateDelta : 0;
  const pitchStr = formatEdgePitchHz(typeof req.pitchHz === "number" ? req.pitchHz : 0);
  let durationNudge = 0;
  if (req.estimatedDurationSec && req.estimatedDurationSec > 0 && typeof req.rateDelta !== "number") {
    const metrics = analyzeScript(cleanedText, req.estimatedDurationSec);
    if (metrics.estimatedDurationSec > 0) {
      const ratio = metrics.estimatedDurationSec / req.estimatedDurationSec;
      if (ratio > 1.08) {
        durationNudge = Math.min(10, Math.round((ratio - 1) * 40));
      } else if (ratio < 0.92) {
        durationNudge = Math.max(-10, Math.round((ratio - 1) * 40));
      }
    }
  }
  const sentences = splitSentences(cleanedText);
  if (styleRates.hasDynamicSplit && sentences.length >= 3 && typeof req.rateDelta !== "number") {
    const splitIndex = Math.max(1, Math.min(2, Math.floor(sentences.length * 0.35)));
    const openingText = sentences.slice(0, splitIndex).join(" ");
    const bodyText = sentences.slice(splitIndex).join(" ");
    const openingDelta = mapping.baseRateDelta + styleRates.openingDelta + durationNudge;
    const bodyDelta = mapping.baseRateDelta + styleRates.bodyDelta + durationNudge;
    const openingRate = formatEdgeRatePercent(openingDelta);
    const bodyRate = formatEdgeRatePercent(bodyDelta);
    const segments = [];
    const openingChunks = splitTextForFreeTts(openingText, 175);
    const bodyChunks = splitTextForFreeTts(bodyText, 175);
    openingChunks.forEach((chunkText, idx) => {
      const isLast = idx === openingChunks.length - 1;
      segments.push({
        text: escapeXmlForSsml(chunkText),
        rawText: chunkText,
        edgeVoice: mapping.edgeVoice,
        rate: openingRate,
        pitch: pitchStr,
        playbackMultiplier: rateDeltaToPlaybackMultiplier(openingDelta),
        pauseAfterMs: isLast ? 140 : 50,
        segmentRole: "opening"
      });
    });
    bodyChunks.forEach((chunkText, idx) => {
      const isLast = idx === bodyChunks.length - 1;
      segments.push({
        text: escapeXmlForSsml(chunkText),
        rawText: chunkText,
        edgeVoice: mapping.edgeVoice,
        rate: bodyRate,
        pitch: pitchStr,
        playbackMultiplier: rateDeltaToPlaybackMultiplier(bodyDelta),
        pauseAfterMs: isLast ? 0 : 60,
        segmentRole: "body"
      });
    });
    return {
      voiceLabel: mapping.shortLabel,
      appliedRatesSummary: `M\u1EDF \u0111\u1EA7u ${openingRate} \u2192 N\u1ED9i dung ${bodyRate}${pitchStr !== "+0Hz" ? ` \xB7 Cao \u0111\u1ED9 ${pitchStr}` : ""}`,
      segments
    };
  }
  const singleDelta = typeof req.rateDelta === "number" ? explicitRateDelta : mapping.baseRateDelta + styleRates.bodyDelta + durationNudge;
  const singleRate = formatEdgeRatePercent(singleDelta);
  const chunks = splitTextForFreeTts(cleanedText, 175);
  return {
    voiceLabel: mapping.shortLabel,
    appliedRatesSummary: `T\u1ED1c \u0111\u1ED9 ${singleRate}${pitchStr !== "+0Hz" ? ` \xB7 Cao \u0111\u1ED9 ${pitchStr}` : ""}`,
    segments: chunks.map((chunkText, idx) => ({
      text: escapeXmlForSsml(chunkText),
      rawText: chunkText,
      edgeVoice: mapping.edgeVoice,
      rate: singleRate,
      pitch: pitchStr,
      playbackMultiplier: rateDeltaToPlaybackMultiplier(singleDelta),
      pauseAfterMs: idx === chunks.length - 1 ? 0 : 60,
      segmentRole: "body"
    }))
  };
}

// src/utils/phonicDialogueStudio.ts
var VOICE_SEED_MIN = 1;
var VOICE_SEED_MAX = 2147483646;
function computeCharacterVoiceSeed(params) {
  if (typeof params.customSeed === "number" && Number.isFinite(params.customSeed) && params.customSeed >= VOICE_SEED_MIN) {
    return Math.min(VOICE_SEED_MAX, Math.floor(params.customSeed));
  }
  const key = [
    String(params.channelId || "default_channel").trim().toLowerCase(),
    String(params.speakerCode || "SPEAKER").trim().toUpperCase(),
    String(params.voicePreset || "Kore").trim()
  ].join("|");
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const positive31 = hash & 2147483647;
  return Math.max(VOICE_SEED_MIN, Math.min(VOICE_SEED_MAX, positive31 || 104729));
}
var CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 3988292384 ^ c >>> 1 : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

// src/utils/safeHttpJson.ts
var CHANNEL_STUDIO_API_HEADER = "x-channel-studio-api";
var TRANSIENT_HTTP_STATUSES = /* @__PURE__ */ new Set([408, 429, 502, 503, 504, 520, 521, 522, 523, 524]);
function looksLikeHtmlPayload(text, contentType) {
  if (contentType && /text\/html|application\/xhtml/i.test(contentType)) {
    return true;
  }
  const trimmed = text.trimStart().slice(0, 200).toLowerCase();
  return trimmed.startsWith("<!doctype html") || trimmed.startsWith("<html") || trimmed.startsWith("<head") || trimmed.startsWith("<body") || trimmed.startsWith("<!--");
}
function extractHtmlTitle(html) {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return "";
  return match[1].replace(/\s+/g, " ").trim().slice(0, 120);
}
function isAuthRedirectResponse(info) {
  const url = String(info.url || "");
  const title = String(info.htmlTitle || "");
  const snippet = String(info.bodySnippet || "");
  if (/accounts\.google\.com|\/_gcp_iap\/|ServiceLogin|oauth2\/auth|\/signin|\/login/i.test(url)) {
    return true;
  }
  if (/sign in|google accounts|đăng nhập|authentication required|access denied|authorize/i.test(title)) {
    return true;
  }
  if (info.redirected && /accounts\.google\.com|ServiceLogin|Sign in - Google Accounts/i.test(snippet)) {
    return true;
  }
  return false;
}
function parseJsonTextSafe(rawText, status, options) {
  const serviceLabel = options?.serviceLabel?.trim() || "M\xE1y ch\u1EE7 API";
  const trimmed = (rawText || "").trim();
  if (!trimmed) {
    if (status >= 200 && status < 300) {
      return { ok: true, data: {}, status };
    }
    return {
      ok: false,
      error: `${serviceLabel} tr\u1EA3 v\u1EC1 ph\u1EA3n h\u1ED3i r\u1ED7ng (HTTP ${status}). Vui l\xF2ng th\u1EED l\u1EA1i.`,
      isHtml: false,
      isTransient: TRANSIENT_HTTP_STATUSES.has(status),
      status,
      rawSnippet: ""
    };
  }
  try {
    const parsed = JSON.parse(trimmed);
    return { ok: true, data: parsed, status };
  } catch {
    const isHtml = looksLikeHtmlPayload(trimmed, options?.contentType);
    const isTransient = TRANSIENT_HTTP_STATUSES.has(status) || status === 200 && isHtml;
    const htmlTitle = isHtml ? extractHtmlTitle(trimmed) : "";
    const titleSuffix = htmlTitle ? ` \xB7 ${htmlTitle}` : "";
    const authRedirect = isHtml && isAuthRedirectResponse({
      redirected: options?.redirected,
      url: options?.responseUrl,
      htmlTitle,
      bodySnippet: trimmed.slice(0, 500)
    });
    let error;
    if (status === 401) {
      error = `Phi\xEAn \u0111\u0103ng nh\u1EADp ch\u01B0a h\u1EE3p l\u1EC7 ho\u1EB7c \u0111\xE3 h\u1EBFt h\u1EA1n (HTTP 401). H\xE3y t\u1EA3i l\u1EA1i trang (F5) ho\u1EB7c \u0111\u0103ng nh\u1EADp l\u1EA1i.`;
    } else if (status === 403) {
      error = `${serviceLabel} t\u1EEB ch\u1ED1i quy\u1EC1n truy c\u1EADp (HTTP 403${titleSuffix}). H\xE3y ki\u1EC3m tra quy\u1EC1n \u0111\u0103ng nh\u1EADp ho\u1EB7c th\u1EED l\u1EA1i sau.`;
    } else if (status === 404) {
      error = `Kh\xF4ng t\xECm th\u1EA5y \u0111i\u1EC3m cu\u1ED1i c\u1EE7a ${serviceLabel} (HTTP 404). H\xE3y t\u1EA3i l\u1EA1i trang (F5) \u0111\u1EC3 c\u1EADp nh\u1EADt phi\xEAn b\u1EA3n m\u1EDBi nh\u1EA5t.`;
    } else if (status === 413) {
      error = `D\u1EEF li\u1EC7u g\u1EEDi l\xEAn ${serviceLabel} qu\xE1 dung l\u01B0\u1EE3ng cho ph\xE9p (HTTP 413). H\xE3y r\xFAt g\u1ECDn v\u0103n b\u1EA3n ho\u1EB7c gi\u1EA3m k\xEDch th\u01B0\u1EDBc t\u1EC7p.`;
    } else if (status === 429) {
      error = `${serviceLabel} \u0111ang b\u1ECB gi\u1EDBi h\u1EA1n t\u1EA7n su\u1EA5t (HTTP 429). Vui l\xF2ng \u0111\u1EE3i v\xE0i gi\xE2y r\u1ED3i th\u1EED l\u1EA1i.`;
    } else if (status === 502 || status === 503 || status === 504 || status >= 520 && status <= 524) {
      error = `${serviceLabel} t\u1EA1m th\u1EDDi qu\xE1 t\u1EA3i ho\u1EB7c \u0111ang kh\u1EDFi \u0111\u1ED9ng l\u1EA1i (HTTP ${status}${titleSuffix}). Vui l\xF2ng th\u1EED l\u1EA1i sau v\xE0i gi\xE2y.`;
    } else if (authRedirect) {
      error = [
        `Phi\xEAn truy c\u1EADp \u1EE9ng d\u1EE5ng \u0111\xE3 h\u1EBFt h\u1EA1n ho\u1EB7c b\u1ECB proxy chuy\u1EC3n h\u01B0\u1EDBng sang trang \u0111\u0103ng nh\u1EADp (HTTP ${status}${titleSuffix}).`,
        `\u2022 C\xE1ch kh\u1EAFc ph\u1EE5c: H\xE3y t\u1EA3i l\u1EA1i trang (F5) \u0111\u1EC3 l\xE0m m\u1EDBi phi\xEAn truy c\u1EADp, sau \u0111\xF3 b\u1EA5m Th\u1EED l\u1EA1i.`
      ].join("\n");
    } else if (isHtml && status === 200) {
      error = [
        `${serviceLabel} nh\u1EADn \u0111\u01B0\u1EE3c trang HTML thay v\xEC JSON (HTTP 200${titleSuffix}) \u2014 y\xEAu c\u1EA7u ch\u01B0a ch\u1EA1m t\u1EDBi m\xE1y ch\u1EE7 API (th\u01B0\u1EDDng do m\xE1y ch\u1EE7 v\u1EEBa kh\u1EDFi \u0111\u1ED9ng l\u1EA1i ho\u1EB7c phi\xEAn preview \u0111ang t\u1EA3i l\u1EA1i).`,
        `\u2022 C\xE1ch kh\u1EAFc ph\u1EE5c: \u0110\u1EE3i 2\u20133 gi\xE2y r\u1ED3i b\u1EA5m Th\u1EED l\u1EA1i; n\u1EBFu v\u1EABn g\u1EB7p l\u1EA1i h\xE3y t\u1EA3i l\u1EA1i trang (F5).`
      ].join("\n");
    } else if (isHtml) {
      error = `${serviceLabel} tr\u1EA3 v\u1EC1 trang HTML thay v\xEC JSON (HTTP ${status}${titleSuffix}). C\xF3 th\u1EC3 m\xE1y ch\u1EE7 \u0111ang kh\u1EDFi \u0111\u1ED9ng l\u1EA1i ho\u1EB7c b\u1ECB t\u01B0\u1EDDng l\u1EEDa/proxy ch\u1EB7n t\u1EA1m th\u1EDDi \u2014 h\xE3y t\u1EA3i l\u1EA1i trang (F5) ho\u1EB7c th\u1EED l\u1EA1i sau v\xE0i gi\xE2y.`;
    } else {
      const ctLabel = options?.contentType ? ` \xB7 ${options.contentType.split(";")[0].trim()}` : "";
      error = `${serviceLabel} tr\u1EA3 v\u1EC1 d\u1EEF li\u1EC7u kh\xF4ng ph\u1EA3i JSON h\u1EE3p l\u1EC7 (HTTP ${status}${ctLabel}). Vui l\xF2ng t\u1EA3i l\u1EA1i trang (F5) ho\u1EB7c th\u1EED l\u1EA1i.`;
    }
    return {
      ok: false,
      error,
      isHtml,
      isTransient,
      status,
      rawSnippet: trimmed.slice(0, 160)
    };
  }
}
async function readResponseJsonSafe(res, serviceLabel) {
  const rawText = await res.text();
  return parseJsonTextSafe(rawText, res.status, {
    serviceLabel,
    contentType: res.headers?.get("content-type"),
    redirected: res.redirected,
    responseUrl: res.url,
    fromChannelStudioApi: res.headers?.get(CHANNEL_STUDIO_API_HEADER) === "1"
  });
}
function looksLikeHtmlBuffer(buf, contentType) {
  if (contentType && /text\/html|application\/xhtml/i.test(contentType)) {
    return true;
  }
  const head = new TextDecoder("utf-8", { fatal: false }).decode(buf.subarray(0, 200));
  return looksLikeHtmlPayload(head, contentType);
}

// src/server/mediaHandler.ts
var AI_HORDE_API = "https://aihorde.net/api/v2";
var FREE_HORDE_MODEL_ID = "ai-horde-community";
var VALID_IMAGE_SIZES = /* @__PURE__ */ new Set(["1K", "2K", "4K"]);
var VALID_ASPECT_RATIOS = /* @__PURE__ */ new Set(["1:1", "3:4", "4:3", "9:16", "16:9"]);
async function getGenAiClient(apiVersion) {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || "").trim();
  if (!apiKey) {
    const err = new Error("Ch\u01B0a c\u1EA5u h\xECnh GEMINI_API_KEY tr\xEAn m\xE1y ch\u1EE7.");
    err.code = "MISSING_API_KEY";
    throw err;
  }
  const { GoogleGenAI: GoogleGenAICtor } = await loadGenAiSdk();
  return new GoogleGenAICtor({
    apiKey,
    httpOptions: {
      ...apiVersion ? { apiVersion } : {},
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
function extractCleanGeminiRpcMessage(rawMessage) {
  try {
    const jsonStart = rawMessage.indexOf("{");
    if (jsonStart !== -1) {
      const parsed = JSON.parse(rawMessage.slice(jsonStart));
      if (parsed?.error?.message) {
        return parsed.error.message;
      }
    }
  } catch {
  }
  return rawMessage;
}
function shouldRetryGeminiTtsError(err) {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (isQuota429Error(err)) {
    const parsedQuota = parseGeminiQuotaErrorDetails(err);
    if (parsedQuota.isZeroLimit || parsedQuota.isDailyLimit) {
      return false;
    }
    return true;
  }
  return msg.includes("503") || msg.includes("500") || lower.includes("unavailable") || lower.includes("timeout");
}
async function generateTtsWithRetry(fn, maxRetries = 2) {
  let activeVersion = "v1alpha";
  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const ai = await getGenAiClient(activeVersion);
      return await fn(ai);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const lower = msg.toLowerCase();
      if (activeVersion === "v1alpha" && (lower.includes("404") || lower.includes("not_found") || lower.includes("unknown name"))) {
        activeVersion = "v1beta";
        continue;
      }
      if (!shouldRetryGeminiTtsError(err) || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 600 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}
function isUnsupportedConfigFieldError(err, fieldName) {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const isBadRequest = msg.includes("400") || msg.includes("invalid_argument") || msg.includes("unknown name") || msg.includes("not supported") || msg.includes("unsupported");
  if (!isBadRequest) return false;
  return msg.includes(fieldName) || msg.includes("generation_config") || msg.includes("generationconfig");
}
var unsupportedTtsDeterminismByModel = /* @__PURE__ */ new Map();
async function callGeminiTtsDeterministic(buildCall, seed, temperature = 0.1, modelName) {
  const cacheKey = (modelName || "").trim().toLowerCase();
  const cachedFlags = cacheKey ? unsupportedTtsDeterminismByModel.get(cacheKey) : void 0;
  const initialDet = {
    ...cachedFlags?.seedUnsupported ? {} : { seed },
    ...cachedFlags?.temperatureUnsupported ? {} : { temperature }
  };
  try {
    const response = await generateTtsWithRetry((ai) => buildCall(ai, initialDet));
    return {
      response,
      appliedSeed: typeof initialDet.seed === "number",
      appliedTemperature: typeof initialDet.temperature === "number"
    };
  } catch (err) {
    if (typeof initialDet.temperature === "number" && isUnsupportedConfigFieldError(err, "temperature")) {
      if (cacheKey) {
        unsupportedTtsDeterminismByModel.set(cacheKey, {
          ...cachedFlags,
          temperatureUnsupported: true
        });
      }
      const noTempDet = typeof initialDet.seed === "number" ? { seed: initialDet.seed } : {};
      try {
        const response = await generateTtsWithRetry((ai) => buildCall(ai, noTempDet));
        return {
          response,
          appliedSeed: typeof noTempDet.seed === "number",
          appliedTemperature: false
        };
      } catch (seedErr) {
        if (typeof noTempDet.seed === "number" && isUnsupportedConfigFieldError(seedErr, "seed")) {
          if (cacheKey) {
            unsupportedTtsDeterminismByModel.set(cacheKey, {
              temperatureUnsupported: true,
              seedUnsupported: true
            });
          }
          const response = await generateTtsWithRetry((ai) => buildCall(ai, {}));
          return { response, appliedSeed: false, appliedTemperature: false };
        }
        throw seedErr;
      }
    }
    if (typeof initialDet.seed === "number" && isUnsupportedConfigFieldError(err, "seed")) {
      if (cacheKey) {
        unsupportedTtsDeterminismByModel.set(cacheKey, {
          ...cachedFlags,
          seedUnsupported: true
        });
      }
      const response = await generateTtsWithRetry((ai) => buildCall(ai, {}));
      return { response, appliedSeed: false, appliedTemperature: false };
    }
    throw err;
  }
}
function chunkPhonicScriptPreservingCues(rawText, maxChars = 1600) {
  const cleaned = String(rawText || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];
  const sentences = cleaned.split(/(?<=[.!?;…])\s+/).map((s) => s.trim()).filter(Boolean);
  const chunks = [];
  let current = "";
  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxChars) {
      current = `${current} ${sentence}`;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
async function submitAiHordeImageJob(prompt, aspectRatio, imageSize) {
  const { width, height } = getPixelDimensions(aspectRatio, imageSize);
  const positive = compactPromptForAiHorde(prompt, 560);
  const fullPrompt = `${positive} ### text, words, letters, watermark, logo, signature, caption, typography, ui overlay, nsfw, nude`;
  let lastError = "Kh\xF4ng th\u1EC3 g\u1EEDi y\xEAu c\u1EA7u t\u1EA1o \u1EA3nh mi\u1EC5n ph\xED t\u1EDBi AI Horde.";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const upstream = await fetch(`${AI_HORDE_API}/generate/async`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: "0000000000",
          "Client-Agent": "ChannelStudio-CleanFrame:1.0:aistudio-build"
        },
        body: JSON.stringify({
          prompt: fullPrompt,
          params: {
            width,
            height,
            steps: 22,
            cfg_scale: 7,
            n: 1
          },
          nsfw: false,
          censor_nsfw: true,
          models: ["epiCRealism", "Deliberate", "DreamShaper", "Realistic Vision"],
          r2: true
        }),
        signal: AbortSignal.timeout(15e3)
      });
      const parsed = await readResponseJsonSafe(
        upstream,
        "AI Horde"
      );
      if (!parsed.ok) {
        lastError = parsed.error;
        if ((parsed.isTransient || parsed.isHtml) && attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          continue;
        }
        throw new Error(parsed.error);
      }
      if (!upstream.ok || !parsed.data.id) {
        const msg = parsed.data.message || `D\u1ECBch v\u1EE5 mi\u1EC5n ph\xED AI Horde tr\u1EA3 v\u1EC1 l\u1ED7i HTTP ${upstream.status}. H\xE3y th\u1EED l\u1EA1i ho\u1EB7c d\xF9ng n\xFAt Sao ch\xE9p Prompt.`;
        lastError = msg;
        if ((upstream.status === 429 || upstream.status >= 500) && attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          continue;
        }
        throw new Error(msg);
      }
      return { jobId: parsed.data.id };
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
      if (attempt < 2 && /timeout|abort|fetch failed|quá tải|HTML|429|502|503|504/i.test(lastError)) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      throw new Error(lastError);
    }
  }
  throw new Error(lastError);
}
function attachMediaAndBudgetRoutes(params) {
  const { router, requireAuth } = params;
  router.get("/media/budget/:channelId", requireAuth, async (req, res) => {
    try {
      const authReq = req;
      const uid = authReq.user?.uid || "";
      const channelId = String(req.params.channelId || "").trim();
      if (!channelId) {
        res.status(400).json({ error: "Thi\u1EBFu channelId." });
        return;
      }
      const summary = await getChannelBudgetSummaryServer(uid, channelId);
      const jobs = await listChannelMediaJobsServer(
        uid,
        channelId,
        typeof req.query.itemId === "string" ? req.query.itemId : void 0
      );
      res.status(200).json({
        ...summary,
        modesCatalog: PRODUCTION_MODES_CONFIG,
        jobs
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "L\u1ED7i \u0111\u1ECDc th\xF4ng tin ng\xE2n s\xE1ch k\xEAnh."
      });
    }
  });
  router.post("/media/budget/:channelId", requireAuth, async (req, res) => {
    try {
      const authReq = req;
      const uid = authReq.user?.uid || "";
      const channelId = String(req.params.channelId || "").trim();
      const body = req.body || {};
      const rawMode = String(body.productionMode || "").trim();
      const validMode = rawMode && PRODUCTION_MODES_CONFIG[rawMode] ? rawMode : void 0;
      const updatedConfig = await saveChannelBudgetConfigServer(uid, channelId, {
        ...validMode ? { productionMode: validMode } : {},
        ...body.allowHighRes !== void 0 ? { allowHighRes: Boolean(body.allowHighRes) } : {},
        ...body.allowPremiumTts !== void 0 ? { allowPremiumTts: Boolean(body.allowPremiumTts) } : {},
        ...typeof body.monthlyBudgetCapUsd === "number" ? { monthlyBudgetCapUsd: body.monthlyBudgetCapUsd } : {},
        ...typeof body.singleVideoCapUsd === "number" ? { singleVideoCapUsd: body.singleVideoCapUsd } : {},
        ...typeof body.dailyBudgetCapUsd === "number" ? { dailyBudgetCapUsd: body.dailyBudgetCapUsd } : {}
      });
      const summary = await getChannelBudgetSummaryServer(uid, channelId);
      res.status(200).json({
        ...summary,
        config: updatedConfig
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Kh\xF4ng th\u1EC3 l\u01B0u c\u1EA5u h\xECnh ch\u1EBF \u0111\u1ED9 s\u1EA3n xu\u1EA5t."
      });
    }
  });
  router.post("/media/image", requireAuth, async (req, res) => {
    const authReq = req;
    const uid = authReq.user?.uid || "";
    const body = req.body || {};
    const channelId = String(body.channelId || "").trim();
    const itemId = String(body.itemId || "channel_item").trim();
    const slotKey = String(body.slotKey || "cover_image").trim();
    const sceneNumber = typeof body.sceneNumber === "number" ? body.sceneNumber : null;
    const rawRatio = String(body.aspectRatio || "9:16").trim();
    const normalizedRatio = rawRatio === "4:5" ? "3:4" : VALID_ASPECT_RATIOS.has(rawRatio) ? rawRatio : "9:16";
    const rawSize = String(body.imageSize || "1K").trim().toUpperCase();
    const imageSize = VALID_IMAGE_SIZES.has(rawSize) ? rawSize : "1K";
    const provider = body.provider === "free-horde" ? "free-horde" : "gemini";
    const rawPrompt = String(body.promptEn || body.prompt || "").trim();
    if (!channelId || !rawPrompt) {
      res.status(400).json({ error: "Thi\u1EBFu channelId ho\u1EB7c promptEn." });
      return;
    }
    if (provider === "free-horde") {
      try {
        const cleanPrompt = ensureNoTextPromptSuffix(rawPrompt);
        const { jobId } = await submitAiHordeImageJob(cleanPrompt, normalizedRatio, imageSize);
        res.status(202).json({
          pending: true,
          jobId,
          slotKey,
          sceneNumber,
          provider: "free-horde",
          modelUsed: FREE_HORDE_MODEL_ID,
          imageSize,
          aspectRatio: normalizedRatio,
          estimatedCostUsd: 0
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : "Kh\xF4ng th\u1EC3 g\u1EEDi y\xEAu c\u1EA7u t\u1EA1o \u1EA3nh mi\u1EC5n ph\xED t\u1EDBi AI Horde."
        });
      }
      return;
    }
    const gate = await evaluateModeGateServer({
      ownerId: uid,
      channelId,
      itemId,
      mediaKind: "image",
      sceneNumber
    });
    if (!gate.allowed) {
      res.status(gate.httpStatus).json({
        error: gate.reasonVi,
        errorCode: gate.errorCode,
        productionMode: gate.productionMode
      });
      return;
    }
    const requestedModelRaw = typeof body.model === "string" ? body.model.trim().replace(/^models\//i, "") : "";
    if (requestedModelRaw && (requestedModelRaw.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(requestedModelRaw))) {
      res.status(400).json({ error: `T\xEAn model t\u1EA1o \u1EA3nh kh\xF4ng h\u1EE3p l\u1EC7: "${requestedModelRaw}".` });
      return;
    }
    const targetImageModel = requestedModelRaw || getConfiguredImageModel();
    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: "image",
      model: targetImageModel,
      imageTier: imageSize
    });
    const reservation = await reserveBudgetTransactional({
      ownerId: uid,
      channelId,
      itemId,
      mediaKind: "image",
      estimatedUsd
    });
    if (!reservation.allowed) {
      res.status(402).json({
        error: reservation.reasonVi,
        exceededScope: reservation.exceededScope,
        channelLedger: reservation.channelLedger
      });
      return;
    }
    const allowedMimeSet = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
    const rawRefs = Array.isArray(body.referenceImages) ? body.referenceImages : [];
    const validatedRefs = [];
    for (const item of rawRefs.slice(0, 4)) {
      if (!item || typeof item !== "object") continue;
      const obj = item;
      const mimeType = String(obj.mimeType || "image/jpeg").trim().toLowerCase();
      const base64Data = String(obj.base64Data || "").trim().replace(/^data:[^;]+;base64,/i, "");
      const roleRaw = String(obj.role || "character_sheet").trim();
      const role = roleRaw === "scene_anchor" || roleRaw === "location_plate" || roleRaw === "style_ref" || roleRaw === "prev_shot" ? roleRaw : "character_sheet";
      const label = String(obj.label || role).trim().slice(0, 160);
      if (!allowedMimeSet.has(mimeType)) {
        res.status(400).json({ error: `\u0110\u1ECBnh d\u1EA1ng \u1EA3nh tham chi\u1EBFu kh\xF4ng h\u1ED7 tr\u1EE3: ${mimeType}.` });
        return;
      }
      if (!base64Data || base64Data.length > 4e6) {
        res.status(400).json({ error: "\u1EA2nh tham chi\u1EBFu tr\u1ED1ng ho\u1EB7c v\u01B0\u1EE3t gi\u1EDBi h\u1EA1n dung l\u01B0\u1EE3ng (~3MB)." });
        return;
      }
      validatedRefs.push({ role, label, mimeType, base64Data });
    }
    try {
      const ai = await getGenAiClient();
      const cleanPrompt = ensureNoTextPromptSuffix(rawPrompt);
      const omitImageSize = /^gemini-2\.5-flash-image/i.test(targetImageModel);
      const multimodalContents = validatedRefs.length > 0 ? {
        parts: [
          ...validatedRefs.flatMap((ref, idx) => [
            {
              text: ref.role === "location_plate" ? `[Reference Image ${idx + 1} \u2014 EMPTY LOCATION ESTABLISHING PLATE (${cleanReferenceLabelEn(ref.label)})]: Place the subject(s) INSIDE this exact empty room/location. Preserve walls, furniture placement, fixed props, window light, and architectural geometry identically.` : ref.role === "prev_shot" ? `[Reference Image ${idx + 1} \u2014 PREVIOUS SHOT CONTINUITY FRAME (${cleanReferenceLabelEn(ref.label)})]: Continue seamlessly from this preceding frame, matching lighting direction, wardrobe state, held props, and color atmosphere.` : ref.role === "style_ref" ? `[Reference Image ${idx + 1} \u2014 CHANNEL MASTER STYLE & COLOR ANCHOR (${cleanReferenceLabelEn(ref.label)})]: Match ONLY the lens aesthetic, lighting mood, color grading, and shadow contrast from this style anchor \u2014 do not copy its objects or people.` : ref.role === "scene_anchor" ? `[Reference Image ${idx + 1} \u2014 SCENE MASTER ANCHOR (${cleanReferenceLabelEn(ref.label)})]: Preserve exact room geometry, background props, lighting direction, color palette, and wardrobe from this anchor frame.` : `[Reference Image ${idx + 1} \u2014 CHARACTER REFERENCE SHEET (${cleanReferenceLabelEn(ref.label)})]: Preserve this exact person's facial identity, hair, age, skin tone, and outfit.`
            },
            {
              inlineData: {
                data: ref.base64Data,
                mimeType: ref.mimeType
              }
            }
          ]),
          { text: cleanPrompt }
        ]
      } : cleanPrompt;
      const response = await ai.models.generateContent({
        model: targetImageModel,
        contents: multimodalContents,
        config: {
          imageConfig: omitImageSize ? { aspectRatio: normalizedRatio } : {
            aspectRatio: normalizedRatio,
            imageSize
          }
        }
      });
      let base64Image = "";
      let mimeType = "image/png";
      const parts = response.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        if (part.inlineData?.data) {
          base64Image = part.inlineData.data;
          mimeType = part.inlineData.mimeType || "image/png";
          break;
        }
      }
      if (!base64Image) {
        throw new Error(`M\xF4 h\xECnh \u1EA3nh "${targetImageModel}" kh\xF4ng tr\u1EA3 v\u1EC1 d\u1EEF li\u1EC7u \u1EA3nh (inlineData).`);
      }
      const ledger = await settleBudgetTransactional({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: "image",
        reservedUsd: reservation.reservedUsd,
        actualUsd: estimatedUsd
      });
      res.status(200).json({
        slotKey,
        sceneNumber,
        provider: "gemini",
        modelUsed: targetImageModel,
        imageSize,
        aspectRatio: normalizedRatio,
        promptUsed: cleanPrompt,
        referenceCountUsed: validatedRefs.length,
        mimeType,
        dataUrl: `data:${mimeType};base64,${base64Image}`,
        estimatedCostUsd: estimatedUsd,
        channelLedger: ledger
      });
    } catch (err) {
      await releaseBudgetTransactional({
        ownerId: uid,
        channelId,
        reservedUsd: reservation.reservedUsd
      });
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (isQuota429Error(err)) {
        const formattedQuota = formatGeminiQuotaErrorMessage(
          targetImageModel,
          err,
          "B\u1EA1n c\xF3 th\u1EC3 \u0111\u1ED5i MODEL_IMAGE trong C\xE0i \u0111\u1EB7t agent, chuy\u1EC3n sang AI Horde ($0) ho\u1EB7c sao ch\xE9p Prompt."
        );
        res.status(429).json({
          modelUsed: targetImageModel,
          errorType: "QUOTA_EXCEEDED",
          quotaDetails: formattedQuota.details,
          error: formattedQuota.message
        });
        return;
      }
      res.status(502).json({
        modelUsed: targetImageModel,
        error: `L\u1ED7i g\u1ECDi model t\u1EA1o \u1EA3nh "${targetImageModel}" (kh\xF4ng t\u1EF1 chuy\u1EC3n model d\u1EF1 ph\xF2ng): ${extractCleanGeminiRpcMessage(rawMsg)}. B\u1EA1n c\xF3 th\u1EC3 \u0111\u1ED5i MODEL_IMAGE trong C\xE0i \u0111\u1EB7t agent, chuy\u1EC3n sang AI Horde ($0) ho\u1EB7c sao ch\xE9p Prompt.`
      });
    }
  });
  router.get("/media/image/horde-status/:jobId", requireAuth, async (req, res) => {
    const jobId = String(req.params.jobId || "").trim();
    if (!jobId) {
      res.status(400).json({ error: "Thi\u1EBFu m\xE3 jobId AI Horde." });
      return;
    }
    try {
      const statusRes = await fetch(
        `${AI_HORDE_API}/generate/status/${encodeURIComponent(jobId)}`,
        {
          headers: {
            "Client-Agent": "ChannelStudio-CleanFrame:1.0:aistudio-build"
          },
          signal: AbortSignal.timeout(15e3)
        }
      );
      const parsed = await readResponseJsonSafe(statusRes, "AI Horde");
      if (!parsed.ok) {
        if (parsed.isTransient || parsed.isHtml) {
          res.status(200).json({
            done: false,
            transientRetry: true,
            queuePosition: 0,
            waitTime: 5
          });
          return;
        }
        res.status(502).json({ error: parsed.error });
        return;
      }
      const data = parsed.data;
      if (!statusRes.ok) {
        if (statusRes.status === 429 || statusRes.status >= 500) {
          res.status(200).json({
            done: false,
            transientRetry: true,
            queuePosition: 0,
            waitTime: 5
          });
          return;
        }
        res.status(502).json({
          error: data.message || `Ki\u1EC3m tra tr\u1EA1ng th\xE1i AI Horde th\u1EA5t b\u1EA1i (HTTP ${statusRes.status}).`
        });
        return;
      }
      if (data.faulted) {
        res.status(502).json({
          error: "M\xE1y ch\u1EE7 c\u1ED9ng \u0111\u1ED3ng AI Horde g\u1EB7p l\u1ED7i khi v\u1EBD khung h\xECnh n\xE0y. H\xE3y b\u1EA5m T\u1EA1o l\u1EA1i."
        });
        return;
      }
      if (!data.done) {
        res.status(200).json({
          done: false,
          queuePosition: data.queue_position ?? 0,
          waitTime: data.wait_time ?? 0
        });
        return;
      }
      const firstGen = data.generations?.[0];
      if (firstGen?.censored) {
        res.status(502).json({
          error: "B\u1ED9 l\u1ECDc t\u1EF1 \u0111\u1ED9ng c\u1EE7a worker AI Horde ch\u1EB7n nh\u1EA7m khung h\xECnh n\xE0y. H\xE3y b\u1EA5m T\u1EA1o l\u1EA1i \u0111\u1EC3 chuy\u1EC3n worker kh\xE1c."
        });
        return;
      }
      const remoteImgUrl = firstGen?.img;
      if (!remoteImgUrl) {
        res.status(502).json({ error: "Worker AI Horde ho\xE0n t\u1EA5t nh\u01B0ng kh\xF4ng tr\u1EA3 v\u1EC1 t\u1EC7p \u1EA3nh." });
        return;
      }
      const imgRes = await fetch(remoteImgUrl, {
        signal: AbortSignal.timeout(2e4)
      });
      if (!imgRes.ok) {
        res.status(502).json({ error: `Kh\xF4ng th\u1EC3 t\u1EA3i \u1EA3nh t\u1EEB AI Horde (HTTP ${imgRes.status}).` });
        return;
      }
      const mimeType = imgRes.headers.get("content-type") || "image/webp";
      const arrayBuf = await imgRes.arrayBuffer();
      const base64 = Buffer.from(arrayBuf).toString("base64");
      res.status(200).json({
        done: true,
        dataUrl: `data:${mimeType};base64,${base64}`,
        mimeType,
        modelUsed: FREE_HORDE_MODEL_ID,
        provider: "free-horde",
        estimatedCostUsd: 0
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "L\u1ED7i ki\u1EC3m tra ti\u1EBFn \u0111\u1ED9 t\u1EA1o \u1EA3nh AI Horde."
      });
    }
  });
  router.post("/media/tts-free", requireAuth, async (req, res) => {
    const validated = validateTtsRequest(req.body);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const plan = planEdgeTtsSegments(validated.data);
    if (plan.segments.length === 0) {
      res.status(400).json({ error: "Kh\xF4ng c\xF2n c\xE2u tho\u1EA1i h\u1EE3p l\u1EC7 sau khi l\u1ECDc k\xFD hi\u1EC7u \xE2m thanh." });
      return;
    }
    const strictVoiceConsistency = validated.data.strictVoiceConsistency === true;
    const synthesizeEdgeSegment = async (edgeVoice, escapedXmlText, rate, pitch = "+0Hz") => {
      let lastErr;
      const { MsEdgeTTS, OUTPUT_FORMAT } = await loadMsEdgeTts();
      for (let attempt = 0; attempt < 2; attempt++) {
        const tts = new MsEdgeTTS({ connectionTimeoutMs: 7e3, synthesisTimeoutMs: 12e3 });
        try {
          await tts.setMetadata(edgeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
          const { audioStream } = tts.toStream(escapedXmlText, {
            pitch,
            rate,
            volume: "100"
          });
          const chunks = [];
          for await (const chunk of audioStream) {
            chunks.push(Buffer.from(chunk));
          }
          const buf = Buffer.concat(chunks);
          if (buf.length === 0) {
            throw new Error("Edge Neural TTS tr\u1EA3 v\u1EC1 lu\u1ED3ng \xE2m thanh r\u1ED7ng.");
          }
          return buf;
        } catch (err) {
          lastErr = err;
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 450));
          }
        } finally {
          tts.close();
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error("Edge Neural TTS kh\xF4ng ph\u1EA3n h\u1ED3i.");
    };
    const synthesizeFreeFallbackSegment = async (rawText) => {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&q=${encodeURIComponent(
        rawText
      )}`;
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
          },
          signal: AbortSignal.timeout(8e3)
        });
        if (!response.ok) {
          if ((response.status === 429 || response.status >= 500) && attempt === 0) {
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }
          throw new Error(`D\u1ECBch v\u1EE5 TTS d\u1EF1 ph\xF2ng tr\u1EA3 v\u1EC1 HTTP ${response.status}.`);
        }
        const contentType = response.headers.get("content-type");
        const arr = await response.arrayBuffer();
        const buf = Buffer.from(arr);
        if (buf.length === 0) {
          throw new Error("D\u1ECBch v\u1EE5 TTS d\u1EF1 ph\xF2ng tr\u1EA3 v\u1EC1 \xE2m thanh r\u1ED7ng.");
        }
        if (looksLikeHtmlBuffer(buf, contentType)) {
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 700));
            continue;
          }
          throw new Error(
            "D\u1ECBch v\u1EE5 TTS mi\u1EC5n ph\xED t\u1EA1m th\u1EDDi tr\u1EA3 v\u1EC1 trang ch\u1EB7n HTML thay v\xEC t\u1EC7p \xE2m thanh. H\xE3y r\xFAt ng\u1EAFn \u0111o\u1EA1n \u0111\u1ECDc ho\u1EB7c chuy\u1EC3n sang Gemini 3.8 Flash TTS."
          );
        }
        return buf;
      }
      throw new Error("D\u1ECBch v\u1EE5 TTS d\u1EF1 ph\xF2ng kh\xF4ng ph\u1EA3n h\u1ED3i \xE2m thanh h\u1EE3p l\u1EC7.");
    };
    try {
      const renderedSegments = [];
      let usedEdgeCount = 0;
      let usedFallbackCount = 0;
      let edgeFailedError = null;
      for (let i = 0; i < plan.segments.length; i++) {
        const seg = plan.segments[i];
        try {
          const audioBuf = await synthesizeEdgeSegment(
            seg.edgeVoice,
            seg.text,
            seg.rate,
            seg.pitch || "+0Hz"
          );
          usedEdgeCount += 1;
          renderedSegments.push({
            audioBase64: audioBuf.toString("base64"),
            mimeType: "audio/mpeg",
            pauseAfterMs: seg.pauseAfterMs,
            rate: seg.rate,
            pitch: seg.pitch || "+0Hz",
            edgeVoice: seg.edgeVoice,
            playbackMultiplier: 1
          });
        } catch (edgeErr) {
          edgeFailedError = edgeErr instanceof Error ? edgeErr : new Error("Edge Neural TTS t\u1EA1m th\u1EDDi gi\xE1n \u0111o\u1EA1n.");
          break;
        }
      }
      if (edgeFailedError) {
        if (strictVoiceConsistency) {
          res.status(503).json({
            error: `Edge Neural TTS t\u1EA1m th\u1EDDi kh\xF4ng ph\u1EA3n h\u1ED3i (${edgeFailedError.message}). \u0110\xE3 gi\u1EEF kh\xF3a nh\u1EA5t qu\xE1n gi\u1ECDng (ch\u1EB7n chuy\u1EC3n sang gi\u1ECDng d\u1EF1 ph\xF2ng kh\xE1c ch\u1EA5t gi\u1ECDng) \u2014 h\xE3y b\u1EA5m T\u1EA1o l\u1EA1i ho\u1EB7c chuy\u1EC3n sang Gemini TTS.`,
            voiceConsistencyBlockedFallback: true
          });
          return;
        }
        renderedSegments.length = 0;
        usedEdgeCount = 0;
        for (let b = 0; b < plan.segments.length; b += 2) {
          const batch = plan.segments.slice(b, b + 2);
          const fallbackBuffers = await Promise.all(
            batch.map((rSeg) => synthesizeFreeFallbackSegment(rSeg.rawText))
          );
          batch.forEach((rSeg, idx) => {
            usedFallbackCount += 1;
            renderedSegments.push({
              audioBase64: fallbackBuffers[idx].toString("base64"),
              mimeType: "audio/mpeg",
              pauseAfterMs: rSeg.pauseAfterMs,
              rate: rSeg.rate,
              pitch: "+0Hz",
              edgeVoice: rSeg.edgeVoice,
              playbackMultiplier: 1
            });
          });
        }
      }
      const fallbackUsed = usedFallbackCount > 0;
      const provider = fallbackUsed ? "free-tts-fallback" : "edge-neural";
      const finalVoiceLabel = fallbackUsed ? `Free Vietnamese TTS (${plan.voiceLabel.replace(/vi-VN-\w+\s*/, "").replace(/[()]/g, "") || "Ti\xEAu chu\u1EA9n"})` : plan.voiceLabel;
      res.status(200).json({
        segments: renderedSegments,
        model: "edge-neural-tts",
        provider,
        fallbackUsed,
        voiceLabel: finalVoiceLabel,
        appliedRatesSummary: plan.appliedRatesSummary,
        estimatedCostUsd: 0
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `L\u1ED7i t\u1EA1o gi\u1ECDng \u0111\u1ECDc mi\u1EC5n ph\xED (No-Key TTS): ${err.message}` : "Kh\xF4ng th\u1EC3 t\u1ED5ng h\u1EE3p gi\u1ECDng \u0111\u1ECDc mi\u1EC5n ph\xED."
      });
    }
  });
  router.post("/media/tts", requireAuth, async (req, res) => {
    const authReq = req;
    const uid = authReq.user?.uid || "";
    const body = req.body || {};
    const channelId = String(body.channelId || "").trim();
    const itemId = String(body.itemId || "channel_item").trim();
    const isDualMode = body.mode === "dual";
    const directPhonicTts = body.directPhonicTts === true || body.source === "phonic_studio";
    if (!channelId) {
      res.status(400).json({ error: "Thi\u1EBFu channelId." });
      return;
    }
    const parseValidatedMediaModel = (rawVal) => {
      if (typeof rawVal !== "string") return null;
      const clean = rawVal.trim().replace(/^models\//i, "");
      if (!clean) return null;
      if (clean.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(clean)) {
        throw new Error(`T\xEAn model kh\xF4ng h\u1EE3p l\u1EC7: "${clean}"`);
      }
      return clean;
    };
    let requestedOverrideModel = null;
    try {
      requestedOverrideModel = parseValidatedMediaModel(body.model);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "T\xEAn model TTS kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const supportsSpeechMetadata = (modelId) => /^gemini-3\.8-/i.test(modelId) || !/^gemini-2\.5-/i.test(modelId);
    if (isDualMode) {
      const validated = validateTtsRequest(body);
      if (!validated.ok || validated.data.mode !== "dual") {
        res.status(400).json({
          error: validated.ok ? "D\u1EEF li\u1EC7u \u0111\u1ED1i tho\u1EA1i 2 ng\u01B0\u1EDDi kh\xF4ng h\u1EE3p l\u1EC7." : validated.error
        });
        return;
      }
      const dualData = validated.data;
      const totalChars = dualData.turns.reduce((sum, t) => sum + t.text.length, 0);
      const targetDualTtsModel = requestedOverrideModel || (hasExplicitTtsModelConfig() ? getConfiguredTtsModel() : MODEL_TTS_PRO);
      let reservedUsd2 = 0;
      let shouldTrackBudget2 = true;
      const estimatedUsd2 = estimateMediaCallCostUsd({
        mediaKind: "voice",
        model: targetDualTtsModel,
        inputChars: totalChars
      });
      if (!directPhonicTts) {
        const gate = await evaluateModeGateServer({
          ownerId: uid,
          channelId,
          itemId,
          mediaKind: "voice",
          requestedTtsModel: targetDualTtsModel === MODEL_TTS_LITE ? MODEL_TTS_LITE : MODEL_TTS_PRO
        });
        if (!gate.allowed) {
          res.status(gate.httpStatus).json({
            error: gate.reasonVi,
            errorCode: gate.errorCode,
            productionMode: gate.productionMode
          });
          return;
        }
        const reservation = await reserveBudgetTransactional({
          ownerId: uid,
          channelId,
          itemId,
          mediaKind: "voice",
          estimatedUsd: estimatedUsd2
        });
        if (!reservation.allowed) {
          res.status(402).json({
            error: reservation.reasonVi,
            exceededScope: reservation.exceededScope,
            channelLedger: reservation.channelLedger
          });
          return;
        }
        reservedUsd2 = reservation.reservedUsd;
      } else {
        shouldTrackBudget2 = false;
      }
      try {
        const useSpeechMeta = supportsSpeechMetadata(targetDualTtsModel);
        const resolvedDualSeed = computeCharacterVoiceSeed({
          channelId,
          speakerCode: `DUAL_${dualData.speakerA.name}_${dualData.speakerB.name}`,
          voicePreset: dualData.speakerA.voicePreset,
          customSeed: dualData.voiceSeed
        });
        const { Modality } = await loadGenAiSdk();
        const { response } = await callGeminiTtsDeterministic(
          (ai, det) => ai.models.generateContent({
            model: targetDualTtsModel,
            contents: [
              {
                role: "user",
                parts: useSpeechMeta ? dualData.turns.map((turn) => {
                  const speaker = turn.speakerKey === "A" ? dualData.speakerA : dualData.speakerB;
                  return {
                    text: `${speaker.name}: ${turn.text}`,
                    speechMetadata: {
                      speaker: speaker.name,
                      ...speaker.style ? { style: speaker.style } : {}
                    }
                  };
                }) : [
                  {
                    text: dualData.turns.map((turn) => {
                      const speaker = turn.speakerKey === "A" ? dualData.speakerA : dualData.speakerB;
                      return `${speaker.name}: ${turn.text}`;
                    }).join("\n")
                  }
                ]
              }
            ],
            config: {
              responseModalities: [Modality.AUDIO],
              ...typeof det.seed === "number" ? { seed: det.seed } : {},
              ...typeof det.temperature === "number" ? { temperature: det.temperature } : {},
              speechConfig: {
                multiSpeakerVoiceConfig: {
                  speakerVoiceConfigs: [
                    {
                      speaker: dualData.speakerA.name,
                      voiceConfig: {
                        prebuiltVoiceConfig: { voiceName: dualData.speakerA.voicePreset }
                      }
                    },
                    {
                      speaker: dualData.speakerB.name,
                      voiceConfig: {
                        prebuiltVoiceConfig: { voiceName: dualData.speakerB.voicePreset }
                      }
                    }
                  ]
                }
              }
            }
          }),
          resolvedDualSeed,
          0.1,
          targetDualTtsModel
        );
        const inlineAudio = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data || "";
        if (!inlineAudio) {
          throw new Error(`Model ${targetDualTtsModel} kh\xF4ng tr\u1EA3 v\u1EC1 d\u1EEF li\u1EC7u \xE2m thanh \u0111\u1ED1i tho\u1EA1i.`);
        }
        const rawBytes = new Uint8Array(Buffer.from(inlineAudio, "base64"));
        const check = measureWavDurationFromBytes(rawBytes);
        let finalBytes = rawBytes;
        if (!check.valid) {
          const header = buildWavHeader({
            dataByteLength: rawBytes.byteLength,
            sampleRate: 24e3,
            numChannels: 1,
            bitsPerSample: 16
          });
          finalBytes = new Uint8Array(44 + rawBytes.byteLength);
          finalBytes.set(header, 0);
          finalBytes.set(rawBytes, 44);
        }
        const combined = concatenateGeminiWavBuffers([finalBytes], 0);
        const base64Wav = Buffer.from(combined.wavBytes).toString("base64");
        const ledger = shouldTrackBudget2 ? await settleBudgetTransactional({
          ownerId: uid,
          channelId,
          itemId,
          mediaKind: "voice",
          reservedUsd: reservedUsd2,
          actualUsd: estimatedUsd2
        }) : void 0;
        res.status(200).json({
          slotKey: "master_voiceover",
          modelUsed: targetDualTtsModel,
          voicePreset: `${dualData.speakerA.name} (${dualData.speakerA.voicePreset}) & ${dualData.speakerB.name} (${dualData.speakerB.voicePreset})`,
          voiceSeedUsed: resolvedDualSeed,
          voiceConsistencyLocked: true,
          chunksCount: dualData.turns.length,
          durationSec: combined.durationSec,
          sampleRate: combined.sampleRate,
          mimeType: "audio/wav",
          dataUrl: `data:audio/wav;base64,${base64Wav}`,
          estimatedCostUsd: shouldTrackBudget2 ? estimatedUsd2 : 0,
          ...ledger ? { channelLedger: ledger } : {}
        });
      } catch (err) {
        if (shouldTrackBudget2 && reservedUsd2 > 0) {
          await releaseBudgetTransactional({
            ownerId: uid,
            channelId,
            reservedUsd: reservedUsd2
          });
        }
        if (isQuota429Error(err)) {
          const formattedQuota = formatGeminiQuotaErrorMessage(
            targetDualTtsModel,
            err,
            "B\u1EA1n c\xF3 th\u1EC3 ch\u1ECDn model TTS kh\xE1c ho\u1EB7c chuy\u1EC3n sang engine Mi\u1EC5n ph\xED Edge Neural VI ($0)."
          );
          res.status(429).json({
            modelUsed: targetDualTtsModel,
            errorType: "QUOTA_EXCEEDED",
            quotaDetails: formattedQuota.details,
            error: formattedQuota.message
          });
          return;
        }
        const cleanMsg = err instanceof Error ? extractCleanGeminiRpcMessage(err.message) : "L\u1ED7i t\u1EA1o gi\u1ECDng \u0111\u1ECDc \u0111\u1ED1i tho\u1EA1i TTS.";
        res.status(502).json({
          error: `L\u1ED7i t\u1EA1o gi\u1ECDng \u0111\u1ECDc \u0111\u1ED1i tho\u1EA1i TTS (model: ${targetDualTtsModel}): ${cleanMsg}. B\u1EA1n c\xF3 th\u1EC3 ch\u1ECDn model TTS kh\xE1c ho\u1EB7c chuy\u1EC3n sang engine Mi\u1EC5n ph\xED Edge Neural VI ($0).`
        });
      }
      return;
    }
    const rawScriptVi = String(body.textVi || body.text || body.clean_text_vi || "").trim();
    const voicePreset = String(body.voicePreset || body.voice_preset || "Kore").trim();
    const speakingStyle = String(
      body.speakingStylePrompt || body.speaking_style_prompt || "\u0110\u1ECDc r\xF5 r\xE0ng, t\u1EF1 nhi\xEAn, truy\u1EC1n c\u1EA3m"
    ).trim();
    const configuredTtsModel = getConfiguredTtsModel();
    const requestedModel = requestedOverrideModel || configuredTtsModel;
    if (!rawScriptVi) {
      res.status(400).json({ error: "Thi\u1EBFu n\u1ED9i dung k\u1ECBch b\u1EA3n ti\u1EBFng Vi\u1EC7t (textVi)." });
      return;
    }
    let effectiveTtsModel = requestedModel;
    let shouldTrackBudget = true;
    let reservedUsd = 0;
    if (!directPhonicTts) {
      const gate = await evaluateModeGateServer({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: "voice",
        requestedTtsModel: requestedModel === MODEL_TTS_PRO ? MODEL_TTS_PRO : MODEL_TTS_LITE
      });
      if (!gate.allowed) {
        res.status(gate.httpStatus).json({
          error: gate.reasonVi,
          errorCode: gate.errorCode,
          productionMode: gate.productionMode
        });
        return;
      }
      effectiveTtsModel = requestedModel === MODEL_TTS_PRO || requestedModel === MODEL_TTS_LITE ? gate.effectiveTtsModel : requestedModel;
    } else {
      shouldTrackBudget = false;
    }
    const cleanScript = directPhonicTts ? rawScriptVi : sanitizeScriptForTts(rawScriptVi);
    const chunks = directPhonicTts ? chunkPhonicScriptPreservingCues(cleanScript, 1600) : chunkTextForTts(cleanScript, 1200);
    if (chunks.length === 0) {
      res.status(400).json({ error: "K\u1ECBch b\u1EA3n sau khi l\u1ECDc ghi ch\xFA \u0111\u1EA1o di\u1EC5n b\u1ECB r\u1ED7ng." });
      return;
    }
    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: "voice",
      model: effectiveTtsModel,
      inputChars: cleanScript.length
    });
    if (shouldTrackBudget) {
      const reservation = await reserveBudgetTransactional({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: "voice",
        estimatedUsd
      });
      if (!reservation.allowed) {
        res.status(402).json({
          error: reservation.reasonVi,
          exceededScope: reservation.exceededScope,
          channelLedger: reservation.channelLedger
        });
        return;
      }
      reservedUsd = reservation.reservedUsd;
    }
    try {
      const wavBuffers = [];
      const useSpeechMeta = supportsSpeechMetadata(effectiveTtsModel);
      const speakerLabel = typeof body.speakerLabel === "string" && body.speakerLabel.trim().length > 0 ? body.speakerLabel.trim().slice(0, 80) : "";
      const rawVoiceSeed = body.voiceSeed;
      const resolvedVoiceSeed = computeCharacterVoiceSeed({
        channelId,
        speakerCode: speakerLabel || `SINGLE_${voicePreset}`,
        voicePreset,
        customSeed: typeof rawVoiceSeed === "number" && Number.isFinite(rawVoiceSeed) && rawVoiceSeed >= 1 ? rawVoiceSeed : null
      });
      for (const chunkText of chunks) {
        const speechMetaObj = {};
        if (speakerLabel) speechMetaObj.speaker = speakerLabel;
        if (speakingStyle) speechMetaObj.style = speakingStyle;
        const partPayload = useSpeechMeta ? {
          text: chunkText,
          ...Object.keys(speechMetaObj).length > 0 ? { speechMetadata: speechMetaObj } : {}
        } : {
          text: speakingStyle ? `(${speakingStyle})
${chunkText}` : chunkText
        };
        const { Modality } = await loadGenAiSdk();
        const { response } = await callGeminiTtsDeterministic(
          (ai, det) => ai.models.generateContent({
            model: effectiveTtsModel,
            contents: [
              {
                role: "user",
                parts: [partPayload]
              }
            ],
            config: {
              responseModalities: [Modality.AUDIO],
              ...typeof det.seed === "number" ? { seed: det.seed } : {},
              ...typeof det.temperature === "number" ? { temperature: det.temperature } : {},
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: voicePreset
                  }
                }
              }
            }
          }),
          resolvedVoiceSeed,
          0.1,
          effectiveTtsModel
        );
        const inlineAudio = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data || "";
        if (!inlineAudio) {
          throw new Error(`Model ${effectiveTtsModel} kh\xF4ng tr\u1EA3 v\u1EC1 d\u1EEF li\u1EC7u \xE2m thanh PCM/WAV.`);
        }
        const rawBytes = new Uint8Array(Buffer.from(inlineAudio, "base64"));
        const check = measureWavDurationFromBytes(rawBytes);
        if (!check.valid) {
          const header = buildWavHeader({
            dataByteLength: rawBytes.byteLength,
            sampleRate: 24e3,
            numChannels: 1,
            bitsPerSample: 16
          });
          const withHeader = new Uint8Array(44 + rawBytes.byteLength);
          withHeader.set(header, 0);
          withHeader.set(rawBytes, 44);
          wavBuffers.push(withHeader);
        } else {
          wavBuffers.push(rawBytes);
        }
      }
      const combined = concatenateGeminiWavBuffers(wavBuffers, 180);
      const base64Wav = Buffer.from(combined.wavBytes).toString("base64");
      const ledger = shouldTrackBudget ? await settleBudgetTransactional({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: "voice",
        reservedUsd,
        actualUsd: estimatedUsd
      }) : void 0;
      res.status(200).json({
        slotKey: "master_voiceover",
        modelUsed: effectiveTtsModel,
        voicePreset,
        voiceSeedUsed: resolvedVoiceSeed,
        voiceConsistencyLocked: true,
        chunksCount: chunks.length,
        durationSec: combined.durationSec,
        sampleRate: combined.sampleRate,
        mimeType: "audio/wav",
        dataUrl: `data:audio/wav;base64,${base64Wav}`,
        estimatedCostUsd: shouldTrackBudget ? estimatedUsd : 0,
        ...ledger ? { channelLedger: ledger } : {}
      });
    } catch (err) {
      if (shouldTrackBudget && reservedUsd > 0) {
        await releaseBudgetTransactional({
          ownerId: uid,
          channelId,
          reservedUsd
        });
      }
      if (isQuota429Error(err)) {
        const formattedQuota = formatGeminiQuotaErrorMessage(
          effectiveTtsModel,
          err,
          "B\u1EA1n c\xF3 th\u1EC3 ch\u1ECDn model TTS kh\xE1c, chuy\u1EC3n sang engine Mi\u1EC5n ph\xED Edge Neural VI ($0) ho\u1EB7c t\u1EA3i file thu \xE2m s\u1EB5n c\xF3."
        );
        res.status(429).json({
          modelUsed: effectiveTtsModel,
          errorType: "QUOTA_EXCEEDED",
          quotaDetails: formattedQuota.details,
          error: formattedQuota.message
        });
        return;
      }
      const cleanMsg = err instanceof Error ? extractCleanGeminiRpcMessage(err.message) : "L\u1ED7i t\u1EA1o gi\u1ECDng \u0111\u1ECDc TTS.";
      res.status(502).json({
        error: `L\u1ED7i t\u1EA1o gi\u1ECDng \u0111\u1ECDc TTS (model: ${effectiveTtsModel}): ${cleanMsg}. B\u1EA1n c\xF3 th\u1EC3 ch\u1ECDn model TTS kh\xE1c, chuy\u1EC3n sang engine Mi\u1EC5n ph\xED Edge Neural VI ($0) ho\u1EB7c t\u1EA3i file thu \xE2m s\u1EB5n c\xF3.`
      });
    }
  });
  router.post("/media/music", requireAuth, async (req, res) => {
    const authReq = req;
    const uid = authReq.user?.uid || "";
    const body = req.body || {};
    const channelId = String(body.channelId || "").trim();
    const itemId = String(body.itemId || "channel_item").trim();
    const directPhonicMusic = body.directPhonicMusic === true || body.source === "phonic_studio";
    const promptEn = String(
      body.promptEn || "Modern clean instrumental background music, no vocals"
    ).trim();
    let requestedMusicModel = "";
    if (typeof body.model === "string" && body.model.trim()) {
      const clean = body.model.trim().replace(/^models\//i, "");
      if (clean.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(clean)) {
        res.status(400).json({ error: `T\xEAn model nh\u1EA1c n\u1EC1n kh\xF4ng h\u1EE3p l\u1EC7: "${clean}"` });
        return;
      }
      requestedMusicModel = clean;
    }
    const targetMusicModel = requestedMusicModel || getConfiguredMusicModel();
    if (!channelId) {
      res.status(400).json({ error: "Thi\u1EBFu channelId." });
      return;
    }
    let shouldTrackBudget = true;
    let reservedUsd = 0;
    if (!directPhonicMusic) {
      const gate = await evaluateModeGateServer({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: "music"
      });
      if (!gate.allowed) {
        res.status(gate.httpStatus).json({
          error: gate.reasonVi,
          errorCode: gate.errorCode,
          productionMode: gate.productionMode
        });
        return;
      }
    } else {
      shouldTrackBudget = false;
    }
    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: "music",
      model: targetMusicModel
    });
    if (shouldTrackBudget) {
      const reservation = await reserveBudgetTransactional({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: "music",
        estimatedUsd
      });
      if (!reservation.allowed) {
        res.status(402).json({
          error: reservation.reasonVi,
          exceededScope: reservation.exceededScope,
          channelLedger: reservation.channelLedger
        });
        return;
      }
      reservedUsd = reservation.reservedUsd;
    }
    try {
      const ai = await getGenAiClient();
      const responseStream = await ai.models.generateContentStream({
        model: targetMusicModel,
        contents: `${promptEn}. Instrumental only, no vocals, no lyrics.`
      });
      const audioChunks = [];
      let lyrics = "";
      let mimeType = "audio/mpeg";
      for await (const chunk of responseStream) {
        const parts = chunk.candidates?.[0]?.content?.parts;
        if (!parts) continue;
        for (const part of parts) {
          if (part.inlineData?.data) {
            if (audioChunks.length === 0 && part.inlineData.mimeType) {
              mimeType = part.inlineData.mimeType;
            }
            audioChunks.push(Buffer.from(part.inlineData.data, "base64"));
          }
          if (part.text) {
            lyrics += part.text;
          }
        }
      }
      if (audioChunks.length === 0) {
        throw new Error(`Model ${targetMusicModel} kh\xF4ng tr\u1EA3 v\u1EC1 d\u1EEF li\u1EC7u \xE2m thanh.`);
      }
      const audioBase64 = Buffer.concat(audioChunks).toString("base64");
      const ledger = shouldTrackBudget ? await settleBudgetTransactional({
        ownerId: uid,
        channelId,
        itemId,
        mediaKind: "music",
        reservedUsd,
        actualUsd: estimatedUsd
      }) : void 0;
      res.status(200).json({
        slotKey: "background_music",
        modelUsed: targetMusicModel,
        mimeType,
        dataUrl: `data:${mimeType};base64,${audioBase64}`,
        ...lyrics.trim() ? { lyrics: lyrics.trim() } : {},
        estimatedCostUsd: shouldTrackBudget ? estimatedUsd : 0,
        ...ledger ? { channelLedger: ledger } : {}
      });
    } catch (err) {
      if (shouldTrackBudget && reservedUsd > 0) {
        await releaseBudgetTransactional({
          ownerId: uid,
          channelId,
          reservedUsd
        });
      }
      if (isQuota429Error(err)) {
        const formattedQuota = formatGeminiQuotaErrorMessage(
          targetMusicModel,
          err,
          "B\u1EA1n c\xF3 th\u1EC3 ch\u1ECDn model nh\u1EA1c kh\xE1c, d\xF9ng B\u1ED9 t\u1ED5ng h\u1EE3p tr\xECnh duy\u1EC7t ($0 WAV) ho\u1EB7c t\u1EA1o nh\u1EA1c tr\xEAn Gemini Web."
        );
        res.status(429).json({
          modelUsed: targetMusicModel,
          errorType: "QUOTA_EXCEEDED",
          quotaDetails: formattedQuota.details,
          error: formattedQuota.message
        });
        return;
      }
      const cleanMsg = err instanceof Error ? extractCleanGeminiRpcMessage(err.message) : "L\u1ED7i g\u1ECDi Lyria Music API.";
      res.status(502).json({
        error: `L\u1ED7i g\u1ECDi Lyria Music API (model: ${targetMusicModel}): ${cleanMsg}. B\u1EA1n c\xF3 th\u1EC3 ch\u1ECDn model nh\u1EA1c kh\xE1c, d\xF9ng B\u1ED9 t\u1ED5ng h\u1EE3p tr\xECnh duy\u1EC7t ($0 WAV) ho\u1EB7c t\u1EA1o nh\u1EA1c tr\xEAn Gemini Web.`
      });
    }
  });
  router.post("/media/video/jobs", requireAuth, async (req, res) => {
    const authReq = req;
    const uid = authReq.user?.uid || "";
    const body = req.body || {};
    const channelId = String(body.channelId || "").trim();
    const itemId = String(body.itemId || "channel_item").trim();
    const outputId = String(body.outputId || "output_video").trim();
    const slotKey = String(body.slotKey || "scene_1_video").trim();
    const sceneNumber = typeof body.sceneNumber === "number" ? body.sceneNumber : 1;
    const requestedResolution = body.resolution || void 0;
    const requestedDurationSec = Number(body.durationSec) || 6;
    const aspectRatio = String(body.aspectRatio || "9:16");
    const promptEn = ensureNoTextPromptSuffix(String(body.promptEn || "").trim());
    if (!channelId || !promptEn) {
      res.status(400).json({ error: "Thi\u1EBFu channelId ho\u1EB7c promptEn cho video." });
      return;
    }
    const gate = await evaluateModeGateServer({
      ownerId: uid,
      channelId,
      itemId,
      mediaKind: "video",
      requestedResolution,
      requestedDurationSec,
      sceneNumber,
      hasApproved360pDraftForScene: Boolean(body.hasApproved360pDraftForScene)
    });
    if (!gate.allowed) {
      res.status(gate.httpStatus).json({
        error: gate.reasonVi,
        errorCode: gate.errorCode,
        productionMode: gate.productionMode
      });
      return;
    }
    const estimatedUsd = estimateMediaCallCostUsd({
      mediaKind: "video",
      model: MODEL_VIDEO_OMNI,
      resolution: gate.effectiveResolution,
      durationSec: gate.effectiveDurationSec
    });
    const reservation = await reserveBudgetTransactional({
      ownerId: uid,
      channelId,
      itemId,
      mediaKind: "video",
      estimatedUsd
    });
    if (!reservation.allowed) {
      res.status(402).json({
        error: reservation.reasonVi,
        exceededScope: reservation.exceededScope,
        channelLedger: reservation.channelLedger
      });
      return;
    }
    const allowedVideoRefMimes = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
    const normalizeVideoRef = (raw, fallbackRole) => {
      if (!raw || typeof raw !== "object") return null;
      const obj = raw;
      const mimeType = String(obj.mimeType || "image/jpeg").trim().toLowerCase();
      const base64Data = String(obj.base64Data || "").trim().replace(/^data:[^;]+;base64,/i, "");
      if (!allowedVideoRefMimes.has(mimeType) || !base64Data || base64Data.length > 4e6) {
        return null;
      }
      return {
        role: String(obj.role || fallbackRole),
        label: String(obj.label || fallbackRole).trim().slice(0, 120),
        mimeType,
        base64Data
      };
    };
    const videoRefs = [];
    const parsedStart = normalizeVideoRef(body.startFrame, "start_frame");
    if (parsedStart) videoRefs.push(parsedStart);
    const parsedEnd = normalizeVideoRef(body.endFrame, "end_frame");
    if (parsedEnd) videoRefs.push(parsedEnd);
    const rawCharRefs = Array.isArray(body.characterRefs) ? body.characterRefs : [];
    for (const item of rawCharRefs) {
      if (videoRefs.length >= 6) break;
      const parsedChar = normalizeVideoRef(item, "character_sheet");
      if (parsedChar) videoRefs.push(parsedChar);
    }
    const previousInteractionId = typeof body.previousInteractionId === "string" && body.previousInteractionId.trim().length > 0 ? body.previousInteractionId.trim().slice(0, 256) : null;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const jobId = `vjob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      const ai = await getGenAiClient();
      let interactionId = null;
      let initialStatus = "running";
      let inlineDataUrl = null;
      if (ai.interactions?.create) {
        const inputParts = [];
        for (const ref of videoRefs) {
          inputParts.push({
            type: "image",
            mime_type: ref.mimeType,
            data: ref.base64Data
          });
        }
        inputParts.push({ type: "text", text: promptEn });
        const createPayload = {
          model: MODEL_VIDEO_OMNI,
          input: inputParts,
          response_modalities: ["video"],
          background: true,
          store: true,
          generation_config: {
            aspect_ratio: aspectRatio === "16:9" ? "16:9" : "9:16",
            resolution: gate.effectiveResolution,
            duration_seconds: gate.effectiveDurationSec
          }
        };
        if (previousInteractionId) {
          createPayload.previous_interaction_id = previousInteractionId;
        }
        const interaction = await ai.interactions.create(createPayload);
        interactionId = interaction.id || null;
        const vidOut = interaction.outputs?.find((o) => o.type === "video" && o.data) || (interaction.output_video?.data ? {
          data: interaction.output_video.data,
          mime_type: interaction.output_video.mime_type || "video/mp4"
        } : null);
        if (vidOut?.data) {
          initialStatus = "completed";
          inlineDataUrl = `data:${vidOut.mime_type || "video/mp4"};base64,${vidOut.data}`;
        }
      } else {
        throw new Error(
          "SDK hi\u1EC7n t\u1EA1i ho\u1EB7c kh\xF3a m\xF4i tr\u01B0\u1EDDng ch\u01B0a b\u1EADt quy\u1EC1n Interactions API cho gemini-omni-1.2-flash."
        );
      }
      const job = {
        id: jobId,
        ownerId: uid,
        channelId,
        itemId,
        outputId,
        sceneNumber,
        slotKey,
        mediaKind: "video",
        model: MODEL_VIDEO_OMNI,
        status: initialStatus,
        interactionId,
        resolution: gate.effectiveResolution,
        durationSec: gate.effectiveDurationSec,
        reservedUsd: initialStatus === "completed" ? 0 : reservation.reservedUsd,
        actualUsd: initialStatus === "completed" ? estimatedUsd : 0,
        inlineBase64DataUrl: inlineDataUrl,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      if (initialStatus === "completed") {
        await settleBudgetTransactional({
          ownerId: uid,
          channelId,
          itemId,
          mediaKind: "video",
          reservedUsd: reservation.reservedUsd,
          actualUsd: estimatedUsd
        });
      }
      await saveMediaJobServer(job);
      res.status(202).json({ job });
    } catch (err) {
      await releaseBudgetTransactional({
        ownerId: uid,
        channelId,
        reservedUsd: reservation.reservedUsd
      });
      res.status(502).json({
        error: err instanceof Error ? `Kh\xF4ng th\u1EC3 kh\u1EDFi t\u1EA1o Job Video API: ${err.message}. H\xE3y d\xF9ng n\xFAt "M\u1EDF Google Flow" (1.000 AI credits/th\xE1ng trong g\xF3i Google AI Pro) \u0111\u1EC3 t\u1EA1o video mi\u1EC5n ph\xED.` : "Kh\xF4ng th\u1EC3 kh\u1EDFi t\u1EA1o Job Video API."
      });
    }
  });
  router.get("/media/video/jobs/:jobId", requireAuth, async (req, res) => {
    try {
      const authReq = req;
      const uid = authReq.user?.uid || "";
      const jobId = String(req.params.jobId || "").trim();
      const channelId = String(req.query.channelId || "").trim();
      const job = await getMediaJobServer(uid, channelId, jobId);
      if (!job) {
        res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y b\u1EA3n ghi Job Video." });
        return;
      }
      if (job.status === "completed" || job.status === "failed" || job.status === "canceled") {
        res.status(200).json({ job });
        return;
      }
      if (job.interactionId) {
        const ai = await getGenAiClient();
        if (ai.interactions?.get) {
          const remote = await ai.interactions.get(job.interactionId);
          const remoteStatus = String(remote.status || "").toLowerCase();
          if (remoteStatus === "completed" || remoteStatus === "succeeded") {
            const vidOut = remote.outputs?.find((o) => o.type === "video" && o.data) || (remote.output_video?.data ? {
              data: remote.output_video.data,
              mime_type: remote.output_video.mime_type || "video/mp4"
            } : null);
            const actualCost = job.reservedUsd;
            await settleBudgetTransactional({
              ownerId: uid,
              channelId: job.channelId,
              itemId: job.itemId,
              mediaKind: "video",
              reservedUsd: job.reservedUsd,
              actualUsd: actualCost
            });
            job.status = "completed";
            job.actualUsd = actualCost;
            job.reservedUsd = 0;
            if (vidOut?.data) {
              job.inlineBase64DataUrl = `data:${vidOut.mime_type || "video/mp4"};base64,${vidOut.data}`;
            }
            job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
            await saveMediaJobServer(job);
          } else if (remoteStatus === "failed" || remoteStatus === "cancelled") {
            await releaseBudgetTransactional({
              ownerId: uid,
              channelId: job.channelId,
              reservedUsd: job.reservedUsd
            });
            job.status = remoteStatus === "cancelled" ? "canceled" : "failed";
            job.reservedUsd = 0;
            job.errorMessage = remote.error?.message || "Job Video th\u1EA5t b\u1EA1i t\u1EEB ph\xEDa m\xE1y ch\u1EE7.";
            job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
            await saveMediaJobServer(job);
          }
        }
      }
      res.status(200).json({ job });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "L\u1ED7i ki\u1EC3m tra tr\u1EA1ng th\xE1i Job Video."
      });
    }
  });
  router.post(
    "/media/continuity-audit",
    requireAuth,
    async (req, res) => {
      const validated = validateContinuityAuditPayload(req.body);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }
      const payload = validated.data;
      try {
        const [{ Type }, ai] = await Promise.all([loadGenAiSdk(), getGenAiClient()]);
        const parts = [];
        payload.references.forEach((ref, idx) => {
          parts.push({
            text: `[LOCKED REFERENCE ${idx + 1} \u2014 Role: ${ref.role} \u2014 ${cleanReferenceLabelEn(ref.label)}]`
          });
          parts.push({
            inlineData: {
              data: ref.base64Data,
              mimeType: ref.mimeType
            }
          });
        });
        parts.push({
          text: `[CANDIDATE RENDERED FRAME TO AUDIT \u2014 Shot ${payload.shotCode || payload.slotKey}]`
        });
        parts.push({
          inlineData: {
            data: payload.targetImage.base64Data,
            mimeType: payload.targetImage.mimeType
          }
        });
        const expected = payload.expectedSummary || {};
        const expectationLines = [
          expected.charactersEn ? `Expected Characters DNA:
${expected.charactersEn}` : "",
          expected.locationEn ? `Expected Locked Location:
${expected.locationEn}` : "",
          expected.styleEn ? `Expected Master Style & Color Lock:
${expected.styleEn}` : "",
          expected.actionEn ? `Expected Shot Action:
${expected.actionEn}` : "",
          expected.continuityNoteEn ? `Continuity State Note:
${expected.continuityNoteEn}` : ""
        ].filter(Boolean).join("\n\n");
        parts.push({
          text: [
            `Compare the CANDIDATE RENDERED FRAME against the LOCKED REFERENCES and the EXPECTED SPECIFICATIONS below.`,
            expectationLines || "Evaluate visual consistency, identity preservation, wardrobe fidelity, environment geometry, lighting, and absence of stray text/watermarks.",
            `Score strictly from 0 to 100 on 4 dimensions: character (face/hair/age), outfit (clothes/accessories), location (room architecture/furniture/props), styleColor (lighting/lens/color grading).`,
            `List concrete drift issues in Vietnamese (driftIssuesVi) \u2014 empty array only if there are zero noticeable issues.`,
            `Write a concise, actionable English correction directive (fixPromptPatchEn) describing ONLY what must be fixed when regenerating this shot (or empty string if overallScore >= 90 and no fixes needed).`
          ].join("\n\n")
        });
        const response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: { parts },
          config: {
            systemInstruction: "You are a strict film continuity supervisor auditing AI-generated storyboard frames for character identity drift, wardrobe mismatch, location/prop discontinuity, color/lighting shift, and unwanted text/watermarks. Return valid JSON matching the exact schema.",
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                overallScore: { type: Type.INTEGER },
                scores: {
                  type: Type.OBJECT,
                  properties: {
                    character: { type: Type.INTEGER },
                    outfit: { type: Type.INTEGER },
                    location: { type: Type.INTEGER },
                    styleColor: { type: Type.INTEGER }
                  },
                  required: ["character", "outfit", "location", "styleColor"]
                },
                driftIssuesVi: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                },
                fixPromptPatchEn: { type: Type.STRING }
              },
              required: ["overallScore", "scores", "driftIssuesVi", "fixPromptPatchEn"]
            }
          }
        });
        const rawText = (response.text || "").trim();
        if (!rawText) {
          res.status(502).json({ error: "Gemini Vision kh\xF4ng tr\u1EA3 v\u1EC1 k\u1EBFt qu\u1EA3 ph\xE2n t\xEDch." });
          return;
        }
        let parsed;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          const jsonMatch = rawText.match(/\{[\s\S]*\}/);
          if (!jsonMatch) {
            res.status(502).json({ error: "Kh\xF4ng th\u1EC3 \u0111\u1ECDc JSON ki\u1EC3m duy\u1EC7t t\u1EEB Gemini Vision." });
            return;
          }
          parsed = JSON.parse(jsonMatch[0]);
        }
        const audit = normalizeVisionAuditResponse(parsed, {
          slotKey: payload.slotKey,
          sceneNumber: payload.sceneNumber,
          shotCode: payload.shotCode
        });
        res.status(200).json({ audit });
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        if (err?.code === "MISSING_API_KEY") {
          res.status(503).json({ error: "Ch\u01B0a c\u1EA5u h\xECnh GEMINI_API_KEY tr\xEAn m\xE1y ch\u1EE7 \u0111\u1EC3 ch\u1EA1y ki\u1EC3m duy\u1EC7t AI Vision." });
          return;
        }
        if (isQuota429Error(err)) {
          const quota = formatGeminiQuotaErrorMessage("gemini-4-hydrogen", err);
          res.status(429).json({ error: quota.message, quotaDetails: quota.details });
          return;
        }
        const cleanMsg = extractCleanGeminiRpcMessage(rawMsg);
        res.status(500).json({ error: `L\u1ED7i ki\u1EC3m duy\u1EC7t AI Vision: ${cleanMsg}` });
      }
    }
  );
  router.post(
    "/testing/run-three-agents-suite",
    requireAuth,
    async (req, res) => {
      try {
        const body = req.body || {};
        const { runThreeAgentsVerificationSuite } = await import("./threeAgentsTestSuite-FTLIAT7Q.js");
        const report = await runThreeAgentsVerificationSuite({
          mode: body.mode === "live_api" ? "live_api" : "mock",
          sourceMode: body.sourceMode === "selected_channel" ? "selected_channel" : "sandbox_12_steps",
          customChannelContext: body.customChannelContext
        });
        res.status(200).json(report);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : "Kh\xF4ng th\u1EC3 th\u1EF1c thi b\u1ED9 ki\u1EC3m th\u1EED to\xE0n tr\xECnh 12 Agent."
        });
      }
    }
  );
}
export {
  attachMediaAndBudgetRoutes,
  shouldRetryGeminiTtsError
};
