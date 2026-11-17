export type ProductionModeId =
  | 'full_auto'
  | 'controlled_auto'
  | 'hybrid_no_video_api'
  | 'hybrid_minimal_api'
  | 'manual_all';

export type MediaPathKind = 'api' | 'manual';

export interface ProductionModeRules {
  id: ProductionModeId;
  nameVi: string;
  taglineVi: string;
  recommendedForGoogleAiPro: boolean;
  paths: {
    image: MediaPathKind;
    voice: MediaPathKind;
    music: MediaPathKind;
    video: MediaPathKind;
  };
  defaultVideoResolution: '360p' | '720p' | '1080p';
  allowHighResVideo: boolean;
  requireDraft360pBefore720p: boolean;
  maxClipDurationSec: number;
  maxVideoRevisionsPerScene: number;
  suggestKeyframeBeforeI2V: boolean;
  defaultTtsModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts';
  allowPremiumTts: boolean;
  maxImagesPerScene: number;
  estimatedMonthlyUsd30Videos: number;
  estimatedSingleVideoUsd: number;
}

export const DEFAULT_PRODUCTION_MODE: ProductionModeId = 'manual_all';

export const PRODUCTION_MODES_CONFIG: Record<ProductionModeId, ProductionModeRules> = {
  manual_all: {
    id: 'manual_all',
    nameVi: 'Tận dụng 100% Gói Google AI Pro (Mặc định · $0 phí Media API)',
    taglineVi:
      '12 Agent văn bản tạo Kịch bản + Storyboard + Prompt Pack 1-click → mở Gemini Web / Google Flow / Google Whisk trong tài khoản Google AI Pro → kéo thả file về tự chèn chữ tiếng Việt (Be Vietnam Pro), ghép Timeline + .srt và lưu lên Google Drive 2TB. Không cần cài Paid API Key.',
    recommendedForGoogleAiPro: true,
    paths: {
      image: 'manual',
      voice: 'manual',
      music: 'manual',
      video: 'manual'
    },
    defaultVideoResolution: '720p',
    allowHighResVideo: true,
    requireDraft360pBefore720p: false,
    maxClipDurationSec: 15,
    maxVideoRevisionsPerScene: 0,
    suggestKeyframeBeforeI2V: true,
    defaultTtsModel: 'gemini-3.8-flash-lite-tts',
    allowPremiumTts: false,
    maxImagesPerScene: 0,
    estimatedMonthlyUsd30Videos: 0.72,
    estimatedSingleVideoUsd: 0.0241
  },
  hybrid_minimal_api: {
    id: 'hybrid_minimal_api',
    nameVi: 'Lai siêu tiết kiệm (TTS API + Ảnh/Nhạc/Video trên Google AI Pro)',
    taglineVi:
      'Tạo giọng đọc chuẩn thời lượng bằng Gemini 3.8 Flash-Lite TTS API, còn Ảnh (Gemini Web/Whisk), Nhạc và Video (Google Flow) tạo miễn phí trên gói Google AI Pro của bạn rồi kéo thả vào Timeline.',
    recommendedForGoogleAiPro: true,
    paths: {
      image: 'manual',
      voice: 'api',
      music: 'manual',
      video: 'manual'
    },
    defaultVideoResolution: '720p',
    allowHighResVideo: false,
    requireDraft360pBefore720p: false,
    maxClipDurationSec: 8,
    maxVideoRevisionsPerScene: 0,
    suggestKeyframeBeforeI2V: true,
    defaultTtsModel: 'gemini-3.8-flash-lite-tts',
    allowPremiumTts: false,
    maxImagesPerScene: 0,
    estimatedMonthlyUsd30Videos: 0.99,
    estimatedSingleVideoUsd: 0.0331
  },
  hybrid_no_video_api: {
    id: 'hybrid_no_video_api',
    nameVi: 'Lai không gọi Video API (Ảnh/TTS/Nhạc API + Video trên Google Flow)',
    taglineVi:
      'Gọi API tạo Ảnh nền không chữ, Giọng đọc TTS và Nhạc nền Lyria; riêng Video tạo bằng Google Flow (1.000 AI credits/tháng trong gói Google AI Pro) để tránh chi phí token video.',
    recommendedForGoogleAiPro: true,
    paths: {
      image: 'api',
      voice: 'api',
      music: 'api',
      video: 'manual'
    },
    defaultVideoResolution: '720p',
    allowHighResVideo: false,
    requireDraft360pBefore720p: false,
    maxClipDurationSec: 8,
    maxVideoRevisionsPerScene: 0,
    suggestKeyframeBeforeI2V: true,
    defaultTtsModel: 'gemini-3.8-flash-lite-tts',
    allowPremiumTts: false,
    maxImagesPerScene: 1,
    estimatedMonthlyUsd30Videos: 7.24,
    estimatedSingleVideoUsd: 0.2413
  },
  controlled_auto: {
    id: 'controlled_auto',
    nameVi: 'Tự động có kiểm soát (Bắt buộc nháp 360p trước 720p)',
    taglineVi:
      'Tất cả qua API nhưng khóa cứng 1080p/4K, bắt buộc duyệt bản nháp 360p trước khi nâng lên 720p, giới hạn tối đa 8 giây/clip và tối đa 2 lượt sửa/cảnh.',
    recommendedForGoogleAiPro: false,
    paths: {
      image: 'api',
      voice: 'api',
      music: 'api',
      video: 'api'
    },
    defaultVideoResolution: '360p',
    allowHighResVideo: false,
    requireDraft360pBefore720p: true,
    maxClipDurationSec: 8,
    maxVideoRevisionsPerScene: 2,
    suggestKeyframeBeforeI2V: true,
    defaultTtsModel: 'gemini-3.8-flash-lite-tts',
    allowPremiumTts: false,
    maxImagesPerScene: 2,
    estimatedMonthlyUsd30Videos: 94.68,
    estimatedSingleVideoUsd: 3.1561
  },
  full_auto: {
    id: 'full_auto',
    nameVi: 'Tự động tối đa (Full API 720p/1080p)',
    taglineVi:
      'Tự động hóa toàn bộ Ảnh, Giọng đọc, Nhạc và Video Omni 1.2 Flash qua Gemini API. Yêu cầu Paid API Key và ngân sách kênh.',
    recommendedForGoogleAiPro: false,
    paths: {
      image: 'api',
      voice: 'api',
      music: 'api',
      video: 'api'
    },
    defaultVideoResolution: '720p',
    allowHighResVideo: true,
    requireDraft360pBefore720p: false,
    maxClipDurationSec: 8,
    maxVideoRevisionsPerScene: 5,
    suggestKeyframeBeforeI2V: false,
    defaultTtsModel: 'gemini-3.8-flash-tts',
    allowPremiumTts: true,
    maxImagesPerScene: 4,
    estimatedMonthlyUsd30Videos: 157.88,
    estimatedSingleVideoUsd: 5.2627
  }
};

