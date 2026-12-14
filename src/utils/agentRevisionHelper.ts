import type { AgentId, AgentOutput } from '../types/domain';

export interface RevisionSnapshotPayload {
  base_version: number;
  previous_notes?: string;
  core?: Record<string, unknown>;
  platform?: Record<string, unknown>;
  truncated?: boolean;
}

export interface RevisionRequestPayload {
  user_notes: string;
  base_version?: number;
  instruction: string;
}

export interface BuildRevisionContextResult {
  revisionRequest: RevisionRequestPayload | null;
  previousVersionSnapshot: RevisionSnapshotPayload | null;
}

const DEFAULT_MAX_SNAPSHOT_CHARS = 7500;
const MAX_STRING_LEN_IN_SNAPSHOT = 700;
const MAX_ARRAY_ITEMS_IN_SNAPSHOT = 12;

function compactValueForRevisionSnapshot(
  value: unknown,
  depth = 0
): { value: unknown; truncated: boolean } {
  if (value === null || value === undefined) {
    return { value: undefined, truncated: false };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return { value: undefined, truncated: false };
    if (trimmed.length > MAX_STRING_LEN_IN_SNAPSHOT) {
      return {
        value: `${trimmed.slice(0, MAX_STRING_LEN_IN_SNAPSHOT)}…`,
        truncated: true
      };
    }
    return { value: trimmed, truncated: false };
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return { value, truncated: false };
  }
  if (depth >= 5) {
    return { value: undefined, truncated: true };
  }
  if (Array.isArray(value)) {
    let truncated = value.length > MAX_ARRAY_ITEMS_IN_SNAPSHOT;
    const out: unknown[] = [];
    for (const item of value.slice(0, MAX_ARRAY_ITEMS_IN_SNAPSHOT)) {
      const compacted = compactValueForRevisionSnapshot(item, depth + 1);
      if (compacted.truncated) truncated = true;
      if (compacted.value !== undefined) {
        out.push(compacted.value);
      }
    }
    return {
      value: out.length > 0 ? out : undefined,
      truncated
    };
  }
  if (typeof value === 'object') {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    let truncated = false;
    for (const key of Object.keys(src)) {
      // Loại bỏ metadata thừa, ảnh base64 hoặc blob nặng khỏi bản chụp đối chiếu
      if (
        key === 'assumptions' ||
        key === 'verify_next' ||
        key === 'sources' ||
        key === 'contextSent' ||
        key === 'manual_edit_meta' ||
        key === 'manual_import_meta' ||
        key.toLowerCase().includes('base64') ||
        key.toLowerCase().includes('dataurl')
      ) {
        continue;
      }
      const compacted = compactValueForRevisionSnapshot(src[key], depth + 1);
      if (compacted.truncated) truncated = true;
      if (compacted.value !== undefined) {
        out[key] = compacted.value;
      }
    }
    return {
      value: Object.keys(out).length > 0 ? out : undefined,
      truncated
    };
  }
  return { value: undefined, truncated: false };
}

/**
 * Xây dựng gói yêu cầu chỉnh sửa (`revision_request`) và bản chụp gọn phiên bản trước
 * (`previous_version_snapshot`) để nhúng vào thẻ `<task>` khi người dùng chạy lại Agent kèm ghi chú.
 *
 * Bảo đảm:
 * - Chỉ tạo `revision_request` khi `notes.trim()` khác rỗng.
 * - Chỉ tạo `previous_version_snapshot` khi vừa có ghi chú vừa có phiên bản trước hợp lệ.
 * - Giới hạn dung lượng chặt trong `maxSnapshotChars` để không bao giờ vượt ngưỡng `MAX_INPUT_CHARS`.
 */
