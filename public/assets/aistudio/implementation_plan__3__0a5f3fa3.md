# Kế Hoạch Tối Ưu UI/UX & Responsive Design — Channel Studio

Bản kế hoạch tái cấu trúc giao diện và trải nghiệm người dùng cho **Channel Studio** trên 4 mốc màn hình (`360px`, `768px`, `1280px`, `1920px`), đảm bảo tiêu chí **Đẹp — Dễ dùng — Không rối mắt** mà vẫn giữ nguyên 100% tính năng nghiệp vụ (12 AI Agents, Media Studio Canvas/Timeline/Lightbox, đồng bộ Google Drive 4 tầng và Firebase Firestore/Auth).

---

## User Review & Quyết Định Thiết Kế Đã Chốt

> [!IMPORTANT]
> Ba quyết định trải nghiệm cốt lõi đã được xác nhận và áp dụng xuyên suốt kế hoạch này:

- **Quyết định 1 — Điều hướng Mobile (`360px–767px`)**: Chuyển thanh cuộn ngang 11 nút dưới đáy thành **Bottom Navigation Bar cố định 4 tab trọng tâm** (`Pipeline`, `Lịch nội dung`, `Tổng quan`, `Hồ sơ kênh`) kèm nút thứ 5 **`Mở thêm (More)`** mở Bottom Sheet chứa 7 mục còn lại (`Thư viện thắng`, `Analytics`, `Chuyển đổi`, `Nền tảng`, `Cài đặt agent`, `Tình trạng`, `Sao lưu`).
- **Quyết định 2 — Khối Google Drive 4 tầng & Thanh tiến trình**: Mặc định **thu gọn thành 1 dòng trạng thái gọn gàng** (hiển thị trạng thái kết nối, số tệp đã lưu/chờ tải, % dung lượng kênh, nút `Đồng bộ ngay` và nút `Chi tiết Drive`). Chỉ khi người dùng bấm mở hoặc khi đang có tiến trình tải tệp hoạt động mới bung lưới 4 thư mục con và đường dẫn đầy đủ.
- **Quyết định 3 — Media Studio (Canvas & Timeline) trên Mobile/Tablet**: **Giữ đầy đủ 100% tính năng** nhưng gom nhóm theo **Sub-tab rõ ràng** (`1. Prompt & Tài sản` · `2. Kết xuất Chữ Canvas` · `3. Timeline Video/Audio` · `4. Xuất bản`) và xếp dọc 1 cột hợp lý trên màn hình nhỏ, ưu tiên vùng xem trước ở trên và bảng điều khiển cảm ứng (`≥ 44×44px`) ở dưới.

---

## 1. Tóm Tắt Hiện Trạng & Tổng Quan Audit (4 Mốc Màn Hình)

