import { DriveFileTypeFolderKey, DriveMediaAsset } from '../types/domain';
import {
  DriveDuplicateFolderGroup,
  resolveDriveFileTypeFolder
} from '../services/googleDriveService';

export type DriveAssetAuditStatus =
  | 'healthy'
  | 'exists_on_drive_unlinked'
  | 'deleted_on_drive'
  | 'wrong_folder'
  | 'firestore_drift'
  | 'missing_local_blob'
  | 'pending_upload'
  | 'unverified_no_token';

export type DriveAssetHealActionType =
  | 'none'
  | 'link_from_drive'
  | 'reupload_to_drive'
  | 'move_to_expected_folder'
  | 'sync_firestore_meta'
  | 'download_blob_from_drive'
  | 'upload_to_drive'
  | 'connect_drive';

export interface DriveAssetAuditRow {
  assetId: string;
  channelId: string;
  itemId: string;
  outputId: string;
  slotKey: string;
  kind: DriveMediaAsset['kind'];
  fileName: string;
  driveFileName: string;
  expectedTypeFolderKey: DriveFileTypeFolderKey;
  actualTypeFolderKey: DriveFileTypeFolderKey | null;
  expectedFolderPath: string;
  isStep6cAsset: boolean;
  appSyncStatus: DriveMediaAsset['driveSyncStatus'];
  driveState:
    | 'alive'
    | 'discovered_unlinked'
    | 'deleted'
    | 'not_uploaded'
    | 'unverified';
  driveFileId: string | null;
  driveFolderId: string | null;
  driveWebViewLink: string | null;
  driveRemoteName?: string | null;
  driveRemoteSizeBytes?: number;
  firestoreState: 'synced_match' | 'drift' | 'missing' | 'not_checked';
  localBlobState: 'available' | 'can_regenerate' | 'missing';
  sizeBytes: number;
  status: DriveAssetAuditStatus;
  severity: 'ok' | 'warning' | 'error';
  recommendedAction: DriveAssetHealActionType;
  actionLabelVi: string;
  summaryVi: string;
  canAutoHeal: boolean;
  asset: DriveMediaAsset;
}

export interface ChannelDriveSyncAuditSummary {
  totalAssets: number;
  healthyCount: number;
  existsOnDriveUnlinkedCount: number;
  deletedOnDriveCount: number;
  wrongFolderCount: number;
  firestoreDriftCount: number;
  missingLocalBlobCount: number;
  pendingUploadCount: number;
  unverifiedCount: number;
  autoHealableCount: number;
  step6cAssetsCount: number;
  duplicateFolderGroupsCount: number;
}

export interface ChannelDriveSyncAuditReport {
  channelId: string;
  channelName: string;
  auditedAtIso: string;
  driveTokenValid: boolean;
  firestoreChecked: boolean;
  rows: DriveAssetAuditRow[];
  duplicateGroups: DriveDuplicateFolderGroup[];
  summary: ChannelDriveSyncAuditSummary;
}

const STEP_6C_SLOT_KEYS = new Set([
  'final_master_video',
  'project_edl_xml',
  'subtitles_srt',
  'assembly_manifest',
  'master_voiceover'
]);

export function isStep6cDriveSlot(slotKey: string): boolean {
  const normalized = (slotKey || '').trim().toLowerCase();
  if (STEP_6C_SLOT_KEYS.has(normalized)) return true;
  return (
    normalized.includes('final_master') ||
    normalized.includes('fcpxml') ||
    normalized.includes('edl_xml') ||
    normalized.includes('subtitles_srt') ||
    normalized.includes('assembly_manifest')
  );
}

