<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Cấu hình Workspace

## Thiết lập cục bộ

Dùng [mẫu môi trường backend](../.env.example) để tạo `.junctura/portal-api.env` và [mẫu cấu hình công khai](../app/public/config.example.json) để tạo `app/public/config.json`. Lưu client secret trong file môi trường backend.

Điền URL, tenant, issuer và thông tin client đã đăng ký với DX-OS vào file môi trường. Cho `JUNCTURA_PACK_DIR` trỏ đến thư mục cấu hình ngành, ví dụ [Y tế](../examples/packs/health). Kiểm tra các trường đăng nhập trong cấu hình công khai theo [hướng dẫn OIDC của cổng](PORTAL.md#backend-server).

Để mở hồ sơ mới, đặt `OIDC_PORTAL_MODE=same-client` ở backend và `"oidcMode": "same-client"` trong cấu hình công khai. [Cài và kích hoạt cấu hình ngành](PACK_FORMAT.md) bằng cùng định danh backend. Tài khoản nhân viên cần có [tư cách thành viên đơn vị](PORTAL.md#cấp-tư-cách-thành-viên-provisioning) và quyền tương ứng theo [Vai trò và quyền](ROLES.md).

## Địa chỉ chuyển tiếp

Trong lúc phát triển, Vite chuyển tiếp các yêu cầu cùng origin. Khai báo các biến môi trường Vite trong terminal chạy cổng. Nếu dùng Compose, đặt các biến Caddy trong môi trường chạy Compose.

| Biến | Nơi dùng | Mặc định | Tác dụng |
| --- | --- | --- | --- |
| `JUNCTURA_URL` | Vite | `http://127.0.0.1:8080` | Vite dùng URL này để chuyển tiếp các route DX-OS và OIDC. Backend cũng cần URL DX-OS trong file môi trường. |
| `PORTAL_API_URL` | Vite | `http://127.0.0.1:5190` | Vite chuyển tiếp `/api` đến URL này. Nếu đổi `HOST` hoặc `PORT`, cập nhật URL cho khớp với địa chỉ backend. |
| `PORTAL_BIND` | Compose | `127.0.0.1` | Địa chỉ mở cổng web 5180 trên máy chủ. |
| `PORTAL_API_ENV_FILE` | Compose | `.junctura/portal-api.env` | File môi trường của dịch vụ API. |
| `JUNCTURA_UPSTREAM` | Caddy qua Compose | `http://host.docker.internal:8080` | Địa chỉ DX-OS mà container cổng có thể truy cập. |
| `PORTAL_API_UPSTREAM` | Caddy qua Compose | `http://api:5190` | Địa chỉ API Workspace trên mạng nội bộ Compose. |

Xem chi tiết trong [cấu hình Vite](../app/vite.config.ts), [Compose](../compose.yaml) và [hướng dẫn triển khai](WORKSPACE_GUIDE.md#bản-triển-khai-và-ảnh-container). Bảng biến môi trường backend ở [Cổng Workspace](PORTAL.md#backend-server) giải thích cách đặt địa chỉ lắng nghe, cấu hình OIDC, giới hạn yêu cầu và tài khoản quản trị ban đầu.

## Trợ lý hỏi đáp

Mặc định, trợ lý hỏi đáp tắt. Để bật, đặt `JUNCTURA_ASSISTANT_ENABLED=true`. Dùng `JUNCTURA_ASSISTANT_MODE` để chọn `model` (mặc định) hoặc `extractive`. Ở chế độ `extractive`, trợ lý lấy các đoạn trích từ nguồn mà người hỏi có quyền đọc. Với chế độ `model`, cần đặt `JUNCTURA_ASSISTANT_URL` và `JUNCTURA_ASSISTANT_MODEL`. Có thể đặt thêm `JUNCTURA_ASSISTANT_API_KEY` và `JUNCTURA_ASSISTANT_TIMEOUT_MS` (mặc định 15.000 ms). Xem [phản hồi và quyền truy cập](API.md#trợ-lý-hỏi-đáp-tuỳ-chọn-tắt-mặc-định).

## Thành phần khi dựng và triển khai

- [Thư viện `@junctura/ui`](../packages/ui) dùng React, Tailwind CSS và lucide-react cho khung ứng dụng, bảng, biểu mẫu và trang đăng nhập.
- [Backend](../server/package.json) dùng Node.js 24, `node:http`, SDK `@junctura/server-client`, Ajv và saxes để xác thực, phân quyền, đọc cấu hình ngành và gọi DX-OS.
- [Caddy 2](../Dockerfile) phục vụ các file tĩnh của cổng. [Caddyfile](../Caddyfile) cấu hình các header bảo mật (gồm CSP) và chuyển tiếp các route cùng origin.