### Tóm tắt hiện trạng (5 điểm cốt lõi)
- **Mật độ phần tử quá tải trên cùng một khung nhìn (Cognitive Overload)**: Màn hình `Pipeline` và `Lịch nội dung` đang hiển thị đồng thời Banner cảnh báo phiên, Header nhiều cụm nút, khối Google Drive 4 tầng (5 pill trạng thái + 4 dòng breadcrumb + 6 nút hành động + 4 thẻ hạn mức thư mục + thanh tiến trình ETA) trước khi người dùng nhìn thấy nội dung chính của Agent.
- **Cụm điều hướng & Header chật chội ở màn hình nhỏ (`360px–768px`)**: Header chứa cùng lúc tên thương hiệu, ô tìm kiếm kênh `Ctrl+K`, bộ chọn kênh, nhãn nền tảng, nút tạo kênh, chỉ báo hạn mức Gemini API, trạng thái phiên Google và nút đăng nhập khiến giao diện bị rớt dòng nhiều tầng, chiếm hơn 22% chiều cao màn hình điện thoại.
- **Nhiều vùng chạm dưới chuẩn `44×44px` trên cảm ứng**: Các nút chọn tiền tố `01_Idea / 02_Draft / 03_Final`, nút thao tác nhanh trên thẻ tài sản Media (`Xem trước`, `Tải ảnh`, `Xóa`), nút đóng/mở phụ và thanh cuộn ngang 11 tab dưới đáy có chiều cao chỉ `24px–32px`, dễ bấm nhầm trên điện thoại.
- **Lạm dụng nhãn đóng khung (Pill/Badge Clutter) & lồng thẻ nhiều lớp (Cards-within-Cards)**: Các thông tin tĩnh (như định dạng đầu ra, hạn mức dung lượng, trạng thái thư mục, nhãn bước chuyển tiếp) đều đóng khung viền màu cạnh các nút bấm thật, làm mờ ranh giới giữa nhãn thông tin và nút hành động chính (Primary CTA).
- **Drawer chi tiết Lịch & Media Studio thiếu bố cục thích ứng đa mốc**: Trên màn hình `360px–768px`, Drawer trượt ngang và khu vực Canvas/Timeline chia cột ngang gây hẹp vùng thao tác; trong khi ở màn hình `1920px`, vùng làm việc chưa tận dụng tốt bố cục 2 cột song song để giảm cuộn dọc.

### Bảng Vấn Đề Chi Tiết Theo Mốc Màn Hình

