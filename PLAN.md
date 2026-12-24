# Nudge — Adaptive Web Companion: Tiến độ & Kế hoạch phát triển

> Chrome MV3 Extension hỗ trợ người dùng hạn chế vận động thao tác web bằng cử chỉ đầu / tay cục bộ (MediaPipe), giao diện thích ứng ít gây rối mắt và các cơ chế chống nhầm an toàn.

---

## 1. Tiến độ hiện tại (Đã hoàn thành & Kiểm chứng)

### Kiến trúc lõi & Tách lỗi (Fault Isolation)
- Chrome MV3 Side Panel (`sidepanel.html`, `src/sidepanel/main.ts`) + Content Script Shadow DOM (`src/content/index.ts`, `src/content/overlayUI.ts`) + Background Service Worker (`src/background/serviceWorker.ts`).
- MediaPipe `FaceLandmarker` + `HandLandmarker` chạy local trong extension (`public/wasm/`, `public/models/`) với GPU fallback sang CPU.

### Điều khiển cử chỉ & Chống nhầm
- **Điều hướng 2 chiều (Bidirectional Navigation)**:
  - Mặc định 2 cử động: **Quay mặt PHẢI** = Xuống (`NEXT`), **Quay mặt TRÁI** = Lên (`PREV`), **Nhắm mắt giữ ~1s** (`blink_hold`) = Chọn (`SELECT`).
  - Hỗ trợ khóa chéo chống giật ngược (`450ms` rebound lockout) giữa hai hướng trái/phải và mắt.
  - Mở rộng vùng chết (`deadzone = 0.10`) để nghiêng đầu nhẹ không kích hoạt nhầm.
- **Lọc nhiễu & An toàn**:
  - EMA smoothing, sustain gating (`200ms` mặc định, `900ms` cho `blink_hold`), hysteresis + cooldown, single-winner frame arbitration (`src/sidepanel/gesturePolicy.ts`), khôi phục neutral khi mất tracking.
  - Tự động đổi chế độ qua cử chỉ phụ mặc định **tắt** (`modeSwitchSignal: 'none'`); giữ cử chỉ chính `4s` chỉ dùng để đánh thức Sleep Mode.
- **Hiệu chuẩn (Calibration) & Ngưỡng an toàn**:
  - Calibration 3 pha (~10.5s) kèm kiểm tra tách biệt tối thiểu (`>= 0.14`) và sàn ngưỡng tối thiểu (`0.22`), từ chối lưu ngưỡng quá nhạy; nút `↺ Mặc định` đặt lại nhanh về `0.35 / 0.35 / 0.42`.

### Giao diện thích ứng & Thao tác trên trang
- **Overlay Shadow DOM nhỏ gọn (`246px`)** ở góc dưới phải, tự đồng bộ trạng thái Bật/Tắt qua mọi tab/trang mới (`nudge_companion_enabled_v1`).
- **Thanh cuộn nhanh 2 cột trên đầu dock**: `⬆️ Cuộn lên` (index 0) và `⬇️ Cuộn xuống` (index 1); con trỏ mặc định bắt đầu ở hành động ưu tiên đầu tiên (index 2) giúp cuộn lên/xuống chỉ cách 1–2 lần quay trái.
- **Phân tích DOM & Ngữ cảnh trang**: sửa nhận diện trang Wiki/từ điển thành `Đọc tin & Tra cứu`, hạ ưu tiên banner thông báo dài.
- **Bàn phím cụm dự đoán (`src/content/clusterKeyboard.ts`)**: drill-down ký tự/số/ký hiệu chính xác + gợi ý theo token.
- **Auto-Fill & Xác nhận rủi ro (`src/content/safetyLayer.ts`)**: xem trước thông tin che bớt trước khi điền, xác nhận 2 bước với nút nhạy cảm (Thanh toán, Xóa, Gửi...).
- **Kiểm thử tự động**: `19/19` unit test (`npm test`), `tsc --noEmit` (`npm run typecheck`), `npm run build` đều đạt.

---

## 2. Dự định tiếp theo (Roadmap)

### Giai đoạn kế tiếp: Tích hợp Điều khiển bằng Giọng nói (Voice Control)
- **Mục tiêu**: Bổ sung kênh điều khiển bằng giọng nói tùy chọn, hoạt động độc lập (bật/tắt riêng, lỗi micro không ảnh hưởng tới camera/MediaPipe) và ánh xạ thẳng vào bộ lệnh hiện có (`NEXT`, `PREV`, `SELECT`, `BACK`, `SCROLL_UP`, `SCROLL_DOWN`, `TOGGLE_SLEEP`).
- **Hai phương án kỹ thuật dự kiến**:
  1. **Web Speech API (`webkitSpeechRecognition` trong Side Panel)**:
     - Nhẹ, phản hồi nhanh cho khẩu lệnh ngắn tiếng Việt (*"xuống"*, *"lên"*, *"chọn"*, *"quay lại"*, *"cuộn lên"*, *"cuộn xuống"*) và nhập liệu bằng giọng nói trực tiếp vào ô tìm kiếm/form.
     - Cần Internet (xử lý qua Chrome speech service), xin quyền Micro tương tự `permission.html`, và bổ sung cơ chế từ khóa kích hoạt / ngưỡng tin cậy để tránh nhiễu phòng ồn.
  2. **Nhận diện giọng nói Offline (WASM — Vosk / Whisper tiny / Sherpa-ONNX)**:
     - Chạy 100% cục bộ không cần mạng, giữ dữ liệu giọng nói trên thiết bị.
     - Cần cân nhắc dung lượng model khi đóng gói extension và mức dùng CPU/RAM khi chạy song song với MediaPipe.
- **Hạng mục triển khai dự kiến**:
  - Thêm `src/sidepanel/voiceEngine.ts` (module độc lập, graceful fallback khi không có quyền mic hoặc trình duyệt không hỗ trợ).
  - Thêm thanh trạng thái + công tắc Bật/Tắt Micro và cấu hình khẩu lệnh trong Side Panel.
  - Bổ sung unit test cho bộ ánh xạ khẩu lệnh và cơ chế chống kích hoạt lặp (cooldown/lockout giữa giọng nói và cử chỉ).
