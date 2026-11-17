import {
  PRODUCTION_MODES_CONFIG,
  ProductionModeId,
  ProductionModeRules
} from '../config/productionModes.config';
import { ChannelBudgetConfig } from '../types/domain';
import { getChannelBudgetConfigServer, listChannelMediaJobsServer } from './budgetLedger';

export interface ModeGateCheckInput {
  ownerId: string;
  channelId: string;
  itemId: string;
  mediaKind: 'image' | 'voice' | 'music' | 'video';
  requestedResolution?: '360p' | '720p' | '1080p';
  requestedDurationSec?: number;
  requestedTtsModel?: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts';
  sceneNumber?: number | null;
  hasApproved360pDraftForScene?: boolean;
}

export interface ModeGateDecision {
  allowed: boolean;
  httpStatus: 200 | 403 | 422;
  productionMode: ProductionModeId;
  modeRules: ProductionModeRules;
  budgetConfig: ChannelBudgetConfig;
  effectiveResolution: '360p' | '720p' | '1080p';
  effectiveDurationSec: number;
  effectiveTtsModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts';
  reasonVi?: string;
  errorCode?:
    | 'MANUAL_MODE_ONLY'
    | 'HIGH_RES_LOCKED'
    | 'DRAFT_360P_REQUIRED_FIRST'
    | 'REVISION_LIMIT_EXCEEDED'
    | 'PREMIUM_TTS_LOCKED';
}

/**
 * `modeGate` trên Server (Mục 5.2):
 * Luôn tự đọc `productionMode` từ `budgetConfig/current` trên server (không tin tham số mode từ trình duyệt)
 * để quyết định xem loại Media được phép gọi Gemini API hay phải đi qua luồng Thủ công Google AI Pro.
 */
export async function evaluateModeGateServer(
  input: ModeGateCheckInput
): Promise<ModeGateDecision> {
  const budgetConfig = await getChannelBudgetConfigServer(input.ownerId, input.channelId);
  const modeId: ProductionModeId =
    budgetConfig.productionMode && PRODUCTION_MODES_CONFIG[budgetConfig.productionMode]
      ? budgetConfig.productionMode
      : 'manual_all';
  const rules = PRODUCTION_MODES_CONFIG[modeId];

  const pathForKind = rules.paths[input.mediaKind];
  if (pathForKind === 'manual') {
    return {
      allowed: false,
      httpStatus: 403,
      productionMode: modeId,
      modeRules: rules,
      budgetConfig,
      effectiveResolution: rules.defaultVideoResolution,
      effectiveDurationSec: Math.min(input.requestedDurationSec || 6, rules.maxClipDurationSec),
      effectiveTtsModel: rules.defaultTtsModel,
      errorCode: 'MANUAL_MODE_ONLY',
      reasonVi: `Kênh đang ở chế độ "${rules.nameVi}": hạng mục "${input.mediaKind.toUpperCase()}" được cấu hình dùng gói Google AI Pro Thủ công ($0 phí API). Hãy bấm "Sao chép Prompt" và mở Gemini Web / Google Flow / Google Whisk, hoặc đổi Chế độ Sản xuất nếu muốn gọi API.`
    };
  }

  let effectiveResolution: '360p' | '720p' | '1080p' =
    input.requestedResolution || rules.defaultVideoResolution;
  const effectiveDurationSec = Math.max(
    2,
    Math.min(input.requestedDurationSec || 6, rules.maxClipDurationSec)
  );
  let effectiveTtsModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts' =
    input.requestedTtsModel || rules.defaultTtsModel;

  if (input.mediaKind === 'voice') {
    if (
      effectiveTtsModel === 'gemini-3.8-flash-tts' &&
      !rules.allowPremiumTts &&
      !budgetConfig.allowPremiumTts
    ) {
      effectiveTtsModel = 'gemini-3.8-flash-lite-tts';
    }
  }

  if (input.mediaKind === 'video') {
    if (
      effectiveResolution === '1080p' &&
      (!rules.allowHighResVideo || !budgetConfig.allowHighRes)
    ) {
      return {
        allowed: false,
        httpStatus: 422,
        productionMode: modeId,
        modeRules: rules,
        budgetConfig,
        effectiveResolution: '720p',
        effectiveDurationSec,
        effectiveTtsModel,
        errorCode: 'HIGH_RES_LOCKED',
        reasonVi: `Chế độ "${rules.nameVi}" hiện khóa độ phân giải 1080p để bảo vệ ngân sách. Vui lòng chọn 360p/720p hoặc bật cờ cho phép 1080p trong cấu hình kênh.`
      };
    }

    // Trong controlled_auto: bắt buộc có bản nháp 360p hoàn tất sau mốc effectiveFrom trước khi lên 720p
    const allJobs = await listChannelMediaJobsServer(input.ownerId, input.channelId, input.itemId);
    const effectiveFromMs = Date.parse(budgetConfig.effectiveFrom) || 0;
    const validSceneVideoJobs = allJobs.filter(
      (j) =>
        j.mediaKind === 'video' &&
        j.sceneNumber === (input.sceneNumber ?? null) &&
        j.status === 'completed' &&
        (Date.parse(j.createdAt) || 0) >= effectiveFromMs
    );

    if (rules.requireDraft360pBefore720p && effectiveResolution === '720p') {
      const has360Draft =
        Boolean(input.hasApproved360pDraftForScene) ||
        validSceneVideoJobs.some((j) => j.resolution === '360p');
      if (!has360Draft) {
        return {
          allowed: false,
          httpStatus: 422,
          productionMode: modeId,
          modeRules: rules,
          budgetConfig,
          effectiveResolution: '360p',
          effectiveDurationSec,
          effectiveTtsModel,
          errorCode: 'DRAFT_360P_REQUIRED_FIRST',
          reasonVi: `Chế độ "${rules.nameVi}" yêu cầu tạo bản nháp 360p (rẻ hơn 3 lần) cho Cảnh ${
            input.sceneNumber ?? 1
          } trước khi nâng lên 720p.`
        };
      }
    }

    if (
      rules.maxVideoRevisionsPerScene > 0 &&
      validSceneVideoJobs.length >= rules.maxVideoRevisionsPerScene
    ) {
      return {
        allowed: false,
        httpStatus: 422,
        productionMode: modeId,
        modeRules: rules,
        budgetConfig,
        effectiveResolution,
        effectiveDurationSec,
        effectiveTtsModel,
        errorCode: 'REVISION_LIMIT_EXCEEDED',
        reasonVi: `Đã đạt giới hạn tối đa ${rules.maxVideoRevisionsPerScene} lượt tạo/sửa video API cho Cảnh ${
          input.sceneNumber ?? 1
        } trong chế độ "${rules.nameVi}". Bạn có thể tạo thêm không giới hạn bằng Google Flow rồi kéo thả vào ứng dụng.`
      };
    }
  }

  return {
    allowed: true,
    httpStatus: 200,
    productionMode: modeId,
    modeRules: rules,
    budgetConfig,
    effectiveResolution,
    effectiveDurationSec,
    effectiveTtsModel
  };
}
