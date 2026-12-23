# Hướng dẫn đóng gói và cài đặt tệp APK (Samsung Galaxy A55 trở lên)

Tài liệu này hướng dẫn chi tiết cách biên dịch tệp **`.apk` (Android Package)** ký phát hành (*signed release APK*) để cài đặt trực tiếp lên điện thoại **Samsung Galaxy A55** và các máy Android 14 trở lên.

---

## 1. Kiến trúc & Bảo mật bắt buộc trước khi đóng gói

- **Dữ liệu sách và khóa API luôn nằm trên máy chủ**: Toàn bộ kho tài liệu (`server_data/app.db`), `GEMINI_API_KEY`, xác thực quản trị và API tra cứu (`/api/*`) **chỉ chạy trên máy chủ backend HTTPS riêng**.
- **Tệp APK chỉ chứa giao diện (frontend)**: Tuyệt đối không chép `server_data/app.db`, `.env`, hoặc `GEMINI_API_KEY` vào `dist/`, `android/app/src/main/assets/` hay mã nguồn phía client.
- **Kết nối HTTPS bắt buộc**: `android:usesCleartextTraffic="false"` đã được bật sẵn trong `AndroidManifest.xml`, nên máy chủ backend bắt buộc phải dùng `https://`.

---

## 2. Cấu hình Android hiện tại trong dự án

- **Framework đóng gói**: Capacitor 8 (`@capacitor/core`, `@capacitor/cli`, `@capacitor/android`).
- **Tên hiển thị đầy đủ (`app_name`)**: `Tra cứu quy trình điều trị & thuốc theo sách`
- **Nhãn ngắn trên màn hình chính (`app_short_name`)**: `Tra cứu theo sách`
- **`applicationId` mặc định**: `vn.qlcn.tracuusach` *(có thể đổi trong `capacitor.config.ts` và `android/app/build.gradle` trước lần ký phát hành đầu tiên)*.
- **SDK & Kiến trúc**: `minSdkVersion = 34` (Android 14 — Galaxy A55 khi xuất xưởng), `compileSdkVersion = 36`, `targetSdkVersion = 36`, `abiFilters = "arm64-v8a"`, hướng màn hình dọc (`portrait`).
- **Quyền tối thiểu**: Chỉ có `android.permission.INTERNET` (không xin quyền bộ nhớ, camera, vị trí, danh bạ hay thông báo).
- **Phiên bản**: `versionCode = 1`, `versionName = "1.0.0"`.

---

## 3. Yêu cầu môi trường trên máy biên dịch APK

Môi trường AI Studio chỉ chuẩn bị mã nguồn và dự án gốc `android/` (không cài sẵn JDK/Android SDK). Để biên dịch ra tệp `.apk`, bạn cần chạy trên máy tính cá nhân (Windows/macOS/Linux) hoặc CI/CD có:

1. **Node.js `>= 22.0.0`** (đang dùng Capacitor 8).
2. **JDK 21** (bắt buộc với Android Gradle Plugin `8.13.0` / `compileSdk 36` trong dự án này; không dùng JDK cũ hơn).
3. **Android Studio + Android SDK** đã cài:
   - Android SDK Platform 36 (và Platform 34)
   - Android SDK Build-Tools (tương ứng)
   - Biến môi trường `ANDROID_HOME` (hoặc tệp `android/local.properties` chứa `sdk.dir=...` do Android Studio tự tạo).

---

## 4. Các bước xuất tệp APK ký phát hành (Signed Release APK)

### Bước 1: Triển khai máy chủ backend HTTPS
Triển khai phần backend (`server.ts`, `server/`, `server_data/app.db`) lên một máy chủ hỗ trợ Node.js + HTTPS (ví dụ Cloud Run, VPS có Nginx HTTPS, Railway, Render...). Trên máy chủ đó cần cấu hình đủ:
- `GEMINI_API_KEY`
- `ADMIN_EMAILS`
- `DATABASE_PATH` (nên gắn ổ đĩa lưu trữ bền vững)
- `APP_URL` (địa chỉ HTTPS của máy chủ)

> Máy chủ đã bật sẵn CORS cho origin của Capacitor Android (`https://localhost` và `capacitor://localhost`) trên nhóm tuyến `/api/*`, đồng thời giữ nguyên xác thực token Firebase cho khu vực **Quản trị tài liệu**.