export interface SafeZoneSpec {
  aspectRatio: '9:16' | '16:9' | '1:1' | '4:5';
  width: number;
  height: number;
  safeTopPx: number;
  safeBottomPx: number;
  safeLeftPx: number;
  safeRightPx: number;
  labelVi: string;
}

export const SAFE_ZONES: Record<'9:16' | '16:9' | '1:1' | '4:5', SafeZoneSpec> = {
  '9:16': {
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
    safeTopPx: 250,
    safeBottomPx: 420,
    safeLeftPx: 72,
    safeRightPx: 140,
    labelVi: 'Dọc 9:16 (TikTok / Reels / Shorts — né UI đỉnh 250px & đáy 420px)'
  },
  '16:9': {
    aspectRatio: '16:9',
    width: 1920,
    height: 1080,
    safeTopPx: 90,
    safeBottomPx: 140,
    safeLeftPx: 120,
    safeRightPx: 120,
    labelVi: 'Ngang 16:9 (YouTube Long-form — vùng an toàn chữ tiêu chuẩn)'
  },
  '1:1': {
    aspectRatio: '1:1',
    width: 1080,
    height: 1080,
    safeTopPx: 96,
    safeBottomPx: 120,
    safeLeftPx: 80,
    safeRightPx: 80,
    labelVi: 'Vuông 1:1 (Bài đăng Feed / Carousel)'
  },
  '4:5': {
    aspectRatio: '4:5',
    width: 1080,
    height: 1350,
    safeTopPx: 110,
    safeBottomPx: 150,
    safeLeftPx: 80,
    safeRightPx: 80,
    labelVi: 'Chân dung 4:5 (Facebook / Instagram Feed tối ưu diện tích)'
  }
};

export interface ManualExternalToolLink {
  id: 'gemini_web' | 'google_flow' | 'google_whisk' | 'google_drive';
  name: string;
  url: string;
  badgeVi: string;
  descriptionVi: string;
}

export const MANUAL_TOOL_LINKS: ManualExternalToolLink[] = [
  {
    id: 'gemini_web',
    name: 'Gemini Web (Google AI Pro)',
    url: 'https://gemini.google.com/app',
    badgeVi: 'Tạo Ảnh Nano Banana & Nhạc Lyria',
    descriptionVi:
      'Dán Prompt Ảnh nền (không chữ) hoặc Prompt Nhạc vào Gemini Web bằng tài khoản Google AI Pro, tải file về và kéo thả vào ô bên dưới.'
  },
  {
    id: 'google_flow',
    name: 'Google Flow (Veo Video Studio)',
    url: 'https://labs.google/fx/vi/tools/flow',
    badgeVi: '1.000 AI Credits/tháng trong AI Pro',
    descriptionVi:
      'Công cụ dựng cảnh điện ảnh & Image-to-Video chính thức trong gói Google AI Pro. Tải ảnh tĩnh Keyframe lên Flow + dán Prompt Chuyển động để xuất MP4.'
  },
  {
    id: 'google_whisk',
    name: 'Google Whisk (Remix & Đồng nhất Nhân vật)',
    url: 'https://labs.google/fx/tools/whisk',
    badgeVi: 'Giữ đồng nhất chủ thể / bối cảnh',
    descriptionVi:
      'Kết hợp ảnh nhân vật (Subject) + bối cảnh (Scene) + phong cách (Style) không cần prompt phức tạp, rất hợp cho chuỗi Storyboard nhiều cảnh.'
  },
  {
    id: 'google_drive',
    name: 'Google Drive (2 TB Google AI Pro)',
    url: 'https://drive.google.com/drive/my-drive',
    badgeVi: 'Lưu trữ đám mây 2 TB',
    descriptionVi:
      'Toàn bộ ảnh đã đóng dấu chữ tiếng Việt, voiceover, video clip, phụ đề .srt và assembly_manifest.json được đồng bộ vào thư mục Channel Studio.'
  }
];
