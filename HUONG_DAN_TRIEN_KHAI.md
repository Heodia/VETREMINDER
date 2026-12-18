# Tra cứu quy trình điều trị & thuốc theo sách

Web app gồm giao diện React, máy chủ Node.js và cơ sở dữ liệu SQLite. Gói này chứa mã nguồn và giao diện đã biên dịch. Kho tài liệu cần được chuẩn bị trên máy chủ trước khi vận hành.

## Chạy web app

1. Dùng Node.js 24. Chạy `npm ci` trong thư mục giải nén.
2. Tạo `.env` từ `.env.example`. Cấu hình `GEMINI_API_KEY`, `APP_URL` (địa chỉ HTTPS của web app), `ADMIN_EMAILS` (các địa chỉ được cấp quyền, cách nhau bằng dấu phẩy) và `DATABASE_PATH` (tệp SQLite trên ổ lưu trữ bền vững).
3. Thiết lập Firebase Authentication dùng Google, thêm tên miền web app vào danh sách được phép và điền cấu hình Firebase tương ứng vào `firebase-applet-config.json`. Nếu đổi cấu hình Firebase hoặc mã giao diện, chạy `npm run build` trước khi khởi động.
4. Chạy `NODE_ENV=production npm start`. Trên PowerShell dùng `$env:NODE_ENV = 'production'; npm start`. Máy chủ mặc định dùng cổng 3000, có thể đổi bằng `PORT`. Đặt máy chủ sau dịch vụ chuyển tiếp HTTPS hoặc dùng nền tảng lưu trữ có HTTPS.
5. Truy cập `/admin` bằng trình duyệt để đăng nhập và nạp tài liệu được phép sử dụng. Nếu muốn nạp các PDF từ gói nguồn ban đầu, có thể đưa vào `server_data/seed_docs/` trên máy chủ **trước lần khởi động đầu tiên** của cơ sở dữ liệu mới. Với cơ sở dữ liệu đã chạy, nạp bổ sung qua trang quản trị. Thư mục tài liệu, tệp SQLite và `.env` chỉ lưu phía máy chủ.
6. Mở `/api/stats` qua tên miền HTTPS để kiểm tra kết nối, sau đó kiểm tra một truy vấn có nguồn và một truy vấn thiếu nguồn. Ghi nhận nguồn, thời gian tra cứu và lỗi phát sinh trong đợt áp dụng thử.

## Cài APK trên Samsung

1. Tải tệp `Tra_cuu_theo_sach_Galaxy_M51.apk` xuống điện thoại. Mở bằng **File của bạn** và chọn **Cài đặt**. Nếu máy yêu cầu, bật quyền cài ứng dụng từ nguồn này cho **File của bạn**.
2. Mở **Tra cứu theo sách**, chọn **Kết nối**, nhập địa chỉ HTTPS của web app, rồi bấm **Lưu**. Nhập địa chỉ gốc của trang, ví dụ `https://tracuu.example`.
3. Chọn **Tra thuốc & liều** hoặc **Tra phác đồ**. Để quản trị tài liệu và đăng nhập Google, mở **Quản trị tài liệu** hoặc **Kết nối → Mở web** để sử dụng trình duyệt.
4. Bản APK yêu cầu Android 10 trở lên và Android System WebView đã cập nhật. Cần mạng và máy chủ đang hoạt động để tra cứu.