### Bước 2: Cài đặt thư viện & build frontend trỏ về backend HTTPS

Tại thư mục gốc dự án:

```bash
npm install
```

Đặt biến môi trường **`VITE_API_BASE_URL`** trỏ tới URL HTTPS thực tế của máy chủ backend rồi build và đồng bộ sang `android/` *(thay bằng tên miền thật của bạn, không có dấu `/` ở cuối)*:

- **Trên macOS / Linux:**
```bash
VITE_API_BASE_URL="https://api.ten-mien-cua-ban.example" npm run build
npx cap sync android
```

- **Trên Windows (PowerShell):**
```powershell
$env:VITE_API_BASE_URL="https://api.ten-mien-cua-ban.example"
npm run build
npx cap sync android
```

*(Lưu ý: khi chạy web preview hoặc web cùng tên miền, hãy để trống `VITE_API_BASE_URL` để ứng dụng dùng đường dẫn tương đối `/api/*` như mặc định).*

### Bước 3: Tạo khóa ký APK (Keystore) cho lần đầu

Tạo tệp keystore riêng tư (chỉ làm 1 lần và sao lưu cẩn thận; **không bao giờ commit lên Git**):

```bash
keytool -genkeypair -v -keystore android/release-key.jks -keyalg RSA -keysize 2048 -validity 10000 -alias tracuu-release
```

Sao chép mẫu `android/keystore.properties.example` thành `android/keystore.properties` và điền thông tin thật của bạn:

```properties
storeFile=release-key.jks
storePassword=MAT_KHAU_KEYSTORE_CUA_BAN
keyAlias=tracuu-release
keyPassword=MAT_KHAU_KEY_CUA_BAN
```

*(Hoặc truyền qua biến môi trường: `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.)*

### Bước 4: Biên dịch tệp `.apk` release

Chạy Gradle từ thư mục `android/`:

- **Trên macOS / Linux:**
```bash
cd android
./gradlew assembleRelease
```

- **Trên Windows:**
```cmd
cd android
gradlew.bat assembleRelease
```

### Bước 5: Vị trí tệp APK đầu ra

Sau khi biên dịch thành công, tệp APK cài đặt trực tiếp nằm tại:

```text
android/app/build/outputs/apk/release/app-release.apk
```

*(Lưu ý: sử dụng `assembleRelease` để xuất `.apk` cài trực tiếp; **không** dùng `bundleRelease` vì lệnh đó xuất `.aab` dành cho Google Play.)*

---

## 5. Cách cài đặt trực tiếp (sideload) lên Samsung Galaxy A55

1. Chép tệp `app-release.apk` vào điện thoại (qua cáp USB, Zalo/Drive nội bộ, hoặc tải từ link nội bộ an toàn).
2. Trên điện thoại Samsung Galaxy A55, mở ứng dụng **File của bạn (My Files)** → tìm đến `app-release.apk` và chạm để mở.
3. Nếu hệ thống hỏi bảo mật *"Để bảo mật, điện thoại của bạn hiện không được phép cài đặt ứng dụng không xác định từ nguồn này"*:
   - Chạm **Cài đặt** → bật **Cho phép từ nguồn này** cho **File của bạn** (hoặc trình duyệt bạn dùng để mở tệp).
4. Quay lại và bấm **Cài đặt** → đợi hoàn tất → mở ứng dụng **Tra cứu theo sách**.
5. *(Khuyến nghị bảo mật)*: Sau khi cài xong, có thể vào **Cài đặt → Ứng dụng → Truy cập đặc biệt → Cài đặt ứng dụng không xác định** để tắt lại quyền vừa cấp.

---

## 6. Những thành phần còn thiếu để tự tạo file `.apk` hoàn chỉnh

Môi trường AI Studio đã hoàn tất phần mã nguồn web, cấu hình Capacitor, dự án gốc `android/`, biểu tượng, splash screen và cấu hình ký mẫu. Để tạo ra file `app-release.apk` cuối cùng, bạn chỉ cần bổ sung 3 yếu tố phía ngoài:
1. **Địa chỉ URL HTTPS của máy chủ backend** đã triển khai (`VITE_API_BASE_URL`).
2. **Tệp keystore ký phát hành (`.jks`) và mật khẩu** trong `android/keystore.properties`.
3. **Máy tính hoặc hệ thống CI có JDK 21 + Android SDK** để chạy `./gradlew assembleRelease`.
