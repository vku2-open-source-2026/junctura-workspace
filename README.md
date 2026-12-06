<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

<div align="center">

<img src="app/public/favicon.svg" alt="Junctura" width="88" height="88">

# Junctura Workspace

**Tầng 2 của Junctura: không gian làm việc chung, trung lập ngành, để nhiều đơn vị cùng xử lý hồ sơ, công việc và thông tin — trên nền Junctura DX-OS.**

[![Checks](https://github.com/vku2-open-source-2026/junctura-workspace/actions/workflows/ci.yml/badge.svg)](https://github.com/vku2-open-source-2026/junctura-workspace/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/vku2-open-source-2026/junctura-workspace?color=176B80)](https://github.com/vku2-open-source-2026/junctura-workspace/releases)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![REUSE compliant](https://img.shields.io/badge/REUSE-compliant-18877A.svg)](REUSE.toml)

[Bản đang chạy](https://workspace.junctura.studio) · [Giới thiệu](#giới-thiệu) · [Giao diện](#giao-diện) · [Kiến trúc](#kiến-trúc) · [Bắt đầu nhanh](#bắt-đầu-nhanh) · [Tài liệu](#tài-liệu) · [Tầng 1](https://github.com/vku2-open-source-2026/junctura-dxos)

</div>

---

## Giới thiệu

Tầng 1 ([Junctura DX-OS](https://github.com/vku2-open-source-2026/junctura-dxos)) là nền tảng **headless**: có định danh, dữ liệu, tệp, quy trình và kiểm toán nhưng không có giao diện cho người dùng cuối. Mỗi ứng dụng ngành (Tầng 3) lại không nên tự xây lại hồ sơ, danh bạ, bảng tin và bảng công việc. Khoảng trống ở giữa là **Tầng 2**.

**Junctura Workspace** lấp khoảng trống đó: một không gian làm việc dùng chung, **không ghi cứng tên ngành nào**. Ngành nào dùng thì cài một *cấu hình ngành* (nhãn, vai trò, loại đơn vị, loại hồ sơ, biểu mẫu, quy trình BPMN); Workspace đọc cấu hình đó để hiển thị và chạy. Mọi trạng thái lưu ở Tầng 1; Workspace **không có cơ sở dữ liệu riêng** và không ghi tệp lên đĩa.

Workspace đi theo thang bốn chiều **H–P–D–I**:

- **H · Con người số, Làm việc:** việc hôm nay của đơn vị, bảng tin, danh bạ liên thông, kho tài liệu đơn vị.
- **P · Quy trình số, Hồ sơ:** mở hồ sơ theo biểu mẫu, chuyển giữa các đơn vị, hoàn tất từng bước.
- **D · Dữ liệu số, Điều hành:** số liệu sống theo trạng thái, loại hồ sơ, đơn vị gửi và nhận.
- **I · Trí tuệ số:** trợ lý hỏi đáp tuỳ chọn, tắt mặc định, chỉ trả lời từ nội dung người hỏi được phép đọc.

### Ví dụ

Đơn vị A mở một hồ sơ theo biểu mẫu của cấu hình ngành và gửi cho đơn vị B. Đơn vị B thấy việc "Tiếp nhận" trong **Việc hôm nay**, xử lý từng bước, rồi kết quả quay về đơn vị A; cả hai đơn vị cùng thấy một dòng thời gian, mỗi bước đều có người thực hiện và nhật ký. Với cấu hình mẫu Y tế, A là trạm y tế và B là bệnh viện (chuyển tuyến); với cấu hình mẫu Giáo dục, đó là chuyển trường. Cùng một mã nguồn, không sửa dòng nào.

## Tính năng nổi bật

**Không gian làm việc**
- Hồ sơ liên đơn vị theo quy trình BPMN: mở, giao việc, quyết định (kèm lý do khi từ chối), biểu mẫu từng bước, ghi chú và tệp đính kèm.
- Bảng tin theo đối tượng (toàn bộ, một đơn vị, một nhóm), có ghim; danh bạ liên thông; kho tài liệu của đơn vị, có chia sẻ chỉ đọc.
- Tìm kiếm hợp nhất hồ sơ, bảng tin và tài liệu, luôn qua kiểm tra quyền của người hỏi.
- Giao diện tiếng Việt, dùng được bằng bàn phím (có liên kết bỏ qua điều hướng), chế độ sáng/tối, chọn cỡ chữ, báo lỗi dễ hiểu và nút thử lại.

**Trung lập ngành, cắm-rút**
- Cài hoặc đổi cấu hình ngành mà không đổi mã nguồn; hai cấu hình mẫu (Giáo dục, Y tế) kèm sẵn để thử.
- `npm run check:neutral` chặn từ ngữ riêng của ngành lọt vào mã chạy; danh sách ngoại lệ hiện để trống.
- Hợp đồng API cho ứng dụng Tầng 3 (OpenAPI 3.1) và kiểm tra hợp đồng trong CI.

**An toàn và vận hành**
- Danh tính và nhóm lấy từ DX-OS bằng chính bearer của người gọi; quyền hành động chỉ tính theo nhóm của đơn vị đang chọn.
- Ghi dữ liệu bằng khoá lặp an toàn (`Idempotency-Key`), gửi lại không nhân đôi; giới hạn tần suất theo phiên, địa chỉ và lần đăng nhập thất bại (429 kèm `Retry-After`).
- Ảnh container ghim theo digest, bỏ mọi capability, giới hạn bộ nhớ và số tiến trình, có kiểm tra sức khoẻ; tiêu đề bảo mật và CSP chặt ở Caddy.
- CI: kiểm tra kiểu, kiểm thử, quét bí mật, CodeQL, SPDX SBOM, kiểm lỗ hổng phụ thuộc, REUSE/SPDX và kiểm tra lịch sử commit.

## Giao diện

Ảnh chụp từ bản demo, dữ liệu là dữ liệu giả lập.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/preview-1.png" alt="Việc và hồ sơ liên đơn vị"><br><sub><b>Việc và hồ sơ liên đơn vị</b></sub></td>
    <td width="50%"><img src="docs/screenshots/preview-2.png" alt="Loại hồ sơ và đơn vị tham gia"><br><sub><b>Loại hồ sơ và đơn vị tham gia</b></sub></td>
  </tr>
</table>

## Kiến trúc

<p align="center">
  <a href="docs/images/architecture.svg"><img src="docs/images/architecture.svg" alt="Vị trí của Junctura Workspace trong mô hình ba tầng: ứng dụng Tầng 3 gọi API Workspace, Workspace gọi Junctura DX-OS ở Tầng 1 bằng SDK server-client." width="100%"></a>
</p>

- **Tầng 1 · Junctura DX-OS.** Nền tảng headless; mọi trạng thái của Workspace nằm ở đây.
- **Tầng 2 · Junctura Workspace (repo này).** Giao diện người dùng cuối trung lập ngành, cộng API cho Tầng 3.
- **Tầng 3 · Nghiệp vụ ngành.** Ứng dụng ngành ở repo riêng; không gọi thẳng nhau mà đi qua vé dùng một lần của Tầng 1.

| Luật | Cách thực hiện ở Tầng 2 |
| --- | --- |
| Tầng 2 → Tầng 1 | Backend gọi DX-OS qua `@junctura/server-client`: bằng bearer của người dùng khi đọc danh tính, hồ sơ, việc; bằng định danh ứng dụng khi ghi dữ liệu của ứng dụng |
| Tầng 3 → Tầng 2 | API Workspace: hồ sơ, việc, bảng tin, danh bạ, tài liệu đơn vị |
| Không ghi cứng tên ngành | `check:neutral` chạy trong CI |
| Không lưu trữ cục bộ | `check:storage` chạy trong CI; dữ liệu nằm ở các collection `ws_*` của Tầng 1 |

### Bốn mô-đun H–P–D–I

<p align="center">
  <a href="docs/images/architecture-hpdi.svg"><img src="docs/images/architecture-hpdi.svg" alt="Kiến trúc Tầng 2 Junctura Workspace: bốn mô-đun H Làm việc, P Hồ sơ, D Điều hành, I Trợ lý, cổng Caddy, bộ nạp Pack v1, Token Exchange và các dịch vụ Tầng 1 DX-OS." width="100%"></a>
</p>

| Mô-đun | Màn hình | Tuyến API | Dịch vụ Tầng 1 dùng |
| --- | --- | --- | --- |
| **H · Con người số** (Làm việc) | Việc hôm nay, Bảng tin, Danh bạ, Tài liệu đơn vị, Tìm kiếm | `/api/tasks`, `/api/notices`, `/api/directory`, `/api/documents`, `/api/search` | Định danh, Danh bạ, Dữ liệu, Tệp, Tìm kiếm |
| **P · Quy trình số** (Hồ sơ) | Mở hồ sơ mới, Danh sách hồ sơ, chi tiết và lịch sử | `/api/cases`, `/api/tasks/{id}/complete`, `…/notes`, `…/files` | Quy trình, Dữ liệu, Tệp |
| **D · Dữ liệu số** (Điều hành) | Số liệu điều hành, Đối soát nhật ký, Rà soát truy cập ngoại lệ | `/api/operations/summary`, `/api/audit/*`, `/api/exceptional-accesses` | Quy trình (tổng hợp), Kiểm toán |
| **I · Trí tuệ số** (Trợ lý) | Hỏi đáp trong cổng (tuỳ chọn, tắt mặc định) | `/api/assistant/ask` | Tìm kiếm (kiểm quyền từng kết quả) |

### Bên trong Tầng 2

| Thành phần | Công nghệ | Vai trò |
| --- | --- | --- |
| `app/` | React, Vite, TypeScript | Cổng web: trang công khai và không gian làm việc |
| `packages/ui` | React, Tailwind, `lucide-react` | Thư viện giao diện dùng chung `@junctura/ui` (khung ứng dụng, bảng, form, trạng thái, trang đăng nhập) |
| `server/` | Node.js 24 (`node:http`), `@junctura/server-client`, `ajv`, `saxes` | API `/api`: xác minh token, kiểm quyền, ghi dữ liệu vào Tầng 1, giới hạn tần suất |
| `Caddyfile`, `Dockerfile` | Caddy 2 | Phục vụ cổng tĩnh, tiêu đề bảo mật, chuyển `/api` và OIDC cùng origin |
| `examples/packs/` | JSON, BPMN | Hai cấu hình ngành mẫu; cấu hình thật được cài vào Tầng 1 và chọn bằng `JUNCTURA_PACK_DIR` |

Phiên bản và giấy phép từng phụ thuộc: [THIRD-PARTY.md](THIRD-PARTY.md).

### Một hồ sơ liên đơn vị diễn ra thế nào

1. Nhân viên đơn vị gửi mở hồ sơ theo biểu mẫu của cấu hình ngành, kèm `Idempotency-Key`; Workspace kiểm vai trò và đơn vị nhận rồi khởi chạy quy trình ở Tầng 1.
2. Tầng 1 giao việc cho nhóm phụ trách ở đơn vị nhận; việc hiện trong **Việc hôm nay** của họ.
3. Người nhận chọn quyết định và điền biểu mẫu; Workspace chuyển quyết định tới động cơ quy trình.
4. Ghi chú và tệp đính kèm (quét mã độc trước khi công bố) nằm trên cùng hồ sơ, cả hai đơn vị tham gia đều thấy.
5. Mọi bước ghi vào nhật ký kiểm toán của Tầng 1; **Điều hành** đếm lại từ dữ liệu thật.

## Bắt đầu nhanh

### Thử ngay, không cần cài

Một tuyến công khai chỉ đọc cho biết cấu hình ngành đang chạy:

```sh
curl -fsS https://workspace.junctura.studio/api/pack
```

Mở [workspace.junctura.studio](https://workspace.junctura.studio) và đăng nhập bằng tài khoản Junctura để vào không gian làm việc.

### Chạy trên máy của bạn

**Yêu cầu:** Node.js 24 (xem `.node-version`) và một stack Junctura DX-OS 0.4.0 trở lên đang chạy ([hướng dẫn cài Tầng 1](https://github.com/vku2-open-source-2026/junctura-dxos#bắt-đầu-nhanh)).

```sh
git clone https://github.com/vku2-open-source-2026/junctura-workspace.git
cd junctura-workspace
npm --prefix packages/ui ci && npm --prefix packages/ui run build
npm --prefix server ci
npm --prefix app ci
mkdir -p .junctura && cp .env.example .junctura/portal-api.env
cp app/public/config.example.json app/public/config.json
```

Điền thông tin đăng nhập đã đăng ký với DX-OS vào hai tệp vừa tạo. Khi dùng `OIDC_PORTAL_MODE=same-client` ở backend, đặt `"oidcMode": "same-client"` trong `app/public/config.json` và dùng cùng issuer và mã client với backend. Giữ bí mật của client trong tệp môi trường backend. Xem [hướng dẫn cấu hình](docs/CONFIGURATION.md#thiết-lập-cục-bộ).

```sh
node --env-file=.junctura/portal-api.env server/main.mjs &
npm --prefix app run dev                                          # http://localhost:5180
```

**Bằng Docker:** `compose.yaml` dựng cổng (Caddy); API chạy từ `server/Dockerfile` với tệp env của bạn.

Tệp `app/public/config.json` nằm ngoài ngữ cảnh build. Nếu dùng `same-client`, tạo `compose.override.yaml` ở gốc repo để gắn tệp cấu hình công khai đã điền vào Caddy ở chế độ chỉ đọc.

```yaml
services:
  portal:
    volumes:
      - ./app/public/config.json:/srv/portal/config.json:ro
```

```sh
docker compose up -d --build
```

Các bước đầy đủ cho người vận hành, kể cả cấp tư cách thành viên đơn vị và chạy thử toàn bộ suite: [docs/PORTAL.md](docs/PORTAL.md) · [docs/RUNBOOK.md](docs/RUNBOOK.md). Mọi biến môi trường có mẫu ở [`.env.example`](.env.example).

Để dựng từ archive mã nguồn, tải đúng phiên bản trong [Runbook](docs/RUNBOOK.md), kiểm tra SHA-256 rồi giải nén. Trong thư mục đã giải nén, bắt đầu từ `npm --prefix packages/ui ci` ở trên. Gói có sẵn `.env.example` để tạo cấu hình portal.

Với gói Health, quy trình bốn vai bắt đầu ở **Mở hồ sơ mới** trong Workspace. Sau khi cài và kích hoạt pack, tài khoản trạm y tế chọn quy trình và đơn vị nhận. Theo dõi cùng mã hồ sơ qua tiếp nhận, khám, phản hồi và đối soát ở Core. Luồng gửi phiếu từ Clinic sang Hospital có [hướng dẫn riêng](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md#luồng-chuyển-tuyến-để-demo).

### Kiểm tra

```sh
npm --prefix packages/ui test && npm --prefix packages/ui run typecheck
npm --prefix server test
npm --prefix app test && npm --prefix app run typecheck && npm --prefix app run build
```

Trong checkout Git, chạy thêm `npm run check:neutral`, `npm run check:storage` và `npm run test:guards` để kiểm tra các ràng buộc của kho mã.

### Hướng dẫn theo vai trò

| Vai trò | Làm gì |
| --- | --- |
| Nhân viên đơn vị gửi | **Hồ sơ liên thông → Mở hồ sơ mới**: chọn quy trình và đơn vị nhận, nêu lý do và mức ưu tiên; theo dõi ở **Danh sách hồ sơ**. Không nhập dữ liệu nhạy cảm vào ô mô tả: hồ sơ chỉ mang mã tham chiếu |
| Nhân viên đơn vị nhận | **Việc hôm nay**: nhận bước được giao, chọn quyết định (tiếp nhận, điều trị, từ chối kèm lý do), điền biểu mẫu của bước |
| Người đăng bảng tin | Thuộc nhóm đăng tin của đơn vị đăng tin: đăng, ghim, chọn người nhận (toàn bộ, một đơn vị, một nhóm) |
| Người vận hành | Cài cấu hình ngành, cấp tư cách thành viên đơn vị qua API Directory của DX-OS, đặt biến môi trường: [docs/PORTAL.md](docs/PORTAL.md) |

## Tài liệu

Tham chiếu chi tiết: [API](docs/API.md) · [Cấu hình](docs/CONFIGURATION.md) · [Kiểm thử](docs/TESTING.md)

| | |
| --- | --- |
| [Cổng và biến môi trường](docs/PORTAL.md) | Cổng, backend, cấp tư cách thành viên, chế độ đăng nhập |
| [API Workspace](docs/API.md) | Hợp đồng cho Tầng 3 và các route của cổng |
| [Vai trò và quyền](docs/ROLES.md) | Ai được đăng thông báo, ai cấp vai trò, vì sao Tầng 1 không giữ vai trò nghiệp vụ |
| [Định dạng cấu hình ngành](docs/PACK_FORMAT.md) | Định dạng v1 và cách kiểm tra |
| [Nghiệm thu](docs/ACCEPTANCE.md) | Kết quả chạy trên stack thật |
| [Runbook](docs/RUNBOOK.md) · [Kế hoạch Tầng 2](docs/PLAN.md) | Chạy thử toàn bộ suite; kế hoạch triển khai |
| [Đóng góp](CONTRIBUTING.md) · [Lịch sử thay đổi](CHANGELOG.md) · [Bảo mật](SECURITY.md) | Quy trình, phiên bản, báo lỗ hổng |

## Cấu trúc thư mục

```text
app/            Cổng web (React, Vite, TypeScript)
packages/ui/    Thư viện giao diện dùng chung @junctura/ui
server/         API /api (Node 24): xác minh, quyền, ghi vào Tầng 1, giới hạn tần suất
examples/       Hai cấu hình ngành mẫu (education, health) và ví dụ gọi API; chỉ dữ liệu tổng hợp
schemas/        JSON Schema cho định dạng cấu hình ngành
scripts/        Kiểm tra trung lập ngành, lưu trữ, hợp đồng, nghiệm thu, đóng gói phát hành
docs/           Cổng, API, định dạng, nghiệm thu, kế hoạch, hình minh hoạ
evidence/       Nhật ký nghiệm thu đã ẩn thông tin
```

## Đóng góp

Báo lỗi và đề xuất tại [Issues](https://github.com/vku2-open-source-2026/junctura-workspace/issues); trước khi gửi Pull Request, đọc [CONTRIBUTING.md](CONTRIBUTING.md). CI từ chối commit mang danh tính bot hoặc công cụ, trailer đồng tác giả và dòng ghi nguồn công cụ trong commit hoặc PR.

## Giấy phép

Phát hành theo [Apache License 2.0](LICENSE), Copyright 2026 Junctura Contributors. Mỗi tệp mã nguồn ghi giấy phép bằng tiêu đề [SPDX](https://spdx.dev/); danh sách và nghĩa vụ của thành phần bên thứ ba ở [THIRD-PARTY.md](THIRD-PARTY.md) và [NOTICE](NOTICE).
