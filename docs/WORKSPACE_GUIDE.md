<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Mô-đun và hướng dẫn theo vai trong Workspace

Workspace là cổng Tầng 2 dành cho nhân viên các đơn vị dùng Junctura DX-OS (Core). Cấu hình ngành quy định biểu mẫu, quy trình BPMN và nhóm nào được xử lý từng bước. Nếu thuộc nhiều đơn vị, nhân viên chọn đơn vị làm việc sau khi đăng nhập.

## Bản đồ H–P–D–I

```mermaid
flowchart LR
  Browser["Trình duyệt<br/>(đăng nhập OIDC)"] --> Proxy["Cổng Caddy"] --> SPA["Giao diện Workspace"]
  SPA --> API["Backend Workspace"]
  Pack["Cấu hình ngành"] --> API
  subgraph Modules["Bốn mô-đun"]
    H["H: Làm việc"]
    P["P: Hồ sơ"]
    D["D: Điều hành"]
    I["I: Trợ lý"]
  end
  API --> Modules
  Modules --> Core["Tầng 1: DX-OS"]
```

| Mô-đun | Màn hình | Tuyến API chính | Dịch vụ Core |
| --- | --- | --- | --- |
| H · Con người số (Làm việc) | Việc hôm nay, Bảng tin, Danh bạ, Tài liệu đơn vị, Tìm kiếm | `/api/tasks`, `/api/notices`, `/api/directory`, `/api/documents`, `/api/search` | Định danh, Danh bạ, Quy trình, Dữ liệu, Tệp, Tìm kiếm |
| P · Quy trình số (Hồ sơ) | Mở hồ sơ mới, Danh sách hồ sơ, chi tiết và lịch sử | `/api/cases`, `/api/cases/{caseId}/history`, `/api/cases/{caseId}/notes`, `/api/cases/{caseId}/files`, `/api/tasks/{taskId}/complete` | Quy trình, Dữ liệu, Tệp |
| D · Dữ liệu số (Điều hành) | Số liệu điều hành, Đối soát audit, Hậu kiểm truy cập | `/api/operations/summary`, `/api/audit/*`, `/api/exceptional-accesses` | Quy trình, Kiểm toán |
| I · Trí tuệ số (Trợ lý) | Trợ lý hỏi đáp, tắt mặc định | `/api/assistant/ask` | Tìm kiếm bảng tin và tài liệu, kiểm quyền từng kết quả |

Tra quyền, tham số và phản hồi của từng tuyến trong [hợp đồng API](API.md).

## Hướng dẫn theo vai

| Vai trò | Bắt đầu ở đâu |
| --- | --- |
| Nhân viên đơn vị gửi | Vào **Mở hồ sơ mới**, chọn quy trình và đơn vị nhận. Điền lý do và mức ưu tiên nếu biểu mẫu yêu cầu. Theo dõi trong **Hồ sơ**. Dùng mã tham chiếu cho dữ liệu chuyên môn và tránh ghi dữ liệu nhạy cảm trong phần mô tả. |
| Nhân viên đơn vị nhận | Trong **Việc hôm nay**, chọn việc được giao cho mình hoặc nhóm. Nhận việc rồi điền biểu mẫu của bước đó. Nếu từ chối, điền lý do khi bước đó yêu cầu. Cấu hình ngành đặt tên cho các quyết định như tiếp nhận hay điều trị. |
| Người đăng thông báo | Để soạn và ghim tin, bạn cần vai trò `publisher` ở đơn vị đang chọn. Chọn gửi tin cho cả đơn vị hoặc một nhóm trong đơn vị. |
| Quản trị Workspace | Cấp hoặc thu hồi vai trò ở đơn vị trong **Vai trò và quyền**. Tài khoản cần quyền `roles.manage`. |
| Người điều hành | Vào **Điều hành** để xem số lượng hồ sơ và đối soát. DX-OS kiểm tra quyền truy cập vào các màn hình kiểm toán và hậu kiểm. |
| Người vận hành | Cấu hình OIDC rồi cài và kích hoạt cấu hình ngành. Cấp tư cách thành viên và nhóm trong Directory của DX-OS, sau đó thiết lập quản trị Workspace ban đầu. |

Xem [Vai trò và quyền](ROLES.md), [cấp tư cách thành viên và cấu hình cổng](PORTAL.md), [cài cấu hình ngành](PACK_FORMAT.md) và [Runbook](RUNBOOK.md).

## Ví dụ hồ sơ liên đơn vị

1. Nhân viên đơn vị gửi vào **Mở hồ sơ mới**. Họ chọn loại hồ sơ và đơn vị nhận rồi điền biểu mẫu mở hồ sơ.
2. Bước đầu tiên hiện trong **Việc hôm nay** của nhóm phụ trách ở đơn vị nhận. Người xử lý chọn quyết định và điền biểu mẫu của bước đó.
3. DX-OS chuyển hồ sơ theo quy trình. Các đơn vị tham gia cùng xem lịch sử xử lý, ghi chú và tệp đã được quét.

Với Health, trạm y tế mở hồ sơ chuyển tuyến trong Workspace. Bệnh viện tiếp nhận rồi khám, sau đó trạm y tế gửi phản hồi. Nếu có quyền, bạn có thể dùng cùng mã hồ sơ để đối soát với Core. Trước khi thực hành theo [Runbook](RUNBOOK.md), hãy cài và kích hoạt gói Health ở chế độ `same-client`. Xem luồng phiếu từ Clinic sang Hospital trong [hướng dẫn Health](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md#luồng-chuyển-tuyến-để-demo).

Khi đổi cấu hình ngành, đặt `JUNCTURA_PACK_DIR` trỏ đến thư mục cần dùng. Khởi động lại backend rồi tải lại trang. Cổng vẫn dùng bản build hiện tại và đọc cấu hình mới qua `GET /api/pack`.

## Bản triển khai và ảnh container

Khi môi trường demo hoạt động, bạn có thể mở [workspace.junctura.studio](https://workspace.junctura.studio) hoặc xem [cấu hình ngành công khai](https://workspace.junctura.studio/api/pack). Để vào Workspace, bạn cần tài khoản Junctura đã được cấp tư cách thành viên của một đơn vị.

Trong tệp môi trường API, đặt `JUNCTURA_URL` trỏ đến địa chỉ DX-OS mà container có thể truy cập. Nếu dùng cấu hình khác với mặc định của image API, đặt `JUNCTURA_PACK_DIR` thành đường dẫn bên trong container. Kiểm tra cả `JUNCTURA_UPSTREAM`, địa chỉ Caddy dùng để chuyển tiếp yêu cầu đến DX-OS. Sau đó chạy lệnh sau từ thư mục gốc của Workspace.

```bash
docker compose up -d --build
```

Dockerfile ghim base image theo digest. Compose bỏ toàn bộ capability mặc định và chỉ cấp lại `NET_BIND_SERVICE` cho Caddy. Cả hai dịch vụ đều có giới hạn bộ nhớ, giới hạn số tiến trình và health check. Mặc định, Compose chỉ mở cổng Caddy trên loopback. [Compose](../compose.yaml) · [Cấu hình triển khai](PORTAL.md#docker)
