<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

<div align="center">

<img src="app/public/favicon.svg" alt="Junctura" width="88" height="88">

# Junctura Workspace

Tầng 2 của Junctura: không gian làm việc dùng chung, trung lập ngành, để nhiều đơn vị cùng xử lý hồ sơ, công việc và thông tin trên Junctura DX-OS.

[![Checks](https://github.com/vku2-open-source-2026/junctura-workspace/actions/workflows/ci.yml/badge.svg)](https://github.com/vku2-open-source-2026/junctura-workspace/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/vku2-open-source-2026/junctura-workspace?color=176B80)](https://github.com/vku2-open-source-2026/junctura-workspace/releases)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![REUSE compliant](https://img.shields.io/badge/REUSE-compliant-18877A.svg)](REUSE.toml)

[Bản đang chạy](https://workspace.junctura.studio) · [Giới thiệu](#giới-thiệu) · [Giao diện](#giao-diện) · [Kiến trúc](#kiến-trúc) · [Bắt đầu nhanh](#bắt-đầu-nhanh) · [Tài liệu](#tài-liệu) · [Tầng 1](https://github.com/vku2-open-source-2026/junctura-dxos)

</div>

---

## Giới thiệu

Junctura chia thành ba tầng. Tầng 1 ([Junctura DX-OS](https://github.com/vku2-open-source-2026/junctura-dxos)) là nền tảng headless: định danh, dữ liệu, tệp, quy trình và kiểm toán, không có giao diện cho người dùng cuối. Tầng 2 là repo này. Tầng 3 gồm các ứng dụng ngành, và mọi truy cập dữ liệu của chúng đều đi qua API của Workspace.

Workspace không ghi cứng tên ngành. Khi triển khai cho một ngành, người vận hành cài một gói ngành (pack) gồm nhãn, vai trò, loại đơn vị, loại hồ sơ, biểu mẫu và quy trình BPMN. Pack Engine đọc gói đó lúc chạy để dựng giao diện và khởi chạy quy trình. Tầng 1 giữ toàn bộ trạng thái trong các collection `ws_*`. Workspace không có cơ sở dữ liệu riêng và không ghi tệp lên đĩa.

Các tính năng chia theo bốn chiều H–P–D–I.

- H, Con người số (Làm việc): việc hôm nay của đơn vị, bảng tin, danh bạ liên thông và kho tài liệu đơn vị.
- P, Quy trình số (Hồ sơ): mở hồ sơ theo biểu mẫu, chuyển hồ sơ giữa các đơn vị và hoàn tất từng bước.
- D, Dữ liệu số (Điều hành): số liệu theo trạng thái, loại hồ sơ, đơn vị gửi và đơn vị nhận, cùng đối soát nhật ký.
- I, Trí tuệ số: trợ lý hỏi đáp, mặc định tắt. Khi bật, trợ lý chỉ dùng nội dung mà người hỏi có quyền đọc.

### Ví dụ

Đơn vị A mở hồ sơ theo biểu mẫu của gói ngành và gửi cho đơn vị B. B nhận việc "Tiếp nhận" trong Việc hôm nay, xử lý từng bước, rồi kết quả quay về A. Hai bên xem chung một dòng thời gian ghi người thực hiện và nhật ký của từng bước. Với gói [Junctura Health](https://github.com/vku2-open-source-2026/junctura-health), A là trạm y tế và B là bệnh viện. Gói nào cũng chạy trên cùng mã nguồn Workspace.

## Tính năng

### Không gian làm việc

- Hồ sơ liên đơn vị đi theo quy trình BPMN. Người dùng mở hồ sơ, giao việc và ra quyết định. Khi từ chối, người xử lý ghi lý do. Mỗi bước có biểu mẫu, ghi chú và tệp đính kèm.
- Người đăng ghim được bài và chọn nơi nhận tin: toàn bộ, một đơn vị hoặc một nhóm. Danh bạ liên thông và kho tài liệu đơn vị hỗ trợ chia sẻ chỉ đọc.
- Hồ sơ, bảng tin và tài liệu tìm được ở cùng một ô tìm kiếm. Workspace kiểm tra quyền của người tìm với từng kết quả.
- Workspace tự quản lý vai trò và quyền thao tác như đăng thông báo hay cấp vai trò. Tầng 1 chỉ giữ tài khoản, đơn vị và nhóm. Xem [Vai trò và quyền](docs/ROLES.md).
- Khi bật cấu hình `provenance`, tài liệu, ghi chú và tệp đính kèm có nút Xem nguồn gốc, mở màn nguồn gốc của Console.
- Giao diện tiếng Việt dùng được bằng bàn phím, có liên kết bỏ qua điều hướng, chế độ sáng và tối, và chọn cỡ chữ. Khi lỗi, giao diện báo bằng lời dễ hiểu và có nút thử lại.

### Trung lập ngành

- Người vận hành cài hoặc đổi gói ngành mà không sửa mã nguồn. Repo có sẵn hai gói mẫu để thử.
- `npm run check:neutral` chặn từ ngữ riêng của ngành trong mã chạy. Danh sách ngoại lệ hiện để trống.
- Hợp đồng API cho Tầng 3 viết bằng OpenAPI 3.1 và CI kiểm tra hợp đồng này.

### An toàn và vận hành

- Backend lấy danh tính và nhóm từ DX-OS bằng bearer token của người gọi. Khi xét quyền thao tác, chỉ các nhóm của đơn vị đang chọn được tính.
- Mọi yêu cầu ghi dùng `Idempotency-Key`, nên gửi lại không tạo bản ghi trùng. Giới hạn tần suất áp dụng theo phiên, địa chỉ và số lần đăng nhập thất bại. Khi vượt giới hạn, hệ thống trả 429 kèm `Retry-After`.
- Cấu hình triển khai ghim image container theo digest, bỏ toàn bộ capability, giới hạn bộ nhớ và số tiến trình, và bật kiểm tra sức khoẻ. Caddy đặt header bảo mật và áp dụng CSP chặt.
- CI kiểm tra kiểu, chạy test, quét bí mật và chạy CodeQL. Pipeline cũng tạo SPDX SBOM, quét lỗ hổng phụ thuộc, kiểm tra REUSE/SPDX và kiểm tra lịch sử commit.

## Giao diện

Các ảnh chụp từ bản demo dùng dữ liệu giả lập.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/preview-1.png" alt="Việc và hồ sơ liên đơn vị"><br><sub>Việc và hồ sơ liên đơn vị</sub></td>
    <td width="50%"><img src="docs/screenshots/preview-2.png" alt="Loại hồ sơ và đơn vị tham gia"><br><sub>Loại hồ sơ và đơn vị tham gia</sub></td>
  </tr>
</table>

## Kiến trúc

<p align="center">
  <a href="docs/images/architecture.png"><img src="docs/images/architecture.png" alt="Kiến trúc Tầng 2 Junctura Workspace: nhân viên đơn vị và ứng dụng Tầng 3 đi qua Caddy vào Workspace Portal và Workspace API. API gồm xác thực danh tính, vai trò và quyền, an toàn yêu cầu, Pack Engine và bốn mô-đun H–P–D–I. Workspace đọc gói ngành lúc chạy và gọi Tầng 1 Junctura DX-OS qua @junctura/server-client" width="100%"></a>
</p>

- Tầng 1, Junctura DX-OS. [junctura-dxos](https://github.com/vku2-open-source-2026/junctura-dxos) lưu toàn bộ trạng thái của Workspace và kiểm tra lại quyền ở mỗi lần gọi.
- Tầng 2, Junctura Workspace (repo này). Workspace cung cấp giao diện trung lập ngành cho nhân viên và API cho Tầng 3. Chỉ Workspace dùng `@junctura/server-client` để vào Gateway của Tầng 1.
- Tầng 3, ứng dụng ngành. Mỗi ứng dụng nằm ở repo riêng và làm việc với hồ sơ, việc, bảng tin, danh bạ và tài liệu qua API Workspace. Ứng dụng muốn trao đổi dữ liệu với nhau thì dùng năng lực (capability) có vé dùng một lần do Core cấp, không gọi trực tiếp lẫn nhau.
- Gói ngành. Gói như [junctura-health](https://github.com/vku2-open-source-2026/junctura-health) nằm ngoài ba tầng. Gói cấp pack cho Tầng 2 và hợp đồng, chuẩn dữ liệu, thư viện giao diện cho các ứng dụng Tầng 3.

Chi tiết: [Kiến trúc](docs/ARCHITECTURE.md) · [Cổng và biến môi trường](docs/PORTAL.md) · [Mô hình ba tầng](https://github.com/vku2-open-source-2026/junctura-dxos/blob/main/docs/TIER_MODEL.md).

| Luật | Cách thực hiện ở Tầng 2 |
| --- | --- |
| Tầng 2 gọi Tầng 1 | Backend gọi DX-OS qua `@junctura/server-client`. Khi đọc danh tính, hồ sơ và việc, backend dùng bearer của người dùng. Khi ghi dữ liệu của ứng dụng, backend dùng định danh ứng dụng |
| Tầng 3 gọi Tầng 2 | Ứng dụng dùng API Workspace cho hồ sơ, việc, bảng tin, danh bạ và tài liệu đơn vị |
| Trao đổi giữa ứng dụng | Đi qua năng lực và vé dùng một lần do Core cấp |
| Không ghi cứng tên ngành | `check:neutral` chạy trong CI |
| Không lưu trữ cục bộ | CI chạy `check:storage`. Tầng 1 lưu dữ liệu trong các collection `ws_*` |

### Bốn mô-đun H–P–D–I

| Mô-đun | Màn hình | Tuyến API | Dịch vụ Tầng 1 dùng |
| --- | --- | --- | --- |
| H · Con người số (Làm việc) | Việc hôm nay, Bảng tin, Danh bạ, Tài liệu đơn vị, Tìm kiếm | `/api/tasks`, `/api/notices`, `/api/directory`, `/api/documents`, `/api/search` | Định danh, Danh bạ, Dữ liệu, Tệp, Tìm kiếm |
| P · Quy trình số (Hồ sơ) | Mở hồ sơ mới, Danh sách hồ sơ, chi tiết và lịch sử | `/api/cases`, `/api/tasks/{id}/complete`, `…/notes`, `…/files` | Quy trình, Dữ liệu, Tệp |
| D · Dữ liệu số (Điều hành) | Số liệu điều hành, Đối soát nhật ký, Rà soát truy cập ngoại lệ | `/api/operations/summary`, `/api/audit/*`, `/api/exceptional-accesses` | Quy trình (tổng hợp), Kiểm toán |
| I · Trí tuệ số (Trợ lý) | Hỏi đáp trong cổng (tuỳ chọn, mặc định tắt) | `/api/assistant/ask` | Tìm kiếm (kiểm tra quyền với từng kết quả) |

### Bên trong Tầng 2

| Thành phần | Công nghệ | Vai trò |
| --- | --- | --- |
| `app/` | React, Vite, TypeScript | Cổng web gồm trang công khai và không gian làm việc |
| `packages/ui` | React, Tailwind, `lucide-react` | Thư viện giao diện dùng chung `@junctura/ui` (khung ứng dụng, bảng, form, trạng thái, trang đăng nhập) |
| `server/` | Node.js 24 (`node:http`), `@junctura/server-client`, `ajv`, `saxes` | API `/api` xác minh token, kiểm tra quyền, ghi dữ liệu vào Tầng 1 và giới hạn tần suất |
| `Caddyfile`, `Dockerfile` | Caddy 2 | Caddy phục vụ cổng tĩnh, đặt header bảo mật và chuyển tiếp `/api` và OIDC trên cùng origin |
| `examples/packs/` | JSON, BPMN | Có hai gói ngành mẫu. Người vận hành cài gói thật và chọn bằng `JUNCTURA_PACK_DIR` |

Xem phiên bản và giấy phép của từng phụ thuộc trong [THIRD-PARTY.md](THIRD-PARTY.md).

### Một hồ sơ liên đơn vị diễn ra thế nào

1. Nhân viên đơn vị gửi mở hồ sơ theo biểu mẫu của gói ngành, kèm `Idempotency-Key`. Workspace kiểm tra vai trò và đơn vị nhận rồi khởi chạy quy trình ở Tầng 1.
2. Tầng 1 giao việc cho nhóm phụ trách ở đơn vị nhận. Nhóm thấy việc được giao trong Việc hôm nay.
3. Người nhận chọn quyết định và điền biểu mẫu. Workspace chuyển quyết định đến bộ máy xử lý quy trình.
4. Cả hai đơn vị xem ghi chú và tệp đính kèm trên cùng hồ sơ. Hệ thống quét mã độc trước khi công bố tệp.
5. Tầng 1 ghi từng bước vào nhật ký kiểm toán. Màn hình Điều hành tính lại số liệu từ dữ liệu thật.

## Bắt đầu nhanh

### Thử ngay, không cần cài

Gọi route công khai chỉ đọc sau để xem gói ngành đang chạy.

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

Với gói Health, quy trình có bốn vai trò và bắt đầu ở Mở hồ sơ mới trong Workspace. Sau khi cài và kích hoạt pack, dùng tài khoản trạm y tế để chọn quy trình và đơn vị nhận, rồi theo dõi các bước tiếp nhận, khám, phản hồi và đối soát bằng cùng một mã hồ sơ. Xem [hướng dẫn riêng](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md#luồng-chuyển-tuyến-để-demo) cho luồng gửi phiếu từ Clinic sang Hospital.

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
| Nhân viên đơn vị gửi | Vào Hồ sơ liên thông → Mở hồ sơ mới, chọn quy trình và đơn vị nhận, rồi nêu lý do và mức ưu tiên. Theo dõi ở Danh sách hồ sơ. Không nhập dữ liệu nhạy cảm vào ô mô tả vì hồ sơ chỉ mang mã tham chiếu |
| Nhân viên đơn vị nhận | Vào Việc hôm nay để nhận bước được giao, chọn quyết định (tiếp nhận, điều trị hoặc từ chối kèm lý do) và điền biểu mẫu của bước |
| Người đăng bảng tin | Thành viên nhóm đăng tin của đơn vị có thể đăng bài, ghim bài và chọn người nhận (toàn bộ, một đơn vị hoặc một nhóm) |
| Người vận hành | Cài gói ngành, cấp tư cách thành viên đơn vị qua API Directory của DX-OS và đặt biến môi trường theo [docs/PORTAL.md](docs/PORTAL.md) |

## Tài liệu

Xem thêm tài liệu về [API](docs/API.md), [Cấu hình](docs/CONFIGURATION.md) và [Kiểm thử](docs/TESTING.md).

| | |
| --- | --- |
| [Kiến trúc](docs/ARCHITECTURE.md) | Vị trí Tầng 2, luồng yêu cầu, ranh giới tin cậy, dữ liệu `ws_*` ở Tầng 1, hạn chế |
| [Cổng và biến môi trường](docs/PORTAL.md) | Cổng, backend, cấp tư cách thành viên, chế độ đăng nhập |
| [API Workspace](docs/API.md) | Hợp đồng cho Tầng 3 và các route của cổng |
| [Vai trò và quyền](docs/ROLES.md) | Ai được đăng thông báo, ai cấp vai trò, vì sao Tầng 1 không giữ vai trò nghiệp vụ |
| [Định dạng gói ngành](docs/PACK_FORMAT.md) | Định dạng v1 và cách kiểm tra |
| [Nghiệm thu](docs/ACCEPTANCE.md) | Kết quả chạy trên stack thật |
| [Runbook](docs/RUNBOOK.md) | Chạy thử toàn bộ suite |
| [Đóng góp](CONTRIBUTING.md) · [Lịch sử thay đổi](CHANGELOG.md) · [Bảo mật](SECURITY.md) | Quy trình, phiên bản, báo lỗ hổng |

## Cấu trúc thư mục

```text
app/            Cổng web (React, Vite, TypeScript)
packages/ui/    Thư viện giao diện dùng chung @junctura/ui
server/         API /api (Node 24): xác minh, quyền, ghi vào Tầng 1, giới hạn tần suất
examples/       Gói ngành mẫu và ví dụ gọi API; chỉ dữ liệu tổng hợp
schemas/        JSON Schema cho định dạng gói ngành
scripts/        Kiểm tra trung lập ngành, lưu trữ, hợp đồng, nghiệm thu, đóng gói phát hành
docs/           Kiến trúc, cổng, API, vai trò, định dạng, nghiệm thu, hình minh hoạ
evidence/       Nhật ký nghiệm thu đã ẩn thông tin
```

## Đóng góp

Báo lỗi hoặc gửi đề xuất tại [Issues](https://github.com/vku2-open-source-2026/junctura-workspace/issues). Đọc [CONTRIBUTING.md](CONTRIBUTING.md) trước khi gửi Pull Request. CI từ chối commit mang danh tính bot hoặc công cụ, trailer đồng tác giả và dòng ghi nguồn công cụ trong commit hoặc PR.

## Giấy phép

Dự án phát hành theo [Apache License 2.0](LICENSE), Copyright 2026 Junctura Contributors. Mỗi tệp mã nguồn có dòng [SPDX](https://spdx.dev/) ghi giấy phép ở đầu tệp. Xem danh sách thành phần bên thứ ba và các nghĩa vụ đi kèm trong [THIRD-PARTY.md](THIRD-PARTY.md) và [NOTICE](NOTICE).
