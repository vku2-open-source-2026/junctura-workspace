### Mức 2 — gói health 0.1.0

| Kiểm tra | Kết quả | Chi tiết | Thời gian |
| --- | --- | --- | --- |
| GET /api/pack công khai | PASS | Gói Y tế 0.1.0 | 243 ms |
| GET /api/me xác minh đơn vị/nhóm người gửi | PASS | phong-kham-xa-b/bac-si | 142 ms |
| GET /api/cases/options theo gói | PASS | Chuyển tuyến → 1 đơn vị nhận | 219 ms |
| Điều hành: ghi nhận số nền trước khi mở hồ sơ | FAIL | GET /api/operations/summary: HTTP 403 forbidden | 269 ms |
| Mở hồ sơ liên đơn vị + phát lại cùng khóa | PASS | caseId 977574ca-01e2-4a7e-bbb6-3dab7e6a4526 | 1135 ms |
| Bên nhận thấy hồ sơ dưới token của mình | PASS | chuyen-tuyen / running | 271 ms |
| Việc hôm nay: bước đầu trong hộp việc bên nhận | FAIL | task tiep-nhan-benh-nhan at benh-vien-huyen-a/y-ta: timed out (GET /api/tasks: HTTP 403 forbidden) | 90370 ms |
