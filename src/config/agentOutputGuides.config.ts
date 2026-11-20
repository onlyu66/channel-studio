import { AgentId } from '../types/domain';

export interface AgentLayerUsageGuide {
  titleVi: string;
  keyFields: string[];
  usageSummaryVi: string;
}

export interface AgentStepOutputGuide {
  agentId: AgentId;
  quickSummaryVi: string;
  downstreamFlowVi: string;
  coreLayer: AgentLayerUsageGuide;
  platformLayer: AgentLayerUsageGuide;
  actionStepsVi: [string, string, string];
  proTipVi: string;
}

export const AGENT_OUTPUT_USAGE_GUIDES: Record<AgentId, AgentStepOutputGuide> = {
  research: {
    agentId: 'research',
    quickSummaryVi: 'Chọn ngách con ít cạnh tranh từ khoảng trống đối thủ (Gap) & duyệt để mở khóa Chiến lược kênh.',
    downstreamFlowVi: '2. Strategy · 3. Planner · 9. Adapter (MIGRATE)',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Dữ liệu thị trường dùng lại đa nền tảng',
      keyFields: ['niche_summary', 'audience_pain_points', 'content_angles (20 góc)'],
      usageSummaryVi: 'Nắm bắt nỗi đau thầm kín của khán giả và 20 góc tiếp cận cốt lõi cho toàn kênh.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Đối thủ & Xu hướng định dạng',
      keyFields: ['competitors (5-10 kênh)', 'gap (Khoảng trống)', 'format_trends'],
      usageSummaryVi: 'Đọc cột "Gap" trong bảng đối thủ để tìm chủ đề/cách thể hiện chưa ai khai thác tốt.'
    },
    actionStepsVi: [
      'Đọc bảng đối thủ (competitors), chú ý cột "Gap" để chọn ngách con khác biệt.',
      'Rà soát 20 góc tiếp cận (content_angles); nếu muốn đổi hướng, bấm "Làm lại kèm ghi chú".',
      'Bấm "Duyệt và chuyển bước" để truyền toàn bộ dữ liệu sang Bước 2 (Strategy).'
    ],
    proTipVi: 'Bạn có thể ghi chú tên 2–3 kênh tham chiếu thực tế vào ô Ghi chú trước khi bấm Chạy để AI phân tích sát hơn.'
  },
  strategy: {
    agentId: 'strategy',
    quickSummaryVi: 'Sao chép Bio/Tên kênh lên mạng xã hội & duyệt Trụ cột nội dung để làm kim chỉ nam cho cả kênh.',
    downstreamFlowVi: '3. Planner · 4. Script · 5. Packaging · 7. QA · 8. Analytics',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Định vị, Giọng văn & Trụ cột nội dung',
      keyFields: ['audience_persona', 'positioning', 'name_options', 'tone_guide', 'pillars (100%)'],
      usageSummaryVi: 'Quy định rõ 3–4 trụ cột nội dung (tổng tỷ lệ 100%) và từ vựng nên dùng / nên tránh.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Hồ sơ trang & Lộ trình 30-60-90 ngày',
      keyFields: ['profile_setup (Tên, Bio, Ảnh bìa)', 'format_mix', 'roadmap (d30/d60/d90)'],
      usageSummaryVi: 'Cung cấp sẵn Bio, tên hiển thị chuẩn SEO và chỉ tiêu KPI ước tính cho 3 tháng đầu.'
    },
    actionStepsVi: [
      'Bấm "Sao chép" ở mục Thiết lập hồ sơ (profile_setup) để dán ngay Tên & Bio lên kênh thật.',
      'Kiểm tra tỷ lệ 3–4 Trụ cột (pillars) và tỷ lệ định dạng (format_mix) xem có khớp quỹ thời gian tuần không.',
      'Bấm "Duyệt và chuyển bước" để mở khóa Bước 3 (Lập lịch 30 ngày) và Xưởng sản xuất.'
    ],
    proTipVi: 'Strategy là bước quan trọng nhất: mọi kịch bản (Bước 4) và kiểm duyệt (Bước 7) đều lấy Strategy đã duyệt làm chuẩn đối chiếu.'
  },
  planner: {
    agentId: 'planner',
    quickSummaryVi: 'Duyệt kế hoạch 30 ý tưởng cân đối theo trụ cột và đồng bộ 1-click sang tab Lịch nội dung.',
    downstreamFlowVi: 'Tab Lịch nội dung (30 mục lịch từ Ngày 1 → Ngày 30)',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Ngân hàng 30 Ý tưởng gốc',
      keyFields: ['ideas (30 ý tưởng)', 'pillar (Trụ cột)', 'goal (tiếp cận / giữ chân / chuyển đổi)'],
      usageSummaryVi: 'Phân bổ cân đối giữa bài thu hút người mới, bài giữ chân sâu và bài chuyển đổi nhẹ nhàng.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Lịch xuất bản 30 ngày',
      keyFields: ['calendar (Ngày 1..30)', 'topic (Chủ đề ngày)', 'format_id (Mã định dạng)'],
      usageSummaryVi: 'Gắn từng ý tưởng vào ngày cụ thể kèm định dạng chuẩn của nền tảng (Reels, Shorts, Carousel...).'
    },
    actionStepsVi: [
      'Rà soát nhịp độ xen kẽ giữa các mục tiêu (tiếp cận / giữ chân / chuyển đổi) trong 30 ngày.',
      'Bấm "Duyệt và chuyển bước", sau đó bấm nút "Đưa 30 mục sang Lịch".',
      'Mở tab "Lịch nội dung (GĐ2)" và bấm nút "Sản xuất" ở bất kỳ ngày nào để viết kịch bản chi tiết.'
    ],
    proTipVi: 'Khi đồng bộ lại từ Planner, các mục lịch bạn đã chỉnh sửa hoặc đang sản xuất dở sẽ được bảo toàn tự động.'
  },
  script: {
    agentId: 'script',
    quickSummaryVi: 'Chọn 1 trong 3 câu mở đầu (Hooks), dùng Kịch bản 5 phần để quay/dựng và duyệt để mở khóa Đóng gói & Media.',
    downstreamFlowVi: '5. Packaging · 6. Production · 6a. Image · 6b. Video · 7. QA · 7b. Publisher',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Thông điệp & Nhịp câu chuyện',
      keyFields: ['key_message', 'story_beats', 'evidence (Dẫn chứng thực tế)'],
      usageSummaryVi: 'Đảm bảo người xem nhớ đúng 1 thông điệp duy nhất kèm dẫn chứng củng cố niềm tin.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — 3 Hooks, Kịch bản 5 phần & Lời đọc TTS sạch',
      keyFields: ['hooks (3 phương án)', 'script (hook/problem/main/climax/cta)', 'voiceover_clean', 'on_screen_captions'],
      usageSummaryVi: 'Cấu trúc 5 phần chặt chẽ, kèm bản lời đọc sạch dấu (voiceover_clean) sẵn sàng thu âm hoặc chạy TTS.'
    },
    actionStepsVi: [
      'Chọn câu mở đầu (Hook) mạnh nhất trong 3 phương án để thu hút 3 giây đầu tiên.',
      'Kiểm tra phần CTA cuối kịch bản đã tuân thủ đúng cơ chế tương tác hợp lệ của nền tảng chưa.',
      'Bấm "✓ Duyệt" để truyền kịch bản và lời đọc sạch sang Bước 5, 6, 6a (Ảnh) và 6b (Video/TTS).'
    ],
    proTipVi: 'Các bài đã lưu trong "Thư viện thắng" sẽ tự động được nạp vào ngữ cảnh của Script Agent để học cấu trúc thành công.'
  },
  packaging: {
    agentId: 'packaging',
    quickSummaryVi: 'Chọn phương án Caption, lấy cụm chữ bìa (cover_text) cho Thumbnail và câu hỏi mở cho bình luận ghim.',
    downstreamFlowVi: '6. Production · 6a. Image (Chữ bìa) · 7. QA · 7b. Post Publisher',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Tóm tắt góc đóng gói',
      keyFields: ['summary'],
      usageSummaryVi: 'Ghi nhận trọng tâm đóng gói để giữ nhất quán giữa ảnh bìa và nội dung bài viết.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — 5 Caption, Chữ Ảnh bìa & Bình luận ghim',
      keyFields: ['caption_options (5 bản)', 'cover_text', 'hashtags_or_keywords', 'pinned_or_first_comment', 'discussion_question'],
      usageSummaryVi: 'Tối ưu tỷ lệ dừng lại xem tự nhiên mà không dùng giật tít (clickbait) sai sự thật.'
    },
    actionStepsVi: [
      'Kiểm tra "cover_text" (ngắn gọn, sắc nét) — cụm chữ này sẽ tự động truyền sang Bước 6a để đóng lên ảnh bìa.',
      'Xem 5 phương án "caption_options" và câu hỏi thảo luận mở ở "discussion_question".',
      'Bấm "✓ Duyệt" để mở khóa Bước 6 (Checklist sản xuất) và truyền dữ liệu sang Bước 7b (Bài đăng hoàn chỉnh).'
    ],
    proTipVi: 'Luôn ghim "pinned_or_first_comment" kèm câu hỏi mở ngay sau khi đăng để kích hoạt thảo luận tự nhiên đầu giờ.'
  },
  production: {
    agentId: 'production',
    quickSummaryVi: 'Dùng danh sách phân cảnh (shot_list) để tự quay hoặc duyệt để AI tự động thiết kế Storyboard ở bước 6a & 6b.',
    downstreamFlowVi: '6a. Image Generator · 6b. Video & Audio Producer · 7. QA',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Phương án thực thi',
      keyFields: ['summary'],
      usageSummaryVi: 'Tóm tắt phương án sản xuất phù hợp với ngân sách và thiết bị hiện có của kênh.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Shot List, Chữ màn hình & Kế hoạch quay gộp',
      keyFields: ['shot_list (Từng cảnh)', 'on_screen_text', 'aspect_ratio_and_length', 'music_notes', 'checklist', 'batch_plan'],
      usageSummaryVi: 'Bảng phân cảnh chi tiết từng góc máy/hình ảnh khớp với lời thoại và thời lượng định dạng.'
    },
    actionStepsVi: [
      'Nếu tự quay: dùng "shot_list" làm kịch bản bấm máy và "batch_plan" để gom quay nhiều bài cùng lúc.',
      'Nếu tạo ảnh/video bằng AI: kiểm tra số lượng cảnh trong "shot_list" trước khi chuyển sang 6a/6b.',
      'Bấm "✓ Duyệt" để mở khóa Bước 6a (Thiết kế Hình ảnh), Bước 6b (Video/TTS) và Bước 7 (QA).'
    ],
    proTipVi: 'Duyệt bước 6 là điều kiện bắt buộc để Bước 6a tự động tách từng cảnh quay thành bộ Prompt tạo ảnh chính xác.'
  },
  image_gen: {
    agentId: 'image_gen',
    quickSummaryVi: 'Copy Prompt tiếng Anh tạo ảnh $0 trên Gemini Web / Whisk, tải ảnh lên để đóng chữ Tiếng Việt chuẩn Safe Zone.',
    downstreamFlowVi: '6b. Video & Audio Producer (Khung hình gốc Image-to-Video) · Google Drive 2TB',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Bảng màu & Đồng nhất Nhân vật (Whisk)',
      keyFields: ['visual_style_guide', 'character_consistency_notes'],
      usageSummaryVi: 'Dán "character_consistency_notes" vào ô Subject/Style của Google Whisk để giữ nhân vật giống nhau ở mọi cảnh.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Prompt Ảnh bìa & Storyboard Không Chữ + Lớp Chữ Việt',
      keyFields: ['aspect_ratio', 'cover_image (base_prompt_en + overlay_text_vi)', 'scene_images (Cảnh 1..N)'],
      usageSummaryVi: 'Prompt tiếng Anh luôn kết thúc bằng hậu tố không chữ ("no text"); chữ tiếng Việt tách riêng để vẽ bằng Canvas.'
    },
    actionStepsVi: [
      'Trong khung Media Studio bên dưới: bấm "Copy Prompt" từng cảnh → tạo ảnh miễn phí trên Gemini Web / Google Whisk (hoặc bấm "Tạo bằng API").',
      'Bấm "Tải tệp lên" để đưa ảnh vừa tạo vào ô Slot tương ứng (Ảnh bìa, Cảnh 1..N).',
      'Dùng khung "Trình dựng chữ Tiếng Việt (Canvas)" kiểm tra vùng an toàn (Safe Zone) → bấm "Xuất PNG" và bấm "✓ Duyệt".'
    ],
    proTipVi: 'Tách riêng ảnh nền AI không chữ và đóng chữ Tiếng Việt bằng HTML5 Canvas giúp 100% không bao giờ bị lỗi dấu tiếng Việt.'
  },
  video_gen: {
    agentId: 'video_gen',
    quickSummaryVi: 'Tạo giọng đọc TTS chuẩn dấu, dùng ảnh 6a + Motion Prompt tạo video trên Google Flow, tải phụ đề .SRT & Manifest.',
    downstreamFlowVi: 'Trình dựng CapCut / Premiere (.SRT + Assembly Manifest) · Google Drive 2TB',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Nhịp dựng & Đạo diễn Âm thanh',
      keyFields: ['pacing_plan', 'audio_direction'],
      usageSummaryVi: 'Hướng dẫn điểm cắt chuyển cảnh giữ chân và cân bằng âm lượng giọng đọc / nhạc nền.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Giọng đọc TTS, Nhạc Lyria & Motion Prompt từng cảnh',
      keyFields: ['voiceover (clean_text_vi)', 'background_music (lyria_prompt_en)', 'scene_clips (motion_prompt_en)', 'assembly_notes'],
      usageSummaryVi: 'Cung cấp câu lệnh chuyển động máy quay (Motion Prompt) cho Google Flow / Veo và lời thoại khớp từng cảnh.'
    },
    actionStepsVi: [
      'Copy "motion_prompt_en" từng cảnh sang Google Flow (kèm ảnh tĩnh bước 6a) để tạo video clip 4–8s, hoặc thu âm/tạo TTS từ "clean_text_vi".',
      'Tải các file .mp4 / .wav lên các ô Slot trong Media Studio → bấm "Phát thử Timeline (Auto-Ducking)" để nghe thử.',
      'Bấm "Tải phụ đề .SRT" (đồng bộ theo thời lượng giọng đọc thực tế) và "Tải Assembly Manifest (.json)" để dựng nhanh trên CapCut/Premiere.'
    ],
    proTipVi: 'Hệ thống lấy thời lượng file WAV Giọng đọc làm trục chuẩn (Master Clock) để tự động chia chính xác thời gian từng dòng phụ đề .SRT.'
  },
  video_edit: {
    agentId: 'video_edit',
    quickSummaryVi: 'Sinh kịch bản dựng AI (EDL), cắt khoảng lặng giọng đọc tự động, kết xuất trực tiếp video hoàn chỉnh (WebM/MP4) và xuất gói .SRT + EDL + FCPXML lên Drive.',
    downstreamFlowVi: '7. QA Agent (Kiểm duyệt bản dựng) · Google Drive 04_Phu_De_Va_Ban_Dung',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Chiến lược Nhịp dựng & Master Âm thanh',
      keyFields: ['edit_strategy', 'audio_mastering_plan'],
      usageSummaryVi: 'Định hướng nhịp cắt giữ chân 3 giây đầu, mức nén khoảng lặng giọng đọc và đường cong Auto-Ducking nhạc nền.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Bảng điểm cắt EDL, Hiệu ứng Ken Burns & Phụ đề',
      keyFields: ['master_specs', 'timeline_cuts', 'caption_styling', 'nle_export_notes'],
      usageSummaryVi: 'Cung cấp ma trận điểm cắt từng cảnh (Zoom/Pan, Crossfade/Whip Pan, vị trí chữ Safe Zone) đồng bộ trực tiếp vào bàn dựng NLE.'
    },
    actionStepsVi: [
      'Xem bảng "timeline_cuts" và tinh chỉnh hiệu ứng chuyển động (Zoom/Pan), kiểu chuyển cảnh ngay trên Bàn dựng NLE bên dưới.',
      'Bấm "Tự động cắt khoảng lặng giọng đọc" để loại bỏ khoảng nghỉ thừa trong file WAV và căn lại trục thời gian các cảnh.',
      'Bấm "Kết xuất Video Hoàn chỉnh (WebM/MP4)" và "Xuất .SRT + EDL + FCPXML" để lưu vào thư mục 04_Phu_De_Va_Ban_Dung trên Google Drive.'
    ],
    proTipVi: 'Tệp video thành phẩm và tệp dự án FCPXML được lưu riêng tại 04_Phu_De_Va_Ban_Dung để không lẫn với các clip cảnh thô ở 02_Video_Canh_Quay.'
  },
  qa: {
    agentId: 'qa',
    quickSummaryVi: 'Kiểm tra bảng điểm 5 tiêu chí; nếu chưa đạt, bấm nút sửa nhanh 1-click theo chỉ định của QA; nếu đạt, duyệt để xuất bản.',
    downstreamFlowVi: '7b. Post Publisher (Mở khóa khi QA được duyệt) · Nút Sửa nhanh bước lỗi',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Đối chiếu tiêu chuẩn',
      keyFields: ['(Kiểm toán trực tiếp trên lớp Platform)'],
      usageSummaryVi: 'Đánh giá chéo toàn bộ Script, Packaging, Production, Image & Video so với Strategy đã duyệt.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Điểm 5 Tiêu chí, Lỗi vi phạm & Bước cần làm lại',
      keyFields: ['scores (5 tiêu chí)', 'total (>= 7.0)', 'pass (Đạt/Không đạt)', 'issues', 'required_fixes', 'agent_to_redo'],
      usageSummaryVi: 'Chỉ đạt (pass = true) khi điểm trung bình >= 7.0 và không có tiêu chí nào dưới 5 điểm.'
    },
    actionStepsVi: [
      'Xem kết luận ĐẠT / CẦN SỬA và danh sách vấn đề phát hiện (issues) theo mức độ Nghiêm trọng (high/medium/low).',
      'Nếu CẦN SỬA: bấm ngay nút màu cam "Chạy lại [TÊN AGENT] kèm yêu cầu sửa của QA" để AI tự động sửa đúng chỗ yếu.',
      'Nếu ĐẠT: bấm "✓ Duyệt" để mở khóa Bước 7b (Biên tập bản bài đăng xuất bản hoàn chỉnh).'
    ],
    proTipVi: 'Khi nội dung có nhắc đến chính sách kiếm tiền hoặc quy định nhạy cảm, hãy bấm nút "Kiểm tra sâu (Search)" để QA tra cứu web mới nhất.'
  },
  post_publisher: {
    agentId: 'post_publisher',
    quickSummaryVi: 'Sao chép 1-click Bài đăng hoàn chỉnh (Caption + Hashtag) và Bình luận đầu tiên, kiểm tra giới hạn ký tự & nhãn AI.',
    downstreamFlowVi: 'Đăng lên Nền tảng đích → Đổi trạng thái mục lịch sang "Đã đăng" & Lưu Thư viện thắng',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Tóm tắt xuất bản & Ghi chú đăng chéo',
      keyFields: ['publish_summary', 'cross_post_notes'],
      usageSummaryVi: 'Gợi ý cách tinh chỉnh nhanh nếu bạn muốn đăng bài này sang các nền tảng phụ khác.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Bài đăng Copy-Paste, Bộ đếm Ký tự & Checklist Nhãn AI',
      keyFields: ['final_title_or_hook', 'final_caption', 'hashtags', 'first_comment', 'character_count', 'ai_disclosure_checklist'],
      usageSummaryVi: 'Bài đăng đã ngắt dòng dễ đọc trên điện thoại, kèm kiểm tra tự động giới hạn ký tự và nhãn minh bạch AI.'
    },
    actionStepsVi: [
      'Trong khung Post Publisher bên dưới: bấm "Sao chép Bài đăng Hoàn chỉnh" và "Sao chép Bình luận đầu tiên" để dán lên mạng xã hội.',
      'Rà soát bảng "Checklist nhãn minh bạch AI" (ai_disclosure_checklist) để bật đúng công tắc nhãn AI trên TikTok/YouTube/Meta.',
      'Sau khi đăng: chọn trạng thái "Đã đăng" ở cuối ngăn kéo, dán URL bài đăng và bấm "+ Thư viện thắng" nếu bài hiệu quả cao.'
    ],
    proTipVi: 'Bộ đếm "character_count" được hệ thống tính toán xác định (deterministic) chuẩn Unicode nên hoàn toàn chính xác 100%.'
  },
  analytics: {
    agentId: 'analytics',
    quickSummaryVi: 'Tìm đúng điểm nghẽn lớn nhất của kênh từ số liệu thực tế, áp dụng 3 thử nghiệm cho tuần tới và đánh giá mở rộng.',
    downstreamFlowVi: 'Thư viện thắng (winning_patterns) · Ghi chú chạy lại 3. Planner / 4. Script',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Quy luật Nội dung Chiến thắng',
      keyFields: ['winning_patterns (Quy luật + Bằng chứng số liệu)'],
      usageSummaryVi: 'Đúc kết công thức thành công thực tế của riêng kênh bạn từ số liệu đã dán.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Điểm nghẽn, 3 Thay đổi Ưu tiên & Sẵn sàng Mở rộng',
      keyFields: ['diagnosis', 'bottleneck (Điểm nghẽn)', 'metric_findings', 'top3_changes', 'scale_readiness'],
      usageSummaryVi: 'Chỉ rõ kênh đang nghẽn ở khâu Thu hút đầu phễu, Giữ chân giữa video hay Chuyển đổi hành động.'
    },
    actionStepsVi: [
      'Đọc mục "bottleneck" để biết chính xác khâu nào đang làm giảm hiệu quả kênh trong kỳ vừa qua.',
      'Sao chép 3 đề xuất thử nghiệm ở "top3_changes" vào ô Ghi chú khi chạy lại Planner hoặc Script cho chu kỳ tới.',
      'Kiểm tra "scale_readiness": nếu đã đạt (ready = true), bạn có thể tăng tần suất đăng hoặc mở tab "Chuyển đổi" để nhân bản kênh.'
    ],
    proTipVi: 'Hãy dán ít nhất 2 kỳ số liệu (tuần trước và tuần này) để Analytics Agent tự động so sánh xu hướng tăng/giảm.'
  },
  adapter: {
    agentId: 'adapter',
    quickSummaryVi: 'Chuyển thể 1 bài lẻ (REPURPOSE) thành mục lịch mới hoặc nhân bản toàn bộ kênh (MIGRATE) sang nền tảng mới chỉ với 1 click.',
    downstreamFlowVi: 'REPURPOSE → Lưu thành mục lịch mới · MIGRATE → Tạo Kênh Mới kèm 30 mục lịch',
    coreLayer: {
      titleVi: 'Lớp LÕI (Core) — Giá trị & Thông điệp Giữ nguyên',
      keyFields: ['kept_core (key_message, evidence)'],
      usageSummaryVi: 'Bảo toàn linh hồn, thông điệp cốt lõi và dẫn chứng từ nội dung/kênh gốc.'
    },
    platformLayer: {
      titleVi: 'Lớp NỀN TẢNG (Platform) — Nội dung Viết lại hoặc Gói Bàn giao Kênh mới',
      keyFields: ['adapted_content (REPURPOSE)', 'handoff_package & plan30 (MIGRATE)', 'changes_table', 'audience_bridge'],
      usageSummaryVi: 'Viết lại hoàn toàn Hook, cấu trúc kịch bản, phụ đề và CTA theo văn hóa & thuật toán của nền tảng đích.'
    },
    actionStepsVi: [
      'Xem "changes_table" (Bảng đối chiếu Giữ nguyên vs Thay đổi) để hiểu lý do điều chỉnh cho nền tảng đích.',
      'Ở chế độ REPURPOSE: bấm nút "Lưu thành mục lịch mới" để đưa bài đã chuyển thể vào Lịch nội dung.',
      'Ở chế độ MIGRATE: bấm "Duyệt kết quả", sau đó bấm "Tạo Kênh Mới từ Bản Chuyển Đổi Này" để tự động tạo kênh mới kèm 30 mục lịch.'
    ],
    proTipVi: 'Khi chạy MIGRATE, Adapter tự động ưu tiên chọn các bài trong "Thư viện thắng" của kênh gốc để lập lịch 30 ngày đầu cho kênh mới.'
  }
};