| Màn hình / Khu vực | Vấn đề ghi nhận | Mức độ | Giải pháp đề xuất |
| :--- | :--- | :--- | :--- |
| **Toàn cục (`360px` Mobile)** | Tổng chiều cao Banner cảnh báo + Header nhiều dòng + Bottom Nav vượt quá 22% viewport; thanh điều hướng đáy cuộn ngang 11 tab gây khuất các tab cuối. | **Cao** | Gom Header Mobile thành 1 hàng gọn (`56px`): Logo/Kênh đang chọn + Nút Tìm kiếm/Tài khoản; áp dụng **Bottom Nav 4 tab + nút Mở thêm (Bottom Sheet)**; giới hạn tổng vùng cố định `≤ 15%` viewport. |
| **Khối Google Drive (`360px` – `1280px`)** | Luôn hiển thị 5 badge trạng thái, đường dẫn 4 cấp, 4 thẻ progress bar thư mục con và thanh ETA, đẩy thẻ Agent chính xuống nửa dưới màn hình. | **Cao** | **Thu gọn mặc định thành 1 thanh trạng thái mỏng (`44px–48px`)**: hiển thị trạng thái kết nối, tổng tệp đã đồng bộ, nút `Đồng bộ` và nút `Mở chi tiết (Accordion)`. Tự động mở thanh tiến trình khi đang tải tệp. |
| **Thẻ Agent trong Pipeline (`360px` – `1280px`)** | Tiêu đề bước đi kèm quá nhiều badge đóng khung và 4 nút ngang hàng (`Render Video`, `Xuất Audio/Video`, `Xem ngữ cảnh`, `Chạy Agent`), gây rớt dòng ở `360px` và tranh chấp thị giác với CTA chính. | **Cao** | Chuyển metadata tĩnh sang dạng chữ phẳng ngăn cách bằng dấu `·` (Zero-Pill Discipline); giữ **1 CTA chính duy nhất** (`Chạy Agent` / `Duyệt kết quả`), gom các hành động phụ (`Xem ngữ cảnh`, `Lịch sử`, `JSON`) vào menu phụ hoặc thanh công cụ thứ cấp. |
| **Touch Targets (`360px` & `768px`)** | Các nút chọn trạng thái `01_Idea`, nút lọc tuần, nút thao tác trên từng ô Media (`Preview`, `Download`, `Delete`) có diện tích chạm `26px–32px`. | **Cao** | Chuẩn hóa kích thước vùng chạm tối thiểu **`44×44px`** trên mobile/tablet (`min-h-11 min-w-11` hoặc đệm vùng chạm), tăng khoảng cách giữa các nút liền kề tối thiểu `8px`. |
| **Tab Lịch & Drawer sản xuất (`360px` & `768px`)** | Bảng lọc Lịch nội dung nhiều hàng nút; Drawer chi tiết ngày mở đè một phần hoặc chứa thanh 7 bước con cuộn chật, bên trong lại lồng nhiều thẻ con. | **Trung bình** | Trên `360px`: chuyển danh sách ngày thành **Card gọn theo tuần**, Drawer mở dạng **Full-screen Sheet** có thanh bước ghim cố định ở đầu và thanh CTA chính ghim ở đáy. Trên `768px`: lưới lịch 2 cột, Drawer rộng `85vw` tối đa `640px`. |
| **Media Studio (`360px` – `1280px`)** | Khu vực Prompt Pack, danh sách tài sản đã nhập, Canvas chữ Tiếng Việt và Timeline Video hiển thị nối đuôi nhau rất dài, phải cuộn nhiều lần mới tới phần kết xuất. | **Cao** | Chia thành **4 Sub-tab ngang rõ ràng** (`Tài sản & Prompt`, `Canvas Chữ Việt`, `Timeline Video`, `Đồng bộ & Xuất bản`); trên mobile xếp dọc Preview ở trên — Điều khiển ở dưới; trên laptop/desktop chia 2 cột cân đối. |
| **Desktop lớn (`1920px`)** | Khung nội dung giới hạn hoặc trải ngang một cột làm các dòng văn bản kịch bản quá dài (`> 100ch`), trong khi không gian ngang còn trống. | **Trung bình** | Mở rộng bố cục 2 cột thông minh ở `1920px`: cột trái hiển thị điều khiển bước & danh sách mục, cột phải hiển thị kết quả đầu ra / bản xem trước trực tiếp; giới hạn độ rộng dòng đọc văn bản ở `65ch–75ch`. |
| **Typography & Độ tương phản (Mọi màn hình)** | Một số nhãn phụ dùng `text-[10px]` màu xám nhạt (`text-slate-400`) trên nền sáng có độ tương phản `< 3.5:1`, khó đọc khi dùng ngoài trời hoặc phóng to 200%. | **Trung bình** | Nâng cỡ chữ tối thiểu lên `12px` (`0.75rem`), dùng `tabular-nums` cho toàn bộ số liệu/hạn mức/dung lượng, và nâng màu chữ phụ lên `text-slate-600` để đạt chuẩn **WCAG AA (`≥ 4.5:1`)**. |

---

## 2. Giải Pháp Thiết Kế Chi Tiết & Chiến Lược Responsive

### 2.1. Ba tiêu chí cốt lõi: Đẹp — Dễ dùng — Không rối mắt

1. **Đẹp (Visual Hierarchy & Design Tokens)**:
   - **Quy tắc màu sắc 60–30–10**:
     - `60%` Nền trung tính sạch (`#F8FAFC` / `#FFFFFF`) tạo không gian thoáng.
     - `30%` Bề mặt cấu trúc (`#F1F5F9`, đường viền mảnh `1px solid #E2E8F0`, chữ chính `#0F172A`, chữ phụ `#475569`).
     - `10%` Màu nhấn chủ đạo (`#0F172A` cho CTA chính, `#4F46E5` cho trạng thái đồng bộ Drive/AI đang chạy, `#059669` cho Đã duyệt/Hoàn tất, `#D97706` cho Chờ duyệt/Cảnh báo, `#E11D48` cho Lỗi).
   - **Typography & Số liệu thẳng hàng**:
     - Phân cấp chữ rõ ràng với `clamp()` linh hoạt: Tiêu đề khu vực `clamp(1.125rem, 1.5vw, 1.375rem)` (`font-semibold`), nội dung đọc `0.9375rem–1rem` (`15px–16px`, `leading-relaxed`), nhãn phụ tối thiểu `0.75rem` (`12px`).
     - Bắt buộc `font-mono tabular-nums` cho mọi bộ đếm hạn mức Gemini (`0/40`), dung lượng Google Drive (`0 B / 500 MB`), thời gian đếm ngược phiên và thời lượng video.
   - **Độ sâu 1 lớp (Single-Elevation Depth)**: Loại bỏ các hộp viền lồng trong hộp viền; sử dụng khoảng trắng (`16px–24px`) và đường kẻ phân cách mảnh (`border-slate-200/80`) thay vì tạo nhiều lớp khung chồng chéo.

