# Channel Studio — Kiến trúc Firebase & Kiểm thử Bảo mật (`firestore.rules`)

Tài liệu này mô tả cấu trúc dữ liệu Firestore, quy tắc bảo mật (`firestore.rules`) và 8 kịch bản kiểm thử bắt buộc cho hệ thống **Channel Studio**.

## 1. Cấu hình Cơ sở dữ liệu
- **Project ID**: `gen-lang-client-0857200872`
- **Database ID**: `ai-studio-channelstudio-d12868d9-c92f-4318-a192-d876f9afc4af` (được đọc động từ `firebase-applet-config.json` ở cả Client SDK tại `src/lib/firebase.ts` và Server Admin SDK tại `src/server/apiHandler.ts`, tuyệt đối không giả định `"(default)"`).
- **Lớp truy cập dữ liệu duy nhất**: `src/lib/data/*` (bao gồm `cache.ts`, `errors.ts`, `schemas.ts`, `index.ts`).

---

## 2. Nguyên tắc Thiết kế `firestore.rules`
1. **Mặc định từ chối toàn bộ (`allow read, write: if false`)** cho mọi đường dẫn không khai báo tường minh.
2. **Xác thực chặt chẽ (`isAllowedEmail` & `isOwner`)**:
   - Bắt buộc `request.auth != null`
   - Bắt buộc `request.auth.token.email_verified == true`
   - Bắt buộc `request.auth.token.email in ['ngoclinhthai8@gmail.com']`
   - Bắt buộc `request.auth.uid == uid` và `uid != 'local'` cho toàn bộ tài liệu dưới `/users/{uid}/...`
3. **Không phát sinh chi phí đọc phụ trong Rules (`F10`)**:
   - **0** lệnh gọi `get()`, `exists()`, hoặc `getAfter()` trong `firestore.rules`. Mọi kiểm tra quyền sở hữu dựa trực tiếp vào đường dẫn `/users/{uid}/...` và trường `ownerId` / `channelId` trên `request.resource.data`.
4. **Kiểm tra lược đồ dữ liệu (`keys().hasOnly`, kiểu dữ liệu, độ dài chuỗi/mảng, tính bất biến)**:
   - Chặn mọi trường lạ ngoài danh sách `hasOnly([...])`.
   - Giới hạn độ dài chuỗi (`name <= 200`, `topic <= 500`, `notes <= 5000`, `systemInstruction <= 15000`) và kích thước danh sách (`<= 50`) để chống phình kích thước tài liệu.
   - Bảo vệ trường bất biến `createdAt` khi `update` (`isUnchangedCreatedAt()`).
   - Chặn hoàn toàn quyền ghi từ client vào `/usage/{dateId}` và `/users/{uid}/usage/{dateId}` (`allow write: if false;` — chỉ Server Admin SDK mới được ghi).

---

## 3. Tám (8) Ca Kiểm Thử Bảo Mật `firestore.rules` (Mục 6 & F9)

| Mã ca | Tình huống kiểm thử | Yêu cầu giả lập (Request Context & Payload) | Quy tắc kiểm tra trong `firestore.rules` | Kết quả mong đợi |
| :--- | :--- | :--- | :--- | :--- |
| **TC-01** | **Chưa đăng nhập (`request.auth == null`)** | `get /users/u1/channels/ch_1` với `auth = null` | `isSignedIn()` trả về `false` -> `isOwner('u1')` trả về `false` | **TỪ CHỐI (`PERMISSION_DENIED`)** |
| **TC-02** | **Email chưa xác minh (`email_verified = false`)** | `get /users/u1/channels/ch_1` với `auth = { uid: 'u1', token: { email: 'ngoclinhthai8@gmail.com', email_verified: false } }` | `isAllowedEmail()` kiểm tra `request.auth.token.email_verified == true` -> trả về `false` | **TỪ CHỐI (`PERMISSION_DENIED`)** |
| **TC-03** | **Email ngoài danh sách được phép** | `get /users/u2/channels/ch_1` với `auth = { uid: 'u2', token: { email: 'stranger@example.com', email_verified: true } }` | `isAllowedEmail()` kiểm tra `request.auth.token.email in ['ngoclinhthai8@gmail.com']` -> trả về `false` | **TỪ CHỐI (`PERMISSION_DENIED`)** |
| **TC-04** | **Đọc/ghi dữ liệu `uid` của người khác** | `get` hoặc `update /users/other_uid/channels/ch_1` với `auth = { uid: 'u1', token: { email: 'ngoclinhthai8@gmail.com', email_verified: true } }` | `isOwner('other_uid')` kiểm tra `request.auth.uid == uid` (`'u1' == 'other_uid'`) -> trả về `false` | **TỪ CHỐI (`PERMISSION_DENIED`)** |
| **TC-05** | **Client tự ghi vào `usage/*`** | `set /usage/2026-11-05` hoặc `set /users/u1/usage/2026-11-05` từ Client SDK (dù đã đăng nhập đúng email) | `match /usage/{dateId}` và `match /users/{uid}/usage/{dateId}` đặt cứng `allow write: if false;` | **TỪ CHỐI (`PERMISSION_DENIED`)** |
| **TC-06** | **Tài liệu thiếu trường bắt buộc hoặc có trường lạ** | `create /users/u1/channels/ch_1` thiếu `name` hoặc truyền thêm trường lạ `unexpectedField: 123` | `isValidChannel()` kiểm tra `data.keys().hasOnly([...])` và các trường bắt buộc (`name is string`, `status in [...]`) -> trả về `false` | **TỪ CHỐI (`PERMISSION_DENIED`)** |
| **TC-07** | **Chuỗi vượt giới hạn độ dài cho phép** | `create /users/u1/channels/ch_1` với `name` dài 300 ký tự (`> 200`) hoặc `items/{itemId}` với `topic` dài 600 ký tự (`> 500`) | `isValidChannel()` (`data.name.size() <= 200`) / `isValidItem()` (`data.topic.size() <= 500`) -> trả về `false` | **TỪ CHỐI (`PERMISSION_DENIED`)** |
| **TC-08** | **Sửa trường bất biến `createdAt` khi `update`** | `update /users/u1/channels/ch_1` hoặc `outputs/{outputId}` với `incoming().createdAt != resource.data.createdAt` | `isUnchangedCreatedAt()` kiểm tra `incoming().createdAt == resource.data.createdAt` -> trả về `false` | **TỪ CHỐI (`PERMISSION_DENIED`)** |
