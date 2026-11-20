import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Globe,
  Layers,
  Search
} from 'lucide-react';
import { AgentResultPayload } from '../types/domain';
import {
  classifyOutputFieldGridSpan,
  OutputLayerFilterMode
} from '../utils/contextBuilder';
import {
  buildGoogleSearchLookupUrl,
  classifySourcesForDisplay,
  normalizeAndValidateExternalUrl
} from '../utils/groundingSources';

const FIELD_LABELS_VI: Record<string, string> = {
  niche_summary: 'Tóm tắt toàn cảnh ngách',
  audience_pain_points: 'Nỗi đau & Vấn đề của khán giả',
  audience_pains: 'Nỗi đau & Vấn đề của khán giả',
  content_angles: '20 Góc tiếp cận nội dung đề xuất',
  angles_20: '20 Góc tiếp cận nội dung đề xuất',
  competitors: 'Phân tích đối thủ & Khoảng trống nội dung',
  format_trends: 'Xu hướng định dạng trên nền tảng',
  platform_fit: 'Mức độ phù hợp với nền tảng',
  content_opportunities: 'Cơ hội nội dung trọng tâm',
  audience_persona: 'Chân dung khán giả mục tiêu',
  positioning: 'Tuyên bố định vị kênh',
  name_options: 'Phương án đặt tên kênh',
  slogan: 'Khẩu hiệu (Slogan)',
  tone_guide: 'Hướng dẫn giọng văn & Phong cách',
  pillars: 'Trụ cột nội dung',
  profile_setup: 'Thiết lập hồ sơ trên nền tảng',
  display_name: 'Tên hiển thị',
  bio: 'Tiểu sử',
  avatar_cover_notes: 'Ghi chú ảnh đại diện & ảnh bìa',
  format_mix: 'Tỷ lệ kết hợp định dạng',
  roadmap: 'Lộ trình 30 - 60 - 90 ngày',
  d30: 'Giai đoạn 30 ngày đầu',
  d60: 'Giai đoạn 60 ngày',
  d90: 'Giai đoạn 90 ngày',
  days_30: 'Giai đoạn 30 ngày đầu',
  days_60: 'Giai đoạn 60 ngày',
  days_90: 'Giai đoạn 90 ngày',
  goal: 'Mục tiêu',
  kpis: 'Chỉ số đo lường (KPI ước tính)',
  metric_id: 'Mã chỉ số',
  target: 'Mục tiêu ước tính',
  id: 'Mã',
  title: 'Tiêu đề / Góc tiếp cận',
  hook_idea: 'Ý tưởng mở đầu (Hook)',
  why_it_works: 'Lý do hiệu quả',
  suggested_format_id: 'Định dạng gợi ý',
  name: 'Tên',
  url: 'Liên kết',
  format: 'Định dạng',
  frequency: 'Tần suất đăng',
  what_works: 'Điểm mạnh hiệu quả',
  strengths: 'Điểm mạnh hiệu quả',
  gap: 'Khoảng trống có thể khai thác',
  gaps: 'Khoảng trống có thể khai thác',
  ratio: 'Tỷ lệ',
  ratio_percent: 'Tỷ lệ (%)',
  description: 'Mô tả chi tiết',
  format_id: 'Mã định dạng',
  summary: 'Tóm tắt',
  ideas: 'Danh sách 30 ý tưởng cốt lõi',
  idea: 'Ý tưởng nội dung',
  pillar: 'Trụ cột nội dung',
  calendar: 'Lịch đăng 30 ngày',
  day: 'Ngày',
  idea_id: 'Mã ý tưởng',
  topic: 'Chủ đề triển khai',
  key_message: 'Thông điệp cốt lõi duy nhất',
  story_beats: 'Các nhịp triển khai kịch bản',
  evidence: 'Dẫn chứng & Ví dụ thực tế',
  hooks: '3 Phương án mở đầu (Hooks)',
  script: 'Kịch bản chi tiết 5 phần',
  hook: '1. Mở đầu (Hook)',
  problem: '2. Nêu vấn đề (Problem)',
  main: '3. Nội dung chính (Main)',
  climax: '4. Điểm nhấn cao trào (Climax)',
  cta: '5. Kêu gọi hành động (CTA)',
  on_screen_captions: 'Chữ & Phụ đề trên màn hình (Xem tắt tiếng)',
  caption_options: '5 Phương án mô tả / Bài viết đính kèm (Caption)',
  cover_text: 'Chữ trên ảnh bìa / Khung hình đầu',
  hashtags_or_keywords: 'Từ khóa tìm kiếm & Hashtag',
  pinned_or_first_comment: 'Bình luận ghim / Bình luận đầu tiên',
  discussion_question: 'Câu hỏi khơi gợi thảo luận',
  rationale: 'Lý giải tối ưu đóng gói',
  shot_list: 'Danh sách cảnh quay / Bố cục chi tiết',
  scene: 'Cảnh / Phân đoạn',
  visual: 'Hình ảnh / Góc máy',
  audio_or_dialogue: 'Lời thoại / Âm thanh',
  on_screen_text: 'Vị trí chữ hiển thị vùng an toàn',
  aspect_ratio_and_length: 'Tỷ lệ khung hình & Thời lượng khuyến nghị',
  music_notes: 'Ghi chú âm nhạc & Hiệu ứng âm thanh',
  tools: 'Thiết bị & Phần mềm sử dụng',
  checklist: 'Checklist trước - trong - sau sản xuất',
  batch_plan: 'Kế hoạch gom nhóm sản xuất hàng loạt (Batch)',
  scores: 'Bảng điểm 5 tiêu chí kiểm duyệt (Thang 10)',
  appeal: 'Sức hút mở đầu & Giữ chân',
  honesty: 'Trung thực (Không bịa số liệu)',
  originality: 'Nguyên bản (Không sao chép)',
  policy: 'Tuân thủ chính sách nền tảng',
  total: 'Điểm trung bình tổng',
  pass: 'Kết quả đạt chuẩn xuất bản',
  issues: 'Các vấn đề phát hiện',
  severity: 'Mức độ',
  text: 'Chi tiết vấn đề',
  required_fixes: 'Yêu cầu chỉnh sửa bắt buộc',
  agent_to_redo: 'Agent cần chạy lại để khắc phục',
  winning_patterns: 'Quy luật nội dung thắng rút ra từ số liệu',
  pattern: 'Quy luật / Mô hình hiệu quả',
  diagnosis: 'Chẩn đoán tổng quan sức khỏe kênh',
  bottleneck: 'Điểm nghẽn lớn nhất hiện tại',
  metric_findings: 'Nhận xét chi tiết theo từng chỉ số',
  note: 'Nhận xét',
  top3_changes: '3 Thay đổi ưu tiên cao nhất chu kỳ tới',
  change: 'Thay đổi đề xuất',
  hypothesis: 'Giả thuyết kiểm chứng',
  how_to_test: 'Cách đo lường & Kiểm chứng',
  scale_readiness: 'Đánh giá mức độ sẵn sàng mở rộng (Scale)',
  ready: 'Sẵn sàng mở rộng',
  reasons: 'Lý do đạt / chưa đạt',
  missing: 'Điều kiện còn thiếu',
  kept_core: 'Giá trị cốt lõi giữ lại từ nguồn',
  adapted_content: 'Nội dung đã chuyển đổi cho nền tảng đích',
  handoff_package: 'Gói bàn giao chiến lược sang nền tảng đích',
  persona: 'Chân dung khán giả nền tảng đích',
  hook_library: 'Thư viện Hook chuyển đổi',
  adjustments_needed: 'Các điều chỉnh cần thiết',
  plan30: 'Kế hoạch nội dung khởi đầu từ Thư viện thắng',
  source_win_id: 'Mã bài thắng gốc',
  audience_bridge: 'Cách dẫn khán giả sang kênh mới hợp chính sách',
  changes_table: 'Bảng đối chiếu Giữ nguyên vs Thay đổi',
  kept: 'Phần giữ nguyên (Core)',
  changed: 'Phần viết lại (Platform)',
  reason: 'Lý do điều chỉnh',
  missing_profile_info: 'Thông tin hồ sơ còn thiếu',
  voiceover_clean: 'Lời đọc thuần sạch cho TTS (Không ghi chú sân khấu)',
  visual_style_guide: 'Hướng dẫn bảng màu, ánh sáng & phong cách thị giác',
  visual_concept: 'Ý tưởng thị giác & Phong cách hình ảnh chủ đạo',
  color_palette: 'Bảng màu chủ đạo (Hex)',
  character_consistency_notes: 'Ghi chú giữ đồng nhất nhân vật & bối cảnh',
  typography_style: 'Phong cách chữ tiếng Việt trên ảnh',
  cover_image: 'Thiết kế Ảnh bìa / Khung hình đầu (Cover)',
  scene_images: 'Storyboard hình ảnh theo từng cảnh',
  base_prompt_en: 'Prompt tạo ảnh gốc bằng tiếng Anh (Không chữ)',
  text_position: 'Vị trí đặt chữ an toàn (Safe Zone)',
  composition_notes: 'Ghi chú bố cục & điểm nhấn thị giác',
  visual_goal: 'Mục tiêu thị giác của cảnh',
  thumbnail_prompts: 'Phương án Ảnh bìa (Thumbnail Prompts)',
  scene_image_prompts: 'Danh sách Prompt Ảnh minh họa theo từng cảnh',
  aspect_ratio: 'Tỷ lệ khung hình',
  prompt_en: 'Câu lệnh Prompt tạo ảnh/nhạc (Tiếng Anh)',
  overlay_text_vi: 'Chữ tiếng Việt đóng lên khung hình (Canvas)',
  safe_zone_note: 'Ghi chú vùng an toàn hiển thị',
  purpose: 'Mục đích sử dụng trong video',
  pacing_plan: 'Kế hoạch nhịp dựng & giữ chân người xem',
  audio_direction: 'Chỉ dẫn cảm xúc giọng đọc & cân bằng âm thanh',
  voiceover: 'Kịch bản thu âm Giọng đọc (TTS)',
  voice_preset: 'Giọng đọc AI đề xuất (Preset)',
  speaking_style_prompt: 'Chỉ dẫn ngữ điệu & tốc độ đọc',
  clean_text_vi: 'Lời thoại tiếng Việt sạch dấu cho TTS',
  estimated_duration_sec: 'Thời lượng ước tính (Giây)',
  edit_strategy: 'Chiến lược nhịp dựng & giữ chân (3 giây đầu)',
  audio_mastering_plan: 'Kế hoạch cắt khoảng lặng & Auto-Ducking',
  master_specs: 'Thông số kỹ thuật bản dựng Master',
  target_fps: 'Tốc độ khung hình (FPS)',
  resolution_preset: 'Độ phân giải đầu ra',
  estimated_final_duration_sec: 'Tổng thời lượng sau cắt dựng (Giây)',
  silence_trim_ms: 'Ngưỡng nén khoảng lặng tối đa (ms)',
  timeline_cuts: 'Bảng điểm cắt EDL & Hiệu ứng từng cảnh',
  start_sec: 'Bắt đầu (s)',
  end_sec: 'Kết thúc (s)',
  visual_source_preference: 'Nguồn hình ưu tiên',
  camera_effect: 'Hiệu ứng máy (Ken Burns)',
  zoom_intensity: 'Cường độ Zoom',
  transition_in: 'Chuyển cảnh đầu vào',
  transition_duration_sec: 'Thời lượng chuyển cảnh (s)',
  overlay_caption_vi: 'Phụ đề tiếng Việt vùng an toàn',
  caption_position: 'Vị trí phụ đề (Safe Zone)',
  sfx_cue: 'Hiệu ứng âm thanh điểm nhấn (SFX)',
  caption_styling: 'Thiết kế chữ phụ đề tiếng Việt',
  font_family: 'Phông chữ phụ đề',
  font_weight: 'Độ đậm chữ',
  text_color: 'Màu chữ',
  stroke_color: 'Màu viền chữ',
  background_scrim_opacity: 'Độ mờ nền khung phụ đề',
  highlight_keywords_vi: 'Từ khóa nhấn mạnh trên phụ đề',
  nle_export_notes: 'Hướng dẫn mở gói dự án (.SRT / EDL / FCPXML)',
  background_music: 'Cấu hình Nhạc nền (Lyria 3 & Auto-Ducking)',
  lyria_prompt_en: 'Prompt tạo nhạc nền Instrumental (Lyria 3)',
  ducking_gain: 'Mức âm lượng nhạc khi có giọng đọc (Auto-Ducking)',
  scene_clips: 'Danh sách cảnh Video & Motion Prompt',
  spoken_line_vi: 'Câu thoại khớp với cảnh',
  on_screen_caption_vi: 'Phụ đề tiếng Việt trên màn hình',
  assembly_notes: 'Hướng dẫn ghép Timeline đa lớp & xuất phụ đề .SRT',
  editing_rhythm: 'Nhịp dựng phim & Chuyển cảnh',
  audio_mood: 'Tông cảm xúc âm thanh & Nhạc nền',
  voice_persona: 'Chất giọng đọc đề xuất',
  total_estimated_duration_sec: 'Tổng thời lượng ước tính (Giây)',
  video_clips: 'Danh sách Video Clip chuyển động theo cảnh',
  duration_sec: 'Thời lượng (Giây)',
  motion_prompt_en: 'Câu lệnh chuyển động Video (Motion Prompt)',
  camera_movement: 'Chuyển động máy quay',
  source_image_scene: 'Cảnh ảnh tĩnh gốc đối chiếu',
  voiceover_segments: 'Phân đoạn lời đọc Voiceover tiếng Việt',
  text_vi: 'Lời đọc tiếng Việt',
  voice_name: 'Giọng đọc AI (Voice)',
  pace_note: 'Ghi chú nhịp đọc & Ngắt nghỉ',
  music_prompt: 'Cấu hình Nhạc nền (BGM & Auto-Ducking)',
  bpm: 'Nhịp độ (BPM)',
  mood: 'Cảm xúc âm nhạc',
  ducking_db: 'Mức hạ âm lượng nhạc khi có giọng nói (dB)',
  assembly_timeline: 'Bản đồ ghép Timeline đa lớp',
  time_range: 'Mốc thời gian',
  visual_layer: 'Lớp hình ảnh / Video',
  audio_layer: 'Lớp âm thanh / Lời thoại',
  subtitle_vi: 'Phụ đề tiếng Việt (.SRT)',
  transition: 'Hiệu ứng chuyển cảnh',
  publish_summary: 'Tóm tắt chiến lược xuất bản bài đăng',
  cross_post_notes: 'Ghi chú điều chỉnh khi đăng chéo đa nền tảng',
  target_audience_reminder: 'Nhắc nhở tệp khán giả mục tiêu',
  final_title_or_hook: 'Tiêu đề chính / Câu mở đầu trước nút Xem thêm',
  final_caption: 'Nội dung bài đăng hoàn chỉnh (Sẵn sàng sao chép)',
  final_title_or_caption: 'Tiêu đề / Bài viết xuất bản hoàn chỉnh',
  caption_ab_variants: 'Phương án A/B Testing tiêu đề & mở đầu',
  hashtags: 'Bộ Hashtag chuẩn hóa theo nền tảng',
  first_comment: 'Nội dung bình luận đầu tiên / Bình luận ghim',
  first_comment_seeded: 'Bình luận đầu tiên (Seeding / Ghim)',
  best_posting_window: 'Khung giờ đăng đề xuất (Tham khảo)',
  best_publish_Slot: 'Khung giờ vàng đề xuất đăng bài',
  engagement_reply_templates: 'Mẫu phản hồi bình luận tăng tương tác đầu giờ',
  scenario: 'Tình huống bình luận của khán giả',
  reply: 'Câu trả lời gợi ý',
  pre_publish_checks: 'Danh sách kiểm tra cuối cùng trước khi bấm Đăng',
  pre_publish_checklist: 'Checklist rà soát lần cuối trước khi bấm Đăng',
  character_count: 'Thống kê giới hạn ký tự & Hashtag (Tự động tính)',
  ai_disclosure_checklist: 'Checklist nhãn minh bạch nội dung AI theo nền tảng',
  policy_warnings: 'Cảnh báo tuân thủ giới hạn nền tảng (Tự động kiểm tra)'
};

