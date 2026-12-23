# VETREMINDER standalone Web/Android và thống kê sử dụng

## Chế độ standalone

`VITE_STANDALONE=1` bật bản Web/Android không cần backend:

- Kho seed được xuất lúc build thành `public/standalone-data/manifest.json`, các `doc-*.json.gz` và `drugs.json.gz`. Thư mục này bị gitignore và không commit; CI tải kho seed, chạy export rồi mới build.
- Trình duyệt/Android tải dữ liệu gzip, giải nén bằng `DecompressionStream`, lập chỉ mục BM25 trong bộ nhớ và tìm đoạn liên quan kèm ngữ cảnh trước/sau.
- Gợi ý thuốc dùng drug index xuất kèm dữ liệu, gồm alias/biệt dược và fuzzy/did-you-mean.
- Mỗi người nhận tự nhập Gemini API key trong **Cài đặt & thống kê**. Key chỉ lưu ở `localStorage` trên thiết bị, không nhúng vào bản build, không ghi log và chỉ gửi trực tiếp tới Google qua header `x-goog-api-key`.
- Model chính `gemini-3.5-flash-lite`, dự phòng `gemini-4-hydrogen`, cùng system instruction/schema/policy như server.
- Không có quản trị tài liệu trong standalone. Tab thứ ba là cài đặt key và thống kê quản trị.
- Thống kê hiển thị trong màn hình tra cứu là số lượt cục bộ trên thiết bị; số liệu tổng hợp toàn hệ thống nằm ở dashboard quản trị.

Lệnh cục bộ/CI:

```bash
npm run export:standalone-data
npm run build:standalone:pages   # VITE_BASE_PATH=/VETREMINDER/
npm run build:standalone:android # VITE_BASE_PATH=./ rồi cap sync android
```

CI cần đặt 6 PDF vào `server_data/seed_docs/` trước `export:standalone-data`. Script kiểm tra đúng 6 file với script mặc định. Dữ liệu sinh ra là nội dung sách dạng text nén; chỉ phát hành khi chủ dự án có quyền phân phối tương ứng.

## Thống kê ẩn danh đa nền tảng

Mỗi lượt tra cứu hoàn tất (Web, PC Electron, Android Capacitor) ghi một event ẩn danh:

- `requestId` ngẫu nhiên để chống trùng;
- `platform`: `web | pc | android`;
- `appVersion`;
- `category`: `drug | protocol | other`;
- `status`: `found | not_found | policy_blocked`;
- `date`: ngày `YYYY-MM-DD` theo `Asia/Saigon` tại thời điểm tra cứu.

Không gửi câu hỏi, câu trả lời, Gemini key, email, UID hay định danh người dùng/thiết bị.

Client lưu hàng đợi ở `localStorage` (`vetreminder.usageQueue.v1`, tối đa 500 event) và flush khi mở app, khi có mạng trở lại, hoặc ngay sau lượt tra cứu. Firestore transaction ghi đồng thời:

- `usage_events/{requestId}` để dedupe;
- `usage_daily/{YYYY-MM-DD}` với `total`, tách `web/pc/android`, `drug/protocol/other`, `found/notFound/policyBlocked`;
- nếu `status=found`, vẫn ghi `lookup_events/{requestId}` và tăng `public_stats/global` như trước để giữ tương thích bộ đếm cũ.

PC v1.0.0 đã phát hành chỉ ghi bộ đếm global theo category cho lượt found; cần phát hành PC bản mới chứa analytics này thì mới có tách nền tảng/ngày cho PC.

## Dashboard quản trị

`UsageStatsPanel` dùng trong standalone và trong Admin server. Chỉ email đã xác thực `trunghuynhvet@gmail.com` mới đọc được `usage_daily` theo Firestore Rules. Dashboard có hôm nay/7/30 ngày, tổng theo nền tảng/category/status, biểu đồ cột theo ngày, bảng chi tiết và xuất CSV.

Đăng nhập Google bằng popup phù hợp nhất trên Web/PC; Android WebView có thể chặn popup, khi đó xem dashboard trên Web.

## Firestore Rules và chống lạm dụng

Rules mới:

- `usage_daily` chỉ admin đọc; client ẩn danh chỉ tạo ngày đầu với tổng đúng 1 hoặc cập nhật nguyên tử tăng đúng 1 ở `total`, đúng một nền tảng, đúng một category và đúng một status, gắn với một `usage_events` mới cùng transaction.
- `usage_events` không sửa/xóa; tạo event phải khớp `usage_daily.lastEventId` sau transaction.
- `public_stats/global` giữ nguyên rule tăng +1 theo category cho lượt found.

Giới hạn còn lại: client ẩn danh vẫn có thể tự tạo nhiều requestId hợp lệ để bơm số liệu, hoặc khai ngày cũ/mới vì hàng đợi offline cần giữ ngày tra cứu gốc. Rules ngăn tăng nhảy cóc/sửa số liệu cũ nhưng không chứng minh lượt tra cứu là thật. Muốn chống spoofing mạnh hơn cần Firebase App Check (reCAPTCHA Enterprise cho Web, Play Integrity cho Android; Electron cần phương án attestation riêng) và/hoặc Cloud Function xác thực event, rate-limit theo IP/App Check token. Chưa bật App Check trong thay đổi này vì cần cấu hình console, site key, Play Integrity và kiểm thử từng nền tảng để không khóa nhầm người dùng thật.

Trước khi dùng dashboard, phải deploy `firestore.rules` mới. Chưa deploy rules trong quá trình triển khai này.
