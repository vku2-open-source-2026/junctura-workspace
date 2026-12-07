<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Đóng góp vào Junctura Workspace

Cảm ơn bạn đã quan tâm đến Junctura Workspace. Tài liệu này hướng dẫn bạn mở issue, gửi pull request (PR), chạy kiểm tra và làm theo quy ước của repo về REUSE/SPDX và CHANGELOG.

## Chuẩn bị môi trường

- Dùng Node 24 theo đúng phiên bản ghim trong `.node-version`.
- Dùng Docker với Compose để kiểm tra `compose.yaml`.
- Chuẩn bị Python có sẵn `pip` để cài `reuse` (xem `requirements-reuse.txt`).
- Bạn chỉ cần repo này để build và chạy cổng. Cổng lấy gói ngành từ `GET /api/pack` của backend. Xem [docs/PORTAL.md](docs/PORTAL.md). Chỉ bước kiểm tra gói Y tế đã ghim trên CI mới cần checkout Junctura Health vào `.junctura-health/` theo phiên bản trong `.junctura-health-version`.

## Chạy các kiểm tra

Các lệnh trong bảng khớp với workflow `Checks` trong `.github/workflows/ci.yml` và hướng dẫn chạy trong [docs/PORTAL.md](docs/PORTAL.md).

| Lệnh | Mục đích |
| --- | --- |
| `python -m pip install -r requirements-reuse.txt && reuse lint` | Kiểm tra metadata bản quyền REUSE/SPDX |
| `docker compose config --quiet` | Kiểm tra cấu hình Compose |
| `npm run test:guards` | Chạy kiểm thử các CI guard bằng fixture. Dùng phiên bản Node đã ghim, không cần cài thêm gói. |
| `npm run check:hygiene -- --range <a>..<b>` | Guard từ chối commit có tác giả, người commit hoặc đồng tác giả ghi trong trailer là bot hay công cụ AI. Guard cũng từ chối dấu vết sử dụng hoặc ghi công công cụ trong thông điệp commit, tiêu đề và nội dung PR. CI chạy bước này cho PR và đọc `PR_TITLE`, `PR_BODY` từ biến môi trường. |
| `npm run check:neutral` | Guard `check:neutral` kiểm tra mã chạy của cổng để phát hiện từ ngữ, dữ liệu hoặc import gắn cứng với một ngành, cũng như các import từ nguồn Health, demo hoặc seed cũ. Ghi lý do cho từng ngoại lệ trong `scripts/sector-neutral-allowlist.json`. Guard báo lỗi nếu mục nào không còn dùng. |
| `npm run check:storage` | Guard `check:storage` kiểm tra mã chạy để ngăn việc lưu dữ liệu nghiệp vụ vào SQLite, ghi tệp tuỳ ý trên host, đọc seed ở production hoặc đọc `.env` của repo khác. Các ngoại lệ nằm trong `scripts/storage-allowlist.json`. |
| `npm --prefix server ci` | Cài phụ thuộc backend |
| `npm --prefix server test` | Chạy kiểm thử backend |
| `node scripts/check-health-pack.mjs` | Kiểm tra gói Y tế thật trong bản checkout Junctura Health theo phiên bản đã ghim (cần `.junctura-health/`) |
| `npm --prefix packages/ui ci` | Cài các gói mà phần giao diện dùng chung của repo cần |
| `npm --prefix app ci` | Cài phụ thuộc frontend |
| `npm --prefix app run typecheck` | Kiểm tra kiểu frontend |
| `npm --prefix app test` | Chạy kiểm thử frontend |
| `npm --prefix app run build` | Build frontend |

Trên GitHub, CI chỉ checkout thư mục `pack/` của Junctura Health theo phiên bản ghim trong `.junctura-health-version` rồi dùng lệnh trong bảng để kiểm tra gói Y tế thật. Frontend và backend không dùng bản checkout này. Khi làm việc trên máy, bạn có thể chạy các lệnh frontend mà không cần `.junctura-health/`.

