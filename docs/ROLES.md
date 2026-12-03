<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Vai trò và quyền trong Workspace

Workspace chia hai lớp, mỗi lớp thuộc đúng một tầng:

| Lớp | Thuộc | Nội dung |
| --- | --- | --- |
| Tài khoản, đơn vị, nhóm | Tầng 1 (DX-OS) | Ai là ai, thuộc đơn vị nào, thuộc nhóm nào. Engine quy trình giao việc theo nhóm. Workspace chỉ đọc, không ghi. |
| Vai trò và quyền thao tác | Tầng 2 (Workspace) | Ai được gửi thông báo, ai được cấp vai trò. Workspace tự lưu, tự kiểm. |

Tầng 1 không biết nghĩa nghiệp vụ của vai trò nào. Workspace chỉ lưu dữ liệu của mình ở Tầng 1 bằng API dữ liệu công khai (`/v2/data`), như `ws_notices`, và không sửa gì ở Tầng 1.

## Quyền

Danh mục quyền do Workspace định nghĩa, không gắn với ngành nào.

| Quyền | Cho phép |
| --- | --- |
| `notices.publish` | Soạn, đăng và ghim thông báo trên Bảng tin của đơn vị mình. |
| `roles.manage` | Xem bảng vai trò, cấp và thu hồi vai trò cho tài khoản. |

Ai cũng đọc được tin gửi cho mình, nhận việc, mở hồ sơ, xem tài liệu và tìm kiếm; các việc đó không cần quyền thêm. Số liệu điều hành, nhật ký kiểm toán và rà soát truy cập ngoại lệ vẫn do DX-OS quyết định, vì đó là quyền đọc dữ liệu của Tầng 1.

## Vai trò có sẵn

| Vai trò | Mã | Quyền |
| --- | --- | --- |
| Quản trị Workspace | `workspace-admin` | `roles.manage` |
| Người đăng thông báo | `publisher` | `notices.publish` |

Người không giữ vai trò nào là thành viên thường: đọc và làm việc, không có nút quản trị.

## Cấp vai trò

- Mỗi lần cấp là một bản ghi trong bộ sưu tập `ws_role_grants` (tên đăng nhập, đơn vị, vai trò, người cấp, thời điểm). Thu hồi đặt `active=false` kèm người thu hồi, bản ghi vẫn còn để truy vết.
- Vai trò có hiệu lực khi tên đăng nhập và đơn vị của người dùng khớp bản ghi. Một người ở đơn vị khác không hưởng vai trò của đơn vị này.
- Chỉ người có `roles.manage` cấp hoặc thu hồi, qua màn "Vai trò và quyền" hoặc `POST /api/role-grants`.
- Người quản trị đầu tiên khai lúc triển khai bằng `JUNCTURA_WORKSPACE_ADMINS` (danh sách tên đăng nhập cách nhau bằng dấu phẩy), vì lúc đó chưa ai có quyền cấp. Danh sách này không lưu ở đâu khác.
- Nếu không đọc được bản ghi cấp vai trò (Tầng 1 lỗi), người dùng chỉ mất các quyền thao tác, vẫn đăng nhập và làm việc bình thường.

## Gửi thông báo

- Chỉ người có `notices.publish` thấy nút "Soạn tin mới" và nút Ghim; máy chủ kiểm lại ở mỗi lần gọi.
- Tin chỉ đến người trong đơn vị của người đăng (cả đơn vị, hoặc một nhóm của đơn vị). Đây là ranh giới dữ liệu của Tầng 1: bản ghi thuộc đơn vị của người tạo.
- Dòng người gửi ghi tên đăng nhập kèm vai trò, ví dụ "Đăng bởi lanhdao.bv · Người đăng thông báo", để bác sĩ, y sĩ hiểu tin từ đâu mà không cần biết mã.

## Chưa làm: gửi từ cấp trên xuống đơn vị cấp dưới

Danh bạ DX-OS hiện không có quan hệ đơn vị cha–con và không cho một đơn vị đọc tin do đơn vị khác tạo. Muốn cấp trên gửi xuống nhiều đơn vị cần Tầng 1 bổ sung hai thứ: quan hệ đơn vị cha–con và chia sẻ bản ghi theo cây đơn vị. Việc này thuộc Tầng 1 nên nằm ngoài phạm vi hiện tại; Workspace không giả lập bằng cách tự đọc dữ liệu liên đơn vị.

## Biến môi trường

| Biến | Ý nghĩa |
| --- | --- |
| `JUNCTURA_WORKSPACE_ADMINS` | Tuỳ chọn. Tên đăng nhập của người quản trị Workspace đầu tiên, cách nhau bằng dấu phẩy. |

Hai biến `JUNCTURA_BOARD_UNIT` và `JUNCTURA_BOARD_GROUP` không còn được dùng: quyền đăng tin đi theo vai trò.