export function buildRevisionContextPayload(params: {
  notes: string;
  previousOutput?: AgentOutput | null;
  maxSnapshotChars?: number;
}): BuildRevisionContextResult {
  const cleanNotes = String(params.notes || '').trim();
  if (!cleanNotes) {
    return {
      revisionRequest: null,
      previousVersionSnapshot: null
    };
  }

  const prev = params.previousOutput || null;
  const maxChars = Math.max(1200, params.maxSnapshotChars ?? DEFAULT_MAX_SNAPSHOT_CHARS);

  if (!prev || !prev.result || typeof prev.result !== 'object') {
    return {
      revisionRequest: {
        user_notes: cleanNotes,
        instruction:
          'Đây là yêu cầu/trọng tâm bổ sung trực tiếp từ người vận hành kênh. Hãy ưu tiên đáp ứng đầy đủ các điểm trong user_notes trong kết quả đầu ra.'
      },
      previousVersionSnapshot: null
    };
  }

  const coreCompacted = compactValueForRevisionSnapshot(prev.result.core, 0);
  const platformCompacted = compactValueForRevisionSnapshot(prev.result.platform, 0);
  let truncated = coreCompacted.truncated || platformCompacted.truncated;

  let snapshot: RevisionSnapshotPayload = {
    base_version: prev.version,
    ...(prev.notes?.trim() ? { previous_notes: prev.notes.trim().slice(0, 300) } : {}),
    ...(coreCompacted.value && typeof coreCompacted.value === 'object'
      ? { core: coreCompacted.value as Record<string, unknown> }
      : {}),
    ...(platformCompacted.value && typeof platformCompacted.value === 'object'
      ? { platform: platformCompacted.value as Record<string, unknown> }
      : {}),
    ...(truncated ? { truncated: true } : {})
  };

  // Kiểm soát dung lượng bản chụp để đảm bảo tổng <task> gọn nhẹ
  let serialized = JSON.stringify(snapshot);
  if (serialized.length > maxChars) {
    truncated = true;
    const shrinkObject = (obj?: Record<string, unknown>, maxValChars = 220) => {
      if (!obj) return undefined;
      const slim: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string') {
          slim[k] = v.length > maxValChars ? `${v.slice(0, maxValChars)}…` : v;
        } else if (Array.isArray(v)) {
          slim[k] = v.slice(0, 6).map((el) => {
            if (typeof el === 'string') {
              return el.length > maxValChars ? `${el.slice(0, maxValChars)}…` : el;
            }
            const str = JSON.stringify(el);
            return str.length > maxValChars ? `${str.slice(0, maxValChars)}…` : el;
          });
        } else if (v && typeof v === 'object') {
          const str = JSON.stringify(v);
          slim[k] = str.length > maxValChars * 2 ? `${str.slice(0, maxValChars * 2)}…` : v;
        } else {
          slim[k] = v;
        }
      }
      return slim;
    };

    snapshot = {
      base_version: prev.version,
      ...(prev.notes?.trim() ? { previous_notes: prev.notes.trim().slice(0, 200) } : {}),
      ...(snapshot.core ? { core: shrinkObject(snapshot.core, 220) } : {}),
      ...(snapshot.platform ? { platform: shrinkObject(snapshot.platform, 220) } : {}),
      truncated: true
    };
    serialized = JSON.stringify(snapshot);
    if (serialized.length > maxChars) {
      snapshot = {
        base_version: prev.version,
        ...(prev.notes?.trim() ? { previous_notes: prev.notes.trim().slice(0, 160) } : {}),
        ...(snapshot.core ? { core: shrinkObject(snapshot.core, 100) } : {}),
        ...(snapshot.platform ? { platform: shrinkObject(snapshot.platform, 100) } : {}),
        truncated: true
      };
      serialized = JSON.stringify(snapshot);
    }
    if (serialized.length > maxChars) {
      const capKeys = (obj?: Record<string, unknown>, budget = 500) => {
        if (!obj) return undefined;
        const kept: Record<string, unknown> = {};
        let used = 2;
        for (const [k, v] of Object.entries(obj)) {
          const valStr = typeof v === 'string' ? v.slice(0, 80) : JSON.stringify(v).slice(0, 120);
          const candidateVal = typeof v === 'string' && v.length > 80 ? `${valStr}…` : typeof v === 'string' ? v : valStr.length >= 120 ? `${valStr}…` : v;
          const entryLen = JSON.stringify(k).length + JSON.stringify(candidateVal).length + 2;
          if (used + entryLen > budget) break;
          kept[k] = candidateVal;
          used += entryLen;
        }
        return Object.keys(kept).length > 0 ? kept : undefined;
      };
      const halfBudget = Math.max(240, Math.floor((maxChars - 180) / 2));
      snapshot = {
        base_version: prev.version,
        ...(prev.notes?.trim() ? { previous_notes: prev.notes.trim().slice(0, 120) } : {}),
        ...(snapshot.core ? { core: capKeys(snapshot.core, halfBudget) } : {}),
        ...(snapshot.platform ? { platform: capKeys(snapshot.platform, halfBudget) } : {}),
        truncated: true
      };
    }
  }

  return {
    revisionRequest: {
      user_notes: cleanNotes,
      base_version: prev.version,
      instruction: `Đây là yêu cầu chỉnh sửa hợp lệ từ người vận hành dựa trên phiên bản v${prev.version} trong previous_version_snapshot. Hãy giữ nguyên các phần đã đạt yêu cầu của v${prev.version} và thực hiện đầy đủ, chính xác mọi thay đổi nêu trong user_notes.`
    },
    previousVersionSnapshot: snapshot
  };
}

/**
 * Tạo khóa lưu nháp ghi chú gắn chặt với `channelId` (và `itemId` nếu ở cấp bài)
 * để tránh rò rỉ ghi chú làm lại giữa các kênh hoặc các ngày khác nhau.
 */
export function buildChannelScopedNoteKey(
  channelId: string,
  agentId: AgentId,
  itemId?: string | null
): string {
  return `${channelId}:${itemId || 'channel'}:${agentId}`;
}

