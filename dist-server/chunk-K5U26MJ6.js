// src/config/defaultPlatforms.ts
var INITIAL_TIMESTAMP = "2026-01-01T00:00:00.000Z";
function getPresetPlatformProfiles(ownerId = "local") {
  return [
    {
      id: "facebook",
      ownerId,
      name: "Facebook",
      icon: "Share2",
      isDefault: true,
      channelTypes: ["Fanpage", "Trang c\xE1 nh\xE2n chuy\xEAn nghi\u1EC7p", "Nh\xF3m c\u1ED9ng \u0111\u1ED3ng"],
      formats: [
        { id: "reels", name: "Reels (Video d\u1ECDc ng\u1EAFn)", spec: "T\u1EF7 l\u1EC7 9:16, video ng\u1EAFn c\xF3 ph\u1EE5 \u0111\u1EC1 tr\xEAn m\xE0n h\xECnh" },
        { id: "carousel_album", name: "B\u1ED9 \u1EA3nh / Album", spec: "T\u1EF7 l\u1EC7 1:1 ho\u1EB7c 4:5, nhi\u1EC1u \u1EA3nh k\u1EC3 chuy\u1EC7n theo th\u1EE9 t\u1EF1" },
        { id: "text_photo", name: "B\xE0i vi\u1EBFt k\xE8m \u1EA3nh \u0111\u01A1n", spec: "V\u0103n b\u1EA3n chia s\u1EBB s\xE2u k\xE8m 1 \u1EA3nh minh h\u1ECDa 4:5 ho\u1EB7c 1:1" },
        { id: "long_video", name: "Video ngang / d\xE0i", spec: "T\u1EF7 l\u1EC7 16:9 ho\u1EB7c 1:1, chia s\u1EBB chi ti\u1EBFt" }
      ],
      distribution: "Ph\xE2n ph\u1ED1i d\u1EF1a tr\xEAn m\u1EE9c \u0111\u1ED9 t\u01B0\u01A1ng t\xE1c c\xF3 \xFD ngh\u0129a (chia s\u1EBB, b\xECnh lu\u1EADn th\u1EA3o lu\u1EADn, th\u1EDDi gian xem ho\xE0n th\xE0nh).",
      hookGuidelines: "Thu h\xFAt trong 3 gi\xE2y \u0111\u1EA7u (v\u1EDBi video) ho\u1EB7c 2 d\xF2ng \u0111\u1EA7u tr\u01B0\u1EDBc n\xFAt Xem th\xEAm (v\u1EDBi b\xE0i vi\u1EBFt).",
      keyMetrics: [
        { id: "reach", label: "L\u01B0\u1EE3t ti\u1EBFp c\u1EADn (Reach)", hint: "S\u1ED1 ng\u01B0\u1EDDi nh\xECn th\u1EA5y n\u1ED9i dung" },
        { id: "engagement_rate", label: "T\u1EF7 l\u1EC7 t\u01B0\u01A1ng t\xE1c (%)", hint: "B\xECnh lu\u1EADn, chia s\u1EBB, c\u1EA3m x\xFAc tr\xEAn l\u01B0\u1EE3t ti\u1EBFp c\u1EADn" },
        { id: "shares", label: "L\u01B0\u1EE3t chia s\u1EBB (Shares)", hint: "S\u1ED1 l\u1EA7n ng\u01B0\u1EDDi xem chia s\u1EBB b\xE0i vi\u1EBFt/video" },
        { id: "avg_watch_time", label: "Th\u1EDDi gian xem trung b\xECnh", hint: "Th\u1EDDi l\u01B0\u1EE3ng gi\u1EEF ch\xE2n tr\xEAn video" }
      ],
      restrictions: "",
      ctaMechanisms: "B\xECnh lu\u1EADn th\u1EA3o lu\u1EADn d\u01B0\u1EDBi b\xE0i vi\u1EBFt, nh\u1EAFn tin qua h\u1ED9p th\u01B0 trang, l\u01B0u b\xE0i vi\u1EBFt ho\u1EB7c chia s\u1EBB v\u1EC1 trang c\xE1 nh\xE2n.",
      monetization: "",
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: "tiktok",
      ownerId,
      name: "TikTok",
      icon: "Video",
      isDefault: false,
      channelTypes: ["K\xEAnh c\xE1 nh\xE2n s\xE1ng t\u1EA1o", "K\xEAnh th\u01B0\u01A1ng hi\u1EC7u / doanh nghi\u1EC7p", "K\xEAnh b\xE1n h\xE0ng li\xEAn k\u1EBFt"],
      formats: [
        { id: "short_vertical", name: "Video d\u1ECDc ng\u1EAFn", spec: "T\u1EF7 l\u1EC7 9:16, nh\u1ECBp nhanh, ph\u1EE5 \u0111\u1EC1 r\xF5 r\xE0ng" },
        { id: "storytelling_video", name: "Video k\u1EC3 chuy\u1EC7n / chuy\xEAn s\xE2u", spec: "T\u1EF7 l\u1EC7 9:16, th\u1EDDi l\u01B0\u1EE3ng d\xE0i h\u01A1n \u0111\u1EC3 gi\u1EA3i quy\u1EBFt v\u1EA5n \u0111\u1EC1" },
        { id: "photo_carousel", name: "\u1EA2nh tr\u01B0\u1EE3t (Photo Mode)", spec: "T\u1EF7 l\u1EC7 9:16 ho\u1EB7c 4:5, l\u01B0\u1EDBt ngang k\xE8m nh\u1EA1c n\u1EC1n" }
      ],
      distribution: "Ph\xE2n ph\u1ED1i theo t\u1EEBng v\xF2ng ki\u1EC3m th\u1EED d\u1EF1a tr\xEAn t\u1EF7 l\u1EC7 xem h\u1EBFt, th\u1EDDi gian xem l\u1EA1i, l\u01B0\u1EE3t l\u01B0u v\xE0 chia s\u1EBB.",
      hookGuidelines: "\u0110i th\u1EB3ng v\xE0o v\u1EA5n \u0111\u1EC1 ho\u1EB7c h\xECnh \u1EA3nh g\xE2y t\xF2 m\xF2 ngay 1.5 - 3 gi\xE2y \u0111\u1EA7u ti\xEAn k\xE8m ch\u1EEF n\u1ED5i b\u1EADt tr\xEAn m\xE0n h\xECnh.",
      keyMetrics: [
        { id: "views", label: "L\u01B0\u1EE3t xem (Views)", hint: "T\u1ED5ng s\u1ED1 l\u01B0\u1EE3t ph\xE1t video" },
        { id: "completion_rate", label: "T\u1EF7 l\u1EC7 xem h\u1EBFt (%)", hint: "Ph\u1EA7n tr\u0103m ng\u01B0\u1EDDi xem tr\u1ECDn v\u1EB9n video" },
        { id: "avg_watch_time", label: "Th\u1EDDi gian xem trung b\xECnh (gi\xE2y)", hint: "S\u1ED1 gi\xE2y xem trung b\xECnh m\u1ED7i l\u01B0\u1EE3t" },
        { id: "saves_shares", label: "L\u01B0\u1EE3t l\u01B0u & chia s\u1EBB", hint: "T\u1ED5ng s\u1ED1 l\u1EA7n l\u01B0u v\xE0o y\xEAu th\xEDch v\xE0 chia s\u1EBB" }
      ],
      restrictions: "",
      ctaMechanisms: "L\u01B0u video \u0111\u1EC3 \xE1p d\u1EE5ng sau, b\xECnh lu\u1EADn tr\u1EA3 l\u1EDDi c\xE2u h\u1ECFi m\u1EDF, b\u1EA5m v\xE0o li\xEAn k\u1EBFt tr\xEAn ti\u1EC3u s\u1EED (bio).",
      monetization: "",
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: "youtube",
      ownerId,
      name: "YouTube",
      icon: "PlaySquare",
      isDefault: false,
      channelTypes: ["K\xEAnh chuy\xEAn gia / gi\xE1o d\u1EE5c", "K\xEAnh gi\u1EA3i tr\xED / vlog", "K\xEAnh \u0111\xE1nh gi\xE1 / ph\xE2n t\xEDch"],
      formats: [
        { id: "long_form_16_9", name: "Video d\xE0i ti\xEAu chu\u1EA9n", spec: "T\u1EF7 l\u1EC7 16:9, ph\xE2n t\xEDch s\xE2u theo c\u1EA5u tr\xFAc ch\u01B0\u01A1ng \u0111o\u1EA1n" },
        { id: "tutorial_screen", name: "Video h\u01B0\u1EDBng d\u1EABn / chia s\u1EBB m\xE0n h\xECnh", spec: "T\u1EF7 l\u1EC7 16:9, minh h\u1ECDa tr\u1EF1c quan t\u1EEBng b\u01B0\u1EDBc" },
        { id: "community_post", name: "B\xE0i \u0111\u0103ng C\u1ED9ng \u0111\u1ED3ng", spec: "Kh\u1EA3o s\xE1t \xFD ki\u1EBFn ho\u1EB7c \u1EA3nh k\xE8m v\u0103n b\u1EA3n ng\u1EAFn" }
      ],
      distribution: "Ph\xE2n ph\u1ED1i qua Trang ch\u1EE7, \u0110\u1EC1 xu\u1EA5t (Suggested) v\xE0 T\xECm ki\u1EBFm d\u1EF1a tr\xEAn t\u1EF7 l\u1EC7 nh\u1EA5p (CTR) v\xE0 th\u1EDDi l\u01B0\u1EE3ng gi\u1EEF ch\xE2n (AVD).",
      hookGuidelines: "15 - 30 gi\xE2y \u0111\u1EA7u x\xE1c nh\u1EADn \u0111\xFAng k\u1EF3 v\u1ECDng t\u1EEB ti\xEAu \u0111\u1EC1 & \u1EA3nh thu nh\u1ECF (thumbnail), n\xEAu r\xF5 gi\xE1 tr\u1ECB ng\u01B0\u1EDDi xem s\u1EBD nh\u1EADn \u0111\u01B0\u1EE3c.",
      keyMetrics: [
        { id: "impressions_ctr", label: "T\u1EF7 l\u1EC7 nh\u1EA5p CTR (%)", hint: "Ph\u1EA7n tr\u0103m ng\u01B0\u1EDDi nh\u1EA5p v\xE0o sau khi th\u1EA5y thumbnail" },
        { id: "avg_view_duration", label: "Th\u1EDDi l\u01B0\u1EE3ng xem trung b\xECnh (AVD)", hint: "S\u1ED1 ph\xFAt gi\u1EEF ch\xE2n ng\u01B0\u1EDDi xem" },
        { id: "retention_30s", label: "Gi\u1EEF ch\xE2n \u1EDF gi\xE2y th\u1EE9 30 (%)", hint: "T\u1EF7 l\u1EC7 ng\u01B0\u1EDDi xem c\xF2n \u1EDF l\u1EA1i sau 30 gi\xE2y \u0111\u1EA7u" },
        { id: "subscribers_gained", label: "Ng\u01B0\u1EDDi \u0111\u0103ng k\xFD m\u1EDBi", hint: "S\u1ED1 l\u01B0\u1EE3t \u0111\u0103ng k\xFD k\xEAnh t\u1EEB n\u1ED9i dung" }
      ],
      restrictions: "",
      ctaMechanisms: "\u0110\u0103ng k\xFD k\xEAnh, xem video ti\u1EBFp theo tr\xEAn m\xE0n h\xECnh k\u1EBFt th\xFAc (End Screen), \u0111\u1ECDc li\xEAn k\u1EBFt \u1EDF m\xF4 t\u1EA3 ho\u1EB7c b\xECnh lu\u1EADn ghim.",
      monetization: "",
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: "youtube_shorts",
      ownerId,
      name: "YouTube Shorts",
      icon: "Smartphone",
      isDefault: false,
      channelTypes: ["K\xEAnh Shorts \u0111\u1ED9c l\u1EADp", "K\xEAnh v\u1EC7 tinh d\u1EABn sang video d\xE0i"],
      formats: [
        { id: "shorts_vertical", name: "Video d\u1ECDc Shorts", spec: "T\u1EF7 l\u1EC7 9:16, c\xF4 \u0111\u1ECDng m\u1ED9t th\xF4ng \u0111i\u1EC7p duy nh\u1EA5t, c\xF3 th\u1EC3 l\u1EB7p v\xF2ng (loop)" }
      ],
      distribution: "Ph\xE2n ph\u1ED1i tr\xEAn k\u1EC7 Shorts d\u1EF1a tr\xEAn t\u1EF7 l\u1EC7 ch\u1ECDn xem (Viewed vs Swiped away) v\xE0 t\u1EF7 l\u1EC7 xem l\u1EB7p l\u1EA1i.",
      hookGuidelines: "Khung h\xECnh \u0111\u1EA7u ti\xEAn ph\u1EA3i c\xF3 chuy\u1EC3n \u0111\u1ED9ng ho\u1EB7c c\xE2u h\u1ECFi tr\u1EF1c di\u1EC7n \u0111\u1EC3 ng\u0103n ng\u01B0\u1EDDi xem vu\u1ED1t qua.",
      keyMetrics: [
        { id: "viewed_vs_swiped", label: "T\u1EF7 l\u1EC7 ch\u1ECDn xem (%)", hint: "Ph\u1EA7n tr\u0103m ng\u01B0\u1EDDi d\u1EEBng l\u1EA1i xem thay v\xEC vu\u1ED1t b\u1ECF" },
        { id: "average_percentage_viewed", label: "T\u1EF7 l\u1EC7 th\u1EDDi l\u01B0\u1EE3ng xem (%)", hint: "Ph\u1EA7n tr\u0103m \u0111\u1ED9 d\xE0i video \u0111\u01B0\u1EE3c xem trung b\xECnh" },
        { id: "shorts_views", label: "L\u01B0\u1EE3t xem Shorts", hint: "T\u1ED5ng l\u01B0\u1EE3t xem t\u1EEB ngu\u1ED3n c\u1EA5p Shorts" }
      ],
      restrictions: "",
      ctaMechanisms: "B\u1EA5m v\xE0o video d\xE0i li\xEAn k\u1EBFt (Related Video), b\xECnh lu\u1EADn nhanh ho\u1EB7c \u0111\u0103ng k\xFD k\xEAnh.",
      monetization: "",
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: "instagram",
      ownerId,
      name: "Instagram",
      icon: "Camera",
      isDefault: false,
      channelTypes: ["T\xE0i kho\u1EA3n Creator", "T\xE0i kho\u1EA3n Th\u01B0\u01A1ng hi\u1EC7u / C\u1EEDa h\xE0ng", "T\xE0i kho\u1EA3n Chuy\xEAn gia"],
      formats: [
        { id: "ig_carousel", name: "Carousel (B\xE0i tr\u01B0\u1EE3t nhi\u1EC1u trang)", spec: "T\u1EF7 l\u1EC7 4:5 (1080x1350), t\u1ED1i \u01B0u cho vi\u1EC7c l\u01B0u v\xE0 chia s\u1EBB" },
        { id: "ig_reels", name: "Reels (Video d\u1ECDc)", spec: "T\u1EF7 l\u1EC7 9:16, th\u1EA9m m\u1EF9 cao, ph\u1EE5 \u0111\u1EC1 g\u1ECDn trong v\xF9ng an to\xE0n" },
        { id: "ig_stories", name: "Stories t\u01B0\u01A1ng t\xE1c", spec: "T\u1EF7 l\u1EC7 9:16, d\xF9ng nh\xE3n d\xE1n c\xE2u h\u1ECFi/b\xECnh ch\u1ECDn \u0111\u1EC3 k\u1EBFt n\u1ED1i kh\xE1n gi\u1EA3" }
      ],
      distribution: "Reels gi\xFAp ti\u1EBFp c\u1EADn ng\u01B0\u1EDDi l\u1EA1 (Explore/Reels tab); Carousel v\xE0 Stories nu\xF4i d\u01B0\u1EE1ng ng\u01B0\u1EDDi theo d\xF5i hi\u1EC7n t\u1EA1i.",
      hookGuidelines: "Trang b\xECa Carousel ho\u1EB7c 2 gi\xE2y \u0111\u1EA7u Reels c\u1EA7n b\u1ED1 c\u1EE5c th\u1ECB gi\xE1c s\u1EA1ch, ti\xEAu \u0111\u1EC1 ng\u1EAFn g\u1ECDn \u0111\xE1nh tr\xFAng v\u1EA5n \u0111\u1EC1.",
      keyMetrics: [
        { id: "accounts_reached", label: "T\xE0i kho\u1EA3n ti\u1EBFp c\u1EADn", hint: "S\u1ED1 t\xE0i kho\u1EA3n duy nh\u1EA5t nh\xECn th\u1EA5y b\xE0i" },
        { id: "saves", label: "L\u01B0\u1EE3t l\u01B0u (Saves)", hint: "Ch\u1EC9 s\u1ED1 quan tr\u1ECDng ph\u1EA3n \xE1nh gi\xE1 tr\u1ECB tham kh\u1EA3o l\u1EA1i" },
        { id: "shares", label: "L\u01B0\u1EE3t g\u1EEDi / chia s\u1EBB (Shares)", hint: "S\u1ED1 l\u1EA7n chia s\u1EBB qua tin nh\u1EAFn ho\u1EB7c Story" },
        { id: "profile_visits", label: "L\u01B0\u1EE3t gh\xE9 th\u0103m h\u1ED3 s\u01A1", hint: "S\u1ED1 ng\u01B0\u1EDDi v\xE0o xem trang c\xE1 nh\xE2n t\u1EEB b\xE0i \u0111\u0103ng" }
      ],
      restrictions: "",
      ctaMechanisms: "L\u01B0u b\xE0i vi\u1EBFt, chia s\u1EBB l\xEAn Story, nh\u1EAFn tin tr\u1EF1c ti\u1EBFp (DM) ho\u1EB7c nh\u1EA5n li\xEAn k\u1EBFt \u1EDF bio.",
      monetization: "",
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: "threads",
      ownerId,
      name: "Threads",
      icon: "MessageSquare",
      isDefault: false,
      channelTypes: ["T\xE0i kho\u1EA3n c\xE1 nh\xE2n chia s\u1EBB g\xF3c nh\xECn", "T\xE0i kho\u1EA3n chuy\xEAn gia / nh\xE0 s\xE1ng l\u1EADp"],
      formats: [
        { id: "single_post", name: "B\xE0i vi\u1EBFt ng\u1EAFn \u0111\u01A1n l\u1EBB", spec: "V\u0103n b\u1EA3n ng\u1EAFn g\u1ECDn n\xEAu 1 quan \u0111i\u1EC3m ho\u1EB7c c\xE2u h\u1ECFi th\u1EA3o lu\u1EADn" },
        { id: "thread_series", name: "Chu\u1ED7i b\xE0i vi\u1EBFt (Thread)", spec: "Nhi\u1EC1u b\xE0i n\u1ED1i ti\u1EBFp nhau ph\xE2n t\xEDch m\u1ED9t ch\u1EE7 \u0111\u1EC1 theo t\u1EEBng \xFD nh\u1ECF" },
        { id: "text_with_image", name: "V\u0103n b\u1EA3n k\xE8m \u1EA3nh ch\u1EE5p/s\u01A1 \u0111\u1ED3", spec: "V\u0103n b\u1EA3n k\xE8m 1-2 h\xECnh minh h\u1ECDa th\u1EF1c t\u1EBF" }
      ],
      distribution: "\u01AFu ti\xEAn c\xE1c cu\u1ED9c h\u1ED9i tho\u1EA1i hai chi\u1EC1u, ph\u1EA3n h\u1ED3i qua l\u1EA1i d\u01B0\u1EDBi ph\u1EA7n tr\u1EA3 l\u1EDDi (Replies) v\xE0 tr\xEDch d\u1EABn (Quotes).",
      hookGuidelines: "C\xE2u \u0111\u1EA7u ti\xEAn c\u1EA7n s\u1EAFc b\xE9n, g\u1EE3i suy ng\u1EABm ho\u1EB7c chia s\u1EBB tr\u1EA3i nghi\u1EC7m th\u1EF1c t\u1EBF ch\xE2n th\u1EADt, tr\xE1nh gi\u1ECDng v\u0103n qu\u1EA3ng c\xE1o.",
      keyMetrics: [
        { id: "views", label: "L\u01B0\u1EE3t xem b\xE0i vi\u1EBFt", hint: "T\u1ED5ng s\u1ED1 l\u1EA7n hi\u1EC3n th\u1ECB b\xE0i vi\u1EBFt" },
        { id: "replies", label: "L\u01B0\u1EE3t tr\u1EA3 l\u1EDDi (Replies)", hint: "S\u1ED1 l\u01B0\u1EE3ng b\xECnh lu\u1EADn th\u1EA3o lu\u1EADn d\u01B0\u1EDBi chu\u1ED7i b\xE0i" },
        { id: "reposts_quotes", label: "L\u01B0\u1EE3t \u0111\u0103ng l\u1EA1i & tr\xEDch d\u1EABn", hint: "S\u1ED1 l\u1EA7n ng\u01B0\u1EDDi \u0111\u1ECDc lan t\u1ECFa g\xF3c nh\xECn" }
      ],
      restrictions: "",
      ctaMechanisms: "\u0110\u1EB7t c\xE2u h\u1ECFi m\u1EDF \u1EDF b\xE0i cu\u1ED1i chu\u1ED7i \u0111\u1EC3 m\u1EDDi ng\u01B0\u1EDDi \u0111\u1ECDc b\xECnh lu\u1EADn g\xF3c nh\xECn, theo d\xF5i t\xE0i kho\u1EA3n.",
      monetization: "",
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: "telegram",
      ownerId,
      name: "Telegram",
      icon: "Send",
      isDefault: false,
      channelTypes: ["Channel ph\xE1t s\xF3ng m\u1ED9t chi\u1EC1u", "Nh\xF3m th\u1EA3o lu\u1EADn c\u1ED9ng \u0111\u1ED3ng"],
      formats: [
        { id: "digest_post", name: "B\u1EA3n tin t\u1ED5ng h\u1EE3p (Digest)", spec: "V\u0103n b\u1EA3n \u0111\u1ECBnh d\u1EA1ng r\xF5 r\xE0ng (in \u0111\u1EADm, g\u1EA1ch \u0111\u1EA7u d\xF2ng), \u0111\u1ECDc nhanh tr\xEAn \u0111i\u1EC7n tho\u1EA1i" },
        { id: "quick_update", name: "C\u1EADp nh\u1EADt nhanh k\xE8m \u1EA3nh/t\xE0i li\u1EC7u", spec: "Th\xF4ng tin ng\u1EAFn g\u1ECDn k\xE8m h\xECnh \u1EA3nh ho\u1EB7c t\u1EC7p \u0111\xEDnh k\xE8m" },
        { id: "poll_post", name: "Kh\u1EA3o s\xE1t (Poll)", spec: "C\xE2u h\u1ECFi b\xECnh ch\u1ECDn l\u1EA5y \xFD ki\u1EBFn th\xE0nh vi\xEAn" }
      ],
      distribution: "Ph\xE2n ph\u1ED1i tr\u1EF1c ti\u1EBFp qua th\xF4ng b\xE1o t\u1EDBi th\xE0nh vi\xEAn \u0111\xE3 tham gia v\xE0 l\u01B0\u1EE3t chuy\u1EC3n ti\u1EBFp (Forward) sang c\xE1c nh\xF3m/k\xEAnh kh\xE1c.",
      hookGuidelines: "D\xF2ng ti\xEAu \u0111\u1EC1 \u0111\u1EA7u ti\xEAn in \u0111\u1EADm k\xE8m t\xF3m t\u1EAFt 1 c\xE2u gi\xFAp ng\u01B0\u1EDDi \u0111\u1ECDc n\u1EAFm \xFD ch\xEDnh ngay trong th\xF4ng b\xE1o \u0111\u1EA9y.",
      keyMetrics: [
        { id: "post_views", label: "L\u01B0\u1EE3t xem b\xE0i \u0111\u0103ng", hint: "S\u1ED1 th\xE0nh vi\xEAn \u0111\xE3 \u0111\u1ECDc b\u1EA3n tin" },
        { id: "forwards", label: "L\u01B0\u1EE3t chuy\u1EC3n ti\u1EBFp (Forwards)", hint: "S\u1ED1 l\u1EA7n b\u1EA3n tin \u0111\u01B0\u1EE3c chuy\u1EC3n cho ng\u01B0\u1EDDi kh\xE1c" },
        { id: "reactions", label: "L\u01B0\u1EE3t th\u1EA3 bi\u1EC3u c\u1EA3m (Reactions)", hint: "S\u1ED1 l\u01B0\u1EE3ng t\u01B0\u01A1ng t\xE1c bi\u1EC3u c\u1EA3m tr\xEAn b\xE0i" },
        { id: "member_growth", label: "Bi\u1EBFn \u0111\u1ED9ng th\xE0nh vi\xEAn", hint: "S\u1ED1 ng\u01B0\u1EDDi tham gia m\u1EDBi tr\u1EEB s\u1ED1 ng\u01B0\u1EDDi r\u1EDDi k\xEAnh" }
      ],
      restrictions: "",
      ctaMechanisms: "Th\u1EA3 bi\u1EC3u c\u1EA3m (Reaction), chuy\u1EC3n ti\u1EBFp b\xE0i vi\u1EBFt cho \u0111\u1ED3ng nghi\u1EC7p, b\u1EA5m n\xFAt li\xEAn k\u1EBFt n\u1ED9i tuy\u1EBFn ho\u1EB7c b\xECnh lu\u1EADn trong nh\xF3m th\u1EA3o lu\u1EADn.",
      monetization: "",
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    },
    {
      id: "zalo",
      ownerId,
      name: "Zalo",
      icon: "MessageCircle",
      isDefault: false,
      channelTypes: ["Zalo Official Account (OA)", "Nh\xF3m c\u1ED9ng \u0111\u1ED3ng ch\u0103m s\xF3c kh\xE1ch h\xE0ng", "Trang nh\u1EADt k\xFD c\xE1 nh\xE2n"],
      formats: [
        { id: "oa_article", name: "B\xE0i vi\u1EBFt truy\u1EC1n th\xF4ng / h\u01B0\u1EDBng d\u1EABn", spec: "Ti\xEAu \u0111\u1EC1 ng\u1EAFn g\u1ECDn, \u1EA3nh b\xECa 16:9 r\xF5 n\xE9t, n\u1ED9i dung chia \u0111o\u1EA1n d\u1EC5 \u0111\u1ECDc" },
        { id: "short_notice", name: "Tin nh\u1EAFn / b\xE0i \u0111\u0103ng ng\u1EAFn k\xE8m \u1EA3nh", spec: "T\u1EF7 l\u1EC7 \u1EA3nh 1:1 ho\u1EB7c 4:3, th\xF4ng \u0111i\u1EC7p c\xF4 \u0111\u1ECDng h\u1EEFu \xEDch" },
        { id: "zalo_video", name: "Video ng\u1EAFn d\u1ECDc", spec: "T\u1EF7 l\u1EC7 9:16, n\u1ED9i dung g\u1EA7n g\u0169i, thi\u1EBFt th\u1EF1c" }
      ],
      distribution: "Ti\u1EBFp c\u1EADn ng\u01B0\u1EDDi quan t\xE2m (Follower) ho\u1EB7c th\xE0nh vi\xEAn nh\xF3m; \u01B0u ti\xEAn n\u1ED9i dung thi\u1EBFt th\u1EF1c, ch\u0103m s\xF3c v\xE0 gi\u1EA3i \u0111\xE1p.",
      hookGuidelines: "Ti\xEAu \u0111\u1EC1 v\xE0 c\xE2u m\u1EDF \u0111\u1EA7u r\xF5 l\u1EE3i \xEDch th\u1EF1c t\u1EBF, ng\xF4n t\u1EEB l\u1ECBch s\u1EF1, g\u1EA7n g\u0169i v\xE0 \u0111\xE1ng tin c\u1EADy.",
      keyMetrics: [
        { id: "views", label: "L\u01B0\u1EE3t xem b\xE0i vi\u1EBFt", hint: "S\u1ED1 ng\u01B0\u1EDDi m\u1EDF xem n\u1ED9i dung" },
        { id: "interactions", label: "L\u01B0\u1EE3t t\u01B0\u01A1ng t\xE1c / quan t\xE2m", hint: "L\u01B0\u1EE3t th\xEDch, chia s\u1EBB ho\u1EB7c b\u1EA5m quan t\xE2m" },
        { id: "chat_inquiries", label: "L\u01B0\u1EE3t nh\u1EAFn tin ph\u1EA3n h\u1ED3i", hint: "S\u1ED1 ng\u01B0\u1EDDi ch\u1EE7 \u0111\u1ED9ng nh\u1EAFn tin h\u1ECFi th\xEAm" }
      ],
      restrictions: "",
      ctaMechanisms: "Nh\u1EAFn tin tr\u1EF1c ti\u1EBFp qua khung chat \u0111\u1EC3 nh\u1EADn t\u01B0 v\u1EA5n/t\xE0i li\u1EC7u, b\u1EA5m n\xFAt Quan t\xE2m ho\u1EB7c chia s\u1EBB cho b\u1EA1n b\xE8.",
      monetization: "",
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: INITIAL_TIMESTAMP
    }
  ];
}

