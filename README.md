<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Junctura Workspace

**Junctura Workspace giúp nhân viên các đơn vị mở, chuyển và xử lý hồ sơ liên đơn vị trong cùng một hộp việc theo vai trò.**

[Bắt đầu nhanh](#bắt-đầu-nhanh) · [Tài liệu](#tài-liệu) · [Tổ chức Junctura](https://github.com/vku2-open-source-2026)

## Tổng quan

Khi một hồ sơ đi qua nhiều đơn vị, người gửi cần biết hồ sơ đang ở bước nào và người nhận cần biết việc nào đến lượt mình. Workspace đưa bước được giao vào hộp việc và giữ lịch sử, ghi chú, tệp đính kèm cùng hồ sơ.

Cấu hình ngành cung cấp loại đơn vị, nhóm nghiệp vụ, biểu mẫu và quy trình BPMN lúc chạy. Repo có cấu hình mẫu Giáo dục và Y tế dùng chung bản build. Workspace phục vụ nhân viên trong tổ chức. Các ứng dụng Tầng 3 phục vụ nghiệp vụ chuyên ngành và chủ thể dữ liệu.

| Ai dùng | Làm được gì |
| --- | --- |
| Nhân viên đơn vị gửi | Mở hồ sơ theo biểu mẫu, chọn đơn vị nhận và theo dõi tiến độ. |
| Nhân viên đơn vị nhận | Xem việc được giao cho mình hoặc nhóm, nhận việc và gửi quyết định. |
| Người điều hành | Xem số liệu hồ sơ, đối soát nhật ký và hậu kiểm truy cập theo quyền. |
| Quản trị và vận hành | Cấp vai trò theo đơn vị, cấu hình đăng nhập và kích hoạt cấu hình ngành. |

### Vị trí trong Junctura

Workspace dùng dịch vụ định danh, quy trình, dữ liệu và tệp của DX-OS. Health gồm Clinic, Hospital, MyHealth, Pharmacy và Insurance ở Tầng 3.

| Tầng | Gọi tới | Được gọi bởi |
| --- | --- | --- |
| Tầng 2 · Workspace | Tầng 1 · [DX-OS (Core)](https://github.com/vku2-open-source-2026/junctura-dxos) | Cổng web của nhân viên và các tích hợp Tầng 3 qua API Workspace. |

## Xem nhanh

Ảnh chụp từ bản demo, dữ liệu là dữ liệu giả lập.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/preview-1.png" alt="Việc và hồ sơ liên đơn vị"><br><sub><b>Việc và hồ sơ liên đơn vị</b></sub></td>
    <td width="50%"><img src="docs/screenshots/preview-2.png" alt="Loại hồ sơ và đơn vị tham gia"><br><sub><b>Loại hồ sơ và đơn vị tham gia</b></sub></td>
  </tr>
</table>

## Điểm nổi bật

- Hộp việc theo đơn vị và nhóm nhận cập nhật khi việc thay đổi.
- Hồ sơ theo biểu mẫu và BPMN dùng chung lịch sử, ghi chú và tệp đã qua quét giữa các đơn vị tham gia.
- Bảng tin có ghim, danh bạ và tài liệu đơn vị hỗ trợ tìm kiếm theo quyền. Tài liệu có thể chia sẻ chỉ đọc.
- Điều hành tổng hợp hồ sơ theo trạng thái, loại, đơn vị gửi và nhận từ dữ liệu quy trình trong DX-OS.
- Giao diện tiếng Việt có liên kết bỏ qua điều hướng, chế độ sáng/tối, chỉnh cỡ chữ và nút thử lại khi lỗi tải cấu hình ngành.

## Kiến trúc

```mermaid
flowchart LR
    Staff["Nhân viên"] --> Web["Cổng Workspace"]
    Web --> API["API Workspace"]
    Apps["Ứng dụng Tầng 3"] --> API
    Pack["Cấu hình ngành · JSON và BPMN"] --> API
    Web -->|OIDC qua proxy| Core["Tầng 1 · DX-OS"]
    API --> Core
```

Vite khi phát triển và Caddy khi đóng gói chuyển tiếp API Workspace và tuyến DX-OS trên cùng origin. Backend đọc cấu hình ngành và gọi DX-OS để lưu trạng thái quy trình, bản ghi và tệp.

Nhân viên mở hồ sơ, DX-OS khởi chạy quy trình, rồi nhóm nhận thấy bước được giao trong **Việc hôm nay**. Người nhận hoàn tất biểu mẫu bước và các đơn vị tham gia theo dõi kết quả trên cùng hồ sơ.

Workspace xác minh token OIDC và đối chiếu danh tính, đơn vị và nhóm với DX-OS.
Người thuộc nhiều đơn vị chọn đơn vị làm việc. Quyền theo nhóm được tính trong đơn vị đã chọn.
DX-OS thực thi chính sách đồng thuận và ghi nhật ký quy trình. Xem [vai trò và quyền](docs/ROLES.md) và [cách API chuyển tiếp quyền](docs/API.md#định-danh-và-chuyển-tiếp-quyền).

Công nghệ chính gồm React, Vite, TypeScript, Node.js 24 và Caddy. Biểu mẫu và quy trình dùng JSON Schema và BPMN.

## Bắt đầu nhanh

Cần [Node.js 24](.node-version), npm, DX-OS đang chạy, client OIDC đã đăng ký và tài khoản nhân viên đã được cấp đơn vị.

1. Tải repo, cài phụ thuộc và dựng thư viện giao diện. Bản build nằm trong `packages/ui/dist/`.

   ```bash
   git clone https://github.com/vku2-open-source-2026/junctura-workspace.git
   cd junctura-workspace
   npm --prefix packages/ui ci
   npm --prefix packages/ui run build
   npm --prefix server ci
   npm --prefix app ci
   ```

2. Tạo hai tệp cấu hình từ mẫu. Điền thông tin DX-OS, cấu hình ngành và thông số đăng nhập theo [hướng dẫn cấu hình](docs/CONFIGURATION.md#thiết-lập-cục-bộ).

   ```bash
   mkdir -p .junctura
   cp .env.example .junctura/portal-api.env
   cp app/public/config.example.json app/public/config.json
   ```

3. Chạy backend ở terminal thứ nhất. API lắng nghe ở `127.0.0.1:5190` theo mặc định.

   ```bash
   node --env-file=.junctura/portal-api.env server/main.mjs
   ```

4. Chạy cổng ở terminal thứ hai. Mở [localhost:5180](http://localhost:5180) để xem cấu hình ngành đang chọn, rồi đăng nhập để vào **Việc hôm nay**.

   ```bash
   npm --prefix app run dev
   ```

Chạy `npm run test:guards` trong checkout Git để kiểm tra các ràng buộc của repo. Xem [các lệnh kiểm thử khác](docs/TESTING.md) và [cách chạy từ archive hoặc chạy cả Suite](docs/RUNBOOK.md).

## Cấu trúc thư mục

```text
app/             Cổng React và cấu hình công khai
packages/ui/     Thư viện giao diện dùng chung
server/          Backend API Workspace
examples/        Cấu hình ngành mẫu và ví dụ API
schemas/         JSON Schema của cấu hình ngành
scripts/         Kiểm tra, nghiệm thu và đóng gói phát hành
docs/            Hướng dẫn, tài liệu vận hành và hợp đồng OpenAPI
evidence/        Kết quả nghiệm thu đã ẩn thông tin
```

## Tài liệu

| Tài liệu | Nội dung |
| --- | --- |
| [Cấu hình và triển khai](docs/CONFIGURATION.md) · [Định dạng cấu hình ngành](docs/PACK_FORMAT.md) | OIDC, địa chỉ proxy, biểu mẫu, BPMN và kích hoạt cấu hình ngành. |
| [API Workspace](docs/API.md) · [OpenAPI](docs/contracts/workspace-api.openapi.json) | Tuyến cổng, hợp đồng Tầng 3, phân trang và gửi lại yêu cầu. |
| [Kiểm thử](docs/TESTING.md) · [Nghiệm thu](docs/ACCEPTANCE.md) | Lệnh kiểm cục bộ và kết quả chạy trên stack thật. |
| [Hướng dẫn theo vai](docs/WORKSPACE_GUIDE.md) · [Runbook](docs/RUNBOOK.md) | Mô-đun, ví dụ hồ sơ, triển khai container và chạy thử cả bộ. |
| [DX-OS (Core)](https://github.com/vku2-open-source-2026/junctura-dxos) · [Hướng dẫn Suite](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md) | Chuẩn bị Core và ghép các ứng dụng Tầng 3. |
| [Lịch sử thay đổi](CHANGELOG.md) · [Bản phát hành](https://github.com/vku2-open-source-2026/junctura-workspace/releases) · [Kế hoạch Tầng 2](docs/PLAN.md) | Các phiên bản và kế hoạch triển khai. |

## Đóng góp

Báo lỗi hoặc đề xuất qua [Issues](https://github.com/vku2-open-source-2026/junctura-workspace/issues).
Gửi thay đổi theo [CONTRIBUTING.md](CONTRIBUTING.md) và [quy tắc ứng xử](CODE_OF_CONDUCT.md).
Báo lỗ hổng theo [SECURITY.md](SECURITY.md).

## Giấy phép

[Apache-2.0](LICENSE) · [NOTICE](NOTICE) · [Giấy phép phụ thuộc](THIRD-PARTY.md).
