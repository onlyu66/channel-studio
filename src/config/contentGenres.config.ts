import {
  AgentId,
  CalendarItem,
  Channel,
  ChannelProfile,
  ContentGenreId,
  ScriptMode
} from '../types/domain';

export interface ContentGenreScriptPartLabels {
  hook: string;
  problem: string;
  main: string;
  climax: string;
  cta: string;
  evidence: string;
}

export interface ContentGenrePreset {
  id: ContentGenreId;
  labelVi: string;
  shortLabelVi: string;
  taglineVi: string;
  defaultScriptMode: ScriptMode;
  defaultScriptModeLabelVi: string;
  scriptPartLabelsVi: ContentGenreScriptPartLabels;
  hookFormulaVi: string;
  structureRulesVi: string;
  dialogueOrVoiceRulesVi: string;
  evidenceRulesVi: string;
  ctaPolicyVi: string;
  visualAudioRulesVi: string;
  packagingRulesVi: string;
  strategyResearchRulesVi: string;
  qaRubricOverridesVi: string;
  avoidPitfallsVi: string;
}

export const EXPLICIT_CONTENT_GENRE_IDS: Exclude<ContentGenreId, 'auto_from_profile'>[] = [
  'short_film_drama',
  'tips_howto',
  'storytelling_doc',
  'product_review',
  'vlog_lifestyle'
];

export const ALL_CONTENT_GENRE_IDS: ContentGenreId[] = [
  ...EXPLICIT_CONTENT_GENRE_IDS,
  'auto_from_profile'
];

export const SCRIPT_MODE_LABELS_VI: Record<ScriptMode, string> = {
  dialogue_screenplay: 'Thoại nhân vật & Phân cảnh (Screenplay)',
  narrator_voiceover: 'Lời bình 1 người dẫn (Narrator / Host)',
  hybrid: 'Kết hợp lời dẫn & thoại tự nhiên (Hybrid)'
};