export function getAgentOutputUsageGuide(agentId: AgentId): AgentStepOutputGuide {
  return AGENT_OUTPUT_USAGE_GUIDES[agentId];
}

export interface GuideJumpTarget {
  rawLabel: string;
  primaryKey: string;
  candidateSelectors: string[];
  displayLabelVi: string;
}

export interface GuideTextSegment {
  type: 'text' | 'link';
  text: string;
  target?: GuideJumpTarget;
}

const SPECIAL_JUMP_TARGET_MAP: Record<
  string,
  { primaryKey: string; candidateSelectors: string[]; displayLabelVi: string }
> = {
  niche_summary: {
    primaryKey: 'niche_summary',
    candidateSelectors: ['niche_summary', 'core_layer'],
    displayLabelVi: 'Tóm tắt toàn cảnh ngách (niche_summary)'
  },
  audience_pain_points: {
    primaryKey: 'audience_pain_points',
    candidateSelectors: ['audience_pain_points', 'audience_pains', 'core_layer'],
    displayLabelVi: 'Nỗi đau & Vấn đề của khán giả (audience_pain_points)'
  },
  content_angles: {
    primaryKey: 'content_angles',
    candidateSelectors: ['content_angles', 'angles_20', 'core_layer'],
    displayLabelVi: '20 Góc tiếp cận nội dung (content_angles)'
  },
  competitors: {
    primaryKey: 'competitors',
    candidateSelectors: ['competitors', 'platform_layer'],
    displayLabelVi: 'Bảng phân tích đối thủ (competitors)'
  },
  gap: {
    primaryKey: 'gap',
    candidateSelectors: ['gap', 'gaps', 'competitors', 'platform_layer'],
    displayLabelVi: 'Khoảng trống đối thủ (Gap trong bảng competitors)'
  },
  format_trends: {
    primaryKey: 'format_trends',
    candidateSelectors: ['format_trends', 'platform_layer'],
    displayLabelVi: 'Xu hướng định dạng (format_trends)'
  },
  audience_persona: {
    primaryKey: 'audience_persona',
    candidateSelectors: ['audience_persona', 'core_layer'],
    displayLabelVi: 'Chân dung khán giả mục tiêu (audience_persona)'
  },
  positioning: {
    primaryKey: 'positioning',
    candidateSelectors: ['positioning', 'core_layer'],
    displayLabelVi: 'Tuyên bố định vị kênh (positioning)'
  },
  name_options: {
    primaryKey: 'name_options',
    candidateSelectors: ['name_options', 'core_layer'],
    displayLabelVi: 'Phương án đặt tên kênh (name_options)'
  },
  tone_guide: {
    primaryKey: 'tone_guide',
    candidateSelectors: ['tone_guide', 'core_layer'],
    displayLabelVi: 'Hướng dẫn giọng văn & Phong cách (tone_guide)'
  },
  pillars: {
    primaryKey: 'pillars',
    candidateSelectors: ['pillars', 'core_layer'],
    displayLabelVi: 'Trụ cột nội dung (pillars)'
  },
  profile_setup: {
    primaryKey: 'profile_setup',
    candidateSelectors: ['profile_setup', 'display_name', 'bio', 'platform_layer'],
    displayLabelVi: 'Thiết lập hồ sơ: Tên, Bio & Ảnh bìa (profile_setup)'
  },
  format_mix: {
    primaryKey: 'format_mix',
    candidateSelectors: ['format_mix', 'platform_layer'],
    displayLabelVi: 'Tỷ lệ kết hợp định dạng (format_mix)'
  },
  roadmap: {
    primaryKey: 'roadmap',
    candidateSelectors: ['roadmap', 'd30', 'days_30', 'platform_layer'],
    displayLabelVi: 'Lộ trình 30-60-90 ngày (roadmap)'
  },
  ideas: {
    primaryKey: 'ideas',
    candidateSelectors: ['ideas', 'core_layer'],
    displayLabelVi: 'Danh sách 30 ý tưởng gốc (ideas)'
  },
  pillar: {
    primaryKey: 'pillar',
    candidateSelectors: ['pillar', 'ideas', 'core_layer'],
    displayLabelVi: 'Cột Trụ cột nội dung (pillar trong ideas)'
  },
  goal: {
    primaryKey: 'goal',
    candidateSelectors: ['goal', 'ideas', 'calendar', 'core_layer'],
    displayLabelVi: 'Mục tiêu nội dung (goal trong ideas / calendar)'
  },
  calendar: {
    primaryKey: 'calendar',
    candidateSelectors: ['calendar', 'platform_layer'],
    displayLabelVi: 'Lịch xuất bản 30 ngày (calendar)'
  },
  topic: {
    primaryKey: 'topic',
    candidateSelectors: ['topic', 'calendar', 'platform_layer'],
    displayLabelVi: 'Chủ đề ngày (topic trong calendar)'
  },
  format_id: {
    primaryKey: 'format_id',
    candidateSelectors: ['format_id', 'calendar', 'platform_layer'],
    displayLabelVi: 'Mã định dạng (format_id trong calendar)'
  },
  key_message: {
    primaryKey: 'key_message',
    candidateSelectors: ['key_message', 'core_layer'],
    displayLabelVi: 'Thông điệp cốt lõi duy nhất (key_message)'
  },
  story_beats: {
    primaryKey: 'story_beats',
    candidateSelectors: ['story_beats', 'core_layer'],
    displayLabelVi: 'Các nhịp triển khai kịch bản (story_beats)'
  },
  evidence: {
    primaryKey: 'evidence',
    candidateSelectors: ['evidence', 'core_layer'],
    displayLabelVi: 'Dẫn chứng & Ví dụ thực tế (evidence)'
  },
  hooks: {
    primaryKey: 'hooks',
    candidateSelectors: ['hooks', 'platform_layer'],
    displayLabelVi: '3 Phương án câu mở đầu (hooks)'
  },
  script: {
    primaryKey: 'script',
    candidateSelectors: ['script', 'hook', 'platform_layer'],
    displayLabelVi: 'Kịch bản chi tiết 5 phần (script)'
  },
  cta: {
    primaryKey: 'cta',
    candidateSelectors: ['cta', 'script', 'platform_layer'],
    displayLabelVi: 'Kêu gọi hành động cuối kịch bản (CTA)'
  },
  voiceover_clean: {
    primaryKey: 'voiceover_clean',
    candidateSelectors: ['voiceover_clean', 'script', 'platform_layer'],
    displayLabelVi: 'Lời đọc thuần sạch cho TTS (voiceover_clean)'
  },
  on_screen_captions: {
    primaryKey: 'on_screen_captions',
    candidateSelectors: ['on_screen_captions', 'platform_layer'],
    displayLabelVi: 'Chữ & Phụ đề trên màn hình (on_screen_captions)'
  },
  summary: {
    primaryKey: 'summary',
    candidateSelectors: ['summary', 'core_layer'],
    displayLabelVi: 'Tóm tắt trọng tâm (summary)'
  },
  caption_options: {
    primaryKey: 'caption_options',
    candidateSelectors: ['caption_options', 'platform_layer'],
    displayLabelVi: '5 Phương án Caption (caption_options)'
  },
  cover_text: {
    primaryKey: 'cover_text',
    candidateSelectors: ['cover_text', 'platform_layer'],
    displayLabelVi: 'Chữ trên ảnh bìa / Thumbnail (cover_text)'
  },
  hashtags_or_keywords: {
    primaryKey: 'hashtags_or_keywords',
    candidateSelectors: ['hashtags_or_keywords', 'platform_layer'],
    displayLabelVi: 'Từ khóa & Hashtag (hashtags_or_keywords)'
  },
  pinned_or_first_comment: {
    primaryKey: 'pinned_or_first_comment',
    candidateSelectors: ['pinned_or_first_comment', 'platform_layer'],
    displayLabelVi: 'Bình luận ghim / đầu tiên (pinned_or_first_comment)'
  },
  discussion_question: {
    primaryKey: 'discussion_question',
    candidateSelectors: ['discussion_question', 'platform_layer'],
    displayLabelVi: 'Câu hỏi khơi gợi thảo luận (discussion_question)'
  },
  shot_list: {
    primaryKey: 'shot_list',
    candidateSelectors: ['shot_list', 'platform_layer'],
    displayLabelVi: 'Danh sách phân cảnh quay (shot_list)'
  },
  on_screen_text: {
    primaryKey: 'on_screen_text',
    candidateSelectors: ['on_screen_text', 'platform_layer'],
    displayLabelVi: 'Vị trí chữ vùng an toàn (on_screen_text)'
  },
  aspect_ratio_and_length: {
    primaryKey: 'aspect_ratio_and_length',
    candidateSelectors: ['aspect_ratio_and_length', 'platform_layer'],
    displayLabelVi: 'Tỷ lệ khung hình & Thời lượng (aspect_ratio_and_length)'
  },
  music_notes: {
    primaryKey: 'music_notes',
    candidateSelectors: ['music_notes', 'platform_layer'],
    displayLabelVi: 'Ghi chú âm nhạc (music_notes)'
  },
  checklist: {
    primaryKey: 'checklist',
    candidateSelectors: ['checklist', 'platform_layer'],
    displayLabelVi: 'Checklist sản xuất (checklist)'
  },
  batch_plan: {
    primaryKey: 'batch_plan',
    candidateSelectors: ['batch_plan', 'platform_layer'],
    displayLabelVi: 'Kế hoạch quay gộp hàng loạt (batch_plan)'
  },
  visual_style_guide: {
    primaryKey: 'visual_style_guide',
    candidateSelectors: ['visual_style_guide', 'visual_concept', 'color_palette', 'core_layer'],
    displayLabelVi: 'Bảng màu & Phong cách thị giác (visual_style_guide)'
  },
  character_consistency_notes: {
    primaryKey: 'character_consistency_notes',
    candidateSelectors: ['character_consistency_notes', 'core_layer'],
    displayLabelVi: 'Ghi chú đồng nhất nhân vật Whisk (character_consistency_notes)'
  },
  aspect_ratio: {
    primaryKey: 'aspect_ratio',
    candidateSelectors: ['aspect_ratio', 'platform_layer'],
    displayLabelVi: 'Tỷ lệ khung hình (aspect_ratio)'
  },
  cover_image: {
    primaryKey: 'cover_image',
    candidateSelectors: ['cover_image', 'thumbnail_prompts', 'media_prompt_pack', 'platform_layer'],
    displayLabelVi: 'Prompt Ảnh bìa & Chữ phủ (cover_image)'
  },
  scene_images: {
    primaryKey: 'scene_images',
    candidateSelectors: ['scene_images', 'scene_image_prompts', 'media_prompt_pack', 'platform_layer'],
    displayLabelVi: 'Storyboard Prompt Ảnh theo cảnh (scene_images)'
  },
  media_prompt_pack: {
    primaryKey: 'media_prompt_pack',
    candidateSelectors: ['media_prompt_pack', 'cover_image', 'scene_images', 'scene_clips'],
    displayLabelVi: 'Bảng Prompt Pack 1-Click (Sao chép Prompt)'
  },
  media_canvas_overlay: {
    primaryKey: 'media_canvas_overlay',
    candidateSelectors: ['media_canvas_overlay', 'cover_image'],
    displayLabelVi: 'Trình dựng chữ Tiếng Việt chuẩn Safe Zone (Canvas)'
  },
  pacing_plan: {
    primaryKey: 'pacing_plan',
    candidateSelectors: ['pacing_plan', 'editing_rhythm', 'core_layer'],
    displayLabelVi: 'Kế hoạch nhịp dựng (pacing_plan)'
  },
  audio_direction: {
    primaryKey: 'audio_direction',
    candidateSelectors: ['audio_direction', 'audio_mood', 'core_layer'],
    displayLabelVi: 'Đạo diễn âm thanh & Giọng đọc (audio_direction)'
  },
  voiceover: {
    primaryKey: 'voiceover',
    candidateSelectors: ['clean_text_vi', 'voiceover', 'voiceover_segments', 'platform_layer'],
    displayLabelVi: 'Lời thoại tiếng Việt sạch dấu cho TTS (voiceover / clean_text_vi)'
  },
  clean_text_vi: {
    primaryKey: 'clean_text_vi',
    candidateSelectors: ['clean_text_vi', 'voiceover', 'voiceover_segments', 'platform_layer'],
    displayLabelVi: 'Lời thoại tiếng Việt sạch dấu (clean_text_vi)'
  },
  background_music: {
    primaryKey: 'background_music',
    candidateSelectors: ['lyria_prompt_en', 'background_music', 'music_prompt', 'platform_layer'],
    displayLabelVi: 'Prompt Nhạc nền Lyria 3 (background_music / lyria_prompt_en)'
  },
  lyria_prompt_en: {
    primaryKey: 'lyria_prompt_en',
    candidateSelectors: ['lyria_prompt_en', 'background_music', 'music_prompt', 'platform_layer'],
    displayLabelVi: 'Prompt Nhạc nền Lyria 3 (lyria_prompt_en)'
  },
  scene_clips: {
    primaryKey: 'scene_clips',
    candidateSelectors: ['scene_clips', 'video_clips', 'motion_prompt_en', 'media_prompt_pack'],
    displayLabelVi: 'Danh sách cảnh Video & Motion Prompt (scene_clips)'
  },
  motion_prompt_en: {
    primaryKey: 'motion_prompt_en',
    candidateSelectors: ['motion_prompt_en', 'scene_clips', 'video_clips', 'media_prompt_pack'],
    displayLabelVi: 'Câu lệnh chuyển động Video (motion_prompt_en)'
  },
  assembly_notes: {
    primaryKey: 'assembly_notes',
    candidateSelectors: ['assembly_notes', 'assembly_timeline', 'platform_layer'],
    displayLabelVi: 'Hướng dẫn ghép Timeline & phụ đề (assembly_notes)'
  },
  media_timeline_previewer: {
    primaryKey: 'media_timeline_previewer',
    candidateSelectors: ['media_timeline_previewer', 'assembly_notes'],
    displayLabelVi: 'Khung phát thử Multi-Track Timeline Previewer'
  },
  media_srt_export: {
    primaryKey: 'media_srt_export',
    candidateSelectors: ['media_srt_export', 'media_timeline_previewer', 'assembly_notes'],
    displayLabelVi: 'Khu vực tải phụ đề .SRT & Assembly Manifest (.json)'
  },
  edit_strategy: {
    primaryKey: 'edit_strategy',
    candidateSelectors: ['edit_strategy', 'core_layer'],
    displayLabelVi: 'Chiến lược nhịp dựng & giữ chân (edit_strategy)'
  },
  audio_mastering_plan: {
    primaryKey: 'audio_mastering_plan',
    candidateSelectors: ['audio_mastering_plan', 'core_layer'],
    displayLabelVi: 'Kế hoạch cắt khoảng lặng & Auto-Ducking (audio_mastering_plan)'
  },
  master_specs: {
    primaryKey: 'master_specs',
    candidateSelectors: ['master_specs', 'platform_layer'],
    displayLabelVi: 'Thông số kỹ thuật bản dựng Master (master_specs)'
  },
  timeline_cuts: {
    primaryKey: 'timeline_cuts',
    candidateSelectors: ['timeline_cuts', 'media_video_editor_studio', 'platform_layer'],
    displayLabelVi: 'Bảng điểm cắt EDL từng cảnh (timeline_cuts)'
  },
  caption_styling: {
    primaryKey: 'caption_styling',
    candidateSelectors: ['caption_styling', 'platform_layer'],
    displayLabelVi: 'Phong cách chữ phụ đề tiếng Việt (caption_styling)'
  },
  nle_export_notes: {
    primaryKey: 'nle_export_notes',
    candidateSelectors: ['nle_export_notes', 'media_video_editor_studio', 'platform_layer'],
    displayLabelVi: 'Ghi chú mở gói dự án NLE (.SRT / EDL / FCPXML)'
  },
  media_video_editor_studio: {
    primaryKey: 'media_video_editor_studio',
    candidateSelectors: ['media_video_editor_studio', 'timeline_cuts'],
    displayLabelVi: 'Bàn dựng & Kết xuất Video Hoàn chỉnh (6c NLE Studio)'
  },
  scores: {
    primaryKey: 'scores',
    candidateSelectors: ['scores', 'platform_layer'],
    displayLabelVi: 'Bảng điểm 5 tiêu chí kiểm duyệt (scores)'
  },
  total: {
    primaryKey: 'total',
    candidateSelectors: ['total', 'scores', 'platform_layer'],
    displayLabelVi: 'Điểm trung bình tổng (total)'
  },
  pass: {
    primaryKey: 'pass',
    candidateSelectors: ['pass', 'scores', 'platform_layer'],
    displayLabelVi: 'Kết luận Đạt / Cần sửa (pass)'
  },
  issues: {
    primaryKey: 'issues',
    candidateSelectors: ['issues', 'platform_layer'],
    displayLabelVi: 'Danh sách vấn đề phát hiện (issues)'
  },
  required_fixes: {
    primaryKey: 'required_fixes',
    candidateSelectors: ['required_fixes', 'platform_layer'],
    displayLabelVi: 'Yêu cầu chỉnh sửa bắt buộc (required_fixes)'
  },
  agent_to_redo: {
    primaryKey: 'agent_to_redo',
    candidateSelectors: ['agent_to_redo', 'platform_layer'],
    displayLabelVi: 'Bước Agent cần chạy lại (agent_to_redo)'
  },
  publish_summary: {
    primaryKey: 'publish_summary',
    candidateSelectors: ['publish_summary', 'core_layer'],
    displayLabelVi: 'Tóm tắt chiến lược xuất bản (publish_summary)'
  },
  cross_post_notes: {
    primaryKey: 'cross_post_notes',
    candidateSelectors: ['cross_post_notes', 'core_layer'],
    displayLabelVi: 'Ghi chú đăng chéo đa nền tảng (cross_post_notes)'
  },
  final_title_or_hook: {
    primaryKey: 'final_title_or_hook',
    candidateSelectors: ['final_title_or_hook', 'final_title_or_caption', 'platform_layer'],
    displayLabelVi: 'Tiêu đề chính / Câu mở đầu (final_title_or_hook)'
  },
  final_caption: {
    primaryKey: 'final_caption',
    candidateSelectors: ['final_caption', 'final_title_or_caption', 'platform_layer'],
    displayLabelVi: 'Nội dung bài đăng hoàn chỉnh (final_caption)'
  },
  hashtags: {
    primaryKey: 'hashtags',
    candidateSelectors: ['hashtags', 'platform_layer'],
    displayLabelVi: 'Bộ Hashtag chuẩn hóa (hashtags)'
  },
  first_comment: {
    primaryKey: 'first_comment',
    candidateSelectors: ['first_comment', 'first_comment_seeded', 'platform_layer'],
    displayLabelVi: 'Bình luận đầu tiên / Bình luận ghim (first_comment)'
  },
  character_count: {
    primaryKey: 'character_count',
    candidateSelectors: ['character_count', 'platform_layer'],
    displayLabelVi: 'Bộ đếm giới hạn ký tự & Hashtag (character_count)'
  },
  ai_disclosure_checklist: {
    primaryKey: 'ai_disclosure_checklist',
    candidateSelectors: ['ai_disclosure_checklist', 'platform_layer'],
    displayLabelVi: 'Checklist nhãn minh bạch AI (ai_disclosure_checklist)'
  },
  winning_patterns: {
    primaryKey: 'winning_patterns',
    candidateSelectors: ['winning_patterns', 'core_layer'],
    displayLabelVi: 'Quy luật nội dung chiến thắng (winning_patterns)'
  },
  diagnosis: {
    primaryKey: 'diagnosis',
    candidateSelectors: ['diagnosis', 'platform_layer'],
    displayLabelVi: 'Chẩn đoán tổng quan sức khỏe kênh (diagnosis)'
  },
  bottleneck: {
    primaryKey: 'bottleneck',
    candidateSelectors: ['bottleneck', 'platform_layer'],
    displayLabelVi: 'Điểm nghẽn lớn nhất hiện tại (bottleneck)'
  },
  metric_findings: {
    primaryKey: 'metric_findings',
    candidateSelectors: ['metric_findings', 'platform_layer'],
    displayLabelVi: 'Nhận xét chi tiết theo từng chỉ số (metric_findings)'
  },
  top3_changes: {
    primaryKey: 'top3_changes',
    candidateSelectors: ['top3_changes', 'platform_layer'],
    displayLabelVi: '3 Thay đổi ưu tiên cao nhất chu kỳ tới (top3_changes)'
  },
  scale_readiness: {
    primaryKey: 'scale_readiness',
    candidateSelectors: ['scale_readiness', 'platform_layer'],
    displayLabelVi: 'Đánh giá mức độ sẵn sàng mở rộng (scale_readiness)'
  },
  kept_core: {
    primaryKey: 'kept_core',
    candidateSelectors: ['kept_core', 'core_layer'],
    displayLabelVi: 'Giá trị & thông điệp cốt lõi giữ nguyên (kept_core)'
  },
  adapted_content: {
    primaryKey: 'adapted_content',
    candidateSelectors: ['adapted_content', 'platform_layer'],
    displayLabelVi: 'Nội dung đã chuyển thể REPURPOSE (adapted_content)'
  },
  handoff_package: {
    primaryKey: 'handoff_package',
    candidateSelectors: ['handoff_package', 'plan30', 'platform_layer'],
    displayLabelVi: 'Gói bàn giao kênh mới & Kế hoạch 30 ngày (handoff_package & plan30)'
  },
  plan30: {
    primaryKey: 'plan30',
    candidateSelectors: ['plan30', 'handoff_package', 'platform_layer'],
    displayLabelVi: 'Kế hoạch 30 ngày cho kênh mới (plan30)'
  },
  changes_table: {
    primaryKey: 'changes_table',
    candidateSelectors: ['changes_table', 'platform_layer'],
    displayLabelVi: 'Bảng đối chiếu Giữ nguyên vs Thay đổi (changes_table)'
  },
  audience_bridge: {
    primaryKey: 'audience_bridge',
    candidateSelectors: ['audience_bridge', 'platform_layer'],
    displayLabelVi: 'Cách dẫn khán giả sang kênh mới (audience_bridge)'
  },
  platform_layer: {
    primaryKey: 'platform_layer',
    candidateSelectors: ['platform_layer', 'scores'],
    displayLabelVi: 'Khu vực Lớp NỀN TẢNG (Platform)'
  }
};

