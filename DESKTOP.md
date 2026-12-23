# VETREMINDER Desktop

Bản desktop dùng Electron theo mô hình PMQuanLy: giao diện React/Vite build vào `dist/`, backend Node chạy ngầm trên cổng localhost trống, electron-builder tạo bộ cài Windows và electron-updater kiểm tra bản mới từ GitHub Releases.

## Chạy và đóng gói

```bash
npm install
npm run electron:dev
npm run build:win
```

`build:win` tạo icon, build frontend/backend rồi đóng gói NSIS, MSI và portable vào thư mục `release/`. Chỉ bản NSIS dùng auto-update qua `latest.yml`; MSI và portable cập nhật thủ công.

## Phát hành tự động

Workflow `.github/workflows/release-windows.yml` chạy khi đẩy code lên nhánh `main` hoặc khi chạy thủ công. Workflow tự tìm tag phiên bản cao nhất, tăng số patch, build và phát hành lên GitHub Releases của `Heodia/VETREMINDER`.

Không tạo tag thủ công trùng với phiên bản workflow sẽ sinh. Trước lần phát hành đầu tiên phải kiểm tra build Windows thành công và thử cài đặt trên máy sạch.

## Dữ liệu và biến môi trường

Electron truyền các biến sau cho backend:

- `HOST=127.0.0.1`
- `PORT` là cổng trống được chọn lúc mở app
- `STATIC_DIR` trỏ tới thư mục `dist` trong gói ứng dụng
- `DATABASE_PATH` nằm trong thư mục `userData/server_data/app.db`
- `APP_DATA_DIR` là thư mục `userData`
- `SEED_DOCS_DIR` trỏ tới tài liệu seed đóng kèm nếu có

`server/db.ts` đọc `DATABASE_PATH`; `server/pdfExtractor.ts` đọc `SEED_DOCS_DIR`; `server/auth.ts` đọc `FIREBASE_CONFIG_PATH`. Dữ liệu ghi trong `userData`, không ghi vào thư mục cài đặt.

Không nhúng `GEMINI_API_KEY` vào bộ cài. Lần mở đầu tiên app hỏi nhập khóa; khóa được mã hóa bằng `safeStorage` của Electron/hệ điều hành trong `userData`. Có thể thay hoặc xóa khóa trong menu **Cài đặt**.

## Mã nguồn và tài liệu seed

Mã nguồn đầy đủ `src/`, `server/` và `public/` đã được gộp vào bản Electron. Sáu PDF seed trong `server_data/seed_docs/` được đóng kèm bộ cài qua `extraResources`, nhưng bị `.gitignore` loại khỏi Git để tránh đẩy sách/tài liệu riêng lên GitHub. Workflow phát hành tải kho seed từ link Google Drive công khai do chủ dự án cung cấp, kiểm tra đủ 6 PDF và hơn 50 MB trước khi đóng gói; nếu thiếu, workflow dừng thay vì phát hành bộ cài có kho tài liệu trống.

Icon nguồn tạm thời nằm ở `assets/icon-source.png`; `scripts/generate-icon.js` sinh `assets/icon.png`, `build/icon.png` và `build/icon.ico`.