export const CONTENT_GENRE_PRESETS: Record<ContentGenreId, ContentGenrePreset> = {
  short_film_drama: {
    id: 'short_film_drama',
    labelVi: 'Phim ngắn, tiểu phẩm & POV có thoại nhân vật',
    shortLabelVi: 'Phim ngắn / Tiểu phẩm / POV',
    taglineVi: 'Kịch bản phân cảnh, đối thoại tự nhiên gắn mã CHAR_XX, xung đột kịch tính và cú lật cảm xúc.',
    defaultScriptMode: 'dialogue_screenplay',
    defaultScriptModeLabelVi: 'Thoại phân cảnh',
    scriptPartLabelsVi: {
      hook: '1. Mở màn tình huống (In Media Res Hook)',
      problem: '2. Xung đột mở đầu (Inciting Incident)',
      main: '3. Leo thang & Diễn biến đối thoại',
      climax: '4. Cao trào / Cú twist bất ngờ',
      cta: '5. Kết thúc & Dư âm (Hoặc câu mở tập tiếp)',
      evidence: 'Chi tiết thị giác & Hành động (Show, don\'t tell)'
    },
    hookFormulaVi:
      'Mở thẳng giữa cao trào hành động, một câu thoại bất ngờ hoặc tình huống xung đột tức thì (in media res) trong 1–3 giây đầu; tuyệt đối KHÔNG chào khán giả hay giới thiệu kiểu "Hôm nay mình sẽ kể...".',
    structureRulesVi:
      'Ánh xạ 5 phần kịch bản theo mạch phim: hook = khung hình/câu thoại kéo vào tình huống ngay lập tức; problem = biến cố châm ngòi xung đột giữa các nhân vật; main = các nhịp đối đáp & hành động đẩy căng thẳng tăng dần; climax = khoảnh khắc bùng nổ hoặc cú lật (twist) giàu cảm xúc/hài hước; cta = câu chốt dư âm, tình huống mở phần 2 hoặc câu hỏi tranh luận về lựa chọn của nhân vật.',
    dialogueOrVoiceRulesVi:
      'Đặt core.script_mode = "dialogue_screenplay" và BẮT BUỘC điền platform.dialogue_lines chi tiết theo từng cảnh (scene_no, speaker_code khớp CHAR_01/CHAR_02 trong <channel_characters> nếu có hoặc đặt mã nhân vật nhất quán, speaker_name, emotion_tone, stage_direction, line_vi). CHUẨN NHỊP AI VIDEO 4–6 GIÂY: Mỗi shot tối đa 1 người nói, lời thoại ≤ 20–25 từ/câu (câu dài bắt buộc tách thành 2–3 shot xen kẽ Reaction Shot của người nghe); mỗi nhân vật giữ đúng vùng miền giọng nói (voice_accent_vi/voice_accent_en từ <channel_characters> nếu có). platform.voiceover_clean tổng hợp sạch toàn bộ lời thoại nối tiếp nhau theo thứ tự cảnh để đọc thử/TTS mà không có ngoặc vuông.',
    evidenceRulesVi:
      'Trường core.evidence KHÔNG ép số liệu thống kê hay nguồn báo; hãy điền 2–4 chi tiết thị giác, đạo cụ then chốt hoặc cử chỉ nhân vật (Show, don\'t tell) giúp khán giả tự cảm nhận tính cách và bước ngoặt.',
    ctaPolicyVi:
      'CẤM ép CTA bán hàng, kêu gọi follow/like gượng gạo làm đứt mạch cảm xúc phim. Chỉ dùng câu kết dư âm tự nhiên hoặc câu hỏi gợi tranh luận tinh tế ("Nếu là bạn, bạn có...").',
    visualAudioRulesVi:
      'Ưu tiên góc máy kể chuyện (OTS qua vai, cận biểu cảm, trung cảnh đối đáp theo quy tắc 180 độ), giữ đồng nhất trang phục/khuôn mặt theo mã CHAR_XX. KHÓA ÁNH SÁNG ĐƠN NGUỒN: CẤM dùng nguồn sáng kép gây ám màu kiểu "cooler ambient television glow" trừ khi kịch bản bắt buộc; mặc định khóa 1 nguồn sáng chính ổn định (ví dụ: "warm tungsten 3000K indoor lighting, TV switched OFF with black screen"). KHÓA VỊ TRÍ TRÁI–GIỮA–PHẢI (Spatial Blocking): giữ cố định vị trí xuyên suốt 1 bối cảnh; khi chỉ quay 2 nhân vật trong khi nhân vật thứ 3 vẫn đang ở trong phòng, dùng góc Medium Close-Up để không lộ ghế trống gây cảm giác nhân vật biến mất. Chừa nhịp thở giữa các câu thoại, dùng âm thanh hiện trường nhẹ và nhạc nền tăng giảm theo cao trào.',
    packagingRulesVi:
      'Caption viết kiểu teaser gợi tò mò, trích một câu thoại đắt giá hoặc đặt câu hỏi đứng về phe nhân vật; tuyệt đối tránh giọng liệt kê "3 mẹo hay". Cover text ngắn 2–5 từ mang sắc thái điện ảnh/kịch tính.',
    strategyResearchRulesVi:
      'Tập trung phân tích motif xung đột đời thực, tuyến nhân vật lặp lại (series/episodic), tâm lý đồng cảm của khán giả và công thức cú twist tạo bình luận tranh luận thay vì bài viết chia sẻ kiến thức thuần.',
    qaRubricOverridesVi:
      'Chấm "appeal" dựa trên sức hút tình huống mở màn & độ căng xung đột; chấm "honesty" theo độ chân thực tâm lý nhân vật và không giật tít lừa dối; chấm "originality" theo chất riêng của thoại và cú lật; TUYỆT ĐỐI KHÔNG trừ điểm vì thiếu số liệu thống kê hay thiếu CTA bán hàng.',
    avoidPitfallsVi:
      'Tránh giọng giảng đạo/chia sẻ bài học ở cuối phim, tránh nhân vật tự thuyết minh cảm xúc thay vì hành động, tránh nhét CTA kêu gọi follow phá vỡ không khí phim, tránh nguồn sáng kép TV glow gây ám tím/xanh, tránh nhồi nhiều người nói hoặc 3–4 chuỗi hành động vào cùng 1 shot.'
  },

  tips_howto: {
    id: 'tips_howto',
    labelVi: 'Mẹo vặt, hướng dẫn từng bước & kiến thức nhanh',
    shortLabelVi: 'Mẹo vặt / Hướng dẫn / Kiến thức',
    taglineVi: 'Đi thẳng vào vấn đề, các bước thao tác rõ ràng dễ áp dụng ngay và kiểm chứng được kết quả.',
    defaultScriptMode: 'narrator_voiceover',
    defaultScriptModeLabelVi: 'Lời dẫn 1 người',
    scriptPartLabelsVi: {
      hook: '1. Mở đầu đánh trúng vấn đề (Hook)',
      problem: '2. Nỗi đau / Sai lầm phổ biến (Problem)',
      main: '3. Các bước thực hiện chi tiết (How-to Steps)',
      climax: '4. Lưu ý vàng / Kết quả trước–sau (Payoff)',
      cta: '5. Kêu gọi lưu & áp dụng ngay (CTA)',
      evidence: 'Dẫn chứng, ví dụ & Bước tự kiểm chứng'
    },
    hookFormulaVi:
      'Mở thẳng bằng kết quả Trước/Sau cụ thể, lỗi sai nhiều người đang mắc hoặc nghịch lý thực tế khiến người xem dừng lướt ngay 3 giây đầu.',
    structureRulesVi:
      'Ánh xạ 5 phần sắc gọn: hook = chạm đúng nỗi đau/kết quả; problem = giải thích cực ngắn vì sao cách làm cũ bị sai hoặc tốn công; main = trình bày 2–4 bước cụ thể có thứ tự rõ ràng, làm được ngay; climax = mẹo tối ưu đắt giá nhất hoặc kết quả đo được sau khi làm; cta = kêu gọi lưu lại làm theo hoặc để lại tình huống để kênh hướng dẫn tiếp.',
    dialogueOrVoiceRulesVi:
      'Đặt core.script_mode = "narrator_voiceover". Câu ngắn, động từ mạnh, tiết tấu gọn gàng dễ nghe như chuyên gia thân thiện chỉ tay làm việc. platform.voiceover_clean viết sạch 100% chữ đọc thành tiếng, không ký hiệu lạ. Có thể bỏ trống platform.dialogue_lines nếu chỉ có 1 người dẫn.',
    evidenceRulesVi:
      'Trường core.evidence gồm 2–4 ví dụ thực tế, thông số kiểm chứng được hoặc bước người xem tự thử nghiệm ngay để thấy hiệu quả; không bịa số liệu nghiên cứu.',
    ctaPolicyVi:
      'CTA rõ ràng, có ích trực tiếp (lưu video để dùng lúc cần, thử bước 1 ngay hôm nay, bình luận tình huống cụ thể để nhận hướng dẫn).',
    visualAudioRulesVi:
      'Nhịp cắt nhanh (2–3.5 giây/cảnh), cận cảnh thao tác tay/màn hình/Trước-Sau rõ nét, dùng chữ tóm tắt bước (Bước 1, Bước 2) ngắn gọn trong vùng an toàn để người tắt tiếng vẫn làm theo được.',
    packagingRulesVi:
      'Caption nêu rõ lợi ích cụ thể và tóm tắt nhanh giá trị để kích thích lượt Lưu (Save) và Chia sẻ; cover text hứa hẹn kết quả rõ ràng, trung thực.',
    strategyResearchRulesVi:
      'Đào sâu câu hỏi thực tế, lỗi sai tốn tiền/thời gian nhất của khán giả mục tiêu, thiết kế trụ cột theo cấp độ từ cơ bản đến nâng cao và chuỗi mẹo dễ lưu.',
    qaRubricOverridesVi:
      'Chấm cao độ cụ thể, khả năng làm theo ngay được (actionable), tính chính xác của từng bước hướng dẫn và kiểm tra kỹ không hứa hẹn quá đà.',
    avoidPitfallsVi:
      'Tránh lý thuyết chung chung, tránh mở đầu dài dòng ("Xin chào mọi người..."), tránh liệt kê quá nhiều bước làm người xem quá tải trong 60 giây.'
  },

  storytelling_doc: {
    id: 'storytelling_doc',
    labelVi: 'Kể chuyện, tài liệu ngắn & chia sẻ góc nhìn',
    shortLabelVi: 'Kể chuyện / Tài liệu / Góc nhìn',
    taglineVi: 'Dẫn dắt giàu chiều sâu, nhịp kể cuốn hút, bối cảnh sắc nét và thông điệp đọng lại lâu.',
    defaultScriptMode: 'narrator_voiceover',
    defaultScriptModeLabelVi: 'Lời kể dẫn chuyện',
    scriptPartLabelsVi: {
      hook: '1. Câu hỏi / Chi tiết mở đầu đắt giá (Hook)',
      problem: '2. Bối cảnh & Nút thắt câu chuyện (Setup)',
      main: '3. Hành trình khám phá & Diễn biến (Story Arc)',
      climax: '4. Điểm vỡ òa / Thông điệp cốt lõi (Insight)',
      cta: '5. Câu hỏi chiêm nghiệm mở (Reflection CTA)',
      evidence: 'Mốc sự kiện, trích dẫn & Cơ sở xác thực'
    },
    hookFormulaVi:
      'Bắt đầu bằng một câu hỏi bỏ ngỏ, một nghịch lý lịch sử/xã hội hoặc chi tiết đắt giá nhất của câu chuyện để kéo trí tò mò ngay lập tức.',
    structureRulesVi:
      'Ánh xạ 5 phần theo cấu trúc kể chuyện: hook = nút mở tò mò; problem = đặt bối cảnh & nghịch cảnh/bí ẩn; main = dẫn dắt 3–4 mốc chuyển biến có nhân quả chặt chẽ; climax = điểm vỡ òa nhận thức hoặc góc nhìn đắt giá nhất; cta = câu hỏi mở mời khán giả chia sẻ trải nghiệm/quan điểm riêng.',
    dialogueOrVoiceRulesVi:
      'Đặt core.script_mode = "narrator_voiceover" (hoặc "hybrid" nếu xen trích thoại nhân vật lịch sử/nhân vật chính vào dialogue_lines). Giọng kể có nhịp ngắt nghỉ, giàu hình ảnh gợi cảm giác nhưng cô đọng, không sáo rỗng hay ủy mị quá đà.',
    evidenceRulesVi:
      'Trường core.evidence nêu rõ mốc thời gian, sự kiện hoặc nguồn tham khảo có thật; nếu câu chuyện mang tính quan điểm/góc nhìn cá nhân hoặc chưa kiểm chứng nguồn thì phải ghi rõ giả định trong assumptions, tuyệt đối không bịa dữ kiện lịch sử/khoa học.',
    ctaPolicyVi:
      'Ưu tiên câu hỏi gợi thảo luận sâu sắc ở phần bình luận; tránh CTA bán hàng đột ngột làm mất độ tin cậy của giọng kể.',
    visualAudioRulesVi:
      'Bố cục hình ảnh mang tính điện ảnh/tài liệu (B-roll giàu không khí, chuyển động máy chậm pan/zoom mượt, bản đồ/tư liệu minh họa sạch), nhạc nền có chiều sâu và biết hạ nhỏ ở câu chốt cảm xúc.',
    packagingRulesVi:
      'Caption gợi suy ngẫm, đặt bối cảnh ngắn gọn không spoil cú chốt; cover text kích thích trí tò mò thông minh, tuyệt đối không giật tít câu view rẻ tiền.',
    strategyResearchRulesVi:
      'Khai thác các chủ đề chiều sâu, góc nhìn ngược đám đông có lý lẽ, câu chuyện nhân vật/sự kiện ít người để ý gắn sát tâm lý khán giả kênh.',
    qaRubricOverridesVi:
      'Chấm chặt tính trung thực dữ kiện/nguồn (honesty), độ mượt mạch kể chuyện (appeal), chiều sâu góc nhìn riêng (originality) và sự nhất quán giọng điệu kênh.',
    avoidPitfallsVi:
      'Tránh văn phong sách giáo khoa khô cứng, tránh phóng đại hay bịa chi tiết tài liệu, tránh triết lý dài dòng không bám vào tình tiết câu chuyện.'
  },

  product_review: {
    id: 'product_review',
    labelVi: 'Review sản phẩm, so sánh & trải nghiệm thực tế',
    shortLabelVi: 'Review / So sánh thực tế',
    taglineVi: 'Đánh giá công tâm, bài test trực quan rõ điều kiện, nêu đủ ưu/nhược và tư vấn đúng đối tượng.',
    defaultScriptMode: 'narrator_voiceover',
    defaultScriptModeLabelVi: 'Host đánh giá',
    scriptPartLabelsVi: {
      hook: '1. Kết luận / Bài test gây chú ý nhất (Hook)',
      problem: '2. Nhu cầu thực tế & Kỳ vọng người mua',
      main: '3. Trải nghiệm thực chiến: Ưu & Nhược điểm',
      climax: '4. Phán quyết: Ai NÊN & KHÔNG NÊN mua',
      cta: '5. Gợi ý so sánh / Hỏi đáp tiếp (CTA)',
      evidence: 'Điều kiện test & Thông số thực tế đo được'
    },
    hookFormulaVi:
      'Mở thẳng bằng kết quả bài test thực tế bất ngờ nhất, điểm trừ đáng tiền nhất hoặc câu trả lời thẳng thắn cho băn khoăn lớn nhất của người mua.',
    structureRulesVi:
      'Ánh xạ 5 phần minh bạch: hook = cảnh test trực quan hoặc nhận định thẳng thắn; problem = nỗi lo của người chuẩn bị xuống tiền; main = kiểm chứng 2–3 tiêu chí quan trọng nhất kèm cả điểm tốt lẫn điểm chưa tốt; climax = kết luận công tâm sản phẩm này đáng tiền với ai và KHÔNG phù hợp với ai; cta = mời bình luận sản phẩm muốn so sánh tiếp hoặc xem thông tin minh bạch theo chính sách nền tảng.',
    dialogueOrVoiceRulesVi:
      'Đặt core.script_mode = "narrator_voiceover" (hoặc "hybrid" nếu có 2 người cùng test/tranh luận). Giọng tự nhiên, sắc sảo, công tâm như người bạn am hiểu dùng thử thật; tuyệt đối không giống đọc tờ rơi PR.',
    evidenceRulesVi:
      'Trường core.evidence nêu rõ điều kiện trải nghiệm (thời gian dùng thử, bối cảnh test, so sánh cụ thể) và thông số thực tế; ghi rõ nếu có thông số cần người làm nội dung tự đo lại trong verify_next.',
    ctaPolicyVi:
      'CTA tuân thủ chính sách thương mại/tiếp thị liên kết của nền tảng, không cam kết công dụng tuyệt đối (nhất là sức khỏe/tài chính/mỹ phẩm).',
    visualAudioRulesVi:
      'Cận cảnh chi tiết sản phẩm, thao tác test thật dưới ánh sáng trung thực, chia khung so sánh A vs B hoặc bảng điểm thông số rõ ràng dễ đọc bằng font sắc nét.',
    packagingRulesVi:
      'Caption tóm gọn phán quyết công tâm và lưu ý chọn phiên bản phù hợp; cover text ngắn sắc nét (ví dụ: "Dùng 30 ngày: Đáng hay phí?").',
    strategyResearchRulesVi:
      'Tập trung vào các băn khoăn trước khi mua, so sánh đối thủ cùng tầm giá, review sau thời gian sử dụng dài hạn và bóc tách hiểu lầm quảng cáo.',
    qaRubricOverridesVi:
      'Chấm rất chặt tính công tâm/trung thực (honesty — có nêu đủ nhược điểm không?), tính minh bạch bài test và tuân thủ chính sách quảng cáo/affiliate của nền tảng (policy).',
    avoidPitfallsVi:
      'Tránh khen một chiều như quảng cáo thuê, tránh tuyên bố tuyệt đối ("tốt nhất thị trường", "hiệu quả 100%"), tránh bỏ qua đối tượng không phù hợp.'
  },

  vlog_lifestyle: {
    id: 'vlog_lifestyle',
    labelVi: 'Vlog đời sống, hậu trường & giải trí ngắn',
    shortLabelVi: 'Vlog / Hậu trường / Giải trí',
    taglineVi: 'Chân thực, gần gũi, nhịp tự nhiên giàu cá tính người làm kênh và khoảnh khắc đời thường cuốn hút.',
    defaultScriptMode: 'hybrid',
    defaultScriptModeLabelVi: 'Kết hợp dẫn & thoại',
    scriptPartLabelsVi: {
      hook: '1. Khoảnh khắc đời thường hút mắt nhất (Hook)',
      problem: '2. Bối cảnh / Mục tiêu hoặc tình huống trong ngày',
      main: '3. Diễn biến thực tế & Các khoảnh khắc điểm nhấn',
      climax: '4. Khoảnh khắc đắt giá / Cảm xúc / Tiếng cười chốt',
      cta: '5. Lời chào gần gũi / Gợi chuyện với khán giả',
      evidence: 'Khoảnh khắc chân thực & Chi tiết đời sống'
    },
    hookFormulaVi:
      'Mở bằng khoảnh khắc sinh động, bất ngờ, hài hước hoặc câu tự sự chân thật nhất của buổi quay — tạo cảm giác đang đi cùng nhân vật ngay từ giây đầu.',
    structureRulesVi:
      'Ánh xạ 5 phần tự nhiên: hook = khoảnh khắc thu hút nhất cắt đưa lên đầu; problem = bối cảnh hôm nay làm gì / chuyện gì sắp xảy ra; main = chuỗi 3–4 lát cắt diễn biến chân thực có nhịp vui/trầm rõ nét; climax = khoảnh khắc thành quả, bất ngờ hoặc câu nói hài/ấm lòng đắt nhất; cta = lời tâm sự ngắn gọn hoặc hỏi chuyện đời thường gần gũi với khán giả.',
    dialogueOrVoiceRulesVi:
      'Đặt core.script_mode = "hybrid" (nếu có nhiều người tương tác/bạn bè/gia đình thì điền platform.dialogue_lines gắn CHAR_XX; nếu 1 người tự sự thì vẫn giữ văn nói tự nhiên đời thường). Tránh tuyệt đối văn viết cứng nhắc hay giọng MC truyền hình.',
    evidenceRulesVi:
      'Trường core.evidence ghi 2–4 chi tiết chân thực của bối cảnh, thói quen, đồ vật hoặc tương tác đời thường tạo cảm giác "người thật việc thật" và dấu ấn cá nhân của kênh.',
    ctaPolicyVi:
      'Kết tự nhiên như trò chuyện với bạn bè, mời khán giả kể trải nghiệm tương tự hoặc gợi ý tập vlog/hậu trường kế tiếp; không chèn CTA bán hàng thô cứng.',
    visualAudioRulesVi:
      'Góc máy linh hoạt cầm tay/POV đời thực, ánh sáng tự nhiên có gu thẩm mỹ, giữ âm thanh hiện trường sống động (tiếng bước chân, pha cà phê, tiếng cười) hòa cùng nhạc nền nhẹ đúng tâm trạng.',
    packagingRulesVi:
      'Caption thân thiện như một dòng nhật ký ngắn hoặc câu trêu đùa duyên dáng; cover text tự nhiên, giữ được không khí đời thực.',
    strategyResearchRulesVi:
      'Khám phá phong cách sống, chuỗi ngày/hậu trường gây nghiện theo dõi, cá tính người làm kênh và các chủ đề đời thường dễ đồng cảm cao.',
    qaRubricOverridesVi:
      'Chấm cao độ tự nhiên, cá tính bản sắc riêng (originality), cảm giác chân thực kết nối người xem (appeal) và tránh đánh lỗi vì không có cấu trúc dạy học/bán hàng.',
    avoidPitfallsVi:
      'Tránh biến vlog thành bài giảng lý thuyết, tránh kịch bản gồng cứng mất tự nhiên, tránh kể lan man không có điểm nhấn mở đầu và kết thúc.'
  },

  auto_from_profile: {
    id: 'auto_from_profile',
    labelVi: 'Tự động theo hồ sơ kênh (Suy luận từ Ngách & Giọng văn)',
    shortLabelVi: 'Tự động theo kênh',
    taglineVi: 'AI tự căn chỉnh thể loại kịch bản dựa sát vào Ngách, Khán giả và Giọng văn đã khai báo ở Hồ sơ kênh.',
    defaultScriptMode: 'narrator_voiceover',
    defaultScriptModeLabelVi: 'Tự động thích nghi',
    scriptPartLabelsVi: {
      hook: '1. Mở đầu (Hook)',
      problem: '2. Vấn đề / Bối cảnh mở màn',
      main: '3. Nội dung & Diễn biến chính',
      climax: '4. Điểm nhấn cao trào',
      cta: '5. Kết thúc / Kêu gọi hành động',
      evidence: 'Dẫn chứng / Chi tiết minh họa'
    },
    hookFormulaVi:
      'Tự chọn kiểu mở đầu 1–3 giây khớp nhất với ngách và giọng điệu trong <channel_profile> (tình huống kịch tính nếu là kênh giải trí/phim; nỗi đau cụ thể nếu là kênh hướng dẫn/giải pháp).',
    structureRulesVi:
      'Bám tuyệt đối định hướng trong <channel_profile> (ngách, khán giả, giọng văn, có lộ mặt hay không) để triển khai 5 phần mạch lạc, không áp đặt khuôn mẫu cứng.',
    dialogueOrVoiceRulesVi:
      'Chọn script_mode phù hợp với bài: dùng "dialogue_screenplay" kèm platform.dialogue_lines nếu là tình huống nhiều nhân vật/POV; dùng "narrator_voiceover" nếu là chia sẻ kiến thức/review; dùng "hybrid" nếu là vlog/kể chuyện có xen thoại.',
    evidenceRulesVi:
      'Nếu là nội dung kiến thức/review/tài liệu thì nêu dẫn chứng/bước kiểm chứng cụ thể; nếu là giải trí/phim/vlog thì nêu chi tiết thị giác và tình huống chân thực.',
    ctaPolicyVi:
      'Chọn lời kết tự nhiên với mục tiêu bài và tính cách kênh; không ép CTA quảng cáo nếu kênh thiên về kể chuyện/giải trí.',
    visualAudioRulesVi:
      'Đồng bộ nhịp dựng, góc máy và âm thanh theo đúng giọng điệu và nguồn lực sản xuất thực tế trong <channel_profile>.',
    packagingRulesVi:
      'Caption và chữ ảnh bìa giữ đúng giọng điệu thương hiệu kênh, phù hợp cơ chế phân phối nền tảng.',
    strategyResearchRulesVi:
      'Phân tích sâu ngách, khán giả và phong cách trong <channel_profile> để đề xuất góc khai thác sát bản sắc kênh nhất.',
    qaRubricOverridesVi:
      'Chấm điểm bám sát định vị kênh và thể loại thực tế của bài đang duyệt, không áp đặt tiêu chuẩn của thể loại khác.',
    avoidPitfallsVi:
      'Tránh viết chung chung kiểu khuôn mẫu AI công nghiệp; luôn đối chiếu lại với Ngách, Khán giả và Giọng văn của kênh.'
  }
};

