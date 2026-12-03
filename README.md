<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Junctura Workspace

[![Checks](https://github.com/vku2-open-source-2026/junctura-workspace/actions/workflows/ci.yml/badge.svg)](https://github.com/vku2-open-source-2026/junctura-workspace/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

**Tầng 2 của Junctura: không gian làm việc chung cho tổ chức có nhiều đơn vị cùng xử lý hồ sơ và công việc.** Mọi dữ liệu nằm ở lõi Junctura DX-OS (Tầng 1, bản 0.4.0 trở lên); Workspace chỉ thêm giao diện, quy trình và quyền theo từng đơn vị. Muốn dùng cho ngành nào, cài một cấu hình ngành gồm nhãn, vai trò, loại hồ sơ, biểu mẫu và quy trình. Mã nguồn không chứa từ ngữ của riêng ngành nào.

**Bản đang chạy:** https://workspace.junctura.studio (đăng nhập bằng tài khoản Junctura).

## Mục lục

[Làm được gì](#làm-được-gì) · [Hướng dẫn theo vai trò](#hướng-dẫn-theo-vai-trò) · [Kiến trúc](#kiến-trúc) · [Cài và chạy](#cài-và-chạy) · [Cấu hình](#cấu-hình) · [Kiểm tra](#kiểm-tra) · [Bảo mật](#bảo-mật-và-chất-lượng) · [Tài liệu](#tài-liệu)

## Làm được gì

| Phần | Việc |
| --- | --- |
| Làm việc | Việc hôm nay của đơn vị, bảng tin, danh bạ liên thông, kho tài liệu của đơn vị |
| Hồ sơ liên thông | Mở hồ sơ theo biểu mẫu, chuyển cho đơn vị khác, hoàn tất từng bước của quy trình (BPMN 2.0), trao đổi và đính kèm tệp |
| Điều hành | Số liệu sống theo trạng thái, loại hồ sơ, đơn vị gửi, đơn vị nhận, đọc từ DX-OS |
| Trợ lý hỏi đáp | Tuỳ chọn, tắt mặc định; chỉ trả lời từ nội dung người hỏi được phép đọc |

Giao diện tiếng Việt, dùng được bằng bàn phím (có liên kết bỏ qua điều hướng), có chế độ sáng/tối và cỡ chữ. Đăng nhập bằng danh tính Junctura (OIDC + PKCE); quyền hành động chỉ tính theo nhóm của đúng đơn vị đang chọn.

## Hướng dẫn theo vai trò

| Vai trò | Làm gì trong Workspace |
| --- | --- |
| Nhân viên đơn vị gửi (ví dụ y tá, y sĩ ở trạm) | Vào **Hồ sơ liên thông → Mở hồ sơ mới**, chọn quy trình và đơn vị nhận, nêu lý do và mức ưu tiên; theo dõi trạng thái ở **Danh sách hồ sơ**. Không nhập dữ liệu nhạy cảm vào ô mô tả: hồ sơ chỉ mang mã tham chiếu |
| Nhân viên đơn vị nhận (ví dụ bác sĩ ở bệnh viện) | Mở **Việc hôm nay**, nhận bước được giao, chọn quyết định (tiếp nhận, điều trị, từ chối kèm lý do) và điền biểu mẫu của bước |
| Người đăng bảng tin | Thuộc nhóm đăng tin của đơn vị đăng tin: đăng, ghim và chọn người nhận (toàn bộ, một đơn vị hoặc một nhóm) |
| Người vận hành | Cài cấu hình ngành, cấp tư cách thành viên đơn vị qua API Directory của DX-OS, đặt biến môi trường. Xem [docs/PORTAL.md](docs/PORTAL.md) |

## Kiến trúc

```text
Trình duyệt ──► Caddy (cổng tĩnh, tiêu đề bảo mật, /api cùng origin)
                  └─► server/ (/api, Node 24) ──► @junctura/server-client ──► Junctura DX-OS (Tầng 1)
```

| Thư mục | Vai trò |
| --- | --- |
| `app/` | Cổng web (React, Vite) |
| `packages/ui` | Thư viện giao diện dùng chung `@junctura/ui` |
| `server/` | API: giữ bí mật ứng dụng, ghi dữ liệu vào DX-OS bằng khoá lặp an toàn (Idempotency-Key), giới hạn tần suất theo phiên, địa chỉ và lần đăng nhập thất bại |
| `examples/` | Hai cấu hình ngành mẫu (`education`, `health`) và ví dụ gọi API; chỉ dữ liệu tổng hợp |
| `schemas/` | JSON Schema cho định dạng cấu hình ngành |
| `docs/` | Cổng và biến môi trường, API, định dạng, nghiệm thu, kế hoạch |

## Cài và chạy

Cần Node 24 (xem `.node-version`) và một stack Junctura DX-OS đang chạy.

**Từ mã nguồn (phát triển):**

```sh
npm --prefix packages/ui ci && npm --prefix packages/ui run build
npm --prefix server ci
npm --prefix app ci
mkdir -p .junctura && cp .env.example .junctura/portal-api.env   # điền giá trị, xem mục Cấu hình
node --env-file=.junctura/portal-api.env server/main.mjs &
npm --prefix app run dev                    # http://localhost:5180
```

**Bằng Docker:** `compose.yaml` dựng cổng (Caddy) và đặt `JUNCTURA_UPSTREAM` là địa chỉ stack; API chạy từ `server/Dockerfile` với tệp env của bạn. Ảnh ghim theo digest, bỏ mọi capability, giới hạn bộ nhớ và số tiến trình, có kiểm tra sức khoẻ.

```sh
docker compose up -d --build
```

Các bước đầy đủ cho người vận hành, kể cả chạy thử toàn bộ suite: [docs/RUNBOOK.md](docs/RUNBOOK.md) và [docs/PORTAL.md](docs/PORTAL.md).

## Cấu hình

Mẫu đầy đủ ở [`.env.example`](.env.example), từng biến được giải thích trong [docs/PORTAL.md](docs/PORTAL.md). Các biến quan trọng nhất:

| Biến | Ý nghĩa |
| --- | --- |
| `JUNCTURA_URL`, `JUNCTURA_TENANT` | Địa chỉ DX-OS và tenant |
| `JUNCTURA_APP_CLIENT_ID`, `JUNCTURA_APP_CLIENT_SECRET` | Client backend của ứng dụng đã đăng ký (bí mật) |
| `OIDC_ISSUER` | Issuer mà token phải mang |
| `JUNCTURA_PACK_DIR` | Bắt buộc: thư mục cấu hình ngành cần phục vụ, ví dụ `examples/packs/health` |
| `JUNCTURA_BOARD_UNIT`, `JUNCTURA_BOARD_GROUP` | Tuỳ chọn, đặt cùng nhau: đơn vị và nhóm có quyền đăng bảng tin; bỏ cả hai thì bảng tin chỉ đọc |
| `JUNCTURA_TRUST_PROXY` | Đặt `true` khi API chạy sau Caddy để giới hạn tần suất theo địa chỉ thật |

## Kiểm tra

```sh
npm --prefix packages/ui test && npm --prefix packages/ui run typecheck
npm --prefix server test
npm --prefix app test && npm --prefix app run typecheck && npm --prefix app run build
npm run check:neutral && npm run test:guards   # không từ ngữ riêng ngành; guard commit và PR
```

## Bảo mật và chất lượng

- Trình duyệt không giữ bí mật nào; API kiểm tra danh tính bằng chính bearer của người gọi, trả 429 kèm `Retry-After` khi vượt giới hạn.
- CI: kiểm tra kiểu, kiểm thử, quét bí mật (gitleaks), CodeQL, SPDX SBOM, kiểm lỗ hổng phụ thuộc (`npm audit --omit=dev`), kiểm tra REUSE/SPDX và kiểm tra lịch sử commit.
- Báo lỗ hổng theo [SECURITY.md](SECURITY.md).

## Tài liệu

| Tài liệu | Nội dung |
| --- | --- |
| [docs/PORTAL.md](docs/PORTAL.md) | Cổng, backend, biến môi trường, cấp tư cách thành viên, chế độ đăng nhập |
| [docs/API.md](docs/API.md) | Hợp đồng API (kèm [OpenAPI](docs/contracts/workspace-api.openapi.json)) |
| [docs/PACK_FORMAT.md](docs/PACK_FORMAT.md) | Định dạng cấu hình ngành v1 và cách kiểm tra |
| [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) | Kết quả nghiệm thu trên stack thật |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Runbook chạy và trình diễn |
| [docs/PLAN.md](docs/PLAN.md) | Kế hoạch triển khai Tầng 2 |
| [CONTRIBUTING.md](CONTRIBUTING.md), [CHANGELOG.md](CHANGELOG.md), [THIRD-PARTY.md](THIRD-PARTY.md) | Đóng góp, lịch sử thay đổi, phụ thuộc bên thứ ba |

Giấy phép Apache-2.0.
