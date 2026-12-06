<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Cấu hình Workspace

## Thiết lập cục bộ

Dùng [mẫu môi trường backend](../.env.example) cho `.junctura/portal-api.env` và [mẫu cấu hình công khai](../app/public/config.example.json) cho `app/public/config.json`. Giữ bí mật của client trong tệp môi trường backend.

Trong tệp môi trường, điền URL, tenant, issuer và thông tin client đã đăng ký với DX-OS. Đặt `JUNCTURA_PACK_DIR` vào thư mục cấu hình ngành, chẳng hạn [Giáo dục](../examples/packs/education) hoặc [Y tế](../examples/packs/health). Đối chiếu các trường đăng nhập trong cấu hình công khai với [hướng dẫn OIDC của cổng](PORTAL.md#backend-server).

Để mở hồ sơ mới, đặt `OIDC_PORTAL_MODE=same-client` ở backend và `"oidcMode": "same-client"` trong cấu hình công khai. [Cài và kích hoạt cấu hình ngành](PACK_FORMAT.md) bằng cùng định danh backend. Tài khoản nhân viên cần [tư cách thành viên đơn vị](PORTAL.md#cấp-tư-cách-thành-viên-provisioning) và quyền tương ứng theo [Vai trò và quyền](ROLES.md).

## Địa chỉ chuyển tiếp

Vite chuyển tiếp các yêu cầu cùng origin khi phát triển. Đặt các biến Vite trong môi trường của terminal chạy cổng. Với Compose, đặt các biến Caddy trong môi trường dùng để chạy Compose.

| Biến | Nơi dùng | Mặc định | Tác dụng |
| --- | --- | --- | --- |
| `JUNCTURA_URL` | Vite | `http://127.0.0.1:8080` | Chuyển tiếp các tuyến DX-OS và OIDC. Backend cũng cần URL DX-OS trong tệp môi trường. |
| `PORTAL_API_URL` | Vite | `http://127.0.0.1:5190` | Đích chuyển tiếp `/api`. Đổi cùng địa chỉ backend nếu đổi `HOST` hoặc `PORT`. |
| `PORTAL_BIND` | Compose | `127.0.0.1` | Địa chỉ mở cổng web 5180 trên máy chủ. |
| `PORTAL_API_ENV_FILE` | Compose | `.junctura/portal-api.env` | Tệp môi trường cấp cho dịch vụ API. |
| `JUNCTURA_UPSTREAM` | Caddy qua Compose | `http://host.docker.internal:8080` | Đích DX-OS mà container cổng có thể truy cập. |
| `PORTAL_API_UPSTREAM` | Caddy qua Compose | `http://api:5190` | Đích API Workspace trên mạng nội bộ Compose. |

Xem [cấu hình Vite](../app/vite.config.ts), [Compose](../compose.yaml) và [hướng dẫn triển khai](WORKSPACE_GUIDE.md#bản-triển-khai-và-ảnh-container). Bảng biến backend ở [Cổng Workspace](PORTAL.md#backend-server) giải thích địa chỉ lắng nghe, OIDC, giới hạn yêu cầu và tài khoản quản trị ban đầu.

## Trợ lý hỏi đáp

Tính năng tắt mặc định. Khi đặt `JUNCTURA_ASSISTANT_ENABLED=true`, biến `JUNCTURA_ASSISTANT_MODE` chọn `model` (mặc định) hoặc `extractive`. Chế độ `extractive` trích đoạn từ nguồn người hỏi được phép đọc. Chế độ `model` cần `JUNCTURA_ASSISTANT_URL` và `JUNCTURA_ASSISTANT_MODEL`. Có thể đặt thêm `JUNCTURA_ASSISTANT_API_KEY` và `JUNCTURA_ASSISTANT_TIMEOUT_MS` (mặc định 15.000 ms). Xem [phản hồi và quyền truy cập](API.md#trợ-lý-hỏi-đáp-tuỳ-chọn-tắt-mặc-định).

## Thành phần khi dựng và triển khai

- [Thư viện `@junctura/ui`](../packages/ui) dùng React, Tailwind CSS và lucide-react cho khung ứng dụng, bảng, biểu mẫu và trang đăng nhập.
- [Backend](../server/package.json) dùng Node.js 24, `node:http`, SDK `@junctura/server-client`, Ajv và saxes để xác thực, phân quyền, đọc cấu hình ngành và gọi DX-OS.
- [Caddy 2](../Dockerfile) phục vụ cổng tĩnh. [Caddyfile](../Caddyfile) đặt tiêu đề bảo mật, gồm CSP, và chuyển tiếp các tuyến cùng origin.
