import { auth, FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID } from '../firebase';
import { AgentOutput } from '../../types/domain';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  VietnameseMessage?: string;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export interface FirestoreErrorTranslationContext {
  operationType?: OperationType | string;
  path?: string | null;
  emailVerified?: boolean | null;
  userId?: string | null;
}

export type FirestoreHealthMode = 'ok' | 'degraded';

export interface FirestoreHealthState {
  mode: FirestoreHealthMode;
  ok?: boolean;
  message?: string;
  lastErrorMessage?: string | null;
  lastErrorCode?: string | null;
  lastErrorAt?: string | null;
  unsavedOutputsCount: number;
}

const UNSAVED_OUTPUTS_BUFFER_KEY = 'channel_studio_unsaved_outputs_buffer_v1';

let currentHealthMode: FirestoreHealthMode = 'ok';
let currentHealthMessage = 'Kết nối máy chủ Firestore hoạt động bình thường';
let lastErrorCode: string | undefined;
let lastErrorAt: string | undefined;

const healthListeners = new Set<(state: FirestoreHealthState) => void>();

interface UnwrappedErrorPayload {
  rawCode: string;
  rawMessage: string;
  operationType?: string;
  path?: string | null;
  emailVerified?: boolean | null;
  userId?: string | null;
}

function unwrapErrorPayload(error: unknown): UnwrappedErrorPayload {
  if (!error) {
    return { rawCode: '', rawMessage: '' };
  }

  let rawCode = '';
  if (typeof error === 'object' && error !== null && 'code' in error) {
    rawCode = String((error as { code?: unknown }).code || '').trim();
  }

  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message?: unknown }).message || '')
      : String(error);

  // Kiểm tra nếu error.message là chuỗi JSON của FirestoreErrorInfo do handleFirestoreError ném ra
  if (rawMessage.startsWith('{') && rawMessage.endsWith('}')) {
    try {
      const parsed = JSON.parse(rawMessage) as Partial<FirestoreErrorInfo> & {
        code?: string;
      };
      if (parsed && (typeof parsed.error === 'string' || typeof parsed.VietnameseMessage === 'string')) {
        return {
          rawCode: rawCode || String(parsed.code || ''),
          rawMessage: String(parsed.error || rawMessage),
          operationType: parsed.operationType,
          path: parsed.path ?? null,
          emailVerified: parsed.authInfo?.emailVerified ?? null,
          userId: parsed.authInfo?.userId ?? null
        };
      }
    } catch {
      // Không phải JSON hợp lệ, xử lý như chuỗi thông thường
    }
  }

  return { rawCode, rawMessage };
}

