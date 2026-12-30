# Hướng dẫn Deploy Channel Studio lên Vercel Hobby (0đ) + Firebase Spark (0đ)

Tài liệu này tóm tắt các bước triển khai toàn bộ ứng dụng (Frontend React/Vite + Serverless API `/api/*`) lên **Vercel Hobby** kết hợp **Firebase Authentication & Cloud Firestore (gói Spark)** với chi phí hạ tầng **0đ**.

> **Trạng thái bảo mật hiện tại:** `firestore.rules` trong repo vẫn đang khóa mặc định cho duy nhất `ngoclinhthai8@gmail.com` để bảo vệ dữ liệu. Không mở công khai cho đến khi bạn chọn **Phương án A** hoặc **Phương án B** ở Mục 4 và cập nhật rules.

---

## 1. Import dự án vào Vercel (Hobby — không cần thẻ)

1. Đẩy mã nguồn lên GitHub (GitLab / Bitbucket đều được).
2. Vào [vercel.com](https://vercel.com) → **Add New Project** → chọn repository.
3. Giữ cấu hình mặc định (đã được khai báo sẵn trong `vercel.json`):
   - **Framework Preset:** `Vite`
   - **Build Command:** `vite build`
   - **Output Directory:** `dist`
   - **Serverless Entry:** `api/index.js` (tự động nạp bản bundle `dist-server/vercel.js` được build từ `src/server/vercelApp.ts`, đặt `maxDuration: 300` giây với Fluid Compute và đóng gói kèm `firebase-applet-config.json`).
4. **Không** commit file `.env` hay bất kỳ khóa bí mật nào lên Git.

---

## 2. Khai báo biến môi trường (Environment Variables) trên Vercel

Vào **Project Settings → Environment Variables** và thêm các biến sau (xem mẫu đầy đủ trong `.env.example`):

| Biến | Bắt buộc | Giá trị / Ghi chú |
| --- | --- | --- |
| `GEMINI_API_KEY` | Có | Khóa API Gemini (chỉ đọc ở phía server, không lộ ra trình duyệt). |
| `APP_URL` | Có | URL Vercel chính thức, ví dụ `https://ten-app.vercel.app`. |
| `ALLOWED_EMAILS` | Có | Danh sách email được phép, phân cách bằng dấu phẩy (ví dụ `ban1@gmail.com,ban2@gmail.com`), hoặc đặt `*` nếu chọn mở cho mọi tài khoản Google đã xác thực email (Phương án B). |
| `ADMIN_EMAIL` | Có | `ngoclinhthai8@gmail.com` (email duy nhất được xem thống kê toàn hệ thống). |
| `FIREBASE_PROJECT_ID` | Tùy chọn | `gen-lang-client-0836084172` (mặc định tự đọc từ `firebase-applet-config.json`). |
| `FIRESTORE_DATABASE_ID` | Tùy chọn | `ai-studio-channelstudio-d12868d9-c92f-4318-a192-d876f9afc4af` (mặc định tự đọc từ `firebase-applet-config.json`). |
| `VITE_GOOGLE_DRIVE_CLIENT_ID` | Nếu dùng Drive | Client ID OAuth cho tính năng đồng bộ Google Drive (`drive.file`). |
| `DAILY_RUN_LIMIT` | Khuyến nghị | Giới hạn lượt chạy AI / người / ngày (mặc định `30`, nên hạ xuống khi mở cho nhiều người). |
| `GLOBAL_DAILY_RUN_LIMIT` | Khuyến nghị | Giới hạn tổng lượt chạy AI toàn hệ thống / ngày (mặc định `200`). |
| `RATE_LIMIT_PER_MINUTE` | Khuyến nghị | Giới hạn request / phút / người (mặc định `6`). |
| `AGENT_TIMEOUT_MS` | Tùy chọn | `90000` (90 giây; nhỏ hơn trần 300 giây của Vercel Fluid Compute). |
| `MAX_INPUT_CHARS` | Tùy chọn | `60000`. |
| `ACCOUNT_MONTHLY_HARD_CAP_USD` | Khuyến nghị | Trần ngân sách bảo vệ mỗi tài khoản / tháng (ví dụ `25`). |
| `SYSTEM_MONTHLY_HARD_CAP_USD` | Khuyến nghị | Trần ngân sách bảo vệ toàn hệ thống / tháng (ví dụ `100`). |
| `MODEL_PRO`, `MODEL_FLASH`, `MODEL_LITE`, `MODEL_IMAGE`, `MODEL_TTS`, `MODEL_MUSIC` | Tùy chọn | Để trống nếu muốn dùng mặc định trong `models.config.ts`. |

> Sau khi thay đổi biến môi trường (nhất là các biến `VITE_*`), cần **Redeploy** để có hiệu lực.

---

## 3. Cấu hình tên miền được phép (Firebase & Google OAuth)

1. **Firebase Console → Authentication → Settings → Authorized domains:**
   - Thêm domain Vercel của bạn (ví dụ `ten-app.vercel.app`, và custom domain nếu có).
   - Bật nhà cung cấp đăng nhập **Google** (nếu chưa bật).
2. **Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client ID (nếu dùng Google Drive):**
   - Trong **Authorized JavaScript origins**, thêm `https://ten-app.vercel.app` (không có dấu `/` ở cuối).
3. Lưu ý: Trên Vercel, `src/server/vercelApp.ts` chỉ chấp nhận **Firebase ID Token thật** (không hỗ trợ `local_studio_session` hay token test E2E). Người dùng bắt buộc đăng nhập Google.

---

## 4. Mở đa người dùng an toàn trên `firestore.rules`

Dữ liệu người dùng hiện đã được cô lập theo `users/{uid}/...`. Khi muốn cho người khác sử dụng, chọn **1 trong 2 phương án** sau (sau đó triển khai bằng `firebase deploy --only firestore:rules` hoặc nhắn yêu cầu AI cập nhật & deploy giúp bạn):

### Phương án A — Danh sách email cố định (Khuyến nghị để kiểm soát chi phí Gemini)

Phù hợp chia sẻ cho nhóm nhỏ/bạn bè. Trong `firestore.rules`, chỉ cần bổ sung email vào hàm `isAllowedEmail()`:

```cel
function isAllowedEmail() {
  return isSignedIn()
    && request.auth.token.email_verified == true
    && request.auth.token.email in [
      'ngoclinhthai8@gmail.com',
      'ban1@gmail.com',
      'ban2@gmail.com'
    ];
}
```

Đồng thời cập nhật biến `ALLOWED_EMAILS` trên Vercel khớp chính xác danh sách trên.

### Phương án B — Mở cho mọi tài khoản Google đã xác thực email

Phù hợp khi muốn chia sẻ rộng hơn nhưng **vẫn giữ quyền quản trị riêng** cho `ngoclinhthai8@gmail.com`.

Trong `firestore.rules`:
1. Đổi tên hoặc thêm hàm `isAdminEmail()` cho các tài liệu hệ thống/quản trị:

```cel
function isVerifiedUser() {
  return isSignedIn()
    && request.auth.token.email_verified == true;
}

function isAdminEmail() {
  return isVerifiedUser()
    && request.auth.token.email in ['ngoclinhthai8@gmail.com'];
}

function isOwner(uid) {
  return isVerifiedUser()
    && uid != 'local'
    && request.auth.uid == uid;
}
```

2. Giữ chặt quyền truy cập cho các collection dùng chung / quản trị bằng `isAdminEmail()`:
   - `/system/{docId}` → `allow get: if isAdminEmail();`
   - `/usage/{dateId}` → `allow get, list: if isAdminEmail();`
   - `/logs_diagnostic/{logId}` → `allow get, list, create, update, delete: if isAdminEmail() ...;`
   - `/test/connection` → `allow get: if isVerifiedUser();` (nếu app kiểm tra kết nối khi người dùng mới đăng nhập).
3. Trên Vercel, đặt `ALLOWED_EMAILS="*"` và giữ `ADMIN_EMAIL="ngoclinhthai8@gmail.com"`.

> **Kiểm thử & rà soát bảo mật trước khi mở rộng:** Trước khi chia sẻ link công khai, nên kiểm tra lại quyền truy cập bằng một tài khoản Google thứ hai để chắc chắn tài khoản này không đọc được dữ liệu dưới `users/{uid-khác}`, `/system`, `/usage`, hoặc `/logs_diagnostic`.

---

## 5. Giới hạn cần lưu ý trên Vercel Hobby

- **Thời gian chạy API:** Tối đa `300s` (Fluid Compute), đủ cho các tác vụ agent (`AGENT_TIMEOUT_MS=90000`).
- **Dung lượng request body:** Vercel Hobby giới hạn nền tảng khoảng **4.5 MB** mỗi request (`/api/media` đã đặt parser `4mb`, các route khác `2mb`). File ảnh/audio lớn hơn nên tải trực tiếp lên lưu trữ phía client hoặc nén trước khi gửi.
- **Bộ đếm trong RAM:** Rate limit theo phút và bộ đếm tạm trong bộ nhớ sẽ reset khi hàm serverless khởi động lại (cold start). Với môi trường mở rộng, hãy ưu tiên hạ `DAILY_RUN_LIMIT` / `GLOBAL_DAILY_RUN_LIMIT` và đặt trần ngân sách trực tiếp trong Google AI Studio / Google Cloud Billing.
- **Chi phí thực tế:** Hạ tầng Vercel Hobby + Firebase Spark là **0đ**, nhưng **lượt gọi `GEMINI_API_KEY`** vẫn tính theo hạn mức/chi phí tài khoản Gemini của bạn nếu mở cho nhiều người dùng.
- **Không ghi ổ đĩa cục bộ:** `src/server/vercelApp.ts` đã bật `persistUsageToDisk: false` vì hệ thống tệp serverless chỉ cho đọc.