export function extractDayNumberFromFileName(fileName?: string | null): number | null {
  if (!fileName) return null;
  const trimmed = fileName.trim();
  const dPrefixMatch = trimmed.match(/^D(\d{1,3})_/i);
  if (dPrefixMatch) {
    const n = Number(dPrefixMatch[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const dayWordMatch = trimmed.match(/(?:^|[_\-\s])day[_\-\s]?(\d{1,3})(?:[_\-\s.]|$)/i);
  if (dayWordMatch) {
    const n = Number(dayWordMatch[1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

export function canAssetBlobBeRegenerated(asset: Pick<DriveMediaAsset, 'kind' | 'slotKey'>): boolean {
  const slot = (asset.slotKey || '').toLowerCase();
  if (asset.kind === 'subtitle' || asset.kind === 'manifest') return true;
  return (
    slot === 'subtitles_srt' ||
    slot === 'assembly_manifest' ||
    slot === 'project_edl_xml'
  );
}

export interface ClassifyDriveAssetAuditInput {
  asset: DriveMediaAsset;
  expectedFolderPath: string;
  expectedDriveFileName: string;
  driveTokenValid: boolean;
  driveState: DriveAssetAuditRow['driveState'];
  driveFileId: string | null;
  driveFolderId: string | null;
  driveRemoteName?: string | null;
  driveRemoteSizeBytes?: number;
  actualTypeFolderKey: DriveFileTypeFolderKey | null;
  firestoreState: DriveAssetAuditRow['firestoreState'];
  hasLocalBlob: boolean;
  canRegenerateLocalBlob?: boolean;
}

export function classifyDriveAssetAuditRow(
  input: ClassifyDriveAssetAuditInput
): DriveAssetAuditRow {
  const { asset } = input;
  const expectedTypeFolderKey = resolveDriveFileTypeFolder(asset.kind, asset.slotKey).key;
  const actualTypeFolderKey =
    input.actualTypeFolderKey ||
    asset.driveTypeFolderName ||
    null;
  const isStep6c = isStep6cDriveSlot(asset.slotKey);
  const localBlobState: DriveAssetAuditRow['localBlobState'] = input.hasLocalBlob
    ? 'available'
    : input.canRegenerateLocalBlob || canAssetBlobBeRegenerated(asset)
      ? 'can_regenerate'
      : 'missing';

  const effectiveDriveFileId = input.driveFileId || asset.driveFileId || null;
  const effectiveDriveFolderId = input.driveFolderId || asset.driveFolderId || null;
  const driveWebViewLink = effectiveDriveFileId
    ? `https://drive.google.com/file/d/${effectiveDriveFileId}/view`
    : asset.driveWebViewLink || null;

  let status: DriveAssetAuditStatus = 'healthy';
  let severity: 'ok' | 'warning' | 'error' = 'ok';
  let recommendedAction: DriveAssetHealActionType = 'none';
  let actionLabelVi = 'Đã đồng bộ';
  let summaryVi = 'Khớp hoàn toàn giữa Google Drive, Firestore và bộ nhớ cục bộ.';
  let canAutoHeal = false;

  if (!input.driveTokenValid) {
    status = 'unverified_no_token';
    severity = 'warning';
    recommendedAction = 'connect_drive';
    actionLabelVi = 'Kết nối Drive';
    summaryVi =
      'Chưa có phiên xác thực Google Drive hợp lệ (hoặc token đã hết hạn) để đối soát trực tiếp.';
    canAutoHeal = false;
  } else if (input.driveState === 'discovered_unlinked') {
    status = 'exists_on_drive_unlinked';
    severity = 'warning';
    recommendedAction = 'link_from_drive';
    actionLabelVi = 'Liên kết từ Drive';
    summaryVi =
      'Tệp đã có sẵn trên Google Drive nhưng ứng dụng/Firestore vẫn báo Chờ đồng bộ hoặc Lỗi.';
    canAutoHeal = true;
  } else if (input.driveState === 'deleted') {
    status = 'deleted_on_drive';
    severity = 'error';
    recommendedAction =
      localBlobState === 'missing' ? 'reupload_to_drive' : 'reupload_to_drive';
    actionLabelVi =
      localBlobState === 'missing' ? 'Tạo/nạp lại tệp' : 'Tải lại lên Drive';
    summaryVi =
      localBlobState === 'available'
        ? 'Tệp hoặc thư mục trên Google Drive đã bị xóa. Có sẵn bản cục bộ để tải lên lại ngay.'
        : localBlobState === 'can_regenerate'
          ? 'Tệp trên Google Drive đã bị xóa. Có thể tự tái tạo từ dữ liệu kịch bản và tải lên lại.'
          : 'Tệp trên Google Drive đã bị xóa và trình duyệt không còn bản lưu cục bộ.';
    canAutoHeal = localBlobState !== 'missing';
  } else if (
    input.driveState === 'alive' &&
    actualTypeFolderKey &&
    actualTypeFolderKey !== expectedTypeFolderKey
  ) {
    status = 'wrong_folder';
    severity = 'warning';
    recommendedAction = 'move_to_expected_folder';
    actionLabelVi = 'Chuyển về đúng thư mục';
    summaryVi = `Tệp đang ở ${actualTypeFolderKey} thay vì thư mục chuẩn ${expectedTypeFolderKey}.`;
    canAutoHeal = true;
  } else if (input.driveState === 'not_uploaded') {
    status = 'pending_upload';
    severity = asset.driveSyncStatus === 'failed' ? 'error' : 'warning';
    recommendedAction = 'upload_to_drive';
    actionLabelVi =
      localBlobState === 'missing' ? 'Thiếu bản cục bộ' : 'Tải lên Drive';
    summaryVi =
      localBlobState === 'available'
        ? 'Tệp chưa có trên Google Drive. Sẵn sàng tải lên từ bản lưu cục bộ.'
        : localBlobState === 'can_regenerate'
          ? 'Tệp chưa có trên Google Drive. Có thể tự tạo lại và tải lên.'
          : 'Tệp chưa có trên Google Drive và không còn bản lưu cục bộ trên trình duyệt.';
    canAutoHeal = localBlobState !== 'missing';
  } else if (
    input.driveState === 'alive' &&
    (input.firestoreState === 'drift' || input.firestoreState === 'missing')
  ) {
    status = 'firestore_drift';
    severity = 'warning';
    recommendedAction = 'sync_firestore_meta';
    actionLabelVi = 'Đồng bộ Firestore';
    summaryVi =
      input.firestoreState === 'missing'
        ? 'Tệp đã có trên Google Drive nhưng thiếu bản ghi metadata trên Firestore.'
        : 'Metadata trên Firestore đang lệch trạng thái hoặc lệch thư mục so với Google Drive.';
    canAutoHeal = true;
  } else if (input.driveState === 'alive' && localBlobState === 'missing') {
    status = 'missing_local_blob';
    severity = 'warning';
    recommendedAction = 'download_blob_from_drive';
    actionLabelVi = 'Khôi phục Blob cục bộ';
    summaryVi =
      'Tệp còn sống trên Google Drive nhưng trình duyệt chưa lưu bản đệm cục bộ (IndexedDB).';
    canAutoHeal = true;
  } else {
    status = 'healthy';
    severity = 'ok';
    recommendedAction = 'none';
    actionLabelVi = 'Khớp hoàn toàn';
    summaryVi = `Đã xác minh trên Google Drive (${expectedTypeFolderKey}) và đồng bộ metadata.`;
    canAutoHeal = false;
  }

  return {
    assetId: asset.id,
    channelId: asset.channelId,
    itemId: asset.itemId,
    outputId: asset.outputId,
    slotKey: asset.slotKey,
    kind: asset.kind,
    fileName: asset.fileName,
    driveFileName: input.driveRemoteName || asset.driveFileName || input.expectedDriveFileName,
    expectedTypeFolderKey,
    actualTypeFolderKey,
    expectedFolderPath: input.expectedFolderPath,
    isStep6cAsset: isStep6c,
    appSyncStatus: asset.driveSyncStatus,
    driveState: input.driveState,
    driveFileId: effectiveDriveFileId,
    driveFolderId: effectiveDriveFolderId,
    driveWebViewLink,
    driveRemoteName: input.driveRemoteName || null,
    driveRemoteSizeBytes: input.driveRemoteSizeBytes,
    firestoreState: input.firestoreState,
    localBlobState,
    sizeBytes: input.driveRemoteSizeBytes || asset.sizeBytes || 0,
    status,
    severity,
    recommendedAction,
    actionLabelVi,
    summaryVi,
    canAutoHeal,
    asset
  };
}

export function summarizeDriveSyncAuditRows(
  rows: DriveAssetAuditRow[],
  duplicateGroups: DriveDuplicateFolderGroup[] = []
): ChannelDriveSyncAuditSummary {
  let healthyCount = 0;
  let existsOnDriveUnlinkedCount = 0;
  let deletedOnDriveCount = 0;
  let wrongFolderCount = 0;
  let firestoreDriftCount = 0;
  let missingLocalBlobCount = 0;
  let pendingUploadCount = 0;
  let unverifiedCount = 0;
  let autoHealableCount = 0;
  let step6cAssetsCount = 0;

  for (const r of rows) {
    if (r.isStep6cAsset) step6cAssetsCount += 1;
    if (r.canAutoHeal) autoHealableCount += 1;
    switch (r.status) {
      case 'healthy':
        healthyCount += 1;
        break;
      case 'exists_on_drive_unlinked':
        existsOnDriveUnlinkedCount += 1;
        break;
      case 'deleted_on_drive':
        deletedOnDriveCount += 1;
        break;
      case 'wrong_folder':
        wrongFolderCount += 1;
        break;
      case 'firestore_drift':
        firestoreDriftCount += 1;
        break;
      case 'missing_local_blob':
        missingLocalBlobCount += 1;
        break;
      case 'pending_upload':
        pendingUploadCount += 1;
        break;
      case 'unverified_no_token':
        unverifiedCount += 1;
        break;
    }
  }

  return {
    totalAssets: rows.length,
    healthyCount,
    existsOnDriveUnlinkedCount,
    deletedOnDriveCount,
    wrongFolderCount,
    firestoreDriftCount,
    missingLocalBlobCount,
    pendingUploadCount,
    unverifiedCount,
    autoHealableCount,
    step6cAssetsCount,
    duplicateFolderGroupsCount: duplicateGroups.length
  };
}