/**
 * Xác định ghi chú thực tế sẽ gửi đi khi bấm nút chạy chính:
 * - Nếu là lần chạy đầu tiên (`isInitialRun === true`, ô ghi chú luôn mở) hoặc ô Làm lại đang mở (`isRedoBoxVisible === true`): gửi `draftNotes.trim()`.
 * - Nếu ô Làm lại đang đóng trên một bước đã có phiên bản: trả về `''` để tránh ghi chú cũ ẩn bên dưới âm thầm gửi vào lượt chạy mới.
 */
export function resolveEffectiveRunNotes(params: {
  isRedoBoxVisible: boolean;
  isInitialRun: boolean;
  draftNotes?: string;
}): string {
  if (!params.isInitialRun && !params.isRedoBoxVisible) {
    return '';
  }
  return String(params.draftNotes || '').trim();
}

/**
 * Xác định chế độ xem trước ngữ cảnh:
 * - Nếu người dùng đang nhập ghi chú mới (khi ô ghi chú mở hoặc chạy lần đầu) hoặc chưa có `displayedOutput.contextSent`:
 *   hiển thị ngữ cảnh TRỰC TIẾP cho lần chạy kế tiếp (để thấy ngay `notes`, `revision_request` và `previous_version_snapshot`).
 * - Ngược lại, hiển thị `displayedOutput.contextSent` đã lưu của phiên bản đang xem.
 */
export function resolveContextPreviewDecision(params: {
  isRedoBoxVisible: boolean;
  isInitialRun: boolean;
  draftNotes?: string;
  displayedOutput?: AgentOutput | null;
}): {
  mode: 'live_next_run' | 'saved_output';
  effectiveNotes: string;
  baseOutputForRevision: AgentOutput | null;
} {
  const effectiveNotes = resolveEffectiveRunNotes({
    isRedoBoxVisible: params.isRedoBoxVisible,
    isInitialRun: params.isInitialRun,
    draftNotes: params.draftNotes
  });
  const displayed = params.displayedOutput || null;

  if (effectiveNotes.length > 0 || !displayed?.contextSent) {
    return {
      mode: 'live_next_run',
      effectiveNotes,
      baseOutputForRevision: effectiveNotes.length > 0 ? displayed : null
    };
  }

  return {
    mode: 'saved_output',
    effectiveNotes: displayed.notes || '',
    baseOutputForRevision: null
  };
}

/**
 * Tìm phiên bản gốc cần truyền vào `previousOutput` khi chạy lại kèm ghi chú:
 * ưu tiên `preferredVersion` (phiên bản người dùng đang mở xem), fallback về phiên bản mới nhất.
 */
export function resolvePreviousOutputForRevision(params: {
  outputs: AgentOutput[];
  channelId: string;
  agentId: AgentId;
  itemId?: string | null;
  preferredVersion?: number | null;
}): AgentOutput | null {
  const scopedItemId = params.itemId ?? null;
  const matching = params.outputs
    .filter(
      (o) =>
        o.channelId === params.channelId &&
        o.agentId === params.agentId &&
        (o.itemId ?? null) === scopedItemId
    )
    .sort((a, b) => b.version - a.version);

  if (matching.length === 0) return null;
  if (typeof params.preferredVersion === 'number') {
    const exact = matching.find((o) => o.version === params.preferredVersion);
    if (exact) return exact;
  }
  return matching[0];
}

/**
 * Kiểm tra trạng thái cho phép mở/thực thi nút "Làm lại kèm ghi chú" một cách nhất quán giữa các bước.
 */
export function evaluateRedoNoteControlState(params: {
  hasVersions: boolean;
  lockAllowed: boolean;
  lockReason?: string;
  isRunning: boolean;
  isVideoBlocked?: boolean;
  videoBlockedReason?: string;
}): {
  canToggleRedo: boolean;
  canSubmitRedo: boolean;
  disabledReasonVi?: string;
} {
  if (params.isVideoBlocked) {
    return {
      canToggleRedo: false,
      canSubmitRedo: false,
      disabledReasonVi:
        params.videoBlockedReason || 'Định dạng nội dung này không dùng bước Video.'
    };
  }
  if (!params.lockAllowed) {
    return {
      canToggleRedo: false,
      canSubmitRedo: false,
      disabledReasonVi:
        params.lockReason || 'Cần duyệt các bước phụ thuộc phía trước trước khi làm lại bước này.'
    };
  }
  if (params.isRunning) {
    return {
      canToggleRedo: false,
      canSubmitRedo: false,
      disabledReasonVi: 'Agent đang chạy, vui lòng chờ hoàn tất hoặc bấm Hủy.'
    };
  }
  return {
    canToggleRedo: params.hasVersions,
    canSubmitRedo: true
  };
}