export function extractFirestoreErrorCode(error: unknown): string {
  if (!error) return 'unknown';

  const { rawCode, rawMessage } = unwrapErrorPayload(error);

  if (rawCode) {
    const normalized = rawCode
      .replace(/^(firestore|firebase|storage)\//i, '')
      .toLowerCase();

    if (normalized === 'auth/popup-blocked' || normalized === 'popup-blocked') {
      return 'popup-blocked';
    }
    if (
      normalized === 'auth/popup-closed-by-user' ||
      normalized === 'popup-closed-by-user' ||
      normalized === 'auth/cancelled-popup-request'
    ) {
      return 'popup-closed-by-user';
    }
    if (normalized === 'auth/unauthorized-domain' || normalized === 'unauthorized-domain') {
      return 'unauthorized-domain';
    }
    if (
      normalized === 'auth/user-token-expired' ||
      normalized === 'auth/invalid-user-token' ||
      normalized === 'auth/requires-recent-login'
    ) {
      return 'unauthenticated';
    }
    if (normalized === 'auth/network-request-failed') {
      return 'unavailable';
    }
    if (normalized === 'auth/quota-exceeded' || normalized === 'quota-exceeded') {
      return 'resource-exhausted';
    }

    const cleanCode = normalized.replace(/^auth\//i, '');
    if (cleanCode) return cleanCode;
  }

  const msg = rawMessage;
  if (
    /permission-denied|permission_denied|Missing or insufficient permissions|false for '(create|update|delete|get|list|write)'/i.test(
      msg
    )
  ) {
    return 'permission-denied';
  }
  if (
    /quota-exceeded|resource-exhausted|resource_exhausted|Quota exceeded|maximum number of databases|Free daily (read|write) units/i.test(
      msg
    )
  ) {
    return 'resource-exhausted';
  }
  if (
    /unavailable|client is offline|network-request-failed|network error|failed to fetch|fetch failed/i.test(
      msg
    )
  ) {
    return 'unavailable';
  }
  if (/deadline-exceeded|deadline_exceeded|timed out|timeout/i.test(msg)) {
    return 'deadline-exceeded';
  }
  if (
    /unauthenticated|user-token-expired|invalid-user-token|requires-recent-login|auth token is expired/i.test(
      msg
    )
  ) {
    return 'unauthenticated';
  }
  if (/already-exists|already_exists|Document already exists/i.test(msg)) {
    return 'already-exists';
  }
  if (/not-found|not_found|No document to update|Document .* does not exist/i.test(msg)) {
    return 'not-found';
  }
  if (
    /failed-precondition|failed_precondition|requires an index|composite index|multiple tabs/i.test(
      msg
    )
  ) {
    return 'failed-precondition';
  }
  if (/aborted|transaction .* failed|cross-transaction contention/i.test(msg)) {
    return 'aborted';
  }
  if (
    /invalid-argument|invalid_argument|exceeds the maximum allowed size|1048576 bytes|Unsupported field value/i.test(
      msg
    )
  ) {
    return 'invalid-argument';
  }
  if (/out-of-range|out_of_range|maximum depth/i.test(msg)) {
    return 'out-of-range';
  }
  if (/cancelled|canceled|operation was cancelled/i.test(msg)) {
    return 'cancelled';
  }
  if (/data-loss|data_loss|corrupted/i.test(msg)) {
    return 'data-loss';
  }
  if (/unimplemented|not supported on this platform/i.test(msg)) {
    return 'unimplemented';
  }
  if (/internal error|internal_error|\binternal\b/i.test(msg)) {
    return 'internal';
  }
  if (/popup-blocked/i.test(msg)) {
    return 'popup-blocked';
  }
  if (/popup-closed-by-user|cancelled-popup-request/i.test(msg)) {
    return 'popup-closed-by-user';
  }
  if (/unauthorized-domain/i.test(msg)) {
    return 'unauthorized-domain';
  }

  return 'unknown';
}

function formatOperationContextVi(
  operationType?: string,
  path?: string | null
): string {
  const opLabels: Record<string, string> = {
    create: 'Tạo mới tài liệu',
    update: 'Cập nhật tài liệu',
    delete: 'Xóa tài liệu',
    list: 'Truy vấn danh sách',
    get: 'Đọc tài liệu',
    write: 'Ghi dữ liệu'
  };
  const opVi = operationType ? opLabels[operationType.toLowerCase()] || operationType : '';
  if (opVi && path) {
    return ` [Thao tác: ${opVi} · Đường dẫn: ${path}]`;
  }
  if (opVi) {
    return ` [Thao tác: ${opVi}]`;
  }
  if (path) {
    return ` [Đường dẫn: ${path}]`;
  }
  return '';
}

/**
 * Dịch mã lỗi Firestore & Firebase Auth sang thông báo tiếng Việt chi tiết,
 * chẩn đoán nguyên nhân cụ thể và gợi ý các bước hành động khắc phục rõ ràng cho người dùng (Mục 1d & Mục 4).
 */
export function translateFirestoreErrorToVietnamese(
  error: unknown,
  context?: FirestoreErrorTranslationContext
): string {
  const code = extractFirestoreErrorCode(error);
  const unwrapped = unwrapErrorPayload(error);
  const msg = unwrapped.rawMessage;

  const opType = context?.operationType || unwrapped.operationType;
  const targetPath = context?.path ?? unwrapped.path;
  const emailVerified =
    context?.emailVerified ??
    unwrapped.emailVerified ??
    auth?.currentUser?.emailVerified ??
    null;
  const userId =
    context?.userId ?? unwrapped.userId ?? auth?.currentUser?.uid ?? null;

  const contextSuffix = formatOperationContextVi(opType, targetPath);

  switch (code) {
    case 'permission-denied': {
      let specificCause =
        'Tài khoản chưa xác thực email (email_verified), mã chủ sở hữu (ownerId) của dữ liệu không khớp với tài khoản đang đăng nhập, hoặc dữ liệu gửi lên vi phạm quy tắc bảo mật.';
      if (userId === null && unwrapped.userId === null && !auth?.currentUser) {
        specificCause =
          'Bạn chưa đăng nhập Google hoặc phiên xác thực đã mất nên quy tắc bảo mật chặn thao tác đọc/ghi đám mây.';
      } else if (emailVerified === false) {
        specificCause =
          'Tài khoản Google của bạn chưa xác minh email (email_verified = false), trong khi quy tắc bảo mật yêu cầu tài khoản đã xác minh.';
      } else if (targetPath) {
        specificCause = `Tài liệu tại "${targetPath}" thuộc quyền sở hữu (ownerId) của phiên khác hoặc thiếu trường bắt buộc theo quy tắc bảo mật.`;
      }

      return (
        `Từ chối quyền truy cập Firestore (permission-denied)${contextSuffix}: ${specificCause} ` +
        `Cách khắc phục: (1) Bấm 'Đăng xuất' rồi 'Đăng nhập Google' lại bằng tài khoản đã xác minh email; ` +
        `(2) Mở tab 'Tình trạng' → bấm nút 'Kiểm toán Quyền sở hữu (Audit Ownership)' để đồng bộ lại ownerId của kênh và lịch về tài khoản hiện tại; ` +
        `(3) Mở tab 'Sao lưu' để xuất file JSON dự phòng nếu cần chuyển dữ liệu giữa các tài khoản.`
      );
    }

    case 'resource-exhausted': {
      const isReadQuota = /Free daily read units/i.test(msg);
      const isWriteQuota = /Free daily write units/i.test(msg);
      const isMaxDatabases = /maximum number of databases per project/i.test(msg);

      if (isMaxDatabases) {
        return (
          `Vượt giới hạn số lượng cơ sở dữ liệu Firestore trên dự án (resource-exhausted)${contextSuffix}. ` +
          `Cách khắc phục: Mở bảng điều khiển Firebase Console để xóa các cơ sở dữ liệu không sử dụng hoặc chọn một dự án Google Cloud/Firebase khác.`
        );
      }

      const quotaKindVi = isReadQuota
        ? 'hạn mức đọc miễn phí trong ngày (50.000 lượt đọc/ngày)'
        : isWriteQuota
        ? 'hạn mức ghi miễn phí trong ngày (20.000 lượt ghi/ngày)'
        : 'hạn mức đọc/ghi miễn phí trong ngày của gói Spark';

      const hasValidProject =
        FIREBASE_PROJECT_ID &&
        FIREBASE_PROJECT_ID !== 'remixed-project-id' &&
        !FIREBASE_PROJECT_ID.includes('placeholder');
      const upgradeLinkHint =
        isReadQuota && hasValidProject
          ? ` Bạn có thể kiểm tra hoặc nâng cấp hạn mức tại: https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIRESTORE_DATABASE_ID}/data?openUpgradeDialog=true .`
          : ' Chi tiết bảng giá & hạn mức gói Spark xem tại: https://firebase.google.com/pricing#cloud-firestore .';

      return (
        `Vượt hạn mức Firestore trong ngày (resource-exhausted / Quota exceeded)${contextSuffix}: Dự án đã chạm ${quotaKindVi}. Hạn mức miễn phí sẽ đặt lại vào ngày hôm sau lúc 00:00 giờ Pacific (khoảng 14:00–15:00 giờ Việt Nam). ` +
        `Cách khắc phục: (1) Bạn cứ tiếp tục làm việc bình thường — mọi kết quả Agent mới đều được giữ an toàn trong bộ đệm khôi phục cục bộ (Local Recovery Buffer) và có thể bấm 'Đồng bộ lại lên Firestore' sau khi hạn mức đặt lại; ` +
        `(2) Mở ngay tab 'Sao lưu' → bấm 'Xuất bản sao lưu (.json)' để lưu toàn bộ dữ liệu về máy tính; ` +
        `(3) Hạn chế bấm 'Đồng bộ lại trạng thái' liên tục và ưu tiên dùng 'Cập nhật nhanh (1 lượt đọc)'.` +
        upgradeLinkHint
      );
    }

    case 'unavailable':
      return (
        `Máy chủ Firestore tạm thời không phản hồi hoặc thiết bị đang ngoại tuyến (unavailable)${contextSuffix}: Hệ thống đang tự động chuyển sang dùng bộ nhớ đệm cục bộ. ` +
        `Cách khắc phục: (1) Kiểm tra lại kết nối Wi-Fi/Internet hoặc tắt VPN/tường lửa đang chặn kết nối tới *.googleapis.com; ` +
        `(2) Tiếp tục soạn thảo bình thường (dữ liệu đã được lưu tạm trên trình duyệt); ` +
        `(3) Khi có mạng trở lại, bấm nút 'Đồng bộ lại lên Firestore' trên thanh cảnh báo màu vàng hoặc mở tab 'Sao lưu' để tải file JSON về máy.`
      );

    case 'deadline-exceeded':
      return (
        `Quá thời gian chờ phản hồi từ Firestore (deadline-exceeded)${contextSuffix}: Đường truyền mạng chậm hoặc khối lượng dữ liệu đồng bộ cùng lúc quá lớn. ` +
        `Cách khắc phục: (1) Kiểm tra tốc độ mạng rồi bấm 'Thử lại' hoặc 'Đồng bộ lại lên Firestore'; ` +
        `(2) Nếu đang lưu lịch 30 ngày hoặc kết quả dài, hãy đợi vài giây giữa các lần bấm lưu và xuất dự phòng file JSON tại tab 'Sao lưu'.`
      );

    case 'unauthenticated':
      return (
        `Phiên đăng nhập đã hết hạn hoặc chưa xác thực (unauthenticated)${contextSuffix}: Mã xác thực (ID Token) gửi tới Firestore không còn hiệu lực. ` +
        `Cách khắc phục: (1) Bấm nút 'Đăng xuất' ở góc phải phía trên rồi bấm 'Đăng nhập Google' để làm mới phiên đăng nhập; ` +
        `(2) Đảm bảo trình duyệt không chặn cookie hoặc bộ nhớ cục bộ của trang.`
      );

    case 'not-found':
      return (
        `Không tìm thấy tài liệu yêu cầu trên Firestore (not-found)${contextSuffix}: Kênh, mục lịch hoặc bản ghi này có thể đã bị xóa ở một thiết bị/tab khác hoặc chưa kịp khởi tạo trên đám mây. ` +
        `Cách khắc phục: (1) Bấm nút 'Đồng bộ lại trạng thái' hoặc chọn lại kênh trên thanh tiêu đề để làm mới danh sách; ` +
        `(2) Nếu tài liệu bị xóa nhầm, hãy vào tab 'Sao lưu' để nhập lại từ bản sao lưu JSON gần nhất.`
      );

    case 'already-exists':
      return (
        `Tài liệu đã tồn tại trên Firestore (already-exists)${contextSuffix}: Không thể tạo mới vì mã định danh (ID) này đã có sẵn trên đám mây. ` +
        `Cách khắc phục: (1) Bấm 'Đồng bộ lại trạng thái' để tải bản ghi hiện có về máy; ` +
        `(2) Thực hiện chỉnh sửa/cập nhật trên bản ghi đó thay vì tạo trùng mới.`
      );

    case 'failed-precondition': {
      const indexUrlMatch = msg.match(/https:\/\/console\.firebase\.google\.com[^\s"']+/i);
      if (/index/i.test(msg)) {
        const indexHint = indexUrlMatch
          ? ` Mở đường dẫn sau để tạo chỉ mục tự động: ${indexUrlMatch[0]} .`
          : '';
        return (
          `Truy vấn Firestore thiếu chỉ mục kết hợp (failed-precondition: requires an index)${contextSuffix}.${indexHint} ` +
          `Cách khắc phục: (1) Bấm vào liên kết tạo Composite Index trong Firebase Console (mất 1–2 phút để kích hoạt); ` +
          `(2) Trong lúc chờ, hãy dùng chế độ lọc mặc định hoặc tìm kiếm cục bộ ngay trên giao diện.`
        );
      }
      if (/multiple tabs|persistence/i.test(msg)) {
        return (
          `Xung đột bộ nhớ đệm ngoại tuyến giữa nhiều tab trình duyệt (failed-precondition)${contextSuffix}. ` +
          `Cách khắc phục: Đóng bớt các tab Channel Studio đang mở trùng lặp và tải lại trang hiện tại.`
        );
      }
      return (
        `Truy vấn Firestore thiếu chỉ mục hoặc xung đột trạng thái tài liệu (failed-precondition)${contextSuffix}. ` +
        `Cách khắc phục: (1) Đóng bớt các tab ứng dụng mở trùng lặp; (2) Bấm 'Đồng bộ lại trạng thái' để lấy phiên bản tài liệu mới nhất trước khi lưu.`
      );
    }

    case 'aborted':
      return (
        `Thao tác giao dịch Firestore bị hủy do xung đột ghi đồng thời (aborted)${contextSuffix}: Cùng một tài liệu đang bị cập nhật bởi hai tiến trình cùng lúc. ` +
        `Cách khắc phục: (1) Đợi 2–3 giây để tiến trình trước hoàn tất rồi bấm 'Thử lại' hoặc 'Đồng bộ lại lên Firestore'; ` +
        `(2) Tránh chỉnh sửa cùng một kênh hoặc mục lịch trên nhiều cửa sổ trình duyệt cùng lúc.`
      );

    case 'invalid-argument': {
      const isOversized = /exceeds the maximum allowed size|1048576|1\s*MB/i.test(msg);
      if (isOversized) {
        return (
          `Dữ liệu gửi lên vượt quá giới hạn kích thước 1MB mỗi tài liệu của Firestore (invalid-argument)${contextSuffix}. ` +
          `Cách khắc phục: (1) Không dán trực tiếp ảnh Base64, chuỗi âm thanh hay văn bản quá dài vào ô ghi chú; ` +
          `(2) Sử dụng khu vực Media Studio / Google Drive (2TB) để lưu trữ file ảnh, âm thanh, video nặng.`
        );
      }
      return (
        `Dữ liệu gửi lên Firestore không hợp lệ hoặc sai định dạng trường (invalid-argument)${contextSuffix}. ` +
        `Cách khắc phục: (1) Kiểm tra các trường bắt buộc trong hồ sơ kênh/lịch nội dung (không để giá trị rỗng hoặc quá giới hạn ký tự); ` +
        `(2) Xuất bản sao lưu JSON tại tab 'Sao lưu' rồi thử tải lại trang.`
      );
    }

    case 'out-of-range':
      return (
        `Giá trị hoặc phạm vi truy vấn vượt quá giới hạn cho phép của Firestore (out-of-range)${contextSuffix}. ` +
        `Cách khắc phục: Thu hẹp bộ lọc tìm kiếm, giảm số lượng mục tải cùng lúc hoặc làm mới lại trang.`
      );

    case 'cancelled':
      return (
        `Thao tác đồng bộ Firestore đã bị hủy trước khi hoàn tất (cancelled)${contextSuffix}. ` +
        `Cách khắc phục: Nếu bạn vẫn muốn lưu thay đổi, hãy bấm 'Thử lại' hoặc 'Đồng bộ lại lên Firestore'.`
      );

    case 'data-loss':
      return (
        `Phát hiện lỗi toàn vẹn dữ liệu khi đọc/ghi Firestore (data-loss)${contextSuffix}. ` +
        `Cách khắc phục: (1) Mở ngay tab 'Sao lưu' → bấm 'Xuất bản sao lưu (.json)' để lưu trạng thái trên trình duyệt; ` +
        `(2) Khôi phục các bản ghi bị thiếu từ file JSON sao lưu trước đó.`
      );

    case 'unimplemented':
      return (
        `Thao tác hoặc truy vấn này không được hỗ trợ trên cấu hình Firestore hiện tại (unimplemented)${contextSuffix}. ` +
        `Cách khắc phục: Sử dụng chế độ đọc/lọc tiêu chuẩn trên ứng dụng hoặc cập nhật trình duyệt lên phiên bản mới nhất.`
      );

    case 'internal':
      return (
        `Lỗi nội bộ tạm thời từ phía máy chủ Google Cloud Firestore (internal)${contextSuffix}. ` +
        `Cách khắc phục: (1) Đợi khoảng 10–30 giây rồi bấm 'Đồng bộ lại lên Firestore'; ` +
        `(2) Dữ liệu của bạn vẫn an toàn trong bộ nhớ trình duyệt, có thể xuất file JSON tại tab 'Sao lưu' bất cứ lúc nào.`
      );

    case 'popup-blocked':
      return (
        `Trình duyệt đã chặn cửa sổ bật lên (Popup) khi đăng nhập Google (popup-blocked). ` +
        `Cách khắc phục: Bấm vào biểu tượng 'Đã chặn cửa sổ bật lên' (Popup blocked) trên thanh địa chỉ trình duyệt → chọn 'Luôn cho phép' cho trang này rồi bấm 'Đăng nhập Google' lại.`
      );

    case 'popup-closed-by-user':
      return (
        `Cửa sổ đăng nhập Google đã bị đóng trước khi hoàn tất xác thực (popup-closed-by-user). ` +
        `Cách khắc phục: Bấm lại nút 'Đăng nhập Google' và hoàn tất bước chọn tài khoản trong cửa sổ bật lên.`
      );

    case 'unauthorized-domain':
      return (
        `Tên miền hiện tại chưa được cấp phép trong danh sách Authorized Domains của Firebase Auth (unauthorized-domain). ` +
        `Cách khắc phục: Mở Firebase Console → Authentication → Settings → Authorized domains và thêm tên miền của ứng dụng vào danh sách cho phép.`
      );

    default: {
      const cleanRaw = (msg || 'Lỗi không xác định').slice(0, 240);
      return (
        `Lỗi thao tác Firestore (${cleanRaw})${contextSuffix}. ` +
        `Cách khắc phục: (1) Kiểm tra kết nối mạng và thử bấm 'Đồng bộ lại lên Firestore'; ` +
        `(2) Mở tab 'Tình trạng' → 'Kiểm toán Quyền sở hữu' nếu nghi ngờ lệch quyền tài khoản; ` +
        `(3) Mở tab 'Sao lưu' để xuất file JSON bảo vệ dữ liệu trước khi tải lại trang.`
      );
    }
  }
}

export function getUnsavedOutputsBuffer(): AgentOutput[] {
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(UNSAVED_OUTPUTS_BUFFER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed as AgentOutput[];
        }
      }
    }
  } catch {
    // ignore
  }
  return [];
}

function saveUnsavedOutputsBuffer(list: AgentOutput[]): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(UNSAVED_OUTPUTS_BUFFER_KEY, JSON.stringify(list));
    }
  } catch {
    // ignore
  }
}