2. **Dễ dùng (Ergonomics & State Completeness)**:
   - **Vùng chạm chuẩn cảm ứng (`≥ 44×44px`)**: Toàn bộ nút điều hướng, nút chọn bước, nút thao tác Media và bộ lọc trên mobile/tablet đều có vùng chạm tối thiểu `44×44px`.
   - **Đầy đủ 5 trạng thái tương tác**: Mọi thành phần đều có trạng thái `Hover`, `Focus-visible` (viền `ring-2 ring-indigo-500 ring-offset-2` rõ nét khi dùng bàn phím), `Loading` (khung xương giữ nguyên kích thước chống nhảy layout), `Empty` (hướng dẫn ngắn gọn kèm 1 nút hành động) và `Error` (thông báo tiếng Việt rõ nguyên nhân kèm nút thử lại).
   - **1 CTA chính duy nhất mỗi khu vực**: Tại mỗi thẻ bước Agent hoặc mỗi ngăn kéo sản xuất, chỉ có 1 nút hành động mang nền đặc nổi bật (ví dụ `Chạy Agent` hoặc `Duyệt kết quả`); tất cả tác vụ bổ trợ chuyển sang kiểu nút viền nhẹ (Ghost/Secondary) hoặc nằm trong menu `Tùy chọn thêm`.

3. **Không rối mắt (Progressive Disclosure & Decluttering)**:
   - **Thu gọn khối Google Drive thành 1 dòng trạng thái**: Giảm ngay ~240px chiều cao chiếm chỗ trên màn hình `Pipeline` và `Lịch nội dung`. Khi người dùng cần xem chi tiết 4 thư mục con (`01_Hinh_Anh`, `02_Video`, `03_Am_Thanh`, `04_Phu_De`) hoặc đổi tiền tố `01_Idea / 02_Draft / 03_Final`, chỉ cần bấm nút `Chi tiết Drive` để mở nhẹ nhàng tại chỗ.
   - **Kỷ luật Zero-Pill cho Metadata tĩnh**: Chuyển các nhãn thông tin tĩnh (như loại kênh, định dạng văn bản/video, mô tả bước kế tiếp) thành dòng chữ gọn ngăn cách bởi dấu chấm giữa `·`, giữ lại khung pill chỉ cho các nút lọc có thể bấm được.
   - **Ẩn chi tiết phụ theo ngữ cảnh**: Phần "Hướng dẫn cách dùng Output" và "Chuyển nhanh sang 9 Agent Giai đoạn B·C·D" được thu gọn thành thanh Accordion gọn ở cuối trang thay vì trải dài toàn bộ thẻ.

---