// src/server/schemas.ts
import { Type } from "@google/genai";
var sourceItemSchema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    url: { type: Type.STRING }
  },
  required: ["title", "url"]
};
function getAgentResponseSchema(agentId, mode = "standard") {
  if (mode === "ping") {
    return void 0;
  }
  if (mode === "platform_profile_draft") {
    return {
      type: Type.OBJECT,
      properties: {
        core: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING }
          },
          required: ["summary"]
        },
        platform: {
          type: Type.OBJECT,
          properties: {
            channelTypes: { type: Type.ARRAY, items: { type: Type.STRING } },
            formats: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  name: { type: Type.STRING },
                  spec: { type: Type.STRING }
                },
                required: ["id", "name", "spec"]
              }
            },
            distribution: { type: Type.STRING },
            hookGuidelines: { type: Type.STRING },
            keyMetrics: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  label: { type: Type.STRING },
                  hint: { type: Type.STRING }
                },
                required: ["id", "label", "hint"]
              }
            },
            restrictions: { type: Type.STRING },
            ctaMechanisms: { type: Type.STRING },
            monetization: { type: Type.STRING }
          },
          required: [
            "channelTypes",
            "formats",
            "distribution",
            "hookGuidelines",
            "keyMetrics",
            "restrictions",
            "ctaMechanisms",
            "monetization"
          ]
        },
        assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
        verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
        sources: { type: Type.ARRAY, items: sourceItemSchema }
      },
      required: ["core", "platform", "assumptions", "verify_next", "sources"]
    };
  }
  switch (agentId) {
    case "research":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              niche_summary: { type: Type.STRING },
              audience_pain_points: { type: Type.ARRAY, items: { type: Type.STRING } },
              content_angles: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    why_it_works: { type: Type.STRING },
                    suggested_format_id: { type: Type.STRING }
                  },
                  required: ["title", "why_it_works", "suggested_format_id"]
                }
              }
            },
            required: ["niche_summary", "audience_pain_points", "content_angles"]
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              competitors: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    url: { type: Type.STRING },
                    format: { type: Type.STRING },
                    frequency: { type: Type.STRING },
                    what_works: { type: Type.STRING },
                    gap: { type: Type.STRING }
                  },
                  required: ["name", "url", "format", "frequency", "what_works", "gap"]
                }
              },
              format_trends: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: ["competitors", "format_trends"]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next", "sources"]
      };
    case "strategy":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              audience_persona: { type: Type.STRING },
              positioning: { type: Type.STRING },
              name_options: { type: Type.ARRAY, items: { type: Type.STRING } },
              slogan: { type: Type.STRING },
              tone_guide: { type: Type.STRING },
              pillars: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    ratio: { type: Type.STRING },
                    description: { type: Type.STRING }
                  },
                  required: ["name", "ratio", "description"]
                }
              }
            },
            required: ["audience_persona", "positioning", "name_options", "slogan", "tone_guide", "pillars"]
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              profile_setup: {
                type: Type.OBJECT,
                properties: {
                  display_name: { type: Type.STRING },
                  bio: { type: Type.STRING },
                  avatar_cover_notes: { type: Type.STRING }
                },
                required: ["display_name", "bio", "avatar_cover_notes"]
              },
              format_mix: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    format_id: { type: Type.STRING },
                    ratio: { type: Type.STRING }
                  },
                  required: ["format_id", "ratio"]
                }
              },
              roadmap: {
                type: Type.OBJECT,
                properties: {
                  d30: {
                    type: Type.OBJECT,
                    properties: {
                      goal: { type: Type.STRING },
                      kpis: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            metric_id: { type: Type.STRING },
                            target: { type: Type.STRING }
                          },
                          required: ["metric_id", "target"]
                        }
                      }
                    },
                    required: ["goal", "kpis"]
                  },
                  d60: {
                    type: Type.OBJECT,
                    properties: {
                      goal: { type: Type.STRING },
                      kpis: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            metric_id: { type: Type.STRING },
                            target: { type: Type.STRING }
                          },
                          required: ["metric_id", "target"]
                        }
                      }
                    },
                    required: ["goal", "kpis"]
                  },
                  d90: {
                    type: Type.OBJECT,
                    properties: {
                      goal: { type: Type.STRING },
                      kpis: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            metric_id: { type: Type.STRING },
                            target: { type: Type.STRING }
                          },
                          required: ["metric_id", "target"]
                        }
                      }
                    },
                    required: ["goal", "kpis"]
                  }
                },
                required: ["d30", "d60", "d90"]
              }
            },
            required: ["profile_setup", "format_mix", "roadmap"]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "planner":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              ideas: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    idea: { type: Type.STRING },
                    pillar: { type: Type.STRING },
                    goal: { type: Type.STRING, enum: ["ti\u1EBFp c\u1EADn", "gi\u1EEF ch\xE2n", "chuy\u1EC3n \u0111\u1ED5i"] },
                    content_genre: {
                      type: Type.STRING,
                      enum: [
                        "short_film_drama",
                        "tips_howto",
                        "storytelling_doc",
                        "product_review",
                        "vlog_lifestyle"
                      ]
                    }
                  },
                  required: ["id", "idea", "pillar", "goal"]
                }
              }
            },
            required: ["ideas"]
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              calendar: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    day: { type: Type.NUMBER },
                    idea_id: { type: Type.STRING },
                    topic: { type: Type.STRING },
                    format_id: { type: Type.STRING },
                    content_genre: {
                      type: Type.STRING,
                      enum: [
                        "short_film_drama",
                        "tips_howto",
                        "storytelling_doc",
                        "product_review",
                        "vlog_lifestyle"
                      ]
                    }
                  },
                  required: ["day", "idea_id", "topic", "format_id"]
                }
              }
            },
            required: ["calendar"]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "script":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              key_message: { type: Type.STRING },
              content_genre: {
                type: Type.STRING,
                enum: [
                  "short_film_drama",
                  "tips_howto",
                  "storytelling_doc",
                  "product_review",
                  "vlog_lifestyle",
                  "auto_from_profile"
                ]
              },
              script_mode: {
                type: Type.STRING,
                enum: ["dialogue_screenplay", "narrator_voiceover", "hybrid"]
              },
              story_beats: { type: Type.ARRAY, items: { type: Type.STRING } },
              evidence: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: ["key_message", "content_genre", "script_mode", "story_beats", "evidence"]
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              hooks: { type: Type.ARRAY, items: { type: Type.STRING } },
              script: {
                type: Type.OBJECT,
                properties: {
                  hook: { type: Type.STRING },
                  problem: { type: Type.STRING },
                  main: { type: Type.STRING },
                  climax: { type: Type.STRING },
                  cta: { type: Type.STRING }
                },
                required: ["hook", "problem", "main", "climax", "cta"]
              },
              dialogue_lines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene_no: { type: Type.NUMBER },
                    speaker_code: { type: Type.STRING },
                    speaker_name: { type: Type.STRING },
                    emotion_tone: { type: Type.STRING },
                    stage_direction: { type: Type.STRING },
                    line_vi: { type: Type.STRING }
                  },
                  required: ["scene_no", "speaker_code", "speaker_name", "line_vi"]
                }
              },
              on_screen_captions: { type: Type.ARRAY, items: { type: Type.STRING } },
              voiceover_clean: { type: Type.STRING },
              format_id: { type: Type.STRING }
            },
            required: ["hooks", "script", "voiceover_clean", "on_screen_captions", "format_id"]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "packaging":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING }
            }
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              caption_options: { type: Type.ARRAY, items: { type: Type.STRING } },
              cover_text: { type: Type.STRING },
              hashtags_or_keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              pinned_or_first_comment: { type: Type.STRING },
              discussion_question: { type: Type.STRING },
              rationale: { type: Type.STRING }
            },
            required: [
              "caption_options",
              "cover_text",
              "hashtags_or_keywords",
              "pinned_or_first_comment",
              "discussion_question",
              "rationale"
            ]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "production":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING }
            }
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              shot_list: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene: { type: Type.STRING },
                    visual: { type: Type.STRING },
                    audio_or_dialogue: { type: Type.STRING }
                  },
                  required: ["scene", "visual", "audio_or_dialogue"]
                }
              },
              on_screen_text: { type: Type.ARRAY, items: { type: Type.STRING } },
              aspect_ratio_and_length: { type: Type.STRING },
              music_notes: { type: Type.STRING },
              tools: { type: Type.ARRAY, items: { type: Type.STRING } },
              checklist: { type: Type.ARRAY, items: { type: Type.STRING } },
              batch_plan: { type: Type.STRING }
            },
            required: [
              "shot_list",
              "on_screen_text",
              "aspect_ratio_and_length",
              "music_notes",
              "tools",
              "checklist",
              "batch_plan"
            ]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "qa":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING }
            }
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              scores: {
                type: Type.OBJECT,
                properties: {
                  positioning: { type: Type.NUMBER },
                  appeal: { type: Type.NUMBER },
                  honesty: { type: Type.NUMBER },
                  originality: { type: Type.NUMBER },
                  policy: { type: Type.NUMBER }
                },
                required: ["positioning", "appeal", "honesty", "originality", "policy"]
              },
              total: { type: Type.NUMBER },
              pass: { type: Type.BOOLEAN },
              issues: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    severity: { type: Type.STRING, enum: ["high", "medium", "low"] },
                    text: { type: Type.STRING }
                  },
                  required: ["severity", "text"]
                }
              },
              required_fixes: { type: Type.ARRAY, items: { type: Type.STRING } },
              agent_to_redo: {
                type: Type.STRING,
                enum: [
                  "",
                  "script",
                  "packaging",
                  "production",
                  "image_gen",
                  "video_gen",
                  "video_edit",
                  "strategy"
                ]
              }
            },
            required: ["scores", "total", "pass", "issues", "required_fixes", "agent_to_redo"]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "analytics":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              winning_patterns: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    pattern: { type: Type.STRING },
                    evidence: { type: Type.STRING }
                  },
                  required: ["pattern", "evidence"]
                }
              }
            },
            required: ["winning_patterns"]
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              diagnosis: { type: Type.STRING },
              bottleneck: { type: Type.STRING },
              metric_findings: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    metric_id: { type: Type.STRING },
                    note: { type: Type.STRING }
                  },
                  required: ["metric_id", "note"]
                }
              },
              top3_changes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    change: { type: Type.STRING },
                    hypothesis: { type: Type.STRING },
                    how_to_test: { type: Type.STRING }
                  },
                  required: ["change", "hypothesis", "how_to_test"]
                }
              },
              scale_readiness: {
                type: Type.OBJECT,
                properties: {
                  ready: { type: Type.BOOLEAN },
                  reasons: { type: Type.ARRAY, items: { type: Type.STRING } },
                  missing: { type: Type.ARRAY, items: { type: Type.STRING } }
                },
                required: ["ready", "reasons", "missing"]
              }
            },
            required: ["diagnosis", "bottleneck", "metric_findings", "top3_changes", "scale_readiness"]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "adapter":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              kept_core: {
                type: Type.OBJECT,
                properties: {
                  key_message: { type: Type.STRING },
                  evidence: { type: Type.ARRAY, items: { type: Type.STRING } }
                },
                required: ["key_message", "evidence"]
              }
            },
            required: ["kept_core"]
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              adapted_content: {
                type: Type.OBJECT,
                properties: {
                  hooks: { type: Type.ARRAY, items: { type: Type.STRING } },
                  script: {
                    type: Type.OBJECT,
                    properties: {
                      hook: { type: Type.STRING },
                      problem: { type: Type.STRING },
                      main: { type: Type.STRING },
                      climax: { type: Type.STRING },
                      cta: { type: Type.STRING }
                    },
                    required: ["hook", "problem", "main", "climax", "cta"]
                  },
                  on_screen_captions: { type: Type.ARRAY, items: { type: Type.STRING } },
                  caption_options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  hashtags_or_keywords: { type: Type.ARRAY, items: { type: Type.STRING } }
                }
              },
              handoff_package: {
                type: Type.OBJECT,
                properties: {
                  persona: { type: Type.STRING },
                  positioning: { type: Type.STRING },
                  pillars: { type: Type.ARRAY, items: { type: Type.STRING } },
                  hook_library: { type: Type.ARRAY, items: { type: Type.STRING } },
                  adjustments_needed: { type: Type.ARRAY, items: { type: Type.STRING } }
                }
              },
              plan30: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    day: { type: Type.NUMBER },
                    idea: { type: Type.STRING },
                    format_id: { type: Type.STRING },
                    source_win_id: { type: Type.STRING }
                  },
                  required: ["day", "idea", "format_id"]
                }
              },
              audience_bridge: { type: Type.STRING },
              changes_table: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    kept: { type: Type.STRING },
                    changed: { type: Type.STRING },
                    reason: { type: Type.STRING }
                  },
                  required: ["kept", "changed", "reason"]
                }
              },
              hypothesis: { type: Type.STRING },
              missing_profile_info: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: ["changes_table", "hypothesis", "missing_profile_info"]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next", "sources"]
      };
    case "image_gen":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              visual_style_guide: { type: Type.STRING },
              character_consistency_notes: { type: Type.STRING },
              cast_sheet: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    code: { type: Type.STRING },
                    name: { type: Type.STRING },
                    role_vi: { type: Type.STRING },
                    visual_dna_vi: { type: Type.STRING },
                    visual_dna_en: { type: Type.STRING },
                    default_outfit_en: { type: Type.STRING },
                    signature_props_en: { type: Type.STRING }
                  },
                  required: ["code", "name", "role_vi", "visual_dna_vi", "visual_dna_en", "default_outfit_en"]
                }
              },
              scene_bible: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name_vi: { type: Type.STRING },
                    setting_dna_en: { type: Type.STRING },
                    lighting_time_en: { type: Type.STRING },
                    key_props_en: { type: Type.STRING },
                    color_palette_en: { type: Type.STRING }
                  },
                  required: ["id", "name_vi", "setting_dna_en", "lighting_time_en"]
                }
              }
            },
            required: ["visual_style_guide", "character_consistency_notes", "cast_sheet", "scene_bible"]
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              aspect_ratio: { type: Type.STRING, enum: ["9:16", "16:9", "1:1", "4:5"] },
              cover_image: {
                type: Type.OBJECT,
                properties: {
                  base_prompt_en: { type: Type.STRING },
                  overlay_text_vi: { type: Type.STRING },
                  text_position: { type: Type.STRING, enum: ["top_safe", "center", "bottom_safe"] },
                  composition_notes: { type: Type.STRING },
                  characters_present: { type: Type.ARRAY, items: { type: Type.STRING } },
                  location_id: { type: Type.STRING }
                },
                required: [
                  "base_prompt_en",
                  "overlay_text_vi",
                  "text_position",
                  "composition_notes"
                ]
              },
              scene_images: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene: { type: Type.NUMBER },
                    shot_code: { type: Type.STRING },
                    is_scene_anchor: { type: Type.BOOLEAN },
                    camera_angle: {
                      type: Type.STRING,
                      enum: [
                        "establishing_wide",
                        "medium_two_shot",
                        "over_the_shoulder",
                        "closeup_reaction",
                        "reverse_shot",
                        "low_angle",
                        "high_angle",
                        "insert_detail"
                      ]
                    },
                    location_id: { type: Type.STRING },
                    characters_present: { type: Type.ARRAY, items: { type: Type.STRING } },
                    spatial_blocking: { type: Type.STRING },
                    base_prompt_en: { type: Type.STRING },
                    overlay_text_vi: { type: Type.STRING },
                    text_position: { type: Type.STRING, enum: ["top_safe", "center", "bottom_safe"] },
                    visual_goal: { type: Type.STRING }
                  },
                  required: [
                    "scene",
                    "shot_code",
                    "is_scene_anchor",
                    "camera_angle",
                    "location_id",
                    "characters_present",
                    "base_prompt_en",
                    "overlay_text_vi",
                    "text_position",
                    "visual_goal"
                  ]
                }
              }
            },
            required: ["aspect_ratio", "cover_image", "scene_images"]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "video_gen":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              pacing_plan: { type: Type.STRING },
              audio_direction: { type: Type.STRING }
            },
            required: ["pacing_plan", "audio_direction"]
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              voiceover: {
                type: Type.OBJECT,
                properties: {
                  voice_preset: {
                    type: Type.STRING,
                    enum: ["Puck", "Charon", "Kore", "Fenrir", "Aoede"]
                  },
                  speaking_style_prompt: { type: Type.STRING },
                  clean_text_vi: { type: Type.STRING },
                  estimated_duration_sec: { type: Type.NUMBER }
                },
                required: [
                  "voice_preset",
                  "speaking_style_prompt",
                  "clean_text_vi",
                  "estimated_duration_sec"
                ]
              },
              background_music: {
                type: Type.OBJECT,
                properties: {
                  lyria_prompt_en: { type: Type.STRING },
                  bpm: { type: Type.NUMBER },
                  mood: { type: Type.STRING },
                  ducking_gain: { type: Type.NUMBER }
                },
                required: ["lyria_prompt_en", "bpm", "mood", "ducking_gain"]
              },
              scene_clips: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene: { type: Type.NUMBER },
                    shot_code: { type: Type.STRING },
                    location_id: { type: Type.STRING },
                    characters_present: { type: Type.ARRAY, items: { type: Type.STRING } },
                    duration_sec: { type: Type.NUMBER },
                    camera_movement: { type: Type.STRING },
                    motion_prompt_en: { type: Type.STRING },
                    speech_mode: {
                      type: Type.STRING,
                      enum: ["on_camera_lipsync", "off_camera_voiceover", "silent"]
                    },
                    speaker_code: { type: Type.STRING },
                    delivery_tone_en: { type: Type.STRING },
                    spoken_line_vi: { type: Type.STRING },
                    on_screen_caption_vi: { type: Type.STRING }
                  },
                  required: [
                    "scene",
                    "shot_code",
                    "characters_present",
                    "duration_sec",
                    "camera_movement",
                    "motion_prompt_en",
                    "speech_mode",
                    "speaker_code",
                    "delivery_tone_en",
                    "spoken_line_vi",
                    "on_screen_caption_vi"
                  ]
                }
              },
              assembly_notes: { type: Type.STRING }
            },
            required: ["voiceover", "background_music", "scene_clips", "assembly_notes"]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "video_edit":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              edit_strategy: { type: Type.STRING },
              audio_mastering_plan: { type: Type.STRING }
            },
            required: ["edit_strategy", "audio_mastering_plan"]
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              master_specs: {
                type: Type.OBJECT,
                properties: {
                  aspect_ratio: { type: Type.STRING },
                  target_fps: { type: Type.NUMBER },
                  resolution_preset: { type: Type.STRING },
                  estimated_final_duration_sec: { type: Type.NUMBER },
                  silence_trim_ms: { type: Type.NUMBER }
                },
                required: [
                  "aspect_ratio",
                  "target_fps",
                  "resolution_preset",
                  "estimated_final_duration_sec",
                  "silence_trim_ms"
                ]
              },
              timeline_cuts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene: { type: Type.NUMBER },
                    shot_code: { type: Type.STRING },
                    start_sec: { type: Type.NUMBER },
                    end_sec: { type: Type.NUMBER },
                    duration_sec: { type: Type.NUMBER },
                    visual_source_preference: {
                      type: Type.STRING,
                      enum: ["video_first", "image_ken_burns"]
                    },
                    camera_effect: {
                      type: Type.STRING,
                      enum: ["none", "zoom_in", "zoom_out", "pan_left", "pan_right"]
                    },
                    zoom_intensity: { type: Type.NUMBER },
                    transition_in: {
                      type: Type.STRING,
                      enum: ["cut", "crossfade", "dip_to_black", "whip_pan"]
                    },
                    transition_duration_sec: { type: Type.NUMBER },
                    overlay_caption_vi: { type: Type.STRING },
                    caption_position: {
                      type: Type.STRING,
                      enum: ["top_safe", "center", "bottom_safe"]
                    },
                    sfx_cue: {
                      type: Type.STRING,
                      enum: ["whoosh_soft", "riser", "pop", "none"]
                    }
                  },
                  required: [
                    "scene",
                    "shot_code",
                    "start_sec",
                    "end_sec",
                    "duration_sec",
                    "visual_source_preference",
                    "camera_effect",
                    "zoom_intensity",
                    "transition_in",
                    "transition_duration_sec",
                    "overlay_caption_vi",
                    "caption_position",
                    "sfx_cue"
                  ]
                }
              },
              caption_styling: {
                type: Type.OBJECT,
                properties: {
                  font_family: { type: Type.STRING },
                  font_weight: { type: Type.STRING },
                  text_color: { type: Type.STRING },
                  stroke_color: { type: Type.STRING },
                  background_scrim_opacity: { type: Type.NUMBER },
                  highlight_keywords_vi: { type: Type.ARRAY, items: { type: Type.STRING } }
                },
                required: [
                  "font_family",
                  "font_weight",
                  "text_color",
                  "stroke_color",
                  "background_scrim_opacity",
                  "highlight_keywords_vi"
                ]
              },
              nle_export_notes: { type: Type.STRING }
            },
            required: ["master_specs", "timeline_cuts", "caption_styling", "nle_export_notes"]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "post_publisher":
      return {
        type: Type.OBJECT,
        properties: {
          core: {
            type: Type.OBJECT,
            properties: {
              publish_summary: { type: Type.STRING },
              cross_post_notes: { type: Type.STRING }
            },
            required: ["publish_summary", "cross_post_notes"]
          },
          platform: {
            type: Type.OBJECT,
            properties: {
              final_title_or_hook: { type: Type.STRING },
              final_caption: { type: Type.STRING },
              hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
              first_comment: { type: Type.STRING },
              best_posting_window: { type: Type.STRING },
              pre_publish_checks: { type: Type.ARRAY, items: { type: Type.STRING } }
            },
            required: [
              "final_title_or_hook",
              "final_caption",
              "hashtags",
              "first_comment",
              "best_posting_window",
              "pre_publish_checks"
            ]
          },
          assumptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          verify_next: { type: Type.ARRAY, items: { type: Type.STRING } },
          sources: { type: Type.ARRAY, items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    default:
      return void 0;
  }
}

export {
  getPresetPlatformProfiles,
  getAgentResponseSchema
};