function formatKeyLabel(key: string): string {
  if (FIELD_LABELS_VI[key]) return FIELD_LABELS_VI[key];
  return key
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function isEmptyValue(val: unknown): boolean {
  if (val === null || val === undefined || val === '') return true;
  if (Array.isArray(val)) return val.length === 0;
  if (typeof val === 'object') return Object.keys(val as Record<string, unknown>).length === 0;
  return false;
}

function CopyBlockButton({
  value,
  label,
  fieldKey
}: {
  value: unknown;
  label: string;
  fieldKey?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <button
      type="button"
      data-copy-btn="true"
      data-testid={fieldKey ? `copy-field-btn-${fieldKey}` : undefined}
      onClick={handleCopy}
      aria-label={`Sao chép ${label}`}
      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded transition-all whitespace-nowrap shrink-0"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
      <span>{copied ? 'Đã chép' : 'Sao chép'}</span>
    </button>
  );
}

function RenderStructuredCellValue({
  cellKey,
  value,
  rowContext,
  platformName
}: {
  cellKey: string;
  value: unknown;
  rowContext?: Record<string, unknown>;
  platformName?: string;
}) {
  const rawStr = value === null || value === undefined ? '' : String(value).trim();
  const isUrlField =
    cellKey === 'url' || cellKey === 'uri' || cellKey === 'link' || cellKey.endsWith('_url');

  if (isUrlField || /^https?:\/\//i.test(rawStr)) {
    const check = normalizeAndValidateExternalUrl(rawStr);
    if (check.valid) {
      let shortPath = check.domain;
      try {
        const parsed = new URL(check.normalizedUrl);
        const pathPreview = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
        shortPath =
          pathPreview.length > 26
            ? `${check.domain}${pathPreview.slice(0, 24)}…`
            : `${check.domain}${pathPreview}`;
      } catch {
        shortPath = check.domain;
      }
      return (
        <a
          href={check.normalizedUrl}
          target="_blank"
          rel="noopener noreferrer"
          title={check.normalizedUrl}
          className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 hover:underline font-medium break-all"
        >
          <ExternalLink className="w-3 h-3 shrink-0" />
          <span>{shortPath}</span>
        </a>
      );
    }

    if (isUrlField) {
      const entityName = String(rowContext?.name || rowContext?.title || '').trim();
      if (entityName) {
        const searchUrl = buildGoogleSearchLookupUrl(entityName, platformName);
        return (
          <div className="flex flex-col gap-0.5">
            <span className="text-[11px] text-slate-400">Chưa có link trực tiếp</span>
            <a
              href={searchUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={`Tìm "${entityName}" trên Google`}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:text-indigo-900 hover:underline whitespace-nowrap"
            >
              <Search className="w-3 h-3 shrink-0" />
              <span>Tìm trên Google</span>
            </a>
          </div>
        );
      }
      return <span className="text-xs text-slate-400">Chưa có link xác thực</span>;
    }
  }

  return <>{typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '')}</>;
}

function RenderValue({
  fieldKey,
  value,
  platformName
}: {
  fieldKey: string;
  value: unknown;
  platformName?: string;
}) {
  const [isExpanded, setIsExpanded] = useState(false);

  if (isEmptyValue(value)) return null;

  // Chuỗi hoặc số hoặc boolean
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return (
      <div
        id={`output-field-${fieldKey}`}
        data-output-field={fieldKey}
        data-output-card={fieldKey}
        className="p-2.5 sm:p-3.5 bg-white border border-slate-200 rounded-lg transition-all duration-300 scroll-mt-24 min-w-0"
      >
        <div className="flex items-center justify-between gap-2 mb-1.5 min-w-0">
          <h5 className="text-xs font-semibold text-slate-600 min-w-0 [overflow-wrap:anywhere]">{formatKeyLabel(fieldKey)}</h5>
          <CopyBlockButton value={value} label={formatKeyLabel(fieldKey)} fieldKey={fieldKey} />
        </div>
        <p className="text-xs sm:text-sm text-slate-900 whitespace-pre-wrap leading-relaxed min-w-0 [overflow-wrap:anywhere]">{String(value)}</p>
      </div>
    );
  }

  // Mảng (tự động thu gọn ở 5 phần tử đầu nếu danh sách dài > 5 mục để tránh phải cuộn trang dài)
  if (Array.isArray(value)) {
    const first = value[0];
    const COLLAPSE_THRESHOLD = 5;
    const canCollapse = value.length > COLLAPSE_THRESHOLD;
    const visibleItems = canCollapse && !isExpanded ? value.slice(0, COLLAPSE_THRESHOLD) : value;

    // Mảng chuỗi / số -> danh sách
    if (typeof first === 'string' || typeof first === 'number') {
      return (
        <div
          id={`output-field-${fieldKey}`}
          data-output-field={fieldKey}
          data-output-card={fieldKey}
          className="p-2.5 sm:p-3.5 bg-white border border-slate-200 rounded-lg transition-all duration-300 scroll-mt-24 min-w-0"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <h5 className="text-xs font-semibold text-slate-600">
              {formatKeyLabel(fieldKey)} ({value.length})
            </h5>
            <div className="flex items-center gap-1.5">
              {canCollapse && (
                <button
                  type="button"
                  data-testid={`toggle-expand-${fieldKey}`}
                  onClick={() => setIsExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors"
                >
                  {isExpanded ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span>Thu gọn</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>Xem cả {value.length} mục</span>
                    </>
                  )}
                </button>
              )}
              <CopyBlockButton
                value={value.join('\n- ')}
                label={formatKeyLabel(fieldKey)}
                fieldKey={fieldKey}
              />
            </div>
          </div>
          <ul className="space-y-1.5 list-disc list-inside text-sm text-slate-800">
            {visibleItems.map((item, idx) => (
              <li key={idx} className="leading-relaxed">
                {String(item)}
              </li>
            ))}
          </ul>
          {canCollapse && !isExpanded && (
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="mt-2 text-xs font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Hiện thêm {value.length - COLLAPSE_THRESHOLD} mục còn lại...</span>
            </button>
          )}
        </div>
      );
    }

    // Mảng object -> bảng nếu các trường đều là kiểu nguyên thủy, hoặc danh sách thẻ nếu phức tạp
    if (first && typeof first === 'object' && !Array.isArray(first)) {
      const sampleKeys = Object.keys(first as Record<string, unknown>);
      const allPrimitive = value.every((row) =>
        sampleKeys.every((k) => {
          const cell = (row as Record<string, unknown>)[k];
          return typeof cell !== 'object' || cell === null;
        })
      );

      if (allPrimitive && sampleKeys.length <= 6) {
        const tableMinWidthClass =
          sampleKeys.length <= 2
            ? 'min-w-[270px]'
            : sampleKeys.length <= 4
              ? 'min-w-[420px]'
              : 'min-w-[540px]';
        return (
          <div
            id={`output-field-${fieldKey}`}
            data-output-field={fieldKey}
            data-output-card={fieldKey}
            className="p-2.5 sm:p-3.5 bg-white border border-slate-200 rounded-lg overflow-hidden transition-all duration-300 scroll-mt-24 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2 min-w-0">
              <h5 className="text-xs font-semibold text-slate-600 min-w-0 [overflow-wrap:anywhere]">
                {formatKeyLabel(fieldKey)} ({value.length})
              </h5>
              <div className="flex items-center gap-1.5 shrink-0">
                {canCollapse && (
                  <button
                    type="button"
                    data-testid={`toggle-expand-${fieldKey}`}
                    onClick={() => setIsExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors"
                  >
                    {isExpanded ? (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" />
                        <span>Thu gọn (5 dòng)</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3.5 h-3.5" />
                        <span>Xem cả {value.length} dòng</span>
                      </>
                    )}
                  </button>
                )}
                <CopyBlockButton value={value} label={formatKeyLabel(fieldKey)} fieldKey={fieldKey} />
              </div>
            </div>
            {sampleKeys.length >= 3 && (
              <div className="md:hidden mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
                <span>↔ Vuốt ngang để xem đầy đủ các cột dữ liệu</span>
                <span className="font-mono text-slate-400">{sampleKeys.length + 1} cột</span>
              </div>
            )}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className={`w-full ${tableMinWidthClass} text-left border-collapse text-xs sm:text-sm`}>
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-200 text-xs text-slate-600">
                    <th className="py-2 px-2.5 sm:px-3 font-semibold w-9 whitespace-nowrap sticky-col-th">#</th>
                    {sampleKeys.map((k) => (
                      <th key={k} data-output-field={k} className="py-2 px-2.5 sm:px-3 font-semibold whitespace-nowrap">
                        {formatKeyLabel(k)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleItems.map((row, idx) => {
                    const r = row as Record<string, unknown>;
                    return (
                      <tr key={idx} className="hover:bg-slate-50/80 align-top transition-colors">
                        <td className="py-2 px-2.5 sm:px-3 text-xs text-slate-400 tabular-nums whitespace-nowrap sticky-col-td">{idx + 1}</td>
                        {sampleKeys.map((k) => (
                          <td key={k} className="py-2 px-2.5 sm:px-3 text-slate-800 leading-relaxed min-w-[105px] sm:min-w-[130px] [overflow-wrap:anywhere]">
                            <RenderStructuredCellValue
                              cellKey={k}
                              value={r[k]}
                              rowContext={r}
                              platformName={platformName}
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {canCollapse && (
              <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-500 tabular-nums">
                  Đang hiển thị {visibleItems.length}/{value.length} dòng
                </span>
                <button
                  type="button"
                  onClick={() => setIsExpanded((prev) => !prev)}
                  className="min-h-[44px] sm:min-h-0 font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
                >
                  {isExpanded ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span>Thu gọn về 5 dòng đầu</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>Mở rộng thêm {value.length - COLLAPSE_THRESHOLD} dòng còn lại</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        );
      }

      return (
        <div
          id={`output-field-${fieldKey}`}
          data-output-field={fieldKey}
          data-output-card={fieldKey}
          className="p-2.5 sm:p-3.5 bg-white border border-slate-200 rounded-lg space-y-2 transition-all duration-300 scroll-mt-24 min-w-0"
        >
          <div className="flex items-center justify-between gap-2 min-w-0">
            <h5 className="text-xs font-semibold text-slate-600 min-w-0 [overflow-wrap:anywhere]">
              {formatKeyLabel(fieldKey)} ({value.length})
            </h5>
            <div className="flex items-center gap-1.5 shrink-0">
              {canCollapse && (
                <button
                  type="button"
                  data-testid={`toggle-expand-${fieldKey}`}
                  onClick={() => setIsExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors"
                >
                  {isExpanded ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span>Thu gọn</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span>Xem cả {value.length} thẻ</span>
                    </>
                  )}
                </button>
              )}
              <CopyBlockButton value={value} label={formatKeyLabel(fieldKey)} fieldKey={fieldKey} />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {visibleItems.map((item, idx) => (
              <div key={idx} className="p-2.5 sm:p-3 bg-slate-50 border border-slate-200/80 rounded-md space-y-1 min-w-0">
                {Object.entries(item as Record<string, unknown>).map(([k, v]) =>
                  isEmptyValue(v) ? null : (
                    <div key={k} data-output-field={k} className="text-xs min-w-0 [overflow-wrap:anywhere]">
                      <span className="font-semibold text-slate-600">{formatKeyLabel(k)}: </span>
                      <span className="text-slate-900">
                        <RenderStructuredCellValue
                          cellKey={k}
                          value={v}
                          rowContext={item as Record<string, unknown>}
                          platformName={platformName}
                        />
                      </span>
                    </div>
                  )
                )}
              </div>
            ))}
          </div>
          {canCollapse && !isExpanded && (
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="text-xs font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Hiện thêm {value.length - COLLAPSE_THRESHOLD} thẻ còn lại...</span>
            </button>
          )}
        </div>
      );
    }
  }

  // Object lồng nhau -> khối có tiêu đề (sắp xếp lưới 2 cột cho các trường ngắn)
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => !isEmptyValue(v));
    if (entries.length === 0) return null;

    return (
      <div
        id={`output-field-${fieldKey}`}
        data-output-field={fieldKey}
        data-output-card={fieldKey}
        className="p-2.5 sm:p-3 bg-white border border-slate-200 rounded-lg space-y-2 transition-all duration-300 scroll-mt-24 min-w-0"
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <h5 className="text-xs font-semibold text-slate-700 min-w-0 [overflow-wrap:anywhere]">{formatKeyLabel(fieldKey)}</h5>
          <CopyBlockButton value={value} label={formatKeyLabel(fieldKey)} fieldKey={fieldKey} />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pl-2 sm:pl-2.5 border-l border-slate-200 min-w-0">
          {entries.map(([subKey, subVal]) => (
            <div key={subKey} className={`${classifyOutputFieldGridSpan(subKey, subVal)} min-w-0`}>
              <RenderValue fieldKey={subKey} value={subVal} platformName={platformName} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return null;
}

export function UniversalOutputViewer({
  result,
  platformName
}: {
  result?: AgentResultPayload | null;
  platformName: string;
}) {
  const [showSecondaryMeta, setShowSecondaryMeta] = useState(false);
  const [layerFilter, setLayerFilter] = useState<OutputLayerFilterMode>('all');

  const safeCore =
    result && result.core && typeof result.core === 'object' ? result.core : {};
  const safePlatform =
    result && result.platform && typeof result.platform === 'object' ? result.platform : {};
  const safeAssumptions = Array.isArray(result?.assumptions) ? result!.assumptions : [];
  const safeVerifyNext = Array.isArray(result?.verify_next) ? result!.verify_next : [];
  const safeSources = Array.isArray(result?.sources) ? result!.sources : [];
  const { verifiedSources, unverifiedCitedSources, droppedInvalidCount } =
    classifySourcesForDisplay(safeSources);
  const validSourcesCount = verifiedSources.length + unverifiedCitedSources.length;

  const coreEntries = Object.entries(safeCore).filter(([, v]) => !isEmptyValue(v));
  const platformEntries = Object.entries(safePlatform).filter(([, v]) => !isEmptyValue(v));
  const hasSecondaryMeta =
    safeAssumptions.length > 0 || safeVerifyNext.length > 0 || droppedInvalidCount > 0;
  const hasBothLayers = coreEntries.length > 0 && platformEntries.length > 0;

  return (
    <div className="space-y-3 min-w-0">
      {/* Thanh chuyển nhanh Lớp Output (Giúp xem riêng Lớp LÕI hoặc Lớp NỀN TẢNG mà không cần cuộn dài) */}
      {hasBothLayers && (
        <div
          data-testid="output-layer-filter-tabs"
          className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 bg-slate-100/90 border border-slate-200 rounded-lg min-w-0"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 shrink-0">
            <Layers className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span>Bố cục kết quả:</span>
          </div>
          <div className="flex items-center gap-1 overflow-x-auto max-w-full sm:flex-wrap [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
            <button
              type="button"
              data-testid="output-layer-tab-all"
              onClick={() => setLayerFilter('all')}
              className={`shrink-0 whitespace-nowrap px-2 py-1 sm:py-0.5 rounded text-[11px] font-semibold transition-colors ${
                layerFilter === 'all'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              ⚡ Gọn 2 cột ({coreEntries.length + platformEntries.length} mục)
            </button>
            <button
              type="button"
              data-testid="output-layer-tab-core"
              onClick={() => setLayerFilter('core')}
              className={`shrink-0 whitespace-nowrap px-2 py-1 sm:py-0.5 rounded text-[11px] font-semibold transition-colors ${
                layerFilter === 'core'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              🎯 Lớp LÕI ({coreEntries.length})
            </button>
            <button
              type="button"
              data-testid="output-layer-tab-platform"
              onClick={() => setLayerFilter('platform')}
              className={`shrink-0 whitespace-nowrap px-2 py-1 sm:py-0.5 rounded text-[11px] font-semibold transition-colors ${
                layerFilter === 'platform'
                  ? 'bg-blue-700 text-white shadow-2xs'
                  : 'bg-white text-blue-900 border border-blue-200 hover:bg-blue-50'
              }`}
            >
              📱 NỀN TẢNG: {platformName} ({platformEntries.length})
            </button>
          </div>
        </div>
      )}

      {/* Lớp LÕI (Core) */}
      {coreEntries.length > 0 && (layerFilter === 'all' || layerFilter === 'core') && (
        <section
          data-output-field="core_layer"
          data-output-card="core_layer"
          className="space-y-2 transition-all duration-300 scroll-mt-24 rounded-lg"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <span>LÕI (Dùng lại được giữa các nền tảng)</span>
              <span aria-hidden="true">·</span>
              <span className="font-normal text-slate-500">{coreEntries.length} mục</span>
            </div>
            <CopyBlockButton value={safeCore} label="Lớp LÕI" fieldKey="core_layer" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {coreEntries.map(([key, val]) => (
              <div key={key} className={classifyOutputFieldGridSpan(key, val)}>
                <RenderValue fieldKey={key} value={val} platformName={platformName} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Lớp NỀN TẢNG (Platform) */}
      {platformEntries.length > 0 && (layerFilter === 'all' || layerFilter === 'platform') && (
        <section
          data-output-field="platform_layer"
          data-output-card="platform_layer"
          className="space-y-2 transition-all duration-300 scroll-mt-24 rounded-lg"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-900">
              <span>NỀN TẢNG: {platformName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-normal text-slate-500">{platformEntries.length} mục</span>
            </div>
            <CopyBlockButton
              value={safePlatform}
              label={`Lớp NỀN TẢNG ${platformName}`}
              fieldKey="platform_layer"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {platformEntries.map(([key, val]) => (
              <div key={key} className={classifyOutputFieldGridSpan(key, val)}>
                <RenderValue fieldKey={key} value={val} platformName={platformName} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Khối Nguồn tham khảo thực tế hiển thị trực tiếp (tách bạch nguồn xác thực từ Google Search và liên kết AI trích dẫn) */}
      {validSourcesCount > 0 && (
        <section
          data-testid="verified-grounding-sources-section"
          className="p-3 bg-white border border-slate-200 rounded-lg space-y-2.5 min-w-0"
        >
          {verifiedSources.length > 0 && (
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h5 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Globe className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Nguồn thực tế từ Google Search ({verifiedSources.length})</span>
                </h5>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                  <span>Đã xác thực qua Grounding</span>
                </span>
              </div>
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {verifiedSources.map((src, idx) => (
                  <li key={`${src.url}-${idx}`} className="py-1.5 flex items-start justify-between gap-2 min-w-0">
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-start gap-1.5 text-xs text-blue-700 hover:text-blue-900 hover:underline min-w-0 [overflow-wrap:anywhere]"
                    >
                      <ExternalLink className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{src.title}</span>
                    </a>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0 whitespace-nowrap">
                      {src.domain}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {unverifiedCitedSources.length > 0 && (
            <div
              className={`space-y-1.5 min-w-0 ${
                verifiedSources.length > 0 ? 'pt-2 border-t border-slate-100' : ''
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h5 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>Liên kết tham khảo do AI trích dẫn ({unverifiedCitedSources.length})</span>
                </h5>
                <span className="text-[11px] text-amber-700">
                  Chưa qua đối soát Google Search — hãy kiểm tra trực tiếp
                </span>
              </div>
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {unverifiedCitedSources.map((src, idx) => (
                  <li key={`${src.url}-${idx}`} className="py-1.5 flex items-start justify-between gap-2 min-w-0">
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-start gap-1.5 text-xs text-blue-700 hover:text-blue-900 hover:underline min-w-0 [overflow-wrap:anywhere]"
                    >
                      <ExternalLink className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{src.title}</span>
                    </a>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0 whitespace-nowrap">
                      {src.domain}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Mục phụ thu gọn mặc định (Giả định & Cách kiểm chứng tiếp theo) */}
      {hasSecondaryMeta && (
        <div className="border border-slate-200 rounded-lg bg-slate-50/70 overflow-hidden">
          <button
            type="button"
            data-testid="toggle-secondary-output-meta"
            onClick={() => setShowSecondaryMeta((prev) => !prev)}
            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 hover:bg-slate-100/80 transition-colors"
          >
            <span>
              Mục phụ bổ trợ: Giả định ({safeAssumptions.length}) · Kiểm chứng tiếp theo (
              {safeVerifyNext.length})
              {droppedInvalidCount > 0 ? ` · Đã lọc ${droppedInvalidCount} nguồn không hợp lệ` : ''}
            </span>
            <span className="inline-flex items-center gap-1 text-blue-700">
              <span>{showSecondaryMeta ? 'Thu gọn' : 'Mở xem'}</span>
              {showSecondaryMeta ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </span>
          </button>

          {showSecondaryMeta && (
            <div className="p-3 pt-2 border-t border-slate-200/80 space-y-2.5 bg-white">
              {(safeAssumptions.length > 0 || safeVerifyNext.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {safeAssumptions.length > 0 && (
                    <div className="p-2.5 bg-amber-50/60 border border-amber-200/80 rounded-lg">
                      <h5 className="text-xs font-semibold text-amber-900 mb-1">
                        Giả định hiện tại (Cần lưu ý)
                      </h5>
                      <ul className="list-disc list-inside space-y-1 text-xs text-amber-950">
                        {safeAssumptions.map((a, i) => (
                          <li key={i}>{a}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {safeVerifyNext.length > 0 && (
                    <div className="p-2.5 bg-slate-100/80 border border-slate-200 rounded-lg">
                      <h5 className="text-xs font-semibold text-slate-800 mb-1">
                        Cách kiểm chứng tiếp theo
                      </h5>
                      <ul className="list-disc list-inside space-y-1 text-xs text-slate-700">
                        {safeVerifyNext.map((v, i) => (
                          <li key={i}>{v}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {droppedInvalidCount > 0 && validSourcesCount === 0 && (
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
                  Hệ thống đã tự động ẩn {droppedInvalidCount} mục nguồn cũ không có đường dẫn web
                  thực tế (hoặc URL giả định). Hãy chạy lại Agent có bật Google Search để lấy danh
                  sách liên kết xác thực mới nhất.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
