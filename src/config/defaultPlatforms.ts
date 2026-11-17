import { PlatformProfile } from '../types/domain';

const INITIAL_TIMESTAMP = '2026-01-01T00:00:00.000Z';

/**
 * 8 hồ sơ nền tảng cài sẵn.
 * Chỉ điền các đặc điểm chung, ổn định (định dạng, tỷ lệ khung hình, tên các chỉ số).
 * KHÔNG điền ngưỡng, điều kiện kiếm tiền hay số liệu chính sách cụ thể (để trống, đặt needsVerification = true).
 */
export function getPresetPlatformProfiles(ownerId: string = 'local'): PlatformProfile[] {
  return [
    {
      id: 'facebook',
      ownerId,
      name: 'Facebook',
      icon: 'Share2',
      isDefault: true,
      channelTypes: ['Fanpage', 'Trang cá nhân chuyên nghiệp', 'Nhóm cộng đồng'],
      formats: [
        { id: 'reels', name: 'Reels (Video dọc ngắn)', spec: 'Tỷ lệ 9:16, video ngắn có phụ đề trên màn hình' },
        { id: 'carousel_album', name: 'Bộ ảnh / Album', spec: 'Tỷ lệ 1:1 hoặc 4:5, nhiều ảnh kể chuyện theo thứ tự' },
        { id: 'text_photo', name: 'Bài viết kèm ảnh đơn', spec: 'Văn bản chia sẻ sâu kèm 1 ảnh minh họa 4:5 hoặc 1:1' },
        { id: 'long_video', name: 'Video ngang / dài', spec: 'Tỷ lệ 16:9 hoặc 1:1, chia sẻ chi tiết' }
      ],
      distribution: 'Phân phối dựa trên mức độ tương tác có ý nghĩa (chia sẻ, bình luận thảo luận, thời gian xem hoàn thành).',
      hookGuidelines: 'Thu hút trong 3 giây đầu (với video) hoặc 2 dòng đầu trước nút Xem thêm (với bài viết).',
      keyMetrics: [
        { id: 'reach', label: 'Lượt tiếp cận (Reach)', hint: 'Số người nhìn thấy nội dung' },
        { id: 'engagement_rate', label: 'Tỷ lệ tương tác (%)', hint: 'Bình luận, chia sẻ, cảm xúc trên lượt tiếp cận' },
        { id: 'shares', label: 'Lượt chia sẻ (Shares)', hint: 'Số lần người xem chia sẻ bài viết/video' },
        { id: 'avg_watch_time', label: 'Thời gian xem trung bình', hint: 'Thời lượng giữ chân trên video' }
      ],
      restrictions: '',
      ctaMechanisms: 'Bình luận thảo luận dưới bài viết, nhắn tin qua hộp thư trang, lưu bài viết hoặc chia sẻ về trang cá nhân.',
      monetization: '',
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: 'tiktok',
      ownerId,
      name: 'TikTok',
      icon: 'Video',
      isDefault: false,
      channelTypes: ['Kênh cá nhân sáng tạo', 'Kênh thương hiệu / doanh nghiệp', 'Kênh bán hàng liên kết'],
      formats: [
        { id: 'short_vertical', name: 'Video dọc ngắn', spec: 'Tỷ lệ 9:16, nhịp nhanh, phụ đề rõ ràng' },
        { id: 'storytelling_video', name: 'Video kể chuyện / chuyên sâu', spec: 'Tỷ lệ 9:16, thời lượng dài hơn để giải quyết vấn đề' },
        { id: 'photo_carousel', name: 'Ảnh trượt (Photo Mode)', spec: 'Tỷ lệ 9:16 hoặc 4:5, lướt ngang kèm nhạc nền' }
      ],
      distribution: 'Phân phối theo từng vòng kiểm thử dựa trên tỷ lệ xem hết, thời gian xem lại, lượt lưu và chia sẻ.',
      hookGuidelines: 'Đi thẳng vào vấn đề hoặc hình ảnh gây tò mò ngay 1.5 - 3 giây đầu tiên kèm chữ nổi bật trên màn hình.',
      keyMetrics: [
        { id: 'views', label: 'Lượt xem (Views)', hint: 'Tổng số lượt phát video' },
        { id: 'completion_rate', label: 'Tỷ lệ xem hết (%)', hint: 'Phần trăm người xem trọn vẹn video' },
        { id: 'avg_watch_time', label: 'Thời gian xem trung bình (giây)', hint: 'Số giây xem trung bình mỗi lượt' },
        { id: 'saves_shares', label: 'Lượt lưu & chia sẻ', hint: 'Tổng số lần lưu vào yêu thích và chia sẻ' }
      ],
      restrictions: '',
      ctaMechanisms: 'Lưu video để áp dụng sau, bình luận trả lời câu hỏi mở, bấm vào liên kết trên tiểu sử (bio).',
      monetization: '',
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: 'youtube',
      ownerId,
      name: 'YouTube',
      icon: 'PlaySquare',
      isDefault: false,
      channelTypes: ['Kênh chuyên gia / giáo dục', 'Kênh giải trí / vlog', 'Kênh đánh giá / phân tích'],
      formats: [
        { id: 'long_form_16_9', name: 'Video dài tiêu chuẩn', spec: 'Tỷ lệ 16:9, phân tích sâu theo cấu trúc chương đoạn' },
        { id: 'tutorial_screen', name: 'Video hướng dẫn / chia sẻ màn hình', spec: 'Tỷ lệ 16:9, minh họa trực quan từng bước' },
        { id: 'community_post', name: 'Bài đăng Cộng đồng', spec: 'Khảo sát ý kiến hoặc ảnh kèm văn bản ngắn' }
      ],
      distribution: 'Phân phối qua Trang chủ, Đề xuất (Suggested) và Tìm kiếm dựa trên tỷ lệ nhấp (CTR) và thời lượng giữ chân (AVD).',
      hookGuidelines: '15 - 30 giây đầu xác nhận đúng kỳ vọng từ tiêu đề & ảnh thu nhỏ (thumbnail), nêu rõ giá trị người xem sẽ nhận được.',
      keyMetrics: [
        { id: 'impressions_ctr', label: 'Tỷ lệ nhấp CTR (%)', hint: 'Phần trăm người nhấp vào sau khi thấy thumbnail' },
        { id: 'avg_view_duration', label: 'Thời lượng xem trung bình (AVD)', hint: 'Số phút giữ chân người xem' },
        { id: 'retention_30s', label: 'Giữ chân ở giây thứ 30 (%)', hint: 'Tỷ lệ người xem còn ở lại sau 30 giây đầu' },
        { id: 'subscribers_gained', label: 'Người đăng ký mới', hint: 'Số lượt đăng ký kênh từ nội dung' }
      ],
      restrictions: '',
      ctaMechanisms: 'Đăng ký kênh, xem video tiếp theo trên màn hình kết thúc (End Screen), đọc liên kết ở mô tả hoặc bình luận ghim.',
      monetization: '',
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: 'youtube_shorts',
      ownerId,
      name: 'YouTube Shorts',
      icon: 'Smartphone',
      isDefault: false,
      channelTypes: ['Kênh Shorts độc lập', 'Kênh vệ tinh dẫn sang video dài'],
      formats: [
        { id: 'shorts_vertical', name: 'Video dọc Shorts', spec: 'Tỷ lệ 9:16, cô đọng một thông điệp duy nhất, có thể lặp vòng (loop)' }
      ],
      distribution: 'Phân phối trên kệ Shorts dựa trên tỷ lệ chọn xem (Viewed vs Swiped away) và tỷ lệ xem lặp lại.',
      hookGuidelines: 'Khung hình đầu tiên phải có chuyển động hoặc câu hỏi trực diện để ngăn người xem vuốt qua.',
      keyMetrics: [
        { id: 'viewed_vs_swiped', label: 'Tỷ lệ chọn xem (%)', hint: 'Phần trăm người dừng lại xem thay vì vuốt bỏ' },
        { id: 'average_percentage_viewed', label: 'Tỷ lệ thời lượng xem (%)', hint: 'Phần trăm độ dài video được xem trung bình' },
        { id: 'shorts_views', label: 'Lượt xem Shorts', hint: 'Tổng lượt xem từ nguồn cấp Shorts' }
      ],
      restrictions: '',
      ctaMechanisms: 'Bấm vào video dài liên kết (Related Video), bình luận nhanh hoặc đăng ký kênh.',
      monetization: '',
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: 'instagram',
      ownerId,
      name: 'Instagram',
      icon: 'Camera',
      isDefault: false,
      channelTypes: ['Tài khoản Creator', 'Tài khoản Thương hiệu / Cửa hàng', 'Tài khoản Chuyên gia'],
      formats: [
        { id: 'ig_carousel', name: 'Carousel (Bài trượt nhiều trang)', spec: 'Tỷ lệ 4:5 (1080x1350), tối ưu cho việc lưu và chia sẻ' },
        { id: 'ig_reels', name: 'Reels (Video dọc)', spec: 'Tỷ lệ 9:16, thẩm mỹ cao, phụ đề gọn trong vùng an toàn' },
        { id: 'ig_stories', name: 'Stories tương tác', spec: 'Tỷ lệ 9:16, dùng nhãn dán câu hỏi/bình chọn để kết nối khán giả' }
      ],
      distribution: 'Reels giúp tiếp cận người lạ (Explore/Reels tab); Carousel và Stories nuôi dưỡng người theo dõi hiện tại.',
      hookGuidelines: 'Trang bìa Carousel hoặc 2 giây đầu Reels cần bố cục thị giác sạch, tiêu đề ngắn gọn đánh trúng vấn đề.',
      keyMetrics: [
        { id: 'accounts_reached', label: 'Tài khoản tiếp cận', hint: 'Số tài khoản duy nhất nhìn thấy bài' },
        { id: 'saves', label: 'Lượt lưu (Saves)', hint: 'Chỉ số quan trọng phản ánh giá trị tham khảo lại' },
        { id: 'shares', label: 'Lượt gửi / chia sẻ (Shares)', hint: 'Số lần chia sẻ qua tin nhắn hoặc Story' },
        { id: 'profile_visits', label: 'Lượt ghé thăm hồ sơ', hint: 'Số người vào xem trang cá nhân từ bài đăng' }
      ],
      restrictions: '',
      ctaMechanisms: 'Lưu bài viết, chia sẻ lên Story, nhắn tin trực tiếp (DM) hoặc nhấn liên kết ở bio.',
      monetization: '',
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: 'threads',
      ownerId,
      name: 'Threads',
      icon: 'MessageSquare',
      isDefault: false,
      channelTypes: ['Tài khoản cá nhân chia sẻ góc nhìn', 'Tài khoản chuyên gia / nhà sáng lập'],
      formats: [
        { id: 'single_post', name: 'Bài viết ngắn đơn lẻ', spec: 'Văn bản ngắn gọn nêu 1 quan điểm hoặc câu hỏi thảo luận' },
        { id: 'thread_series', name: 'Chuỗi bài viết (Thread)', spec: 'Nhiều bài nối tiếp nhau phân tích một chủ đề theo từng ý nhỏ' },
        { id: 'text_with_image', name: 'Văn bản kèm ảnh chụp/sơ đồ', spec: 'Văn bản kèm 1-2 hình minh họa thực tế' }
      ],
      distribution: 'Ưu tiên các cuộc hội thoại hai chiều, phản hồi qua lại dưới phần trả lời (Replies) và trích dẫn (Quotes).',
      hookGuidelines: 'Câu đầu tiên cần sắc bén, gợi suy ngẫm hoặc chia sẻ trải nghiệm thực tế chân thật, tránh giọng văn quảng cáo.',
      keyMetrics: [
        { id: 'views', label: 'Lượt xem bài viết', hint: 'Tổng số lần hiển thị bài viết' },
        { id: 'replies', label: 'Lượt trả lời (Replies)', hint: 'Số lượng bình luận thảo luận dưới chuỗi bài' },
        { id: 'reposts_quotes', label: 'Lượt đăng lại & trích dẫn', hint: 'Số lần người đọc lan tỏa góc nhìn' }
      ],
      restrictions: '',
      ctaMechanisms: 'Đặt câu hỏi mở ở bài cuối chuỗi để mời người đọc bình luận góc nhìn, theo dõi tài khoản.',
      monetization: '',
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: 'telegram',
      ownerId,
      name: 'Telegram',
      icon: 'Send',
      isDefault: false,
      channelTypes: ['Channel phát sóng một chiều', 'Nhóm thảo luận cộng đồng'],
      formats: [
        { id: 'digest_post', name: 'Bản tin tổng hợp (Digest)', spec: 'Văn bản định dạng rõ ràng (in đậm, gạch đầu dòng), đọc nhanh trên điện thoại' },
        { id: 'quick_update', name: 'Cập nhật nhanh kèm ảnh/tài liệu', spec: 'Thông tin ngắn gọn kèm hình ảnh hoặc tệp đính kèm' },
        { id: 'poll_post', name: 'Khảo sát (Poll)', spec: 'Câu hỏi bình chọn lấy ý kiến thành viên' }
      ],
      distribution: 'Phân phối trực tiếp qua thông báo tới thành viên đã tham gia và lượt chuyển tiếp (Forward) sang các nhóm/kênh khác.',
      hookGuidelines: 'Dòng tiêu đề đầu tiên in đậm kèm tóm tắt 1 câu giúp người đọc nắm ý chính ngay trong thông báo đẩy.',
      keyMetrics: [
        { id: 'post_views', label: 'Lượt xem bài đăng', hint: 'Số thành viên đã đọc bản tin' },
        { id: 'forwards', label: 'Lượt chuyển tiếp (Forwards)', hint: 'Số lần bản tin được chuyển cho người khác' },
        { id: 'reactions', label: 'Lượt thả biểu cảm (Reactions)', hint: 'Số lượng tương tác biểu cảm trên bài' },
        { id: 'member_growth', label: 'Biến động thành viên', hint: 'Số người tham gia mới trừ số người rời kênh' }
      ],
      restrictions: '',
      ctaMechanisms: 'Thả biểu cảm (Reaction), chuyển tiếp bài viết cho đồng nghiệp, bấm nút liên kết nội tuyến hoặc bình luận trong nhóm thảo luận.',
      monetization: '',
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: 'zalo',
      ownerId,
      name: 'Zalo',
      icon: 'MessageCircle',
      isDefault: false,
      channelTypes: ['Zalo Official Account (OA)', 'Nhóm cộng đồng chăm sóc khách hàng', 'Trang nhật ký cá nhân'],
      formats: [
        { id: 'oa_article', name: 'Bài viết truyền thông / hướng dẫn', spec: 'Tiêu đề ngắn gọn, ảnh bìa 16:9 rõ nét, nội dung chia đoạn dễ đọc' },
        { id: 'short_notice', name: 'Tin nhắn / bài đăng ngắn kèm ảnh', spec: 'Tỷ lệ ảnh 1:1 hoặc 4:3, thông điệp cô đọng hữu ích' },
        { id: 'zalo_video', name: 'Video ngắn dọc', spec: 'Tỷ lệ 9:16, nội dung gần gũi, thiết thực' }
      ],
      distribution: 'Tiếp cận người quan tâm (Follower) hoặc thành viên nhóm; ưu tiên nội dung thiết thực, chăm sóc và giải đáp.',
      hookGuidelines: 'Tiêu đề và câu mở đầu rõ lợi ích thực tế, ngôn từ lịch sự, gần gũi và đáng tin cậy.',
      keyMetrics: [
        { id: 'views', label: 'Lượt xem bài viết', hint: 'Số người mở xem nội dung' },
        { id: 'interactions', label: 'Lượt tương tác / quan tâm', hint: 'Lượt thích, chia sẻ hoặc bấm quan tâm' },
        { id: 'chat_inquiries', label: 'Lượt nhắn tin phản hồi', hint: 'Số người chủ động nhắn tin hỏi thêm' }
      ],
      restrictions: '',
      ctaMechanisms: 'Nhắn tin trực tiếp qua khung chat để nhận tư vấn/tài liệu, bấm nút Quan tâm hoặc chia sẻ cho bạn bè.',
      monetization: '',
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    }
  ];
}