export function normalizeContentGenreId(raw: unknown): ContentGenreId | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return undefined;
  if ((ALL_CONTENT_GENRE_IDS as string[]).includes(cleaned)) {
    return cleaned as ContentGenreId;
  }
  // Hỗ trợ alias nhẹ nếu AI hoặc dữ liệu cũ viết tên gần đúng
  if (
    cleaned.includes('film') ||
    cleaned.includes('drama') ||
    cleaned.includes('skit') ||
    cleaned.includes('pov') ||
    cleaned.includes('phim') ||
    cleaned.includes('tiểu phẩm') ||
    cleaned.includes('kịch')
  ) {
    return 'short_film_drama';
  }
  if (
    cleaned.includes('tip') ||
    cleaned.includes('how') ||
    cleaned.includes('tutorial') ||
    cleaned.includes('mẹo') ||
    cleaned.includes('hướng dẫn') ||
    cleaned.includes('kiến thức')
  ) {
    return 'tips_howto';
  }
  if (
    cleaned.includes('story') ||
    cleaned.includes('doc') ||
    cleaned.includes('kể chuyện') ||
    cleaned.includes('tài liệu') ||
    cleaned.includes('góc nhìn')
  ) {
    return 'storytelling_doc';
  }
  if (
    cleaned.includes('review') ||
    cleaned.includes('unbox') ||
    cleaned.includes('so sánh') ||
    cleaned.includes('đánh giá')
  ) {
    return 'product_review';
  }
  if (
    cleaned.includes('vlog') ||
    cleaned.includes('lifestyle') ||
    cleaned.includes('hậu trường') ||
    cleaned.includes('đời sống')
  ) {
    return 'vlog_lifestyle';
  }
  return undefined;
}