/**
 * Chuẩn hóa một nhãn trường trong Hướng dẫn sử dụng (ví dụ: 'profile_setup (Tên, Bio, Ảnh bìa)')
 * thành đối tượng đích `GuideJumpTarget` chứa danh sách selector ưu tiên để cuộn tới và làm nổi bật.
 */
export function resolveGuideFieldJumpTarget(
  rawFieldOrMention: string,
  _agentId?: AgentId
): GuideJumpTarget {
  const trimmed = String(rawFieldOrMention || '').trim();
  if (!trimmed) {
    return {
      rawLabel: '',
      primaryKey: 'core_layer',
      candidateSelectors: ['core_layer', 'platform_layer'],
      displayLabelVi: 'Khu vực kết quả Output'
    };
  }

  // Trường hợp đặc biệt ở QA coreLayer
  if (trimmed.includes('Kiểm toán trực tiếp trên lớp Platform')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.platform_layer
    };
  }

  // Trường hợp gộp handoff_package & plan30
  if (trimmed.includes('handoff_package') && trimmed.includes('plan30')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.handoff_package
    };
  }

  // Tách định danh snake_case đầu tiên nếu có (ví dụ: "profile_setup (Tên, Bio, Ảnh bìa)" -> "profile_setup")
  const identifierMatch = trimmed.match(/^([a-z][a-z0-9_]*)/i);
  const candidateId = identifierMatch ? identifierMatch[1].toLowerCase() : '';

  if (candidateId && SPECIAL_JUMP_TARGET_MAP[candidateId]) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP[candidateId]
    };
  }

  // Kiểm tra các cụm từ tiếng Việt / nút công cụ được nhắc tới trong hướng dẫn
  const lower = trimmed.toLowerCase();
  if (lower.includes('copy prompt') || lower.includes('chép prompt') || lower.includes('prompt pack')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.media_prompt_pack
    };
  }
  if (lower.includes('trình dựng chữ tiếng việt') || lower.includes('canvas') || lower.includes('xuất png')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.media_canvas_overlay
    };
  }
  if (lower.includes('phát thử timeline') || lower.includes('auto-ducking')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.media_timeline_previewer
    };
  }
  if (lower.includes('.srt') || lower.includes('assembly manifest')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.media_srt_export
    };
  }
  if (lower.includes('sao chép bài đăng hoàn chỉnh') || lower.includes('bài đăng hoàn chỉnh')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.final_caption
    };
  }
  if (lower.includes('sao chép bình luận đầu tiên') || lower.includes('bình luận đầu tiên') || lower.includes('bình luận ghim')) {
    return {
      rawLabel: trimmed,
      primaryKey: _agentId === 'packaging' ? 'pinned_or_first_comment' : 'first_comment',
      candidateSelectors: ['first_comment', 'pinned_or_first_comment', 'first_comment_seeded', 'platform_layer'],
      displayLabelVi: 'Bình luận đầu tiên / Bình luận ghim'
    };
  }
  if (lower.includes('checklist nhãn minh bạch ai') || lower.includes('ai_disclosure_checklist')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.ai_disclosure_checklist
    };
  }
  if (lower.includes('bio/tên kênh') || lower.includes('thiết lập hồ sơ')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.profile_setup
    };
  }
  if (lower.includes('trụ cột nội dung')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.pillars
    };
  }
  if (lower.includes('kịch bản 5 phần')) {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.script
    };
  }
  if (lower === 'gap' || lower === '"gap"' || lower === '(gap)') {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.gap
    };
  }
  if (lower === 'hooks' || lower === 'hook' || lower === '(hooks)' || lower === '(hook)') {
    return {
      rawLabel: trimmed,
      ...SPECIAL_JUMP_TARGET_MAP.hooks
    };
  }

  const fallbackKey = candidateId || 'core_layer';
  return {
    rawLabel: trimmed,
    primaryKey: fallbackKey,
    candidateSelectors: [fallbackKey, 'platform_layer', 'core_layer'],
    displayLabelVi: `Mục ${trimmed}`
  };
}

