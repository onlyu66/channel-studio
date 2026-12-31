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

// src/config/agentOutputSchemas.ts
var sourceItemSchema = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING", sampleValue: "Ngu\u1ED3n tham kh\u1EA3o ch\xEDnh th\u1EE9c" },
    url: { type: "STRING", sampleValue: "https://example.com" }
  },
  required: ["title", "url"]
};
function getAgentOutputSchemaDescriptor(agentId, mode = "standard") {
  if (mode === "ping") {
    return void 0;
  }
  if (mode === "platform_profile_draft") {
    return {
      type: "OBJECT",
      properties: {
        core: {
          type: "OBJECT",
          properties: {
            summary: { type: "STRING", sampleValue: "T\xF3m t\u1EAFt \u0111\u1EB7c tr\u01B0ng c\u1ED1t l\xF5i c\u1EE7a n\u1EC1n t\u1EA3ng" }
          },
          required: ["summary"]
        },
        platform: {
          type: "OBJECT",
          properties: {
            channelTypes: {
              type: "ARRAY",
              items: { type: "STRING", sampleValue: "K\xEAnh chuy\xEAn gia / gi\xE1o d\u1EE5c" }
            },
            formats: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  id: { type: "STRING", sampleValue: "short_vertical" },
                  name: { type: "STRING", sampleValue: "Video ng\u1EAFn d\u1ECDc 9:16" },
                  spec: { type: "STRING", sampleValue: "9:16, 30\u201360 gi\xE2y, ph\u1EE5 \u0111\u1EC1 r\xF5 tr\xEAn di \u0111\u1ED9ng" }
                },
                required: ["id", "name", "spec"]
              }
            },
            distribution: { type: "STRING", sampleValue: "\u01AFu ti\xEAn gi\u1EEF ch\xE2n 3 gi\xE2y \u0111\u1EA7u v\xE0 t\u1EF7 l\u1EC7 xem h\u1EBFt" },
            hookGuidelines: { type: "STRING", sampleValue: "\u0110\u01B0a xung \u0111\u1ED9t ho\u1EB7c l\u1EE3i \xEDch ch\xEDnh trong 2 gi\xE2y \u0111\u1EA7u" },
            keyMetrics: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  id: { type: "STRING", sampleValue: "avg_watch_pct" },
                  label: { type: "STRING", sampleValue: "T\u1EF7 l\u1EC7 xem trung b\xECnh (%)" },
                  hint: { type: "STRING", sampleValue: "\u0110o \u0111\u1ED9 cu\u1ED1n c\u1EE7a nh\u1ECBp k\u1EC3 chuy\u1EC7n" }
                },
                required: ["id", "label", "hint"]
              }
            },
            restrictions: { type: "STRING", sampleValue: "Kh\xF4ng watermark n\u1EC1n t\u1EA3ng kh\xE1c, kh\xF4ng c\xE2u t\u01B0\u01A1ng t\xE1c th\xF4" },
            ctaMechanisms: { type: "STRING", sampleValue: "\u0110\u1EB7t c\xE2u h\u1ECFi th\u1EA3o lu\u1EADn t\u1EF1 nhi\xEAn \u1EDF b\xECnh lu\u1EADn ghim" },
            monetization: { type: "STRING", sampleValue: "Affiliate, booking nh\xE3n h\xE0ng, s\u1EA3n ph\u1EA9m s\u1ED1" }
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
        assumptions: { type: "ARRAY", items: { type: "STRING" } },
        verify_next: { type: "ARRAY", items: { type: "STRING" } },
        sources: { type: "ARRAY", items: sourceItemSchema }
      },
      required: ["core", "platform", "assumptions", "verify_next", "sources"]
    };
  }
  switch (agentId) {
    case "research":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              niche_summary: {
                type: "STRING",
                sampleValue: "T\u1ED5ng quan b\u1EE9c tranh ng\xE1ch v\xE0 nhu c\u1EA7u n\u1ED9i dung n\u1ED5i b\u1EADt c\u1EE7a kh\xE1n gi\u1EA3 m\u1EE5c ti\xEAu."
              },
              audience_pain_points: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "Kh\xE1n gi\u1EA3 g\u1EB7p kh\xF3 kh\u0103n c\u1EE5 th\u1EC3 c\u1EA7n gi\u1EA3i ph\xE1p th\u1EF1c t\u1EBF" }
              },
              content_angles: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    title: { type: "STRING", sampleValue: "G\xF3c ti\u1EBFp c\u1EADn #1 \u0111\xE1nh tr\xFAng n\u1ED7i \u0111au ph\u1ED5 bi\u1EBFn" },
                    why_it_works: { type: "STRING", sampleValue: "Ch\u1EA1m \u0111\xFAng tr\u1EA3i nghi\u1EC7m th\u1EF1c t\u1EBF v\xE0 d\u1EC5 t\u1EA1o \u0111\u1ED3ng c\u1EA3m" },
                    suggested_format_id: { type: "STRING", sampleValue: "short_vertical" }
                  },
                  required: ["title", "why_it_works", "suggested_format_id"]
                }
              }
            },
            required: ["niche_summary", "audience_pain_points", "content_angles"]
          },
          platform: {
            type: "OBJECT",
            properties: {
              competitors: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    name: { type: "STRING", sampleValue: "K\xEAnh tham chi\u1EBFu A" },
                    url: { type: "STRING", sampleValue: "https://example.com/channel-a" },
                    format: { type: "STRING", sampleValue: "Video ng\u1EAFn 45\u201360s" },
                    frequency: { type: "STRING", sampleValue: "4 video/tu\u1EA7n" },
                    what_works: { type: "STRING", sampleValue: "M\u1EDF \u0111\u1EA7u nhanh, t\xECnh hu\u1ED1ng \u0111\u1EDDi th\u01B0\u1EDDng g\u1EA7n g\u0169i" },
                    gap: { type: "STRING", sampleValue: "Thi\u1EBFu chi\u1EC1u s\xE2u gi\u1EA3i th\xEDch v\xE0 t\xEDnh h\u1EC7 th\u1ED1ng theo series" }
                  },
                  required: ["name", "url", "format", "frequency", "what_works", "gap"]
                }
              },
              format_trends: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "K\u1EC3 chuy\u1EC7n t\xECnh hu\u1ED1ng th\u1EF1c t\u1EBF 45\u201360 gi\xE2y k\xE8m ph\u1EE5 \u0111\u1EC1 n\u1ED5i b\u1EADt" }
              }
            },
            required: ["competitors", "format_trends"]
          },
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next", "sources"]
      };
    case "strategy":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              audience_persona: { type: "STRING", sampleValue: "Nh\xE2n vi\xEAn v\u0103n ph\xF2ng 24\u201335 tu\u1ED5i c\u1EA7n gi\u1EA3i ph\xE1p ng\u1EAFn g\u1ECDn, \xE1p d\u1EE5ng ngay" },
              positioning: { type: "STRING", sampleValue: "K\xEAnh chia s\u1EBB g\xF3c nh\xECn th\u1EF1c chi\u1EBFn, d\u1EC5 hi\u1EC3u, kh\xF4ng l\xFD thuy\u1EBFt su\xF4ng" },
              name_options: { type: "ARRAY", items: { type: "STRING", sampleValue: "T\xEAn k\xEAnh \u0111\u1EC1 xu\u1EA5t 1" } },
              slogan: { type: "STRING", sampleValue: "Ng\u1EAFn g\u1ECDn \u2014 Th\u1EF1c t\u1EBF \u2014 \xC1p d\u1EE5ng ngay" },
              tone_guide: { type: "STRING", sampleValue: "G\u1EA7n g\u0169i, th\u1EB3ng th\u1EAFn, nh\u1ECBp g\u1ECDn, t\xF4n tr\u1ECDng ng\u01B0\u1EDDi xem" },
              pillars: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    name: { type: "STRING", sampleValue: "Tr\u1EE5 c\u1ED9t 1: T\xECnh hu\u1ED1ng & Gi\u1EA3i ph\xE1p nhanh" },
                    ratio: { type: "STRING", sampleValue: "50%" },
                    description: { type: "STRING", sampleValue: "Gi\u1EA3i quy\u1EBFt c\xE1c t\xECnh hu\u1ED1ng ph\u1ED5 bi\u1EBFn h\xE0ng ng\xE0y c\u1EE7a kh\xE1n gi\u1EA3" }
                  },
                  required: ["name", "ratio", "description"]
                }
              }
            },
            required: ["audience_persona", "positioning", "name_options", "slogan", "tone_guide", "pillars"]
          },
          platform: {
            type: "OBJECT",
            properties: {
              profile_setup: {
                type: "OBJECT",
                properties: {
                  display_name: { type: "STRING", sampleValue: "T\xEAn hi\u1EC3n th\u1ECB k\xEAnh" },
                  bio: { type: "STRING", sampleValue: "M\xF4 t\u1EA3 ng\u1EAFn g\u1ECDn gi\xE1 tr\u1ECB k\xEAnh mang l\u1EA1i trong 2 d\xF2ng." },
                  avatar_cover_notes: { type: "STRING", sampleValue: "\u1EA2nh r\xF5 m\u1EB7t/bi\u1EC3u t\u01B0\u1EE3ng t\u01B0\u01A1ng ph\u1EA3n cao, \u0111\u1ED3ng b\u1ED9 m\xE0u ch\u1EE7 \u0111\u1EA1o." }
                },
                required: ["display_name", "bio", "avatar_cover_notes"]
              },
              format_mix: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    format_id: { type: "STRING", sampleValue: "short_vertical" },
                    ratio: { type: "STRING", sampleValue: "70%" }
                  },
                  required: ["format_id", "ratio"]
                }
              },
              roadmap: {
                type: "OBJECT",
                properties: {
                  d30: {
                    type: "OBJECT",
                    properties: {
                      goal: { type: "STRING", sampleValue: "Ki\u1EC3m ch\u1EE9ng 3 tr\u1EE5 c\u1ED9t v\xE0 t\xECm \u0111\u1ECBnh d\u1EA1ng th\u1EAFng \u0111\u1EA7u ti\xEAn" },
                      kpis: {
                        type: "ARRAY",
                        items: {
                          type: "OBJECT",
                          properties: {
                            metric_id: { type: "STRING", sampleValue: "avg_watch_pct" },
                            target: { type: "STRING", sampleValue: ">= 45%" }
                          },
                          required: ["metric_id", "target"]
                        }
                      }
                    },
                    required: ["goal", "kpis"]
                  },
                  d60: {
                    type: "OBJECT",
                    properties: {
                      goal: { type: "STRING", sampleValue: "Nh\xE2n b\u1EA3n c\xE1c ch\u1EE7 \u0111\u1EC1 gi\u1EEF ch\xE2n t\u1ED1t th\xE0nh series c\u1ED1 \u0111\u1ECBnh" },
                      kpis: {
                        type: "ARRAY",
                        items: {
                          type: "OBJECT",
                          properties: {
                            metric_id: { type: "STRING", sampleValue: "save_rate" },
                            target: { type: "STRING", sampleValue: ">= 3%" }
                          },
                          required: ["metric_id", "target"]
                        }
                      }
                    },
                    required: ["goal", "kpis"]
                  },
                  d90: {
                    type: "OBJECT",
                    properties: {
                      goal: { type: "STRING", sampleValue: "Chu\u1EA9n h\xF3a quy tr\xECnh s\u1EA3n xu\u1EA5t v\xE0 m\u1EDF r\u1ED9ng chuy\u1EC3n \u0111\u1ED5i" },
                      kpis: {
                        type: "ARRAY",
                        items: {
                          type: "OBJECT",
                          properties: {
                            metric_id: { type: "STRING", sampleValue: "followers_growth" },
                            target: { type: "STRING", sampleValue: "+20%/th\xE1ng" }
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
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "planner":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              ideas: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    id: { type: "STRING", sampleValue: "IDEA_01" },
                    idea: { type: "STRING", sampleValue: "T\xECnh hu\u1ED1ng m\u1EDF \u0111\u1EA7u chu\u1ED7i n\u1ED9i dung ng\xE0y 1" },
                    pillar: { type: "STRING", sampleValue: "Tr\u1EE5 c\u1ED9t 1" },
                    goal: {
                      type: "STRING",
                      enum: ["ti\u1EBFp c\u1EADn", "gi\u1EEF ch\xE2n", "chuy\u1EC3n \u0111\u1ED5i"],
                      sampleValue: "ti\u1EBFp c\u1EADn"
                    },
                    content_genre: {
                      type: "STRING",
                      enum: [
                        "short_film_drama",
                        "tips_howto",
                        "storytelling_doc",
                        "product_review",
                        "vlog_lifestyle"
                      ],
                      sampleValue: "short_film_drama"
                    }
                  },
                  required: ["id", "idea", "pillar", "goal"]
                }
              }
            },
            required: ["ideas"]
          },
          platform: {
            type: "OBJECT",
            properties: {
              calendar: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    day: { type: "NUMBER", sampleValue: 1 },
                    idea_id: { type: "STRING", sampleValue: "IDEA_01" },
                    topic: { type: "STRING", sampleValue: "Ch\u1EE7 \u0111\u1EC1 tri\u1EC3n khai ng\xE0y 1" },
                    format_id: { type: "STRING", sampleValue: "short_vertical" },
                    content_genre: {
                      type: "STRING",
                      enum: [
                        "short_film_drama",
                        "tips_howto",
                        "storytelling_doc",
                        "product_review",
                        "vlog_lifestyle"
                      ],
                      sampleValue: "short_film_drama"
                    }
                  },
                  required: ["day", "idea_id", "topic", "format_id"]
                }
              }
            },
            required: ["calendar"]
          },
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "script":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              key_message: { type: "STRING", sampleValue: "Th\xF4ng \u0111i\u1EC7p c\u1ED1t l\xF5i duy nh\u1EA5t c\u1EE7a t\u1EADp n\u1ED9i dung." },
              content_genre: {
                type: "STRING",
                enum: [
                  "short_film_drama",
                  "tips_howto",
                  "storytelling_doc",
                  "product_review",
                  "vlog_lifestyle",
                  "auto_from_profile"
                ],
                sampleValue: "short_film_drama"
              },
              script_mode: {
                type: "STRING",
                enum: ["dialogue_screenplay", "narrator_voiceover", "hybrid"],
                sampleValue: "dialogue_screenplay"
              },
              story_beats: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "Nh\u1ECBp 1: M\u1EDF t\xECnh hu\u1ED1ng xung \u0111\u1ED9t ngay gi\xE2y \u0111\u1EA7u" }
              },
              evidence: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "Chi ti\u1EBFt \u0111\u1EDDi th\u1EF1c ho\u1EB7c d\u1EABn ch\u1EE9ng tr\u1EF1c quan" }
              }
            },
            required: ["key_message", "content_genre", "script_mode", "story_beats", "evidence"]
          },
          platform: {
            type: "OBJECT",
            properties: {
              hooks: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "C\xE2u m\u1EDF \u0111\u1EA7u h\xFAt s\u1EF1 ch\xFA \xFD trong 3 gi\xE2y \u0111\u1EA7u" }
              },
              script: {
                type: "OBJECT",
                properties: {
                  hook: { type: "STRING", sampleValue: "M\u1EDF \u0111\u1EA7u tr\u1EF1c di\u1EC7n v\xE0o t\xECnh hu\u1ED1ng g\xE2y t\xF2 m\xF2." },
                  problem: { type: "STRING", sampleValue: "\u0110\u1EA9y cao m\xE2u thu\u1EABn ho\u1EB7c v\u1EA5n \u0111\u1EC1 th\u1EF1c t\u1EBF." },
                  main: { type: "STRING", sampleValue: "Tri\u1EC3n khai di\u1EC5n bi\u1EBFn ch\xEDnh r\xF5 r\xE0ng, ng\u1EAFn g\u1ECDn." },
                  climax: { type: "STRING", sampleValue: "\u0110i\u1EC3m b\xF9ng n\u1ED5 c\u1EA3m x\xFAc ho\u1EB7c c\xFA ngo\u1EB7t b\u1EA5t ng\u1EDD." },
                  cta: { type: "STRING", sampleValue: "L\u1EDDi k\u1EBFt t\u1EF1 nhi\xEAn kh\u01A1i g\u1EE3i ng\u01B0\u1EDDi xem b\xECnh lu\u1EADn." }
                },
                required: ["hook", "problem", "main", "climax", "cta"]
              },
              dialogue_lines: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    scene_no: { type: "NUMBER", sampleValue: 1 },
                    speaker_code: { type: "STRING", sampleValue: "CHAR_01" },
                    speaker_name: { type: "STRING", sampleValue: "Nh\xE2n v\u1EADt ch\xEDnh" },
                    emotion_tone: { type: "STRING", sampleValue: "B\xECnh t\u0129nh, h\u01A1i b\u1EA5t ng\u1EDD" },
                    stage_direction: { type: "STRING", sampleValue: "Ng\u1EA9ng \u0111\u1EA7u nh\xECn th\u1EB3ng \u0111\u1ED1i ph\u01B0\u01A1ng" },
                    line_vi: { type: "STRING", sampleValue: "L\u1EDDi tho\u1EA1i ti\u1EBFng Vi\u1EC7t t\u1EF1 nhi\xEAn c\u1EE7a nh\xE2n v\u1EADt \u1EDF c\u1EA3nh 1." }
                  },
                  required: ["scene_no", "speaker_code", "speaker_name", "line_vi"]
                }
              },
              on_screen_captions: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "Ph\u1EE5 \u0111\u1EC1 ng\u1EAFn hi\u1EC3n th\u1ECB tr\xEAn m\xE0n h\xECnh" }
              },
              voiceover_clean: {
                type: "STRING",
                sampleValue: "L\u1EDDi tho\u1EA1i ti\u1EBFng Vi\u1EC7t t\u1EF1 nhi\xEAn c\u1EE7a nh\xE2n v\u1EADt \u1EDF c\u1EA3nh 1."
              },
              format_id: { type: "STRING", sampleValue: "short_vertical" }
            },
            required: ["hooks", "script", "voiceover_clean", "on_screen_captions", "format_id"]
          },
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "packaging":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              summary: { type: "STRING", sampleValue: "T\xF3m t\u1EAFt \u0111\u1ECBnh h\u01B0\u1EDBng \u0111\xF3ng g\xF3i ti\xEAu \u0111\u1EC1 v\xE0 m\xF4 t\u1EA3." }
            }
          },
          platform: {
            type: "OBJECT",
            properties: {
              caption_options: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "Ph\u01B0\u01A1ng \xE1n caption 1 ng\u1EAFn g\u1ECDn, \u0111\xFAng gi\u1ECDng k\xEAnh." }
              },
              cover_text: { type: "STRING", sampleValue: "3\u20136 ch\u1EEF n\u1ED5i b\u1EADt tr\xEAn \u1EA3nh b\xECa" },
              hashtags_or_keywords: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "#chudekenh" }
              },
              pinned_or_first_comment: {
                type: "STRING",
                sampleValue: "B\xECnh lu\u1EADn ghim m\u1EDF \u0111\u1EA7u cu\u1ED9c tr\xF2 chuy\u1EC7n c\xF9ng kh\xE1n gi\u1EA3."
              },
              discussion_question: {
                type: "STRING",
                sampleValue: "N\u1EBFu l\xE0 b\u1EA1n trong t\xECnh hu\u1ED1ng n\xE0y, b\u1EA1n s\u1EBD ch\u1ECDn c\xE1ch n\xE0o?"
              },
              rationale: {
                type: "STRING",
                sampleValue: "L\xFD do ch\u1ECDn ch\u1EEF b\xECa v\xE0 m\xF4 t\u1EA3 gi\xFAp t\u0103ng t\u1EF7 l\u1EC7 b\u1EA5m xem v\xE0 b\xECnh lu\u1EADn."
              }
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
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "production":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              summary: { type: "STRING", sampleValue: "T\xF3m t\u1EAFt ph\u01B0\u01A1ng \xE1n quay d\u1EF1ng v\xE0 nh\u1ECBp c\u1EA3nh." }
            }
          },
          platform: {
            type: "OBJECT",
            properties: {
              shot_list: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    scene: { type: "STRING", sampleValue: "C\u1EA3nh 1 (0:00\u20130:05)" },
                    visual: { type: "STRING", sampleValue: "Trung c\u1EA3nh nh\xE2n v\u1EADt trong ph\xF2ng kh\xE1ch \xE1nh s\xE1ng \u1EA5m" },
                    audio_or_dialogue: { type: "STRING", sampleValue: "CHAR_01: L\u1EDDi tho\u1EA1i m\u1EDF \u0111\u1EA7u c\u1EA3nh 1" }
                  },
                  required: ["scene", "visual", "audio_or_dialogue"]
                }
              },
              on_screen_text: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "C\u1EA3nh 1: Ch\u1EEF ti\xEAu \u0111\u1EC1 \u0111\u1EB7t v\xF9ng an to\xE0n ph\xEDa tr\xEAn" }
              },
              aspect_ratio_and_length: { type: "STRING", sampleValue: "9:16 \xB7 45 gi\xE2y" },
              music_notes: { type: "STRING", sampleValue: "Nh\u1EA1c n\u1EC1n nh\u1EB9, gi\u1EEF m\u1EE9c n\u1EC1n th\u1EA5p \u0111\u1EC3 r\xF5 gi\u1ECDng tho\u1EA1i" },
              tools: { type: "ARRAY", items: { type: "STRING", sampleValue: "CapCut Desktop" } },
              checklist: { type: "ARRAY", items: { type: "STRING", sampleValue: "Ki\u1EC3m tra ph\u1EE5 \u0111\u1EC1 kh\xF4ng b\u1ECB che b\u1EDFi UI n\u1EC1n t\u1EA3ng" } },
              batch_plan: { type: "STRING", sampleValue: "Gom quay 3 t\u1EADp c\xF9ng b\u1ED1i c\u1EA3nh trong 1 bu\u1ED5i." }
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
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "qa":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              summary: { type: "STRING", sampleValue: "T\u1ED5ng k\u1EBFt ki\u1EC3m duy\u1EC7t ch\u1EA5t l\u01B0\u1EE3ng to\xE0n b\u1ED9 g\xF3i s\u1EA3n xu\u1EA5t." }
            }
          },
          platform: {
            type: "OBJECT",
            properties: {
              scores: {
                type: "OBJECT",
                properties: {
                  positioning: { type: "NUMBER", sampleValue: 8.5 },
                  appeal: { type: "NUMBER", sampleValue: 8 },
                  honesty: { type: "NUMBER", sampleValue: 9 },
                  originality: { type: "NUMBER", sampleValue: 8 },
                  policy: { type: "NUMBER", sampleValue: 9 }
                },
                required: ["positioning", "appeal", "honesty", "originality", "policy"]
              },
              total: { type: "NUMBER", sampleValue: 8.5 },
              pass: { type: "BOOLEAN", sampleValue: true },
              issues: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    severity: {
                      type: "STRING",
                      enum: ["high", "medium", "low"],
                      sampleValue: "low"
                    },
                    text: { type: "STRING", sampleValue: "G\xF3p \xFD nh\u1ECF gi\xFAp c\xE2u m\u1EDF \u0111\u1EA7u g\u1ECDn h\u01A1n." }
                  },
                  required: ["severity", "text"]
                }
              },
              required_fixes: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "R\xFAt g\u1ECDn c\xE2u hook xu\u1ED1ng d\u01B0\u1EDBi 12 t\u1EEB." }
              },
              agent_to_redo: {
                type: "STRING",
                enum: [
                  "",
                  "script",
                  "packaging",
                  "production",
                  "image_gen",
                  "video_gen",
                  "video_edit",
                  "strategy"
                ],
                sampleValue: ""
              }
            },
            required: ["scores", "total", "pass", "issues", "required_fixes", "agent_to_redo"]
          },
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "analytics":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              winning_patterns: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    pattern: { type: "STRING", sampleValue: "M\u1EDF \u0111\u1EA7u b\u1EB1ng c\xE2u tho\u1EA1i xung \u0111\u1ED9t gi\u1EEF ch\xE2n v\u01B0\u1EE3t tr\u1ED9i" },
                    evidence: { type: "STRING", sampleValue: "T\u1EF7 l\u1EC7 gi\u1EEF ch\xE2n 3 gi\xE2y \u0111\u1EA7u \u0111\u1EA1t 68% so v\u1EDBi trung b\xECnh 49%" }
                  },
                  required: ["pattern", "evidence"]
                }
              }
            },
            required: ["winning_patterns"]
          },
          platform: {
            type: "OBJECT",
            properties: {
              diagnosis: { type: "STRING", sampleValue: "K\xEAnh c\xF3 \u0111\u1ED9 gi\u1EEF ch\xE2n t\u1ED1t \u1EDF ph\u1EA7n \u0111\u1EA7u nh\u01B0ng t\u1EE5t \u1EDF n\u1EEDa cu\u1ED1i video." },
              bottleneck: { type: "STRING", sampleValue: "Nh\u1ECBp chuy\u1EC3n sang cao tr\xE0o ch\u1EADm sau gi\xE2y th\u1EE9 20." },
              metric_findings: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    metric_id: { type: "STRING", sampleValue: "avg_watch_pct" },
                    note: { type: "STRING", sampleValue: "\u1ED4n \u0111\u1ECBnh 52%, c\u1EA7n t\u0103ng nh\u1ECBp h\xECnh \u1EA3nh gi\u1EEFa video." }
                  },
                  required: ["metric_id", "note"]
                }
              },
              top3_changes: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    change: { type: "STRING", sampleValue: "Ch\xE8n g\xF3c m\xE1y c\u1EADn bi\u1EC3u c\u1EA3m \u1EDF gi\xE2y th\u1EE9 15" },
                    hypothesis: { type: "STRING", sampleValue: "Thay \u0111\u1ED5i c\u1EE1 c\u1EA3nh gi\xFAp gi\u1EEF s\u1EF1 ch\xFA \xFD qua \u0111o\u1EA1n gi\u1EEFa" },
                    how_to_test: { type: "STRING", sampleValue: "Th\u1EED nghi\u1EC7m tr\xEAn 4 video k\u1EBF ti\u1EBFp v\xE0 so s\xE1nh retention t\u1EA1i 50%" }
                  },
                  required: ["change", "hypothesis", "how_to_test"]
                }
              },
              scale_readiness: {
                type: "OBJECT",
                properties: {
                  ready: { type: "BOOLEAN", sampleValue: false },
                  reasons: { type: "ARRAY", items: { type: "STRING", sampleValue: "\u0110\xE3 t\xECm th\u1EA5y 1 \u0111\u1ECBnh d\u1EA1ng gi\u1EEF ch\xE2n t\u1ED1t" } },
                  missing: { type: "ARRAY", items: { type: "STRING", sampleValue: "C\u1EA7n th\xEAm 2 tu\u1EA7n d\u1EEF li\u1EC7u \u1ED5n \u0111\u1ECBnh tr\u01B0\u1EDBc khi m\u1EDF r\u1ED9ng" } }
                },
                required: ["ready", "reasons", "missing"]
              }
            },
            required: ["diagnosis", "bottleneck", "metric_findings", "top3_changes", "scale_readiness"]
          },
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "adapter":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              kept_core: {
                type: "OBJECT",
                properties: {
                  key_message: { type: "STRING", sampleValue: "Th\xF4ng \u0111i\u1EC7p c\u1ED1t l\xF5i \u0111\u01B0\u1EE3c b\u1EA3o to\xE0n t\u1EEB n\u1ED9i dung ngu\u1ED3n." },
                  evidence: { type: "ARRAY", items: { type: "STRING", sampleValue: "B\u1EB1ng ch\u1EE9ng / chi ti\u1EBFt c\u1ED1t l\xF5i gi\u1EEF nguy\xEAn" } }
                },
                required: ["key_message", "evidence"]
              }
            },
            required: ["kept_core"]
          },
          platform: {
            type: "OBJECT",
            properties: {
              adapted_content: {
                type: "OBJECT",
                properties: {
                  hooks: { type: "ARRAY", items: { type: "STRING", sampleValue: "Hook vi\u1EBFt l\u1EA1i ph\xF9 h\u1EE3p n\u1EC1n t\u1EA3ng \u0111\xEDch" } },
                  script: {
                    type: "OBJECT",
                    properties: {
                      hook: { type: "STRING", sampleValue: "M\u1EDF \u0111\u1EA7u cho n\u1EC1n t\u1EA3ng \u0111\xEDch" },
                      problem: { type: "STRING", sampleValue: "V\u1EA5n \u0111\u1EC1 cho n\u1EC1n t\u1EA3ng \u0111\xEDch" },
                      main: { type: "STRING", sampleValue: "N\u1ED9i dung ch\xEDnh cho n\u1EC1n t\u1EA3ng \u0111\xEDch" },
                      climax: { type: "STRING", sampleValue: "Cao tr\xE0o cho n\u1EC1n t\u1EA3ng \u0111\xEDch" },
                      cta: { type: "STRING", sampleValue: "CTA chu\u1EA9n ch\xEDnh s\xE1ch n\u1EC1n t\u1EA3ng \u0111\xEDch" }
                    },
                    required: ["hook", "problem", "main", "climax", "cta"]
                  },
                  on_screen_captions: { type: "ARRAY", items: { type: "STRING", sampleValue: "Ph\u1EE5 \u0111\u1EC1 ng\u1EAFn tr\xEAn n\u1EC1n t\u1EA3ng \u0111\xEDch" } },
                  caption_options: { type: "ARRAY", items: { type: "STRING", sampleValue: "M\xF4 t\u1EA3 b\xE0i \u0111\u0103ng ph\xF9 h\u1EE3p n\u1EC1n t\u1EA3ng \u0111\xEDch" } },
                  hashtags_or_keywords: { type: "ARRAY", items: { type: "STRING", sampleValue: "#tukhoa" } }
                }
              },
              handoff_package: {
                type: "OBJECT",
                properties: {
                  persona: { type: "STRING", sampleValue: "Ch\xE2n dung kh\xE1n gi\u1EA3 tr\xEAn n\u1EC1n t\u1EA3ng \u0111\xEDch" },
                  positioning: { type: "STRING", sampleValue: "\u0110\u1ECBnh v\u1ECB k\xEAnh tr\xEAn n\u1EC1n t\u1EA3ng \u0111\xEDch" },
                  pillars: { type: "ARRAY", items: { type: "STRING", sampleValue: "Tr\u1EE5 c\u1ED9t n\u1ED9i dung ch\xEDnh" } },
                  hook_library: { type: "ARRAY", items: { type: "STRING", sampleValue: "M\u1EABu c\xE2u m\u1EDF \u0111\u1EA7u hi\u1EC7u qu\u1EA3" } },
                  adjustments_needed: { type: "ARRAY", items: { type: "STRING", sampleValue: "\u0110i\u1EC1u ch\u1EC9nh t\u1EF7 l\u1EC7 khung h\xECnh & th\u1EDDi l\u01B0\u1EE3ng" } }
                }
              },
              plan30: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    day: { type: "NUMBER", sampleValue: 1 },
                    idea: { type: "STRING", sampleValue: "\xDD t\u01B0\u1EDFng chuy\u1EC3n th\u1EC3 ng\xE0y 1 t\u1EEB b\xE0i th\u1EAFng" },
                    format_id: { type: "STRING", sampleValue: "short_vertical" },
                    source_win_id: { type: "STRING", sampleValue: "WIN_01" }
                  },
                  required: ["day", "idea", "format_id"]
                }
              },
              audience_bridge: {
                type: "STRING",
                sampleValue: "C\xE1ch gi\u1EDBi thi\u1EC7u k\xEAnh m\u1EDBi t\u1EF1 nhi\xEAn, tu\xE2n th\u1EE7 ch\xEDnh s\xE1ch n\u1EC1n t\u1EA3ng."
              },
              changes_table: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    kept: { type: "STRING", sampleValue: "Th\xF4ng \u0111i\u1EC7p ch\xEDnh v\xE0 tuy\u1EBFn nh\xE2n v\u1EADt" },
                    changed: { type: "STRING", sampleValue: "Nh\u1ECBp m\u1EDF \u0111\u1EA7u v\xE0 \u0111\u1ED9 d\xE0i ph\u1EE5 \u0111\u1EC1" },
                    reason: { type: "STRING", sampleValue: "Ph\xF9 h\u1EE3p h\xE0nh vi l\u01B0\u1EDBt nhanh c\u1EE7a n\u1EC1n t\u1EA3ng \u0111\xEDch" }
                  },
                  required: ["kept", "changed", "reason"]
                }
              },
              hypothesis: {
                type: "STRING",
                sampleValue: "Gi\u1EEF th\xF4ng \u0111i\u1EC7p l\xF5i v\xE0 t\u1ED1i \u01B0u hook theo n\u1EC1n t\u1EA3ng \u0111\xEDch s\u1EBD duy tr\xEC t\u1EF7 l\u1EC7 gi\u1EEF ch\xE2n > 45%."
              },
              missing_profile_info: {
                type: "ARRAY",
                items: { type: "STRING" }
              }
            },
            required: ["changes_table", "hypothesis", "missing_profile_info"]
          },
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next", "sources"]
      };
    case "image_gen":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              visual_style_guide: {
                type: "STRING",
                sampleValue: "Cinematic natural lighting, warm indoor tones, 35mm shallow depth of field"
              },
              character_consistency_notes: {
                type: "STRING",
                sampleValue: "Gi\u1EEF nguy\xEAn khu\xF4n m\u1EB7t, ki\u1EC3u t\xF3c v\xE0 trang ph\u1EE5c theo m\xE3 CHAR_01 xuy\xEAn su\u1ED1t c\xE1c c\u1EA3nh."
              },
              cast_sheet: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    code: { type: "STRING", sampleValue: "CHAR_01" },
                    name: { type: "STRING", sampleValue: "Nh\xE2n v\u1EADt 1" },
                    role_vi: { type: "STRING", sampleValue: "Nh\xE2n v\u1EADt ch\xEDnh" },
                    visual_dna_vi: { type: "STRING", sampleValue: "N\u1EEF 28 tu\u1ED5i, t\xF3c ngang vai g\u1ECDn g\xE0ng, g\u01B0\u01A1ng m\u1EB7t hi\u1EC1n." },
                    visual_dna_en: { type: "STRING", sampleValue: "28-year-old Vietnamese woman, neat shoulder-length dark hair, natural warm skin tone" },
                    default_outfit_en: { type: "STRING", sampleValue: "cream linen shirt and beige trousers" },
                    signature_props_en: { type: "STRING", sampleValue: "minimalist wristwatch" }
                  },
                  required: ["code", "name", "role_vi", "visual_dna_vi", "visual_dna_en", "default_outfit_en"]
                }
              },
              scene_bible: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    id: { type: "STRING", sampleValue: "LOC_01" },
                    name_vi: { type: "STRING", sampleValue: "Ph\xF2ng kh\xE1ch gia \u0111\xECnh" },
                    setting_dna_en: { type: "STRING", sampleValue: "cozy modern Vietnamese apartment living room with wooden dining table" },
                    lighting_time_en: { type: "STRING", sampleValue: "warm late afternoon daylight through window" },
                    key_props_en: { type: "STRING", sampleValue: "ceramic teapot, wooden chairs" },
                    color_palette_en: { type: "STRING", sampleValue: "warm beige, oak brown, soft amber" }
                  },
                  required: ["id", "name_vi", "setting_dna_en", "lighting_time_en"]
                }
              }
            },
            required: ["visual_style_guide", "character_consistency_notes", "cast_sheet", "scene_bible"]
          },
          platform: {
            type: "OBJECT",
            properties: {
              aspect_ratio: {
                type: "STRING",
                enum: ["9:16", "16:9", "1:1", "4:5"],
                sampleValue: "9:16"
              },
              cover_image: {
                type: "OBJECT",
                properties: {
                  base_prompt_en: {
                    type: "STRING",
                    sampleValue: "Medium close-up of CHAR_01 in LOC_01 with expressive look, cinematic warm lighting, clean composition, no text"
                  },
                  overlay_text_vi: { type: "STRING", sampleValue: "Ti\xEAu \u0111\u1EC1 ng\u1EAFn tr\xEAn \u1EA3nh b\xECa" },
                  text_position: {
                    type: "STRING",
                    enum: ["top_safe", "center", "bottom_safe"],
                    sampleValue: "top_safe"
                  },
                  composition_notes: { type: "STRING", sampleValue: "Ch\u1EEBa kho\u1EA3ng tho\xE1ng ph\xEDa tr\xEAn \u0111\u1EC3 \u0111\u1EB7t ch\u1EEF ti\u1EBFng Vi\u1EC7t r\xF5 r\xE0ng." },
                  characters_present: { type: "ARRAY", items: { type: "STRING", sampleValue: "CHAR_01" } },
                  location_id: { type: "STRING", sampleValue: "LOC_01" }
                },
                required: [
                  "base_prompt_en",
                  "overlay_text_vi",
                  "text_position",
                  "composition_notes"
                ]
              },
              scene_images: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    scene: { type: "NUMBER", sampleValue: 1 },
                    shot_code: { type: "STRING", sampleValue: "1A" },
                    is_scene_anchor: { type: "BOOLEAN", sampleValue: true },
                    camera_angle: {
                      type: "STRING",
                      enum: [
                        "establishing_wide",
                        "medium_shot",
                        "medium_closeup",
                        "medium_two_shot",
                        "over_the_shoulder",
                        "closeup_reaction",
                        "reverse_shot",
                        "low_angle",
                        "high_angle",
                        "insert_detail"
                      ],
                      sampleValue: "establishing_wide"
                    },
                    location_id: { type: "STRING", sampleValue: "LOC_01" },
                    characters_present: { type: "ARRAY", items: { type: "STRING", sampleValue: "CHAR_01" } },
                    spatial_blocking: { type: "STRING", sampleValue: "CHAR_01 positioned center-left facing right across the wooden table" },
                    base_prompt_en: {
                      type: "STRING",
                      sampleValue: "Establishing wide shot of CHAR_01 seated at the wooden table in LOC_01, warm afternoon light, realistic 35mm cinema still, no text"
                    },
                    overlay_text_vi: { type: "STRING", sampleValue: "Ph\u1EE5 \u0111\u1EC1 ng\u1EAFn c\u1EA3nh 1" },
                    text_position: {
                      type: "STRING",
                      enum: ["top_safe", "center", "bottom_safe"],
                      sampleValue: "bottom_safe"
                    },
                    visual_goal: { type: "STRING", sampleValue: "Thi\u1EBFt l\u1EADp kh\xF4ng gian v\xE0 c\u1EA3m x\xFAc m\u1EDF \u0111\u1EA7u c\u1EE7a c\u1EA3nh 1." }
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
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "video_gen":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              pacing_plan: { type: "STRING", sampleValue: "Nh\u1ECBp d\u1EF1ng 5\u20136 gi\xE2y m\u1ED7i c\u1EA3nh, gi\u1EEF li\u1EC1n m\u1EA1ch \xE1nh m\u1EAFt v\xE0 chuy\u1EC3n \u0111\u1ED9ng." },
              audio_direction: { type: "STRING", sampleValue: "Gi\u1ECDng tho\u1EA1i t\u1EF1 nhi\xEAn r\xF5 ch\u1EEF, nh\u1EA1c n\u1EC1n \xEAm d\u01B0\u1EDBi -18dB." }
            },
            required: ["pacing_plan", "audio_direction"]
          },
          platform: {
            type: "OBJECT",
            properties: {
              voiceover: {
                type: "OBJECT",
                properties: {
                  voice_preset: {
                    type: "STRING",
                    enum: ["Puck", "Charon", "Kore", "Fenrir", "Aoede"],
                    sampleValue: "Kore"
                  },
                  speaking_style_prompt: { type: "STRING", sampleValue: "Gi\u1ECDng t\u1EF1 nhi\xEAn, ng\u1EAFt ngh\u1EC9 v\u1EEBa ph\u1EA3i, truy\u1EC1n c\u1EA3m." },
                  clean_text_vi: { type: "STRING", sampleValue: "L\u1EDDi tho\u1EA1i ti\u1EBFng Vi\u1EC7t t\u1EF1 nhi\xEAn c\u1EE7a nh\xE2n v\u1EADt \u1EDF c\u1EA3nh 1." },
                  estimated_duration_sec: { type: "NUMBER", sampleValue: 6 }
                },
                required: [
                  "voice_preset",
                  "speaking_style_prompt",
                  "clean_text_vi",
                  "estimated_duration_sec"
                ]
              },
              background_music: {
                type: "OBJECT",
                properties: {
                  lyria_prompt_en: { type: "STRING", sampleValue: "warm minimal acoustic piano ambient underscore, gentle cinematic mood, no vocals" },
                  bpm: { type: "NUMBER", sampleValue: 92 },
                  mood: { type: "STRING", sampleValue: "\u1EA5m \xE1p, l\u1EAFng \u0111\u1ECDng" },
                  ducking_gain: { type: "NUMBER", sampleValue: 0.18 }
                },
                required: ["lyria_prompt_en", "bpm", "mood", "ducking_gain"]
              },
              scene_clips: {
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    scene: { type: "NUMBER", sampleValue: 1 },
                    shot_code: { type: "STRING", sampleValue: "1A" },
                    location_id: { type: "STRING", sampleValue: "LOC_01" },
                    characters_present: { type: "ARRAY", items: { type: "STRING", sampleValue: "CHAR_01" } },
                    duration_sec: { type: "NUMBER", sampleValue: 6 },
                    camera_movement: { type: "STRING", sampleValue: "Slow gentle push-in" },
                    motion_prompt_en: {
                      type: "STRING",
                      sampleValue: "Slow subtle camera push-in on CHAR_01 speaking calmly at the table, natural facial expression and blinking, stable lighting"
                    },
                    speech_mode: {
                      type: "STRING",
                      enum: ["on_camera_lipsync", "off_camera_voiceover", "silent"],
                      sampleValue: "on_camera_lipsync"
                    },
                    speaker_code: { type: "STRING", sampleValue: "CHAR_01" },
                    delivery_tone_en: { type: "STRING", sampleValue: "calm and thoughtful" },
                    spoken_line_vi: { type: "STRING", sampleValue: "L\u1EDDi tho\u1EA1i ti\u1EBFng Vi\u1EC7t t\u1EF1 nhi\xEAn c\u1EE7a nh\xE2n v\u1EADt \u1EDF c\u1EA3nh 1." },
                    on_screen_caption_vi: { type: "STRING", sampleValue: "Ph\u1EE5 \u0111\u1EC1 ng\u1EAFn c\u1EA3nh 1" }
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
              assembly_notes: { type: "STRING", sampleValue: "Gh\xE9p n\u1ED1i m\u01B0\u1EE3t theo th\u1EE9 t\u1EF1 c\u1EA3nh 1A, gi\u1EEF \xE2m n\u1EC1n \u0111\u1ED3ng \u0111\u1EC1u." }
            },
            required: ["voiceover", "background_music", "scene_clips", "assembly_notes"]
          },
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "video_edit":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              edit_strategy: { type: "STRING", sampleValue: "C\u1EAFt g\u1ECDn kho\u1EA3ng l\u1EB7ng, b\xE1m ch\u1EB7t nh\u1ECBp l\u1EDDi tho\u1EA1i v\xE0 c\u1EA3m x\xFAc." },
              audio_mastering_plan: { type: "STRING", sampleValue: "Chu\u1EA9n h\xF3a tho\u1EA1i -14 LUFS, ducking nh\u1EA1c n\u1EC1n khi c\xF3 ti\u1EBFng n\xF3i." }
            },
            required: ["edit_strategy", "audio_mastering_plan"]
          },
          platform: {
            type: "OBJECT",
            properties: {
              master_specs: {
                type: "OBJECT",
                properties: {
                  aspect_ratio: { type: "STRING", sampleValue: "9:16" },
                  target_fps: { type: "NUMBER", sampleValue: 30 },
                  resolution_preset: { type: "STRING", sampleValue: "1080x1920" },
                  estimated_final_duration_sec: { type: "NUMBER", sampleValue: 6 },
                  silence_trim_ms: { type: "NUMBER", sampleValue: 200 }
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
                type: "ARRAY",
                items: {
                  type: "OBJECT",
                  properties: {
                    scene: { type: "NUMBER", sampleValue: 1 },
                    shot_code: { type: "STRING", sampleValue: "1A" },
                    start_sec: { type: "NUMBER", sampleValue: 0 },
                    end_sec: { type: "NUMBER", sampleValue: 6 },
                    duration_sec: { type: "NUMBER", sampleValue: 6 },
                    visual_source_preference: {
                      type: "STRING",
                      enum: ["video_first", "image_ken_burns"],
                      sampleValue: "video_first"
                    },
                    camera_effect: {
                      type: "STRING",
                      enum: ["none", "zoom_in", "zoom_out", "pan_left", "pan_right"],
                      sampleValue: "zoom_in"
                    },
                    zoom_intensity: { type: "NUMBER", sampleValue: 1.06 },
                    transition_in: {
                      type: "STRING",
                      enum: ["cut", "crossfade", "dip_to_black", "whip_pan"],
                      sampleValue: "cut"
                    },
                    transition_duration_sec: { type: "NUMBER", sampleValue: 0 },
                    overlay_caption_vi: { type: "STRING", sampleValue: "Ph\u1EE5 \u0111\u1EC1 ng\u1EAFn c\u1EA3nh 1" },
                    caption_position: {
                      type: "STRING",
                      enum: ["top_safe", "center", "bottom_safe"],
                      sampleValue: "bottom_safe"
                    },
                    sfx_cue: {
                      type: "STRING",
                      enum: ["whoosh_soft", "riser", "pop", "impact", "none"],
                      sampleValue: "none"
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
                type: "OBJECT",
                properties: {
                  font_family: { type: "STRING", sampleValue: "Be Vietnam Pro" },
                  font_weight: { type: "STRING", sampleValue: "700" },
                  text_color: { type: "STRING", sampleValue: "#FFFFFF" },
                  stroke_color: { type: "STRING", sampleValue: "#0F172A" },
                  background_scrim_opacity: { type: "NUMBER", sampleValue: 0.6 },
                  highlight_keywords_vi: { type: "ARRAY", items: { type: "STRING", sampleValue: "t\u1EEB kh\xF3a n\u1ED5i b\u1EADt" } }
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
              nle_export_notes: {
                type: "STRING",
                sampleValue: "Nh\u1EADp timeline k\xE8m th\u01B0 m\u1EE5c media v\xE0 ph\u1EE5 \u0111\u1EC1 .SRT v\xE0o CapCut Desktop / Premiere Pro."
              }
            },
            required: ["master_specs", "timeline_cuts", "caption_styling", "nle_export_notes"]
          },
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    case "post_publisher":
      return {
        type: "OBJECT",
        properties: {
          core: {
            type: "OBJECT",
            properties: {
              publish_summary: { type: "STRING", sampleValue: "\u0110\xE3 ch\u1ED1t ph\u01B0\u01A1ng \xE1n \u0111\u0103ng t\u1ED1i \u01B0u theo g\xF3p \xFD QA." },
              cross_post_notes: { type: "STRING", sampleValue: "Khi \u0111\u0103ng ch\xE9o c\u1EA7n l\u01B0\u1EE3c b\u1EDBt hashtag th\u1EEBa v\xE0 \u0111\u1ED5i CTA." }
            },
            required: ["publish_summary", "cross_post_notes"]
          },
          platform: {
            type: "OBJECT",
            properties: {
              final_title_or_hook: { type: "STRING", sampleValue: "Ti\xEAu \u0111\u1EC1 ch\u1ED1t g\u1ECDn trong 1 d\xF2ng tr\u01B0\u1EDBc n\xFAt Xem th\xEAm" },
              final_caption: { type: "STRING", sampleValue: "N\u1ED9i dung b\xE0i \u0111\u0103ng ho\xE0n ch\u1EC9nh, ng\u1EAFt \u0111o\u1EA1n tho\xE1ng d\u1EC5 \u0111\u1ECDc tr\xEAn \u0111i\u1EC7n tho\u1EA1i." },
              hashtags: { type: "ARRAY", items: { type: "STRING", sampleValue: "#chudekenh" } },
              first_comment: { type: "STRING", sampleValue: "B\xECnh lu\u1EADn \u0111\u1EA7u ti\xEAn d\u1EABn d\u1EAFt th\u1EA3o lu\u1EADn t\u1EF1 nhi\xEAn." },
              best_posting_window: { type: "STRING", sampleValue: "19:30\u201321:00 t\u1ED1i" },
              pre_publish_checks: {
                type: "ARRAY",
                items: { type: "STRING", sampleValue: "Ki\u1EC3m tra \xE2m l\u01B0\u1EE3ng tho\u1EA1i v\xE0 \u1EA3nh b\xECa hi\u1EC3n th\u1ECB \u0111\xFAng v\xF9ng an to\xE0n." }
              }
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
          assumptions: { type: "ARRAY", items: { type: "STRING" } },
          verify_next: { type: "ARRAY", items: { type: "STRING" } },
          sources: { type: "ARRAY", items: sourceItemSchema }
        },
        required: ["core", "platform", "assumptions", "verify_next"]
      };
    default:
      return void 0;
  }
}

// src/server/schemas.ts
var GEMINI_TYPE_MAP = {
  OBJECT: Type.OBJECT,
  ARRAY: Type.ARRAY,
  STRING: Type.STRING,
  NUMBER: Type.NUMBER,
  BOOLEAN: Type.BOOLEAN
};
function toGeminiSchema(node) {
  const schema = {
    type: GEMINI_TYPE_MAP[node.type]
  };
  if (node.description) {
    schema.description = node.description;
  }
  if (node.enum && node.enum.length > 0) {
    schema.enum = [...node.enum];
  }
  if (node.properties) {
    const mappedProps = {};
    for (const [key, propNode] of Object.entries(node.properties)) {
      mappedProps[key] = toGeminiSchema(propNode);
    }
    schema.properties = mappedProps;
  }
  if (node.items) {
    schema.items = toGeminiSchema(node.items);
  }
  if (node.required && node.required.length > 0) {
    schema.required = [...node.required];
  }
  return schema;
}
function getAgentResponseSchema(agentId, mode = "standard") {
  const descriptor = getAgentOutputSchemaDescriptor(agentId, mode);
  if (!descriptor) {
    return void 0;
  }
  return toGeminiSchema(descriptor);
}

export {
  getPresetPlatformProfiles,
  getAgentResponseSchema
};