### 2.2. Chiến lược Responsive theo 4 Breakpoint (Mobile-First)

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ 1. MOBILE (360px - 767px)                                                     │
│ ┌───────────────────────────────────────────────────────────────────────────┐ │
│ │ Top Bar (56px): [Logo/Kênh Dropdown]                [Quota] [Google Auth] │ │
│ ├───────────────────────────────────────────────────────────────────────────┤ │
│ │ Drive Status Strip (44px - Thu gọn 1 dòng): [● Drive: 0/0 tệp]  [Mở rộng] │ │
│ ├───────────────────────────────────────────────────────────────────────────┤ │
│ │ Main Viewport (1 cột dọc, cuộn tự nhiên, padding 12px-16px):              │ │
│ │  • Step Selector: Thanh pill ngang cuộn mượt (1. Research -> 3. Planner)  │ │
│ │  • Active Agent Card: Tiêu đề + 1 CTA chính + Kết quả chia tab Core/Plat │ │
│ │  • Media Studio: Chia 4 Sub-tab, xếp dọc [Preview trên] / [Controls dưới] │ │
│ ├───────────────────────────────────────────────────────────────────────────┤ │
│ │ Bottom Nav (60px + safe-area): [Pipeline] [Lịch] [Tổng quan] [Kênh] [Thêm]│ │
│ └───────────────────────────────────────────────────────────────────────────┘ │
│                                                                               │
│ 2. TABLET (768px - 1279px)                                                    │
│ ┌──────┬────────────────────────────────────────────────────────────────────┐ │
│ │ Icon │ Top Bar: [Channel Studio] [Tìm kiếm & Chọn kênh] [Quota] [Account] │ │
│ │ Rail ├────────────────────────────────────────────────────────────────────┤ │
│ │ 64px │ Drive Status Strip (1 dòng, bấm mở lưới 2x2 thư mục con)           │ │
│ │ (11  ├────────────────────────────────────────────────────────────────────┤ │
│ │ tab) │ Main Viewport (Lưới 2 cột cho Output Core/Platform & Lịch 30 ngày) │ │
│ │      │ Drawer chi tiết ngày mở dạng trượt bên phải (rộng 85vw, max 640px) │ │
│ └──────┴────────────────────────────────────────────────────────────────────┘ │
│                                                                               │
│ 3. LAPTOP (1280px - 1919px) & 4. DESKTOP LỚN (1920px+)                        │
│ ┌───────────┬───────────────────────────────────────────────────────────────┐ │
│ │ Sidebar   │ Top Bar 3 Vùng: [Thương hiệu] — [Tìm & Chọn Kênh] — [Tài khoản]│ │
│ │ 224px     ├───────────────────────────────────────────────────────────────┤ │
│ │ (Thu gọn  │ Drive Status Bar (1 dòng gọn; tự bung khi tải tệp / bấm mở)   │ │
│ │ được về   ├──────────────────────────────┬────────────────────────────────┤ │
│ │ 56px)     │ Cột Trái (Điều phối & Input) │ Cột Phải (Output & Media)      │ │
│ │           │ • Chọn bước & Ghi chú chạy   │ • Hiển thị song song Lớp Core  │ │
│ │           │ • Danh sách Lịch / Tài sản   │   & Lớp Nền tảng / Media Studio│ │
│ └───────────┴──────────────────────────────┴────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Mốc `360px` (Điện thoại dọc & ngang)**:
  - **Top Header**: Thu gọn còn 1 hàng cao `52px–56px` gồm bộ chọn kênh nhanh, nút tìm kiếm kênh (mở modal/dropdown toàn chiều ngang) và nút tài khoản/hạn mức rút gọn.
  - **Bottom Navigation Bar**: Cố định 5 nút đều nhau (`grid-cols-5 h-15 pb-[env(safe-area-inset-bottom)]`) gồm 4 tab chính + nút `Thêm` mở Bottom Sheet có thanh kéo (Grab Handle) cho 7 tab phụ.
  - **Drawer Lịch & Media Studio**: Chuyển thành Full-screen Sheet (`inset-0`) với thanh tiêu đề + chọn bước ghim trên cùng và nút hành động chính ghim dưới đáy.
- **Mốc `768px` (Tablet dọc/ngang)**:
  - **Điều hướng chính**: Thanh **Icon Rail `64px`** bên trái hiển thị biểu tượng + nhãn ngắn (hoặc mở rộng `224px`), giải phóng không gian đáy màn hình.
  - **Bố cục lưới**: Lịch nội dung, Thư viện thắng, Hồ sơ nền tảng và 4 thư mục Google Drive (khi mở rộng) hiển thị **lưới 2 cột (`grid-cols-2 gap-3`)**.