export interface InferredGenreResult {
  genreId: ContentGenreId;
  inferred: boolean;
  reasonVi: string;
}

/**
 * Suy luận mềm thể loại nội dung cho kênh cũ chưa chọn contentGenre,
 * dựa trên từ khóa trong Ngách (niche) và Giọng văn (tone).
 */
export function inferContentGenreFromProfile(
  profile?: Partial<ChannelProfile> | null
): InferredGenreResult {
  const combined = `${profile?.niche || ''} ${profile?.tone || ''}`.toLowerCase();
  if (!combined.trim()) {
    return {
      genreId: 'auto_from_profile',
      inferred: false,
      reasonVi: 'Chưa có đủ thông tin ngách/giọng văn để suy luận thể loại.'
    };
  }

  const rules: Array<{
    genreId: Exclude<ContentGenreId, 'auto_from_profile'>;
    keywords: string[];
    reasonVi: string;
  }> = [
    {
      genreId: 'short_film_drama',
      keywords: [
        'phim ngắn',
        'tiểu phẩm',
        'tình huống',
        'pov',
        'hài kịch',
        'drama',
        'nhân vật',
        'short film',
        'skit',
        'diễn xuất',
        'hoạt hình'
      ],
      reasonVi: 'Phát hiện định hướng phim ngắn / tiểu phẩm / POV trong hồ sơ kênh.'
    },
    {
      genreId: 'product_review',
      keywords: [
        'review',
        'đánh giá sản phẩm',
        'so sánh sản phẩm',
        'đập hộp',
        'unbox',
        'trải nghiệm sản phẩm',
        'đồ công nghệ',
        'mỹ phẩm test'
      ],
      reasonVi: 'Phát hiện định hướng review / so sánh sản phẩm trong hồ sơ kênh.'
    },
    {
      genreId: 'storytelling_doc',
      keywords: [
        'kể chuyện',
        'tài liệu',
        'lịch sử',
        'bí ẩn',
        'tâm sự',
        'chiêm nghiệm',
        'góc nhìn',
        'podcast',
        'storytelling',
        'documentary',
        'phân tích sâu'
      ],
      reasonVi: 'Phát hiện định hướng kể chuyện / tài liệu / chia sẻ góc nhìn trong hồ sơ kênh.'
    },
    {
      genreId: 'vlog_lifestyle',
      keywords: [
        'vlog',
        'đời sống',
        'hậu trường',
        'một ngày của',
        'lifestyle',
        'du lịch trải nghiệm',
        'nhật ký',
        'giải trí đời thường'
      ],
      reasonVi: 'Phát hiện định hướng vlog đời sống / hậu trường trong hồ sơ kênh.'
    },
    {
      genreId: 'tips_howto',
      keywords: [
        'mẹo vặt',
        'hướng dẫn',
        'cách làm',
        'thủ thuật',
        'kiến thức',
        'tài chính cá nhân',
        'học tiếng',
        'excel',
        'công thức',
        'nấu ăn nhanh',
        'how-to',
        'tutorial',
        'tips'
      ],
      reasonVi: 'Phát hiện định hướng mẹo vặt / hướng dẫn / kiến thức trong hồ sơ kênh.'
    }
  ];

  for (const rule of rules) {
    if (rule.keywords.some((kw) => combined.includes(kw))) {
      return {
        genreId: rule.genreId,
        inferred: true,
        reasonVi: rule.reasonVi
      };
    }
  }

  return {
    genreId: 'auto_from_profile',
    inferred: false,
    reasonVi: 'Đang dùng chế độ tự động thích nghi theo Ngách & Giọng văn của kênh.'
  };
}

