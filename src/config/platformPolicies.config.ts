export interface PlatformDisclosureChecklistItem {
  id: string;
  platformKey: 'tiktok' | 'youtube' | 'facebook' | 'instagram' | 'general';
  labelVi: string;
  requiredWhenAiMediaUsed: boolean;
  referenceNoteVi: string;
}

export interface PlatformPostConstraint {
  platformKey: 'tiktok' | 'youtube' | 'facebook' | 'instagram' | 'general';
  nameVi: string;
  maxCaptionChars: number;
  recommendedHookChars: number;
  maxHashtags: number;
  recommendedHashtagsMin: number;
  recommendedHashtagsMax: number;
  policyVersion: string;
  lastVerifiedDate: string;
  disclosureItems: PlatformDisclosureChecklistItem[];
}

export const PLATFORM_POLICIES_VERSION = '2026.11-v2.3';

export const PLATFORM_POST_CONSTRAINTS: Record<
  'tiktok' | 'youtube' | 'facebook' | 'instagram' | 'general',
  PlatformPostConstraint
> = {
  tiktok: {
    platformKey: 'tiktok',
    nameVi: 'TikTok',
    maxCaptionChars: 4000,
    recommendedHookChars: 110,
    maxHashtags: 8,
    recommendedHashtagsMin: 3,
    recommendedHashtagsMax: 5,
    policyVersion: PLATFORM_POLICIES_VERSION,
    lastVerifiedDate: '2026-11-10',
    disclosureItems: [
      {
        id: 'tiktok_aigc_toggle',
        platformKey: 'tiktok',
        labelVi: 'Bật công tắc "Nội dung do AI tạo" (AI-generated content / AIGC) trước khi đăng nếu video có cảnh hoặc giọng nhân vật tạo bằng AI chân thực.',
        requiredWhenAiMediaUsed: true,
        referenceNoteVi: 'Tránh bị hệ thống C2PA/SynthID gỡ phân phối hoặc gắn nhãn vi phạm.'
      },
      {
        id: 'tiktok_no_unverified_claims',
        platformKey: 'tiktok',
        labelVi: 'Không chứa cam kết thu nhập, chữa bệnh hoặc số liệu tài chính chưa kiểm chứng trong 3 giây đầu và trên chữ ảnh bìa.',
        requiredWhenAiMediaUsed: false,
        referenceNoteVi: 'Quy tắc kiểm duyệt nội dung thương mại & giáo dục TikTok.'
      }
    ]
  },
  youtube: {
    platformKey: 'youtube',
    nameVi: 'YouTube (Shorts & Long-form)',
    maxCaptionChars: 5000,
    recommendedHookChars: 100,
    maxHashtags: 15,
    recommendedHashtagsMin: 3,
    recommendedHashtagsMax: 5,
    policyVersion: PLATFORM_POLICIES_VERSION,
    lastVerifiedDate: '2026-11-10',
    disclosureItems: [
      {
        id: 'youtube_altered_content',
        platformKey: 'youtube',
        labelVi: 'Chọn "Có" ở mục "Nội dung đã chỉnh sửa hoặc tổng hợp" (Altered or synthetic content) trong YouTube Studio nếu dùng video Omni/Veo hoặc giọng đọc TTS mô phỏng thực tế.',
        requiredWhenAiMediaUsed: true,
        referenceNoteVi: 'Chính sách bắt buộc của YouTube đối với nội dung tổng hợp.'
      },
      {
        id: 'youtube_hashtag_limit',
        platformKey: 'youtube',
        labelVi: 'Giữ số lượng hashtag từ 3 đến 5 thẻ (tối đa không quá 15 thẻ để tránh bị thuật toán bỏ qua toàn bộ hashtag).',
        requiredWhenAiMediaUsed: false,
        referenceNoteVi: 'Hướng dẫn siêu dữ liệu tìm kiếm YouTube.'
      }
    ]
  },
  facebook: {
    platformKey: 'facebook',
    nameVi: 'Facebook (Reels & Page Post)',
    maxCaptionChars: 2200,
    recommendedHookChars: 125,
    maxHashtags: 6,
    recommendedHashtagsMin: 3,
    recommendedHashtagsMax: 5,
    policyVersion: PLATFORM_POLICIES_VERSION,
    lastVerifiedDate: '2026-11-10',
    disclosureItems: [
      {
        id: 'meta_ai_info_label',
        platformKey: 'facebook',
        labelVi: 'Khai báo nhãn "Thông tin về AI" (AI Info / Made with AI) trong menu đăng bài nếu sử dụng hình ảnh hoặc video photorealistic sinh bởi AI.',
        requiredWhenAiMediaUsed: true,
        referenceNoteVi: 'Meta tự động đọc metadata SynthID/C2PA từ file xuất ra của Google AI.'
      },
      {
        id: 'fb_external_link_in_comment',
        platformKey: 'facebook',
        labelVi: 'Đặt liên kết ngoài (nếu có) ở Bình luận đầu tiên thay vì trong phần mô tả chính để giữ tỷ lệ phân phối tự nhiên.',
        requiredWhenAiMediaUsed: false,
        referenceNoteVi: 'Thực hành tối ưu reach trên Facebook Page & Reels.'
      }
    ]
  },
  instagram: {
    platformKey: 'instagram',
    nameVi: 'Instagram (Reels & Carousel)',
    maxCaptionChars: 2200,
    recommendedHookChars: 125,
    maxHashtags: 5,
    recommendedHashtagsMin: 3,
    recommendedHashtagsMax: 5,
    policyVersion: PLATFORM_POLICIES_VERSION,
    lastVerifiedDate: '2026-11-10',
    disclosureItems: [
      {
        id: 'ig_ai_label_toggle',
        platformKey: 'instagram',
        labelVi: 'Bật nhãn "AI Info" khi đăng Reels/Carousel có hình ảnh hoặc cảnh quay tổng hợp bằng AI.',
        requiredWhenAiMediaUsed: true,
        referenceNoteVi: 'Đồng bộ quy chuẩn minh bạch AI của Meta.'
      }
    ]
  },
  general: {
    platformKey: 'general',
    nameVi: 'Đa nền tảng (Chuẩn chung)',
    maxCaptionChars: 2200,
    recommendedHookChars: 110,
    maxHashtags: 5,
    recommendedHashtagsMin: 3,
    recommendedHashtagsMax: 5,
    policyVersion: PLATFORM_POLICIES_VERSION,
    lastVerifiedDate: '2026-11-10',
    disclosureItems: [
      {
        id: 'general_ai_disclosure',
        platformKey: 'general',
        labelVi: 'Gắn nhãn minh bạch nội dung có hỗ trợ bởi AI (SynthID / AIGC Disclosure) theo quy định của nền tảng đích.',
        requiredWhenAiMediaUsed: true,
        referenceNoteVi: 'Đảm bảo an toàn tài khoản và độ tin cậy với khán giả.'
      }
    ]
  }
};

export function resolvePlatformPolicyConstraint(platformIdOrName?: string): PlatformPostConstraint {
  const norm = String(platformIdOrName || '').toLowerCase();
  if (norm.includes('tiktok') || norm.includes('tik tok')) return PLATFORM_POST_CONSTRAINTS.tiktok;
  if (norm.includes('youtube') || norm.includes('yt') || norm.includes('shorts')) {
    return PLATFORM_POST_CONSTRAINTS.youtube;
  }
  if (norm.includes('facebook') || norm.includes('fb')) return PLATFORM_POST_CONSTRAINTS.facebook;
  if (norm.includes('instagram') || norm.includes('ig') || norm.includes('insta')) {
    return PLATFORM_POST_CONSTRAINTS.instagram;
  }
  return PLATFORM_POST_CONSTRAINTS.general;
}
