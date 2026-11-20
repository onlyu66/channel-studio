import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileJson,
  Trash2,
  Upload
} from 'lucide-react';
import {
  AgentConfigOverride,
  AgentOutput,
  BackupPayload,
  BackupPreview,
  CalendarItem,
  Channel,
  MetricEntry,
  PlatformProfile,
  WinningItem
} from '../types/domain';
import {
  buildBackupPayload,
  formatDateTimeVN,
  previewBackupPayload
} from '../utils/contextBuilder';

interface BackupViewProps {
  activeChannel?: Channel;
  channels: Channel[];
  outputs: AgentOutput[];
  items: CalendarItem[];
  winning: WinningItem[];
  metrics: MetricEntry[];
  platformProfiles: PlatformProfile[];
  agentConfigs: AgentConfigOverride[];
  onImportBackup: (mode: 'merge' | 'replace', payload: BackupPayload) => Promise<void>;
  onClearAllChannelsForTest: () => Promise<void>;
}

export function BackupView({
  activeChannel,
  channels,
  outputs,
  items,
  winning,
  metrics,
  platformProfiles,
  agentConfigs,
  onImportBackup,
  onClearAllChannelsForTest
}: BackupViewProps) {
  const [exportedJsonText, setExportedJsonText] = useState('');
  const [importJsonText, setImportJsonText] = useState('');
  const [previewState, setPreviewState] = useState<{
    preview: BackupPreview;
    payload?: BackupPayload;
  } | null>(null);
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [importSuccessMsg, setImportSuccessMsg] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const handleExport = (scope: 'channel' | 'account') => {
    const targetChannels =
      scope === 'channel' && activeChannel ? [activeChannel] : channels;
    const channelIds = new Set(targetChannels.map((c) => c.id));

    const payload = buildBackupPayload({
      exportScope: scope,
      channels: targetChannels,
      outputs: outputs.filter((o) => channelIds.has(o.channelId)),
      items: items.filter((i) => channelIds.has(i.channelId)),
      winning: winning.filter((w) => channelIds.has(w.channelId)),
      metrics: metrics.filter((m) => channelIds.has(m.channelId)),
      platformProfiles,
      agentConfigs
    });

    const jsonStr = JSON.stringify(payload, null, 2);
    setExportedJsonText(jsonStr);

    // Tải file JSON về máy
    try {
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `channel-studio-${scope}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      // Fallback: người dùng có thể sao chép trực tiếp từ khung văn bản bên dưới
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      setImportJsonText(content);
      setPreviewState(previewBackupPayload(content, channels));
      setImportSuccessMsg('');
    };
    reader.readAsText(file);
  };

  const handlePreviewText = () => {
    setPreviewState(previewBackupPayload(importJsonText, channels));
    setImportSuccessMsg('');
  };

  const handleConfirmImport = async () => {
    if (!previewState?.preview.valid || !previewState.payload) return;
    await onImportBackup(importMode, previewState.payload);
    setImportSuccessMsg(
      `Đã nhập thành công ${previewState.preview.counts.channels} kênh và ${previewState.preview.counts.outputs} kết quả Agent (Chế độ: ${
        importMode === 'merge' ? 'Gộp' : 'Thay thế'
      }).`
    );
    setPreviewState(null);
  };

  return (
    <div className="space-y-6">
      {/* Khối Xuất dữ liệu (Export) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Xuất Sao lưu Dữ liệu (JSON)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Bao gồm schemaVersion, exportedAt, kênh, kết quả Agent (kèm lịch sử phiên bản), mục lịch, thư viện thắng, số liệu, hồ sơ nền tảng và cấu hình agent. Không chứa khóa hay token.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {activeChannel && (
              <button
                type="button"
                onClick={() => handleExport('channel')}
                className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug shrink-0"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>Xuất kênh hiện tại ({activeChannel.name})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleExport('account')}
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug shrink-0"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Xuất toàn bộ tài khoản ({channels.length} kênh)</span>
            </button>
          </div>
        </div>

        {exportedJsonText && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="exported-json-textarea" className="text-xs font-medium text-slate-700">
                Nội dung JSON vừa xuất (Có thể sao chép trực tiếp để kiểm tra hoặc khôi phục):
              </label>
              <button
                type="button"
                onClick={() => {
                  setImportJsonText(exportedJsonText);
                  setPreviewState(previewBackupPayload(exportedJsonText, channels));
                }}
                className="text-xs font-medium text-blue-700 hover:underline"
              >
                Đưa sang khung Nhập bên dưới
              </button>
            </div>
            <textarea
              id="exported-json-textarea"
              data-testid="exported-json-textarea"
              readOnly
              rows={6}
              value={exportedJsonText}
              className="w-full p-3 text-xs bg-slate-900 text-slate-100 rounded-lg font-mono"
            />
          </div>
        )}

        {/* Nút xóa kênh hiện tại để kiểm thử khôi phục T10 */}
        {channels.length > 0 && (
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              Kiểm thử khôi phục dữ liệu: Bạn có thể xóa toàn bộ danh sách kênh hiện tại sau khi đã xuất JSON, rồi nhập lại ở bên dưới.
            </span>
            {!confirmClearAll ? (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa toàn bộ kênh hiện tại</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    setConfirmClearAll(false);
                    await onClearAllChannelsForTest();
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
                >
                  Xác nhận xóa tất cả kênh
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="px-3 py-1.5 text-xs text-slate-700 bg-slate-100 rounded-lg"
                >
                  Hủy
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Khối Nhập dữ liệu (Import) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Nhập & Khôi phục Dữ liệu (JSON)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Hệ thống kiểm tra <code>schemaVersion</code>, hiển thị bản xem trước số lượng từng loại và chỉ ghi dữ liệu sau khi bạn xác nhận.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer transition-colors">
            <Upload className="w-3.5 h-3.5" />
            <span>Chọn tệp JSON từ máy</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>
          <span className="text-xs text-slate-400">hoặc dán nội dung JSON vào ô dưới đây:</span>
        </div>

        <div className="space-y-2">
          <textarea
            id="import-json-textarea"
            data-testid="import-json-textarea"
            rows={5}
            placeholder='Dán nội dung tệp sao lưu JSON ({"schemaVersion": 1, ...}) vào đây...'
            value={importJsonText}
            onChange={(e) => setImportJsonText(e.target.value)}
            className="w-full p-3 text-xs bg-white border border-slate-300 rounded-lg font-mono"
          />
          <button
            type="button"
            disabled={!importJsonText.trim()}
            onClick={handlePreviewText}
            className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg whitespace-normal sm:whitespace-nowrap leading-snug"
          >
            <FileJson className="w-3.5 h-3.5 shrink-0" />
            <span>Kiểm tra & Xem trước bản sao lưu</span>
          </button>
        </div>

        {importSuccessMsg && (
          <div
            data-testid="import-success-banner"
            className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2 text-xs font-medium text-emerald-900"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{importSuccessMsg}</span>
          </div>
        )}

        {previewState && (
          <div
            data-testid="backup-preview-box"
            className={`p-4 rounded-xl border space-y-4 ${
              previewState.preview.valid
                ? 'bg-slate-50 border-slate-200'
                : 'bg-red-50 border-red-200'
            }`}
          >
            {!previewState.preview.valid ? (
              <div className="text-xs text-red-900 font-medium">
                Lỗi kiểm tra tệp sao lưu: {previewState.preview.error}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Bản xem trước Dữ liệu Sao lưu (Hợp lệ — schemaVersion {previewState.preview.schemaVersion})
                    </h3>
                    <p className="text-xs text-slate-500">
                      Thời điểm xuất: {formatDateTimeVN(previewState.preview.exportedAt)} · Phạm vi:{' '}
                      {previewState.preview.exportScope === 'channel' ? 'Một kênh' : 'Toàn bộ tài khoản'}
                    </p>
                  </div>
                </div>

                {/* Bảng số lượng từng loại */}
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5 text-center">
                  <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {previewState.preview.counts.channels}
                    </div>
                    <div className="text-[11px] text-slate-500">Kênh</div>
                  </div>
                  <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {previewState.preview.counts.outputs}
                    </div>
                    <div className="text-[11px] text-slate-500">Kết quả Agent</div>
                  </div>
                  <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {previewState.preview.counts.items}
                    </div>
                    <div className="text-[11px] text-slate-500">Mục lịch</div>
                  </div>
                  <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {previewState.preview.counts.winning}
                    </div>
                    <div className="text-[11px] text-slate-500">Thư viện thắng</div>
                  </div>
                  <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {previewState.preview.counts.metrics}
                    </div>
                    <div className="text-[11px] text-slate-500">Bản ghi số liệu</div>
                  </div>
                  <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {previewState.preview.counts.platformProfiles}
                    </div>
                    <div className="text-[11px] text-slate-500">Hồ sơ nền tảng</div>
                  </div>
                  <div className="p-2.5 bg-white border border-slate-200 rounded-lg">
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {previewState.preview.counts.agentConfigs}
                    </div>
                    <div className="text-[11px] text-slate-500">Cấu hình Agent</div>
                  </div>
                </div>

                {/* Chọn chế độ Gộp hoặc Thay thế */}
                <div className="space-y-2 pt-2">
                  <div className="text-xs font-semibold text-slate-800">
                    Chọn phương thức nhập khi có kênh trùng tên ({previewState.preview.duplicateChannelNames.length} kênh trùng):
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="import-mode"
                        checked={importMode === 'merge'}
                        onChange={() => setImportMode('merge')}
                      />
                      <span>
                        <strong>Gộp (Merge):</strong> Giữ nguyên dữ liệu cũ, tạo ID mới cho kênh/mục bị trùng
                      </span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="import-mode"
                        checked={importMode === 'replace'}
                        onChange={() => setImportMode('replace')}
                      />
                      <span>
                        <strong>Thay thế (Replace):</strong> Ghi đè các kênh có cùng tên bằng dữ liệu từ tệp sao lưu
                      </span>
                    </label>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleConfirmImport}
                    className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                  >
                    Xác nhận Nhập dữ liệu
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewState(null)}
                    className="px-3 py-2 text-xs text-slate-600 bg-white border border-slate-300 rounded-lg"
                  >
                    Hủy
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
