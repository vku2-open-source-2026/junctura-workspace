<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Mô-đun và hướng dẫn theo vai trong Workspace

Workspace là cổng Tầng 2 cho nhân viên của các đơn vị dùng Junctura DX-OS (Core). Cấu hình ngành xác định biểu mẫu, quy trình BPMN và các nhóm có quyền xử lý từng bước. Nhân viên thuộc nhiều đơn vị chọn đơn vị làm việc sau khi đăng nhập.

## Bản đồ H–P–D–I

![Bốn mô-đun Workspace và các dịch vụ Core](images/architecture-hpdi.svg)

| Mô-đun | Màn hình | Tuyến API chính | Dịch vụ Core |
| --- | --- | --- | --- |
| H · Con người số (Làm việc) | Việc hôm nay, Bảng tin, Danh bạ, Tài liệu đơn vị, Tìm kiếm | `/api/tasks`, `/api/notices`, `/api/directory`, `/api/documents`, `/api/search` | Định danh, Danh bạ, Quy trình, Dữ liệu, Tệp, Tìm kiếm |
| P · Quy trình số (Hồ sơ) | Mở hồ sơ mới, Danh sách hồ sơ, chi tiết và lịch sử | `/api/cases`, `/api/cases/{caseId}/history`, `/api/cases/{caseId}/notes`, `/api/cases/{caseId}/files`, `/api/tasks/{taskId}/complete` | Quy trình, Dữ liệu, Tệp |
| D · Dữ liệu số (Điều hành) | Số liệu điều hành, Đối soát audit, Hậu kiểm truy cập | `/api/operations/summary`, `/api/audit/*`, `/api/exceptional-accesses` | Quy trình, Kiểm toán |
| I · Trí tuệ số (Trợ lý) | Trợ lý hỏi đáp, tắt mặc định | `/api/assistant/ask` | Tìm kiếm bảng tin và tài liệu, kiểm quyền từng kết quả |

Sơ đồ ba tầng có trong [kiến trúc Junctura](images/architecture.svg). Chi tiết quyền, tham số và phản hồi của các tuyến nằm trong [hợp đồng API](API.md).

## Hướng dẫn theo vai

| Vai trò | Bắt đầu ở đâu |
| --- | --- |
| Nhân viên đơn vị gửi | Vào **Mở hồ sơ mới**, chọn quy trình và đơn vị nhận, điền lý do và mức ưu tiên nếu biểu mẫu yêu cầu. Mở **Hồ sơ** để theo dõi. Dùng mã tham chiếu cho dữ liệu chuyên môn và tránh đưa dữ liệu nhạy cảm vào mô tả. |
| Nhân viên đơn vị nhận | Mở **Việc hôm nay**, chọn việc được giao cho mình hoặc nhóm, nhận việc rồi điền biểu mẫu bước. Khi từ chối, điền lý do nếu bước yêu cầu. Tên quyết định như tiếp nhận hay điều trị đến từ cấu hình ngành. |
| Người đăng thông báo | Có vai trò `publisher` tại đơn vị đang chọn để soạn và ghim tin. Chọn gửi cho cả đơn vị hoặc một nhóm trong đơn vị. |
| Quản trị Workspace | Mở **Vai trò và quyền** để cấp hoặc thu hồi vai trò ở đơn vị. Tài khoản cần quyền `roles.manage`. |
| Người điều hành | Mở **Điều hành** để xem số hồ sơ và đối soát. Các màn hình kiểm toán và hậu kiểm cần quyền tương ứng do DX-OS kiểm tra. |
| Người vận hành | Cấu hình OIDC, cài và kích hoạt cấu hình ngành, cấp tư cách thành viên và nhóm ở Directory của DX-OS, rồi thiết lập quản trị Workspace ban đầu. |

Xem [Vai trò và quyền](ROLES.md), [cấp tư cách thành viên và cấu hình cổng](PORTAL.md), [cài cấu hình ngành](PACK_FORMAT.md) và [Runbook](RUNBOOK.md).

## Ví dụ hồ sơ liên đơn vị

1. Nhân viên đơn vị gửi chọn **Mở hồ sơ mới**, chọn loại hồ sơ và đơn vị nhận, rồi điền biểu mẫu mở.
2. Nhóm phụ trách của đơn vị nhận thấy bước đầu trong **Việc hôm nay**. Người xử lý chọn quyết định và điền biểu mẫu của bước.
3. DX-OS chuyển hồ sơ theo quy trình. Các đơn vị tham gia xem cùng lịch sử xử lý, ghi chú và tệp đã qua quét.

Trong cấu hình mẫu Giáo dục, hồ sơ có thể là chuyển trường. Với Health, trạm y tế mở hồ sơ chuyển tuyến trong Workspace, bệnh viện tiếp nhận rồi khám, sau đó trạm gửi phản hồi. Người có quyền có thể dùng cùng mã hồ sơ để đối soát với Core. Cài và kích hoạt gói Health ở chế độ `same-client` trước khi thực hành theo [Runbook](RUNBOOK.md). Luồng phiếu từ Clinic sang Hospital nằm trong [hướng dẫn Health](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md#luồng-chuyển-tuyến-để-demo).

Khi đổi cấu hình ngành, chọn thư mục qua `JUNCTURA_PACK_DIR`, khởi động lại backend rồi tải lại trang. Cổng dùng lại cùng bản build và đọc cấu hình mới qua `GET /api/pack`.

## Bản triển khai và ảnh container

Có thể mở [workspace.junctura.studio](https://workspace.junctura.studio) hoặc xem [cấu hình ngành công khai](https://workspace.junctura.studio/api/pack) khi môi trường demo hoạt động. Không gian làm việc cần tài khoản Junctura đã được cấp tư cách thành viên đơn vị.

Trong tệp môi trường API, đặt `JUNCTURA_URL` tới địa chỉ DX-OS mà container truy cập được. Nếu chọn cấu hình ngoài mặc định của ảnh API, dùng đường dẫn bên trong container cho `JUNCTURA_PACK_DIR`. Kiểm tra cả `JUNCTURA_UPSTREAM` mà Caddy dùng để chuyển tiếp tới DX-OS, rồi chạy từ gốc Workspace.

```bash
docker compose up -d --build
```

Ảnh nền trong Dockerfile được ghim theo digest. Compose bỏ toàn bộ capability mặc định và chỉ cấp lại `NET_BIND_SERVICE` cho Caddy. Hai dịch vụ có giới hạn bộ nhớ, số tiến trình và kiểm tra sức khoẻ. Cấu hình mặc định chỉ công bố cổng Caddy trên loopback. [Compose](../compose.yaml) · [Cấu hình triển khai](PORTAL.md#docker)