export type EffectiveGenreSource =
  | 'item_override'
  | 'channel_default'
  | 'inferred_from_profile'
  | 'auto_fallback';

export interface ResolvedContentGenre {
  genreId: ContentGenreId;
  preset: ContentGenrePreset;
  source: EffectiveGenreSource;
  isItemOverride: boolean;
  channelDefaultGenreId: ContentGenreId;
  customNotes: string;
  reasonVi: string;
}

/**
 * Xác định thể loại video hiệu lực theo đúng thứ tự ưu tiên:
 * 1. Ghi đè riêng ở bài (calendarItem.contentGenre, nếu khác 'auto_from_profile')
 * 2. Mặc định ở Hồ sơ kênh (channel.profile.contentGenre, nếu khác 'auto_from_profile')
 * 3. Tự suy luận mềm từ Ngách + Giọng văn của kênh (cho kênh cũ chưa thiết lập)
 * 4. Fallback an toàn 'auto_from_profile'
 */
export function resolveEffectiveContentGenre(params: {
  channel?: Pick<Channel, 'profile'> | null;
  calendarItem?: Pick<CalendarItem, 'contentGenre'> | null;
}): ResolvedContentGenre {
  const { channel, calendarItem } = params;
  const customNotes = String(channel?.profile?.contentGenreNotes || '').trim();
  const rawChannelGenre = normalizeContentGenreId(channel?.profile?.contentGenre);
  const channelDefaultGenreId: ContentGenreId = rawChannelGenre || 'auto_from_profile';
  const rawItemGenre = normalizeContentGenreId(calendarItem?.contentGenre);

  if (rawItemGenre && rawItemGenre !== 'auto_from_profile') {
    const preset = CONTENT_GENRE_PRESETS[rawItemGenre];
    const isDifferentFromChannel = rawItemGenre !== channelDefaultGenreId;
    return {
      genreId: rawItemGenre,
      preset,
      source: 'item_override',
      isItemOverride: isDifferentFromChannel,
      channelDefaultGenreId,
      customNotes,
      reasonVi: `Bài này ghi đè riêng sang thể loại "${preset.shortLabelVi}".`
    };
  }

  if (channelDefaultGenreId !== 'auto_from_profile') {
    const preset = CONTENT_GENRE_PRESETS[channelDefaultGenreId];
    return {
      genreId: channelDefaultGenreId,
      preset,
      source: 'channel_default',
      isItemOverride: false,
      channelDefaultGenreId,
      customNotes,
      reasonVi: `Kế thừa thể loại mặc định của kênh: "${preset.shortLabelVi}".`
    };
  }

  const inferred = inferContentGenreFromProfile(channel?.profile);
  if (inferred.inferred && inferred.genreId !== 'auto_from_profile') {
    const preset = CONTENT_GENRE_PRESETS[inferred.genreId];
    return {
      genreId: inferred.genreId,
      preset,
      source: 'inferred_from_profile',
      isItemOverride: false,
      channelDefaultGenreId: 'auto_from_profile',
      customNotes,
      reasonVi: inferred.reasonVi
    };
  }

  return {
    genreId: 'auto_from_profile',
    preset: CONTENT_GENRE_PRESETS.auto_from_profile,
    source: 'auto_fallback',
    isItemOverride: false,
    channelDefaultGenreId: 'auto_from_profile',
    customNotes,
    reasonVi: inferred.reasonVi
  };
}