const INLINE_MENTION_PATTERNS: Array<{ phrase: string; targetKey: string }> = [
  { phrase: 'Thiết lập hồ sơ (profile_setup)', targetKey: 'profile_setup' },
  { phrase: '(profile_setup)', targetKey: 'profile_setup' },
  { phrase: 'Bio/Tên kênh', targetKey: 'profile_setup' },
  { phrase: 'Trụ cột nội dung', targetKey: 'pillars' },
  { phrase: '(pillars)', targetKey: 'pillars' },
  { phrase: '(format_mix)', targetKey: 'format_mix' },
  { phrase: '(competitors)', targetKey: 'competitors' },
  { phrase: '"Gap"', targetKey: 'gap' },
  { phrase: '(Gap)', targetKey: 'gap' },
  { phrase: '(content_angles)', targetKey: 'content_angles' },
  { phrase: '(tiếp cận / giữ chân / chuyển đổi)', targetKey: 'calendar' },
  { phrase: '30 ý tưởng', targetKey: 'ideas' },
  { phrase: '(Hooks)', targetKey: 'hooks' },
  { phrase: '(Hook)', targetKey: 'hooks' },
  { phrase: 'Kịch bản 5 phần', targetKey: 'script' },
  { phrase: '(voiceover_clean)', targetKey: 'voiceover_clean' },
  { phrase: '"cover_text"', targetKey: 'cover_text' },
  { phrase: '(cover_text)', targetKey: 'cover_text' },
  { phrase: '"caption_options"', targetKey: 'caption_options' },
  { phrase: 'Caption', targetKey: 'caption_options' },
  { phrase: '"discussion_question"', targetKey: 'discussion_question' },
  { phrase: '"pinned_or_first_comment"', targetKey: 'pinned_or_first_comment' },
  { phrase: 'bình luận ghim', targetKey: 'pinned_or_first_comment' },
  { phrase: '"shot_list"', targetKey: 'shot_list' },
  { phrase: '(shot_list)', targetKey: 'shot_list' },
  { phrase: '"batch_plan"', targetKey: 'batch_plan' },
  { phrase: '"character_consistency_notes"', targetKey: 'character_consistency_notes' },
  { phrase: '"Copy Prompt"', targetKey: 'media_prompt_pack' },
  { phrase: 'Copy Prompt', targetKey: 'media_prompt_pack' },
  { phrase: '"Trình dựng chữ Tiếng Việt (Canvas)"', targetKey: 'media_canvas_overlay' },
  { phrase: '"Xuất PNG"', targetKey: 'media_canvas_overlay' },
  { phrase: '"motion_prompt_en"', targetKey: 'motion_prompt_en' },
  { phrase: 'Motion Prompt', targetKey: 'motion_prompt_en' },
  { phrase: '"clean_text_vi"', targetKey: 'clean_text_vi' },
  { phrase: '"Phát thử Timeline (Auto-Ducking)"', targetKey: 'media_timeline_previewer' },
  { phrase: '"Tải phụ đề .SRT"', targetKey: 'media_srt_export' },
  { phrase: '"Tải Assembly Manifest (.json)"', targetKey: 'media_srt_export' },
  { phrase: '"timeline_cuts"', targetKey: 'timeline_cuts' },
  { phrase: 'Bàn dựng NLE', targetKey: 'media_video_editor_studio' },
  { phrase: '"Tự động cắt khoảng lặng giọng đọc"', targetKey: 'media_video_editor_studio' },
  { phrase: '"Kết xuất Video Hoàn chỉnh (WebM/MP4)"', targetKey: 'media_video_editor_studio' },
  { phrase: '"Xuất .SRT + EDL + FCPXML"', targetKey: 'media_video_editor_studio' },
  { phrase: 'bảng điểm 5 tiêu chí', targetKey: 'scores' },
  { phrase: '(issues)', targetKey: 'issues' },
  { phrase: '"Sao chép Bài đăng Hoàn chỉnh"', targetKey: 'final_caption' },
  { phrase: 'Bài đăng hoàn chỉnh (Caption + Hashtag)', targetKey: 'final_caption' },
  { phrase: '"Sao chép Bình luận đầu tiên"', targetKey: 'first_comment' },
  { phrase: 'Bình luận đầu tiên', targetKey: 'first_comment' },
  { phrase: '"Checklist nhãn minh bạch AI"', targetKey: 'ai_disclosure_checklist' },
  { phrase: '(ai_disclosure_checklist)', targetKey: 'ai_disclosure_checklist' },
  { phrase: '"character_count"', targetKey: 'character_count' },
  { phrase: '(winning_patterns)', targetKey: 'winning_patterns' },
  { phrase: '"bottleneck"', targetKey: 'bottleneck' },
  { phrase: '"top3_changes"', targetKey: 'top3_changes' },
  { phrase: '"scale_readiness"', targetKey: 'scale_readiness' },
  { phrase: '"changes_table"', targetKey: 'changes_table' }
];

