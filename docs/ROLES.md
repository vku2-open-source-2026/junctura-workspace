<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Vai trò và quyền trong Workspace

Workspace chia dữ liệu thành hai lớp. Mỗi lớp thuộc một tầng.

| Lớp | Thuộc | Nội dung |
| --- | --- | --- |
| Tài khoản, đơn vị, nhóm | Tầng 1 (DX-OS) | Thông tin tài khoản và đơn vị, nhóm mà tài khoản đó thuộc về. Engine quy trình giao việc theo nhóm. Workspace chỉ đọc lớp dữ liệu này. |
| Vai trò và quyền thao tác | Tầng 2 (Workspace) | Ai được gửi thông báo, ai được cấp vai trò. Workspace tự lưu vai trò và kiểm tra quyền. |

Tầng 1 không cần biết từng vai trò dùng để làm gì. Workspace chỉ dùng API dữ liệu công khai (`/v2/data`) để lưu dữ liệu riêng ở Tầng 1, ví dụ `ws_notices`. Dữ liệu khác ở Tầng 1 giữ nguyên.

## Quyền

Workspace định nghĩa các quyền sau. Các quyền này dùng chung cho mọi ngành.

| Quyền | Cho phép |
| --- | --- |
| `notices.publish` | Soạn, đăng và ghim thông báo trên Bảng tin của đơn vị mình. |
| `roles.manage` | Xem bảng vai trò, cấp và thu hồi vai trò cho tài khoản. |

Ai cũng có thể đọc tin gửi cho mình, nhận việc, mở hồ sơ, xem tài liệu và tìm kiếm mà không cần thêm quyền. DX-OS vẫn quyết định ai được xem số liệu điều hành, xem nhật ký kiểm toán và rà soát truy cập ngoại lệ vì các thao tác này cần quyền đọc dữ liệu ở Tầng 1.

## Vai trò có sẵn

| Vai trò | Mã | Quyền |
| --- | --- | --- |
| Quản trị Workspace | `workspace-admin` | `roles.manage` |
| Người đăng thông báo | `publisher` | `notices.publish` |

Người dùng chưa có vai trò là thành viên thường. Họ vẫn đọc tin và làm việc, nhưng không thấy nút quản trị.

## Cấp vai trò

- Mỗi lần cấp vai trò, Workspace tạo một bản ghi trong bộ sưu tập `ws_role_grants` (tên đăng nhập, đơn vị, vai trò, người cấp, thời điểm). Khi thu hồi vai trò, Workspace đặt `active=false`, ghi lại người thu hồi và giữ bản ghi để truy vết.
- Vai trò chỉ có hiệu lực nếu cả tên đăng nhập và đơn vị của người dùng khớp với bản ghi.
- Chỉ người có `roles.manage` mới được cấp hoặc thu hồi vai trò qua màn hình "Vai trò và quyền" hoặc `POST /api/role-grants`.
- Người triển khai dùng `JUNCTURA_WORKSPACE_ADMINS` để khai báo quản trị viên đầu tiên vì lúc đó chưa ai có quyền cấp vai trò. Các tên đăng nhập trong danh sách cách nhau bằng dấu phẩy. Danh sách chỉ lưu trong biến này.
- Nếu Tầng 1 gặp lỗi khiến Workspace không đọc được bản ghi cấp vai trò, người dùng chỉ mất quyền thao tác. Họ vẫn đăng nhập và làm việc bình thường.

## Gửi thông báo

- Chỉ người có `notices.publish` thấy nút "Soạn tin mới" và nút Ghim. Máy chủ kiểm tra quyền ở mỗi lần gọi.
- Người đăng chỉ có thể gửi tin cho cả đơn vị mình hoặc một nhóm trong đơn vị. Tầng 1 giới hạn phạm vi gửi vì bản ghi thuộc đơn vị của người tạo.
- Dòng người gửi hiển thị tên đăng nhập và vai trò, ví dụ "Đăng bởi lanhdao.bv · Người đăng thông báo". Bác sĩ, y sĩ biết tin từ đâu mà không cần biết mã vai trò.

## Chưa làm: gửi từ cấp trên xuống đơn vị cấp dưới

Danh bạ DX-OS hiện chưa hỗ trợ quan hệ cha con giữa các đơn vị. Một đơn vị cũng không thể đọc tin do đơn vị khác tạo. Để cấp trên gửi tin xuống nhiều đơn vị, Tầng 1 cần bổ sung quan hệ cha con và cho phép chia sẻ bản ghi theo cây đơn vị. Phần việc này của Tầng 1 nằm ngoài phạm vi hiện tại. Workspace không tự đọc dữ liệu giữa các đơn vị để giả lập tính năng này.

## Biến môi trường

| Biến | Ý nghĩa |
| --- | --- |
| `JUNCTURA_WORKSPACE_ADMINS` | Tùy chọn. Danh sách tên đăng nhập của những người quản trị Workspace đầu tiên, phân cách bằng dấu phẩy. |

Quyền đăng tin đi theo vai trò, nên Workspace không còn dùng hai biến `JUNCTURA_BOARD_UNIT` và `JUNCTURA_BOARD_GROUP`.