/**
 * Danh sách 12 Agent nhận <content_genre_blueprint> (tất cả trừ analytics vốn chuyên phân tích số liệu).
 */
export const GENRE_AWARE_AGENT_IDS: AgentId[] = [
  'research',
  'strategy',
  'planner',
  'script',
  'packaging',
  'production',
  'image_gen',
  'video_gen',
  'video_edit',
  'qa',
  'post_publisher',
  'adapter'
];

/**
 * Xây dựng khối bản thiết kế thể loại gọn nhẹ, đúng vai trò từng Agent để nhúng vào <content_genre_blueprint>.
 * Giữ dung lượng ngắn gọn (~450-900 ký tự) để không gây phình token mà vẫn khóa chặt đúng chất thể loại.
 */
export function buildContentGenreBlueprintForAgent(params: {
  agentId: AgentId;
  channel?: Pick<Channel, 'profile'> | null;
  calendarItem?: Pick<CalendarItem, 'contentGenre'> | null;
}): Record<string, unknown> | null {
  const { agentId, channel, calendarItem } = params;
  if (!GENRE_AWARE_AGENT_IDS.includes(agentId)) {
    return null;
  }

  const resolved = resolveEffectiveContentGenre({ channel, calendarItem });
  const { preset, source, customNotes } = resolved;

  const base: Record<string, unknown> = {
    genre_id: preset.id,
    genre_name_vi: preset.labelVi,
    resolution_source: source,
    default_script_mode: preset.defaultScriptMode
  };

  if (customNotes) {
    base.channel_custom_genre_notes = customNotes;
  }

  switch (agentId) {
    case 'research':
    case 'strategy':
    case 'planner':
      return {
        ...base,
        strategy_research_rules: preset.strategyResearchRulesVi,
        hook_formula: preset.hookFormulaVi,
        avoid_pitfalls: preset.avoidPitfallsVi
      };

    case 'script':
      return {
        ...base,
        hook_formula: preset.hookFormulaVi,
        structure_rules: preset.structureRulesVi,
        script_part_semantics: preset.scriptPartLabelsVi,
        dialogue_or_voice_rules: preset.dialogueOrVoiceRulesVi,
        evidence_rules: preset.evidenceRulesVi,
        cta_policy: preset.ctaPolicyVi,
        avoid_pitfalls: preset.avoidPitfallsVi
      };

    case 'packaging':
    case 'post_publisher':
      return {
        ...base,
        packaging_rules: preset.packagingRulesVi,
        cta_policy: preset.ctaPolicyVi,
        avoid_pitfalls: preset.avoidPitfallsVi
      };

    case 'production':
    case 'image_gen':
    case 'video_gen':
    case 'video_edit':
      return {
        ...base,
        visual_audio_rules: preset.visualAudioRulesVi,
        dialogue_or_voice_rules: preset.dialogueOrVoiceRulesVi,
        avoid_pitfalls: preset.avoidPitfallsVi
      };

    case 'qa':
      return {
        ...base,
        qa_rubric_overrides: preset.qaRubricOverridesVi,
        cta_policy: preset.ctaPolicyVi,
        evidence_rules: preset.evidenceRulesVi,
        avoid_pitfalls: preset.avoidPitfallsVi
      };

    case 'adapter':
      return {
        ...base,
        structure_rules: preset.structureRulesVi,
        packaging_rules: preset.packagingRulesVi,
        cta_policy: preset.ctaPolicyVi,
        avoid_pitfalls: preset.avoidPitfallsVi
      };

    default:
      return base;
  }
}

export function getScriptPartLabelsForGenre(genreId?: ContentGenreId | null): ContentGenreScriptPartLabels {
  const normalized = normalizeContentGenreId(genreId) || 'auto_from_profile';
  return CONTENT_GENRE_PRESETS[normalized].scriptPartLabelsVi;
}