export function enqueueUnsavedAgentOutput(
  output: AgentOutput,
  customError?: unknown
): AgentOutput[] {
  const existing = getUnsavedOutputsBuffer().filter((item) => item.id !== output.id);
  const next = [output, ...existing];
  saveUnsavedOutputsBuffer(next);
  markFirestoreDegraded(
    customError || new Error('unavailable'),
    `Chế độ dự phòng (degraded): Có ${next.length} kết quả Agent đã lưu tạm trên trình duyệt chờ đồng bộ lên Firestore.`
  );
  return next;
}

export function removeUnsavedAgentOutput(outputId: string): AgentOutput[] {
  const next = getUnsavedOutputsBuffer().filter((item) => item.id !== outputId);
  saveUnsavedOutputsBuffer(next);
  if (next.length === 0 && currentHealthMode === 'degraded') {
    markFirestoreHealthy('Đã đồng bộ toàn bộ kết quả dự phòng lên Firestore thành công.');
  } else {
    notifyHealthListeners();
  }
  return next;
}

export function clearUnsavedOutputsBuffer(): void {
  saveUnsavedOutputsBuffer([]);
  notifyHealthListeners();
}

function notifyHealthListeners(): void {
  const state = getFirestoreHealthState();
  for (const listener of healthListeners) {
    try {
      listener(state);
    } catch {
      // ignore
    }
  }
}