- **Mốc `1280px` (Laptop tiêu chuẩn)**:
  - **Sidebar trái**: Mở rộng đầy đủ `224px` (có nút thu gọn về `56px`).
  - **Pipeline & Output Viewer**: Hiển thị song song 2 cột (`Lớp Core` bên trái — `Lớp Nền tảng` bên phải); trong Media Studio, khung Canvas/Video Preview nằm bên trái và bảng thiết lập chữ/timeline nằm bên phải.
- **Mốc `1920px` (Desktop màn hình rộng)**:
  - **Khung làm việc tối đa `1760px` căn giữa**: Trong tab `Lịch nội dung` và `Pipeline`, cho phép hiển thị song song danh sách/bộ điều khiển và khung kết quả chi tiết mà không làm dòng chữ vượt quá `75ch`.

---

## 3. Kế Hoạch Triển Khai Theo 4 Giai Đoạn (Ưu Tiên Tác Động Lớn — Công Sức Nhỏ Trước)

### Giai đoạn 1: Thu gọn Khối Google Drive & Tinh giản Khung Điều Hướng (Quick Wins — Tác động lớn nhất)
*Mục tiêu: Giải phóng ngay không gian màn hình đầu tiên (Above the Fold) và chuẩn hóa điều hướng Mobile.*
- [ ] **Chuyển khối Google Drive (`ChannelDriveStructureBanner`) sang chế độ thu gọn 1 dòng mặc định**:
  - Khi thu gọn: Hiển thị trên 1 hàng duy nhất gồm biểu tượng Drive, trạng thái kết nối, số tệp đã đồng bộ / tổng dung lượng (`tabular-nums`), nút `Đồng bộ ngay` (nếu có tệp chờ) và nút `Chi tiết Drive (4 thư mục)`.
  - Tự động bung thanh tiến trình ETA khi đang có tiến trình tải tệp lên Drive (`uploadingCount > 0`), và cho phép người dùng bấm mở/đóng toàn bộ 4 thẻ thư mục con + bộ chọn tiền tố `01_Idea / 02_Draft / 03_Final` bất kỳ lúc nào.
- [ ] **Nâng cấp điều hướng Mobile (`360px–767px`) thành Bottom Nav 4 tab + Nút `Thêm` (Bottom Sheet)**:
  - Hiển thị 4 tab dùng nhiều nhất (`Pipeline`, `Lịch nội dung`, `Tổng quan`, `Hồ sơ kênh`) + nút `Thêm` mở khay trượt chứa 7 tab còn lại với vùng chạm `≥ 44×44px` và hỗ trợ `safe-area-inset-bottom`.
- [ ] **Tinh giản Top Header & Banner trạng thái**:
  - Gom gọn các phần tử trên Header ở màn hình `< 768px` để không bị tràn hoặc rớt thành 3–4 dòng; đảm bảo tổng chiều cao vùng ghim cố định (Sticky Header + Bottom Nav) luôn `≤ 15%` chiều cao viewport.

### Giai đoạn 2: Làm Sạch Thẻ Pipeline & Chuẩn Hóa Phân Cấp Thị Giác (Zero-Pill & Single CTA)
*Mục tiêu: Giúp người dùng nhìn vào biết ngay bước nào đang chạy và nút nào cần bấm.*
- [ ] **Chuẩn hóa Header của Thẻ Agent (`PipelineView`)**:
  - Giữ lại **1 CTA chính nổi bật** (`Chạy Agent` hoặc `Duyệt kết quả`); gom các nút `Xem ngữ cảnh đã gửi`, `Lịch sử phiên bản`, `Xem JSON` vào cụm công cụ phụ nhẹ nhàng.
  - Thay các badge thông tin tĩnh rườm rà bằng dòng metadata chữ phẳng ngăn cách bởi dấu `·`.