Workflow `Checks` dùng thứ tự cố định trên runner sạch. CI bắt đầu với các bước kiểm tra ổn định và không cần cài phụ thuộc (REUSE, Compose, schema, hợp đồng API và hai CI guard). Sau đó, workflow cài các gói backend theo phiên bản đã ghim bằng `npm --prefix server ci`. Bước này cần thiết vì `scripts/check-health-pack.mjs` import `server/packs.mjs`, vốn dùng ajv/saxes từ `server/node_modules`. Tiếp theo là bước kiểm tra gói Y tế đã ghim và kiểm thử backend. Cuối cùng, CI chạy typecheck, kiểm thử và build frontend. Mỗi gói phụ thuộc chỉ được cài một lần.

Hai guard quét mã chạy trong `app/src/`, `packages/ui/src/` và các mô-đun JS/TS ở mọi cấp thư mục trong `server/` (trừ mã kiểm thử). Phạm vi quét cũng gồm `app/index.html`, `app/public/config.example.json` và các điểm vào cấu hình build đã xuất bản (`vite.config.ts`, tsconfig). Guard bỏ qua pack fixture, mã kiểm thử và công cụ vận hành. Khi cần ngoại lệ, hãy thêm mục có lý do vào allowlist và giữ nguyên quy tắc của guard. Với mục `file-write`, ghi đúng dòng vi phạm.

## Mở issue

Dùng một trong hai mẫu issue trong `.github/ISSUE_TEMPLATE/`.

- **Việc** dùng cho công việc mới. Ghi rõ phạm vi, các phụ thuộc và điều kiện nghiệm thu của từng việc.
- **Lỗi** dùng để báo lỗi khi chạy cổng hoặc backend. Chỉ gửi chi tiết về lỗ hổng bảo mật theo hướng dẫn trong [SECURITY.md](SECURITY.md).

Repo chỉ nhận issue theo hai mẫu trên. Ngoại lệ duy nhất là issue trống, dành riêng để báo cáo lỗ hổng bảo mật khi không có kênh báo cáo riêng tư. Xem [SECURITY.md](SECURITY.md). Nếu chưa rõ nên dùng mẫu nào, hãy chọn **Việc** và mô tả thêm.

## Mở PR

1. Tạo một nhánh riêng cho mỗi issue. Push lên fork hoặc lên một nhánh trong cùng repo.
2. Viết thông điệp commit ngắn gọn và dùng tiền tố phạm vi theo các commit trước (`docs:`, `fix(portal):`, `ci:`).
3. Mở PR vào `main` và dẫn link đến issue liên quan. Trong workflow `Checks`, CI chạy `reuse lint`, kiểm tra cấu hình Compose, chạy các CI guard (`check:neutral`, `check:storage`), kiểm tra gói Y tế đã ghim và kiểm thử backend. Với frontend, CI chạy typecheck, kiểm thử và build.
4. Có thể merge PR sau khi CI xanh và đã có người duyệt. Lịch sử repo hiện dùng merge commit.

## Thêm SPDX cho tệp mới

Thêm metadata bản quyền SPDX cho mỗi tệp mới. Ngoại lệ `*.json` đã được ghi trong `REUSE.toml`.

Dùng mẫu sau cho tệp hỗ trợ chú thích HTML (Markdown, XML).

```html
<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->
```

Dùng mẫu sau cho tệp dùng `#` làm chú thích (YAML, shell, Dockerfile, Makefile, …).

```yaml
# SPDX-FileCopyrightText: 2026 Junctura Contributors
# SPDX-License-Identifier: Apache-2.0
```

Trước khi push, chạy `reuse lint` để kiểm tra metadata.

## Cập nhật CHANGELOG

Với mỗi thay đổi đáng chú ý trong PR (tính năng mới, sửa lỗi, thay đổi cấu hình), thêm một mục dưới `## Unreleased` trong `CHANGELOG.md`. Giữ nguyên số phiên bản trong PR. Người phát hành sẽ cập nhật số này khi release.

## Báo cáo lỗ hổng bảo mật

Không mở issue công khai cho lỗ hổng bảo mật. Xem [SECURITY.md](SECURITY.md) để biết kênh báo cáo.

## Bản quyền các đóng góp

Khi đóng góp, bạn đồng ý cấp phép cho phần đóng góp của mình theo giấy phép Apache-2.0 của repo (xem `LICENSE` và `NOTICE`).
