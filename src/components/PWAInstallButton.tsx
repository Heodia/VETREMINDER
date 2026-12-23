import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { isNativeCapacitor } from '../lib/api';

export function PWAInstallButton() {
  const { canNativePrompt, isInstalled, platform, promptInstall } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled || isNativeCapacitor()) {
    return null;
  }

  const handleClick = async () => {
    if (canNativePrompt) {
      const outcome = await promptInstall();
      if (outcome !== 'unavailable') {
        return;
      }
    }
    setShowGuideModal(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        title="Thêm vào màn hình chính"
        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-xl border border-teal-900/15 bg-teal-50/90 text-[#0f3d3e] text-xs font-semibold hover:bg-teal-100/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-4 h-4 text-[#0F766E] shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Thêm vào màn hình chính</span>
        <span className="sm:hidden">Cài đặt</span>
      </button>

      {showGuideModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-3 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          onClick={() => setShowGuideModal(false)}
        >
          <div
            className="bg-white w-full max-w-md rounded-2xl border border-teal-900/10 shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-teal-50 text-[#0F766E] flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 id="pwa-guide-title" className="text-base font-bold text-slate-900">
                    Thêm vào màn hình chính
                  </h2>
                  <p className="text-xs text-slate-500">
                    Mở nhanh như ứng dụng trên điện thoại Android / Samsung Galaxy
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Đóng hướng dẫn"
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-slate-700 leading-relaxed">
              {platform === 'ios' ? (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5">
                  <p className="font-semibold text-slate-900">Trên Safari (iPhone / iPad):</p>
                  <p className="text-xs sm:text-[13px]">
                    1. Chạm biểu tượng <strong>Chia sẻ</strong> ở thanh dưới trình duyệt.
                  </p>
                  <p className="text-xs sm:text-[13px]">
                    2. Chọn <strong>Thêm vào Màn hình chính</strong> rồi bấm <strong>Thêm</strong>.
                  </p>
                </div>
              ) : (
                <>
                  <div className="rounded-xl bg-teal-50/60 border border-teal-200 p-3.5 space-y-1.5">
                    <p className="font-semibold text-[#0f3d3e]">
                      Trên trình duyệt Chrome (Samsung Galaxy A55 &amp; Android):
                    </p>
                    <p className="text-xs sm:text-[13px]">
                      1. Chạm nút trình đơn <strong>⋮</strong> ở góc trên bên phải.
                    </p>
                    <p className="text-xs sm:text-[13px]">
                      2. Chọn <strong>Thêm vào màn hình chính</strong> (hoặc <strong>Cài đặt ứng dụng</strong>) → bấm <strong>Cài đặt</strong>.
                    </p>
                  </div>

                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5">
                    <p className="font-semibold text-slate-900">Trên trình duyệt Samsung Internet:</p>
                    <p className="text-xs sm:text-[13px]">
                      1. Chạm biểu tượng <strong>☰</strong> ở góc dưới bên phải.
                    </p>
                    <p className="text-xs sm:text-[13px]">
                      2. Chọn <strong>Thêm trang vào</strong> → <strong>Màn hình chờ</strong> → bấm <strong>Thêm</strong>.
                    </p>
                  </div>
                </>
              )}

              <p className="text-xs text-slate-500">
                Lưu ý: Ứng dụng cần kết nối mạng để tra cứu sách và tính liều từ máy chủ; dữ liệu sách không được tải xuống thiết bị.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="w-full min-h-[48px] rounded-xl bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#115E59] transition-colors cursor-pointer"
            >
              Đã hiểu
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineNoticeBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="bg-amber-50 border-b border-amber-200 text-amber-950 px-4 py-2 text-xs flex items-center justify-center gap-2"
    >
      <WifiOff className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
      <span>
        Thiết bị đang ngoại tuyến. Giao diện vẫn mở được, nhưng tra cứu sách cần kết nối mạng tới máy chủ.
      </span>
    </div>
  );
}