- [ ] **Thu gọn khu vực phụ trong Pipeline**:
  - Đặt khối "Chuyển nhanh sang 9 Agent Giai đoạn B·C·D" vào khung có thể thu gọn/mở rộng gọn gàng và tối ưu lưới `1 → 2 → 3` cột theo kích thước màn hình.

### Giai đoạn 3: Tối Ưu Lịch Nội Dung 30 Ngày, Drawer Sản Xuất & Media Studio Đa Thiết Bị
*Mục tiêu: Đảm bảo thao tác biên tập kịch bản, kết xuất ảnh chữ Tiếng Việt và dựng video mượt mà trên cả điện thoại lẫn máy tính.*
- [ ] **Tối ưu bộ lọc Lịch nội dung & Danh sách ngày (`CalendarAndProductionView`)**:
  - Gom các bộ lọc phụ (Nguồn tạo, Xung đột, Ngày trống, Cỡ trang) vào nút `Bộ lọc nâng cao` trên mobile, chỉ giữ thanh tìm kiếm và chọn Tuần (`Tất cả`, `Tuần 1–4`) ở hàng chính.
- [ ] **Tối ưu Drawer chi tiết mục lịch & Media Studio (`MediaStudioWorkspace`)**:
  - Trên mobile (`< 768px`): Drawer mở toàn màn hình có thanh chọn bước (`4 → 7b`) cuộn ngang mượt với vùng bấm `≥ 44px`.
  - Trong Media Studio: Sắp xếp gọn theo 4 Sub-tab (`Tài sản & Prompt`, `Canvas Chữ Việt`, `Timeline Video`, `Đồng bộ & Xuất bản`); xếp dọc khung xem trước Canvas/Video ở trên và bảng điều khiển ở dưới trên màn hình nhỏ, tự chuyển sang 2 cột song song từ `1024px` trở lên.
  - Đảm bảo các nút trên mỗi thẻ tài sản Media (`Xem trước Lightbox`, `Tải ảnh`, `Xóa`) có kích thước chạm chuẩn `44×44px` trên cảm ứng.

### Giai đoạn 4: Chuẩn Hóa Typography, WCAG AA, Bàn Phím & Màn Hình Lớn `1920px`
*Mục tiêu: Hoàn thiện độ sắc nét thẩm mỹ, khả năng tiếp cận (Accessibility) và trải nghiệm màn hình rộng.*
- [ ] **Kiểm soát Typography & Tương phản WCAG AA**:
  - Loại bỏ cỡ chữ quá nhỏ dưới `11px` cho nội dung quan trọng; nâng độ tương phản chữ phụ đạt `≥ 4.5:1`; áp dụng `tabular-nums` cho toàn bộ con số thống kê.
- [ ] **Hỗ trợ điều hướng bàn phím & Phóng to 200%**:
  - Bổ sung `focus-visible:ring-2` đồng nhất, hỗ trợ `Escape` đóng tuần tự từng lớp (Lightbox → Modal → Drawer) và kiểm tra không vỡ khung khi phóng to chữ 200%.
- [ ] **Tối ưu bố cục màn hình lớn (`1920px`)**:
  - Mở rộng khung làm việc lên `max-w-[1760px]` với tỷ lệ cột cân đối để tận dụng không gian ngang mà vẫn giữ chiều rộng dòng văn bản dễ đọc (`65ch–75ch`).

---

## 4. Danh Sách Kiểm Thử Chất Lượng (QA Checklist) Theo Từng Kích Thước Màn Hình

