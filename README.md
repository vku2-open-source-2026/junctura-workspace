<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Junctura Workspace

**Tầng 2 của Junctura: không gian làm việc chung để các đơn vị giao việc, xử lý hồ sơ liên thông và theo dõi kết quả trên cùng một nền tảng.**

[Thử cổng công khai](https://workspace.junctura.studio/) · [Bắt đầu nhanh](#bắt-đầu-nhanh) · [Tài liệu kỹ thuật](#tài-liệu-kỹ-thuật) · [Bản phát hành v0.2.0](https://github.com/vku2-open-source-2026/junctura-workspace/releases/tag/v0.2.0)

[![Checks](https://github.com/vku2-open-source-2026/junctura-workspace/actions/workflows/ci.yml/badge.svg)](https://github.com/vku2-open-source-2026/junctura-workspace/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

## Workspace giải quyết việc gì?

Một đơn vị mở hồ sơ, đơn vị tiếp theo nhận đúng việc được giao, và các bên tham gia theo dõi cùng một mã hồ sơ đến lúc hoàn tất. Nhân viên xử lý công việc ở Workspace; [Junctura DX-OS](https://github.com/vku2-open-source-2026/junctura-dxos) ở Tầng 1 xác thực, chạy BPMN, lưu dữ liệu và tệp, ghi nhật ký. Workspace **không có cơ sở dữ liệu nghiệp vụ riêng**.

Cùng mã nguồn có thể dùng cấu hình **Y tế** cho chuyển tuyến hoặc **Giáo dục** cho chuyển trường. Cấu hình ngành khai loại hồ sơ, biểu mẫu, nhóm được làm, hạn xử lý và quy trình; không cần build lại giao diện khi chuyển sang một cấu hình đã được cài đặt phù hợp.

| Không gian | Người dùng làm gì? |
| --- | --- |
| **H · Con người** | Mở **Việc hôm nay** để biết phần việc của mình và của nhóm; đọc bảng tin, tìm tài liệu theo quyền. |
| **P · Quy trình** | Mở hồ sơ liên thông, nhận việc, điền biểu mẫu của bước, chọn quyết định và theo dõi lịch sử. |
| **D · Dữ liệu** | Theo dõi số hồ sơ theo trạng thái và đơn vị; xem nguồn số liệu hoặc đối soát nhật ký nếu có quyền. |
| **I · Trí tuệ** | Dùng trợ lý hỏi đáp tùy chọn về các tài liệu và bảng tin được phép đọc. Trợ lý mặc định tắt. |

## Thử theo vai

Trang [Workspace](https://workspace.junctura.studio/) có danh mục loại hồ sơ và quy trình xem được không cần đăng nhập. Để xử lý hồ sơ, dùng tài khoản Junctura thuộc đúng đơn vị và nhóm nghiệp vụ trên một stack demo. Chỉ sử dụng dữ liệu giả lập.

| Bước | Vai | Màn hình và dấu hiệu cần thấy |
| --- | --- | --- |
| 1 | Nhân viên đơn vị gửi | **Mở hồ sơ mới** → chọn loại **Chuyển tuyến** và đơn vị nhận → lưu mã hồ sơ để đối chiếu các bước sau. |
| 2 | Nhóm tiếp nhận của bệnh viện | **Việc hôm nay** → nhận đúng mã hồ sơ → hoàn tất bước tiếp nhận. |
| 3 | Nhóm khám của bệnh viện | Nhận bước khám/chỉ định → điền phần việc được giao → xác nhận quyết định theo BPMN. |
| 4 | Nhóm phản hồi của trạm | Mở cùng mã hồ sơ → hoàn tất bước phản hồi → kiểm tra lịch sử. |

Đây là quy trình mở **trong Workspace**, không phải phiếu tạo trong Junctura Clinic rồi tự xuất hiện ở Workspace. Các vai và nhánh cụ thể phụ thuộc cấu hình được cài. [Hướng dẫn theo vai](docs/ROLES.md) · [Biên bản chạy với cấu hình Y tế ngày 30/11/2026](evidence/20261130T181036Z/run-health.md) (bằng chứng của lần chạy ghi trong biên bản, không phải kết quả của bản đang triển khai).

## Bắt đầu nhanh

### 1. Lấy mã nguồn và cài phụ thuộc

Dùng **Node.js 24** theo [`.node-version`](.node-version). Để chạy các màn hình cần đăng nhập, cần thêm một DX-OS đang chạy, một Workspace client đã đăng ký, cấu hình ngành đã cài và tài khoản đúng quyền. Xem [ma trận phiên bản Suite](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md) khi dựng các repo cùng nhau.

```sh
git clone --branch v0.2.0 https://github.com/vku2-open-source-2026/junctura-workspace.git
cd junctura-workspace
npm --prefix packages/ui ci
npm --prefix packages/ui run build
npm --prefix server ci
npm --prefix app ci
```

Nếu đóng góp vào bản đang phát triển, checkout `main` thay cho tag. Không cần checkout Junctura Health chỉ để build giao diện.

### 2. Chọn cách chạy

**Kiểm tra cổng công khai, không cần DX-OS:** dùng mục [Kiểm tra nhanh không cần stack](docs/PORTAL.md#kiểm-tra-nhanh-không-cần-stack) để chạy backend với cấu hình mẫu và gọi `GET /api/pack`. Kiểm tra này chỉ xác nhận phép chiếu công khai của gói, không kiểm tra đăng nhập, quyền hay chạy quy trình.

**Chạy đầy đủ với DX-OS:** dựng [Tầng 1](https://github.com/vku2-open-source-2026/junctura-dxos), rồi theo [Cổng và cấu hình đăng nhập](docs/PORTAL.md) để chuẩn bị `.junctura/portal-api.env` cùng cấu hình công khai của trình duyệt. Với suite Y tế, lệnh `npm run demo:setup` trong repo Junctura Health tạo môi trường đăng ký và tệp env cho backend. Chọn đúng thư mục gói bằng `JUNCTURA_PACK_DIR`; với luồng hồ sơ liên thông mới dùng chế độ `same-client` và đăng ký đúng origin/redirect. Không commit env đã điền hoặc đưa secret vào cấu hình trình duyệt.

Sau khi cấu hình, mở hai terminal ở thư mục Workspace:

```sh
# Terminal 1: backend mặc định 127.0.0.1:5190
node --env-file=.junctura/portal-api.env server/main.mjs
```

```sh
# Terminal 2: cổng web tại http://localhost:5180
npm --prefix app run dev
```

Mở `http://localhost:5180`, xem danh mục công khai trước, rồi đăng nhập bằng vai demo để kiểm tra **Việc hôm nay** và **Mở hồ sơ mới**. Nếu danh mục tải nhưng màn hình nghiệp vụ không tải, hai đường này kiểm tra các thành phần khác nhau; đối chiếu cấu hình DX-OS và quyền của tài khoản theo tài liệu cổng.

**Chạy bằng Docker:** sau khi chuẩn bị tệp env và địa chỉ DX-OS mà container truy cập được theo [hướng dẫn Docker](docs/PORTAL.md#docker):

```sh
docker compose config --quiet
docker compose up -d --build
```

### 3. Kiểm thử và build

```sh
npm --prefix packages/ui test
npm --prefix packages/ui run typecheck
npm --prefix server test
npm --prefix app run typecheck
npm --prefix app test
npm --prefix app run build
npm run check:neutral
npm run check:storage
npm run test:guards
```

Các lệnh này không thay thế kiểm thử tích hợp có DX-OS. Xem [báo cáo nghiệm thu](docs/ACCEPTANCE.md) để biết môi trường, các ca đã chạy và các ca chưa chạy.

## Kiến trúc và API

![Sơ đồ ranh giới giữa Tầng 1, Workspace và ứng dụng ngành](docs/images/architecture.svg)

- **Trình duyệt:** `app/` (React, Vite, TypeScript) hiển thị cấu hình ngành và gọi backend cùng origin. Các thành phần giao diện dùng chung ở `packages/ui/`.
- **Workspace API:** `server/` (Node.js) xác minh phiên, kiểm tra ngữ cảnh người dùng và đơn vị, rồi gọi DX-OS. Việc mở/hoàn tất hồ sơ dùng `Idempotency-Key` để gửi lại an toàn. Trạng thái quy trình, bản ghi nghiệp vụ và tệp do DX-OS giữ.
- **Cấu hình và đóng gói:** `examples/packs/` có các gói mẫu; `scripts/` có kiểm tra ranh giới lưu trữ, tính trung lập ngành và công cụ đóng gói.

`GET /api/pack` là đường công khai chỉ đọc để xem phép chiếu gói. Các tuyến nghiệp vụ yêu cầu xác thực. API cho ứng dụng Tầng 3 là **hợp đồng dự thảo**; tài liệu phân biệt tuyến đã có với tuyến dự kiến. [Hướng dẫn API](docs/API.md) · [OpenAPI 3.1](docs/contracts/workspace-api.openapi.json).

## Tài liệu kỹ thuật

| Khi cần | Đọc |
| --- | --- |
| Cổng web, môi trường, Docker, OIDC | [Cổng và triển khai](docs/PORTAL.md) |
| Phân quyền người dùng và đơn vị | [Vai trò và quyền](docs/ROLES.md) |
| Viết pack, khai biểu mẫu và BPMN | [Định dạng cấu hình ngành](docs/PACK_FORMAT.md) |
| Kiểm thử tích hợp và phạm vi bằng chứng | [Nghiệm thu](docs/ACCEPTANCE.md) |
| Những gì thay đổi giữa các bản | [Changelog](CHANGELOG.md) · [Releases](https://github.com/vku2-open-source-2026/junctura-workspace/releases) |

## Đóng góp và giấy phép

Báo lỗi và góp ý qua [GitHub Issues](https://github.com/vku2-open-source-2026/junctura-workspace/issues). Xem [hướng dẫn đóng góp](CONTRIBUTING.md) trước khi gửi thay đổi; báo vấn đề bảo mật theo [SECURITY.md](SECURITY.md).

Mã nguồn phát hành theo [Apache License 2.0](LICENSE). Xem [NOTICE](NOTICE) và [danh sách thành phần bên thứ ba](THIRD-PARTY.md).