/**
 * Phân tách câu văn hướng dẫn thành các đoạn văn bản thường và các liên kết nhảy nhanh (link)
 * tới đúng thành phần Output được nhắc đến để người dùng bấm chuyển thẳng tới nơi sao chép.
 */
export function parseGuideTextWithJumpLinks(
  text: string,
  agentId: AgentId
): GuideTextSegment[] {
  if (!text) return [];

  let segments: GuideTextSegment[] = [{ type: 'text', text }];

  for (const item of INLINE_MENTION_PATTERNS) {
    const nextSegments: GuideTextSegment[] = [];
    for (const seg of segments) {
      if (seg.type !== 'text') {
        nextSegments.push(seg);
        continue;
      }
      const parts = seg.text.split(item.phrase);
      if (parts.length === 1) {
        nextSegments.push(seg);
        continue;
      }
      const target = resolveGuideFieldJumpTarget(item.targetKey, agentId);
      parts.forEach((part, idx) => {
        if (part) {
          nextSegments.push({ type: 'text', text: part });
        }
        if (idx < parts.length - 1) {
          nextSegments.push({
            type: 'link',
            text: item.phrase,
            target: {
              ...target,
              rawLabel: item.phrase
            }
          });
        }
      });
    }
    segments = nextSegments;
  }

  return segments;
}

/**
 * Lấy danh sách các mục tiêu sao chép/xem nhanh tiêu biểu nhất của từng Agent
 * để hiển thị phím tắt nhảy nhanh ngay trên thanh hướng dẫn.
 */
export function getAgentQuickCopyTargets(agentId: AgentId): GuideJumpTarget[] {
  const guide = AGENT_OUTPUT_USAGE_GUIDES[agentId];
  if (!guide) return [];
  const allFields = [
    ...guide.platformLayer.keyFields,
    ...guide.coreLayer.keyFields
  ].filter((f) => !f.includes('Kiểm toán trực tiếp'));
  return allFields.map((field) => resolveGuideFieldJumpTarget(field, agentId));
}