### A. Kiểm thử ở mốc `360px × 800px` (Mobile dọc & xoay ngang)
- [ ] Không xuất hiện thanh cuộn ngang toàn trang (`document.documentElement.scrollWidth <= 360`).
- [ ] Tổng chiều cao Header cố định và Bottom Nav nằm trong giới hạn cho phép, để dành tối소 80%–85% diện tích cho nội dung cuộn.
- [ ] Bottom Nav hiển thị đúng 4 tab chính + nút `Thêm`; bấm `Thêm` mở Bottom Sheet chứa đủ 7 tab còn lại và chuyển tab chính xác.
- [ ] Khối Google Drive thu gọn thành 1 dòng trạng thái; bấm mở xem được đủ 4 thư mục con và bấm đóng thu gọn lại mượt mà.
- [ ] Mọi nút bấm chính, tab chuyển bước và nút thao tác Media đạt chiều cao/rộng vùng chạm tối thiểu `44×44px`.
- [ ] Mở chi tiết một ngày trong Lịch và mở Media Studio (Canvas / Timeline / Lightbox) hiển thị gọn theo 1 cột dọc, không bị cắt khuất nút `Kết xuất` hay `Tải ảnh`.

### B. Kiểm thử ở mốc `768px × 1024px` (Tablet)
- [ ] Thanh điều hướng tự động chuyển sang Icon Rail / Sidebar gọn bên trái, ẩn Bottom Nav di động.
- [ ] Lưới thẻ thư mục Google Drive (khi mở), danh sách Lịch nội dung và khung so sánh đầu ra hiển thị đúng bố cục 2 cột cân đối.
- [ ] Drawer chi tiết mục lịch mở trượt bên phải với chiều rộng hợp lý, đóng mở mượt và không làm kẹt cuộn trang.

### C. Kiểm thử ở mốc `1280px × 800px` (Laptop tiêu chuẩn)
- [ ] Sidebar 11 tab hiển thị đầy đủ nhãn và thu gọn/mở rộng (`224px ↔ 56px`) tức thì.
- [ ] Ngay khi mở tab `Pipeline`, người dùng nhìn thấy ngay thanh chọn bước 1–3, dòng trạng thái Drive gọn và toàn bộ phần đầu của thẻ Agent đang chọn mà không phải cuộn qua khối thư mục dài.
- [ ] Khung kết quả `UniversalOutputViewer` hiển thị song song 2 cột (`Lớp Core` & `Lớp Nền tảng`) rõ ràng, dễ đối chiếu.

### D. Kiểm thử ở mốc `1920px × 1080px` (Desktop lớn)
- [ ] Bố cục căn giữa hài hòa (`max-w-[1760px]`), không bị hiện tượng "thẻ nhỏ trôi giữa màn hình trống" cũng không kéo giãn dòng văn bản kịch bản quá dài.
- [ ] Media Studio hiển thị song song vùng Preview Canvas/Video lớn bên trái và các bảng thông số/Timeline bên phải.

### E. Kiểm thử Accessibility, Hiệu năng & Toàn vẹn Nghiệp vụ
- [ ] **Độ tương phản WCAG AA**: Mọi văn bản chính và phụ đạt tỷ lệ tương phản `≥ 4.5:1` (văn bản lớn `≥ 3:1`), không dùng riêng màu sắc để báo trạng thái mà luôn kèm nhãn chữ/biểu tượng.
- [ ] **Điều hướng bàn phím**: Phím tắt `Ctrl+K / Cmd+K` mở tìm kiếm kênh; phím `Tab` di chuyển qua các nút có viền focus rõ ràng; phím `Escape` đóng đúng lớp modal/lightbox đang mở trên cùng.
- [ ] **Phóng to 200% & Zero Layout Shift (CLS)**: Khi zoom trình duyệt 200%, các cụm nút tự động xuống dòng an toàn (`flex-wrap`), chữ không đè lên nhau; ảnh/video preview và khung xương loading giữ cố định tỷ lệ khung hình.
- [ ] **Bảo toàn 100% kiểm thử tự động**: Toàn bộ unit tests hiện có (`79/79` tests) và các `data-testid` quan trọng vẫn hoạt động nguyên vẹn.
