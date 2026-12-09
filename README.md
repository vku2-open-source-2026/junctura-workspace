<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

<div align="center">

<img src="app/public/favicon.svg" alt="Junctura" width="88" height="88">

# Junctura Workspace

**Không gian làm việc dùng chung, trung lập ngành, giúp nhiều đơn vị cùng xử lý hồ sơ, công việc và thông tin. Workspace chạy trên Junctura DX-OS, hỗ trợ phân vai, chuyển hồ sơ và đối soát.**

[![Checks](https://github.com/vku2-open-source-2026/junctura-workspace/actions/workflows/ci.yml/badge.svg)](https://github.com/vku2-open-source-2026/junctura-workspace/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/vku2-open-source-2026/junctura-workspace?color=176B80)](https://github.com/vku2-open-source-2026/junctura-workspace/releases)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![REUSE compliant](https://img.shields.io/badge/REUSE-compliant-18877A.svg)](REUSE.toml)

[Bản đang chạy](https://workspace.junctura.studio) · [Giới thiệu](#giới-thiệu) · [Giao diện](#giao-diện) · [Kiến trúc](#kiến-trúc) · [Bắt đầu nhanh](#bắt-đầu-nhanh) · [Tài liệu](#tài-liệu) · [Tầng 1](https://github.com/vku2-open-source-2026/junctura-dxos)

</div>

---

## Giới thiệu

Tầng 1 ([Junctura DX-OS](https://github.com/vku2-open-source-2026/junctura-dxos)) là nền tảng **headless**, cung cấp định danh, dữ liệu, tệp, quy trình và kiểm toán. Tầng này không có giao diện cho người dùng cuối. Các ứng dụng ngành ở Tầng 3 dùng chung hồ sơ, danh bạ, bảng tin và bảng công việc ở **Tầng 2**.

**Junctura Workspace** không ghi cứng tên ngành. Khi triển khai cho một ngành, người vận hành cài một *cấu hình ngành* gồm nhãn, vai trò, loại đơn vị, loại hồ sơ, biểu mẫu và quy trình BPMN. Workspace đọc cấu hình đó để hiển thị giao diện và chạy quy trình. Tầng 1 lưu toàn bộ trạng thái. Workspace không có cơ sở dữ liệu riêng và không ghi tệp lên đĩa.

Workspace tổ chức các tính năng theo bốn chiều **H–P–D–I**.

- **H · Con người số, Làm việc:** xem việc hôm nay của đơn vị, bảng tin, danh bạ liên thông và kho tài liệu đơn vị.
- **P · Quy trình số, Hồ sơ:** mở hồ sơ theo biểu mẫu, chuyển hồ sơ giữa các đơn vị và hoàn tất từng bước.
- **D · Dữ liệu số, Điều hành:** xem số liệu cập nhật theo trạng thái, loại hồ sơ, đơn vị gửi và đơn vị nhận.
- **I · Trí tuệ số:** trợ lý hỏi đáp tuỳ chọn, mặc định tắt. Trợ lý chỉ dùng nội dung người hỏi có quyền đọc để trả lời.

### Ví dụ

Đơn vị A mở hồ sơ theo biểu mẫu của cấu hình ngành rồi gửi cho đơn vị B. B thấy việc "Tiếp nhận" trong **Việc hôm nay** và xử lý từng bước. Sau đó, kết quả quay về A. Cả hai đơn vị xem chung một dòng thời gian có người thực hiện và nhật ký của từng bước. Trong luồng chuyển tuyến của cấu hình mẫu Y tế, A là trạm y tế, còn B là bệnh viện. Cấu hình này dùng cùng mã nguồn Workspace, không cần sửa dòng nào.

## Tính năng nổi bật

**Không gian làm việc**
- Với hồ sơ liên đơn vị, người dùng mở hồ sơ, giao việc và ra quyết định theo quy trình BPMN. Khi từ chối, người xử lý ghi rõ lý do. Hồ sơ có biểu mẫu theo từng bước, ghi chú và tệp đính kèm.
- Người đăng có thể ghim bài và chọn đối tượng nhận tin (toàn bộ, một đơn vị hoặc một nhóm). Workspace có danh bạ liên thông và kho tài liệu đơn vị hỗ trợ chia sẻ chỉ đọc.
- Người dùng tìm hồ sơ, bảng tin và tài liệu ở cùng một chỗ. Workspace luôn kiểm tra quyền của người tìm.
- Workspace tự quản lý vai trò và quyền thao tác (đăng thông báo, cấp vai trò). Tầng 1 chỉ giữ tài khoản, đơn vị và nhóm. Xem [Vai trò và quyền](docs/ROLES.md).
- Khi bật cấu hình `provenance`, tài liệu, ghi chú và tệp đính kèm có nút **Xem nguồn gốc** để mở màn nguồn gốc của Console.
- Giao diện tiếng Việt hỗ trợ bàn phím và có liên kết bỏ qua điều hướng. Người dùng có thể chọn chế độ sáng/tối và cỡ chữ. Khi gặp lỗi, giao diện báo lỗi dễ hiểu và có nút thử lại.

**Trung lập ngành, cắm-rút**
- Người vận hành có thể cài hoặc đổi cấu hình ngành mà không sửa mã nguồn. Repo có sẵn cấu hình mẫu Y tế để thử.
- Lệnh `npm run check:neutral` chặn từ ngữ riêng của ngành trong mã chạy. Danh sách ngoại lệ hiện để trống.
- Workspace dùng OpenAPI 3.1 để mô tả hợp đồng API cho ứng dụng Tầng 3. CI kiểm tra hợp đồng này.

**An toàn và vận hành**
- Workspace dùng bearer token của người gọi để lấy danh tính và nhóm từ DX-OS. Khi xét quyền thực hiện thao tác, Workspace chỉ tính các nhóm của đơn vị đang chọn.
- Khi ghi dữ liệu, Workspace dùng `Idempotency-Key` để yêu cầu gửi lại không tạo bản ghi trùng. Hệ thống giới hạn tần suất theo phiên, địa chỉ và các lần đăng nhập thất bại. Khi vượt giới hạn, hệ thống trả 429 kèm `Retry-After`.
- Cấu hình triển khai ghim image container theo digest, bỏ toàn bộ capability, giới hạn bộ nhớ và số tiến trình, đồng thời bật kiểm tra sức khoẻ. Caddy đặt các header bảo mật và áp dụng CSP chặt.
- CI kiểm tra kiểu, chạy test, quét bí mật và chạy CodeQL. Pipeline cũng tạo SPDX SBOM và kiểm tra lỗ hổng trong các phụ thuộc, REUSE/SPDX và lịch sử commit.

## Giao diện

Các ảnh chụp từ bản demo dùng dữ liệu giả lập.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/preview-1.png" alt="Việc và hồ sơ liên đơn vị"><br><sub><b>Việc và hồ sơ liên đơn vị</b></sub></td>
    <td width="50%"><img src="docs/screenshots/preview-2.png" alt="Loại hồ sơ và đơn vị tham gia"><br><sub><b>Loại hồ sơ và đơn vị tham gia</b></sub></td>
  </tr>
</table>

## Kiến trúc

<p align="center">
  <a href="docs/images/architecture.png"><img src="docs/images/architecture.png" alt="Kiến trúc Tầng 2 Junctura Workspace: nhân viên đơn vị, ứng dụng Tầng 3 và cấu hình ngành đi qua Caddy vào giao diện và backend Workspace gồm bốn mô-đun H–P–D–I, rồi gọi Tầng 1 Junctura DX-OS qua cổng API" width="100%"></a>
</p>

- **Tầng 1 · Junctura DX-OS.** [junctura-dxos](https://github.com/vku2-open-source-2026/junctura-dxos) là nền tảng headless. Tầng này lưu toàn bộ trạng thái của Workspace và kiểm tra lại quyền ở mỗi lần gọi.
- **Tầng 2 · Junctura Workspace (repo này).** Workspace cung cấp giao diện trung lập ngành cho nhân viên và API cho Tầng 3. Workspace không có cơ sở dữ liệu riêng và không ghi tệp lên đĩa.
- **Tầng 3 · Nghiệp vụ ngành.** Cấu hình ngành và ứng dụng nằm ở repo riêng. Các ứng dụng trao đổi qua vé dùng một lần của Tầng 1, không gọi trực tiếp lẫn nhau.

Chi tiết: [Kiến trúc](docs/ARCHITECTURE.md) · [Cổng và biến môi trường](docs/PORTAL.md) · [Mô hình ba tầng](https://github.com/vku2-open-source-2026/junctura-dxos/blob/main/docs/TIER_MODEL.md).

| Luật | Cách thực hiện ở Tầng 2 |
| --- | --- |
| Tầng 2 → Tầng 1 | Backend gọi DX-OS qua `@junctura/server-client`. Khi đọc danh tính, hồ sơ và việc, backend dùng bearer của người dùng. Khi ghi dữ liệu của ứng dụng, backend dùng định danh ứng dụng |
| Tầng 3 → Tầng 2 | Tầng 3 dùng API Workspace để làm việc với hồ sơ, việc, bảng tin, danh bạ và tài liệu đơn vị |
| Không ghi cứng tên ngành | `check:neutral` chạy trong CI |
| Không lưu trữ cục bộ | CI chạy `check:storage`. Tầng 1 lưu dữ liệu trong các collection `ws_*` |

### Bốn mô-đun H–P–D–I

| Mô-đun | Màn hình | Tuyến API | Dịch vụ Tầng 1 dùng |
| --- | --- | --- | --- |
| **H · Con người số** (Làm việc) | Việc hôm nay, Bảng tin, Danh bạ, Tài liệu đơn vị, Tìm kiếm | `/api/tasks`, `/api/notices`, `/api/directory`, `/api/documents`, `/api/search` | Định danh, Danh bạ, Dữ liệu, Tệp, Tìm kiếm |
| **P · Quy trình số** (Hồ sơ) | Mở hồ sơ mới, Danh sách hồ sơ, chi tiết và lịch sử | `/api/cases`, `/api/tasks/{id}/complete`, `…/notes`, `…/files` | Quy trình, Dữ liệu, Tệp |
| **D · Dữ liệu số** (Điều hành) | Số liệu điều hành, Đối soát nhật ký, Rà soát truy cập ngoại lệ | `/api/operations/summary`, `/api/audit/*`, `/api/exceptional-accesses` | Quy trình (tổng hợp), Kiểm toán |
| **I · Trí tuệ số** (Trợ lý) | Hỏi đáp trong cổng (tuỳ chọn, mặc định tắt) | `/api/assistant/ask` | Tìm kiếm (kiểm tra quyền với từng kết quả) |

### Bên trong Tầng 2

| Thành phần | Công nghệ | Vai trò |
| --- | --- | --- |
| `app/` | React, Vite, TypeScript | Cổng web gồm trang công khai và không gian làm việc |
| `packages/ui` | React, Tailwind, `lucide-react` | Thư viện giao diện dùng chung `@junctura/ui` (khung ứng dụng, bảng, form, trạng thái, trang đăng nhập) |
| `server/` | Node.js 24 (`node:http`), `@junctura/server-client`, `ajv`, `saxes` | API `/api` xác minh token, kiểm tra quyền, ghi dữ liệu vào Tầng 1 và giới hạn tần suất |
| `Caddyfile`, `Dockerfile` | Caddy 2 | Caddy phục vụ cổng tĩnh, đặt header bảo mật và chuyển tiếp `/api` và OIDC trên cùng origin |
| `examples/packs/` | JSON, BPMN | Có hai cấu hình ngành mẫu. Người vận hành cài cấu hình thật vào Tầng 1 và chọn bằng `JUNCTURA_PACK_DIR` |

Xem phiên bản và giấy phép của từng phụ thuộc trong [THIRD-PARTY.md](THIRD-PARTY.md).

### Một hồ sơ liên đơn vị diễn ra thế nào

1. Nhân viên đơn vị gửi mở hồ sơ theo biểu mẫu của cấu hình ngành, kèm `Idempotency-Key`. Workspace kiểm tra vai trò và đơn vị nhận rồi khởi chạy quy trình ở Tầng 1.
2. Tầng 1 giao việc cho nhóm phụ trách ở đơn vị nhận. Nhóm thấy việc được giao trong **Việc hôm nay**.
3. Người nhận chọn quyết định và điền biểu mẫu. Workspace chuyển quyết định đến bộ máy xử lý quy trình.
4. Cả hai đơn vị xem ghi chú và tệp đính kèm trên cùng hồ sơ. Hệ thống quét mã độc trước khi công bố tệp.
5. Tầng 1 ghi từng bước vào nhật ký kiểm toán. Màn hình **Điều hành** tính lại số liệu từ dữ liệu thật.

## Bắt đầu nhanh

### Thử ngay, không cần cài

Gọi route công khai chỉ đọc sau để xem cấu hình ngành đang chạy.

```sh
curl -fsS https://workspace.junctura.studio/api/pack
```

Mở [workspace.junctura.studio](https://workspace.junctura.studio) và đăng nhập bằng tài khoản Junctura để vào không gian làm việc.

### Chạy trên máy của bạn

Bạn cần Node.js 24 (xem `.node-version`) và một stack Junctura DX-OS đang chạy từ phiên bản 0.4.0 trở lên ([hướng dẫn cài Tầng 1](https://github.com/vku2-open-source-2026/junctura-dxos#bắt-đầu-nhanh)).

```sh
git clone https://github.com/vku2-open-source-2026/junctura-workspace.git
cd junctura-workspace
npm --prefix packages/ui ci && npm --prefix packages/ui run build
npm --prefix server ci
npm --prefix app ci
mkdir -p .junctura && cp .env.example .junctura/portal-api.env
cp app/public/config.example.json app/public/config.json
```

Điền thông tin đăng nhập đã đăng ký với DX-OS vào hai tệp vừa tạo. Nếu backend dùng `OIDC_PORTAL_MODE=same-client`, đặt `"oidcMode": "same-client"` trong `app/public/config.json`. Dùng cùng issuer và mã client cho cả hai tệp. Giữ client secret trong tệp môi trường của backend. Xem [hướng dẫn cấu hình](docs/CONFIGURATION.md#thiết-lập-cục-bộ).

```sh
node --env-file=.junctura/portal-api.env server/main.mjs &
npm --prefix app run dev                                          # http://localhost:5180
```

Khi chạy bằng Docker, `compose.yaml` dựng cổng chạy trên Caddy. API chạy từ `server/Dockerfile` và dùng tệp env của bạn.

Tệp `app/public/config.json` nằm ngoài build context. Nếu dùng `same-client`, tạo `compose.override.yaml` ở thư mục gốc của repo. Dùng cấu hình sau để gắn tệp cấu hình công khai đã điền vào Caddy ở chế độ chỉ đọc.

```yaml
services:
  portal:
    volumes:
      - ./app/public/config.json:/srv/portal/config.json:ro
```

```sh
docker compose up -d --build
```

Người vận hành có thể xem các bước đầy đủ để thiết lập, cấp tư cách thành viên đơn vị và chạy thử toàn bộ suite trong [docs/PORTAL.md](docs/PORTAL.md) và [docs/RUNBOOK.md](docs/RUNBOOK.md). Tệp [`.env.example`](.env.example) có mẫu cho mọi biến môi trường.

Để build từ archive mã nguồn, tải đúng phiên bản theo [Runbook](docs/RUNBOOK.md). Kiểm tra SHA-256 rồi giải nén. Trong thư mục đã giải nén, bắt đầu từ lệnh `npm --prefix packages/ui ci` ở trên. Dùng tệp `.env.example` có sẵn trong gói để tạo cấu hình portal.

Với gói Health, quy trình có bốn vai trò và bắt đầu ở **Mở hồ sơ mới** trong Workspace. Sau khi cài và kích hoạt pack, dùng tài khoản trạm y tế để chọn quy trình và đơn vị nhận. Dùng cùng một mã hồ sơ để theo dõi các bước tiếp nhận, khám, phản hồi và đối soát ở Core. Xem [hướng dẫn riêng](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md#luồng-chuyển-tuyến-để-demo) cho luồng gửi phiếu từ Clinic sang Hospital.

### Kiểm tra

```sh
npm --prefix packages/ui test && npm --prefix packages/ui run typecheck
npm --prefix server test
npm --prefix app test && npm --prefix app run typecheck && npm --prefix app run build
```

Nếu dùng bản checkout từ Git, chạy thêm `npm run check:neutral`, `npm run check:storage` và `npm run test:guards` để kiểm tra các ràng buộc của repo.

### Hướng dẫn theo vai trò

| Vai trò | Làm gì |
| --- | --- |
| Nhân viên đơn vị gửi | Vào **Hồ sơ liên thông → Mở hồ sơ mới**, chọn quy trình và đơn vị nhận, rồi nêu lý do và mức ưu tiên. Theo dõi ở **Danh sách hồ sơ**. Không nhập dữ liệu nhạy cảm vào ô mô tả vì hồ sơ chỉ mang mã tham chiếu |
| Nhân viên đơn vị nhận | Vào **Việc hôm nay** để nhận bước được giao, chọn quyết định (tiếp nhận, điều trị hoặc từ chối kèm lý do) và điền biểu mẫu của bước |
| Người đăng bảng tin | Thành viên nhóm đăng tin của đơn vị có thể đăng bài, ghim bài và chọn người nhận (toàn bộ, một đơn vị hoặc một nhóm) |
| Người vận hành | Cài cấu hình ngành, cấp tư cách thành viên đơn vị qua API Directory của DX-OS và đặt biến môi trường theo [docs/PORTAL.md](docs/PORTAL.md) |

## Tài liệu

Xem thêm tài liệu về [API](docs/API.md), [Cấu hình](docs/CONFIGURATION.md) và [Kiểm thử](docs/TESTING.md).

| | |
| --- | --- |
| [Kiến trúc](docs/ARCHITECTURE.md) | Vị trí Tầng 2, luồng yêu cầu, ranh giới tin cậy, dữ liệu `ws_*` ở Tầng 1, hạn chế |
| [Cổng và biến môi trường](docs/PORTAL.md) | Cổng, backend, cấp tư cách thành viên, chế độ đăng nhập |
| [API Workspace](docs/API.md) | Hợp đồng cho Tầng 3 và các route của cổng |
| [Vai trò và quyền](docs/ROLES.md) | Ai được đăng thông báo, ai cấp vai trò, vì sao Tầng 1 không giữ vai trò nghiệp vụ |
| [Định dạng cấu hình ngành](docs/PACK_FORMAT.md) | Định dạng v1 và cách kiểm tra |
| [Nghiệm thu](docs/ACCEPTANCE.md) | Kết quả chạy trên stack thật |
| [Runbook](docs/RUNBOOK.md) | Chạy thử toàn bộ suite |
| [Đóng góp](CONTRIBUTING.md) · [Lịch sử thay đổi](CHANGELOG.md) · [Bảo mật](SECURITY.md) | Quy trình, phiên bản, báo lỗ hổng |

## Cấu trúc thư mục

```text
app/            Cổng web (React, Vite, TypeScript)
packages/ui/    Thư viện giao diện dùng chung @junctura/ui
server/         API /api (Node 24): xác minh, quyền, ghi vào Tầng 1, giới hạn tần suất
examples/       Cấu hình ngành mẫu và ví dụ gọi API; chỉ dữ liệu tổng hợp
schemas/        JSON Schema cho định dạng cấu hình ngành
scripts/        Kiểm tra trung lập ngành, lưu trữ, hợp đồng, nghiệm thu, đóng gói phát hành
docs/           Kiến trúc, cổng, API, vai trò, định dạng, nghiệm thu, hình minh hoạ
evidence/       Nhật ký nghiệm thu đã ẩn thông tin
```

## Đóng góp

Báo lỗi hoặc gửi đề xuất tại [Issues](https://github.com/vku2-open-source-2026/junctura-workspace/issues). Đọc [CONTRIBUTING.md](CONTRIBUTING.md) trước khi gửi Pull Request. CI từ chối commit mang danh tính bot hoặc công cụ, trailer đồng tác giả và dòng ghi nguồn công cụ trong commit hoặc PR.

## Giấy phép

Dự án phát hành theo [Apache License 2.0](LICENSE), Copyright 2026 Junctura Contributors. Mỗi tệp mã nguồn có dòng [SPDX](https://spdx.dev/) ghi giấy phép ở đầu tệp. Xem danh sách thành phần bên thứ ba và các nghĩa vụ đi kèm trong [THIRD-PARTY.md](THIRD-PARTY.md) và [NOTICE](NOTICE).