export function markFirestoreDegraded(error: unknown, customMessage?: string): FirestoreHealthState {
  currentHealthMode = 'degraded';
  lastErrorCode = extractFirestoreErrorCode(error);
  lastErrorAt = new Date().toISOString();
  currentHealthMessage = customMessage || translateFirestoreErrorToVietnamese(error);
  notifyHealthListeners();
  return getFirestoreHealthState();
}

export function markFirestoreHealthy(message?: string): FirestoreHealthState {
  const pendingCount = getUnsavedOutputsBuffer().length;
  if (pendingCount > 0) {
    currentHealthMode = 'degraded';
    currentHealthMessage = `Kết nối đã khôi phục nhưng còn ${pendingCount} kết quả Agent lưu tạm chờ đồng bộ.`;
  } else {
    currentHealthMode = 'ok';
    currentHealthMessage = message || 'Kết nối máy chủ Firestore hoạt động bình thường';
  }
  notifyHealthListeners();
  return getFirestoreHealthState();
}

export function getFirestoreHealthState(): FirestoreHealthState {
  const unsavedOutputsCount = getUnsavedOutputsBuffer().length;
  return {
    mode: unsavedOutputsCount > 0 ? 'degraded' : currentHealthMode,
    ok: currentHealthMode === 'ok' && unsavedOutputsCount === 0,
    message: currentHealthMessage,
    lastErrorMessage: currentHealthMessage,
    lastErrorCode,
    lastErrorAt,
    unsavedOutputsCount
  };
}

export function subscribeFirestoreHealth(
  listener: (state: FirestoreHealthState) => void
): () => void {
  healthListeners.add(listener);
  return () => {
    healthListeners.delete(listener);
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const vnMessage = translateFirestoreErrorToVietnamese(error, {
    operationType,
    path,
    emailVerified: auth.currentUser?.emailVerified ?? null,
    userId: auth.currentUser?.uid ?? null
  });
  markFirestoreDegraded(error, vnMessage);

  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    VietnameseMessage: vnMessage,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email
        })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
