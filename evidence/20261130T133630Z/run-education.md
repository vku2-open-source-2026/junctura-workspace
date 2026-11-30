### Mức 2 — gói education 0.2.0

| Kiểm tra | Kết quả | Chi tiết | Thời gian |
| --- | --- | --- | --- |
| GET /api/pack công khai | PASS | Gói Giáo dục 0.2.0 | 477 ms |
| GET /api/me xác minh đơn vị/nhóm người gửi | PASS | truong-tieu-hoc-a1/hoc-vu | 380 ms |
| GET /api/cases/options theo gói | PASS | Chuyển trường → 1 đơn vị nhận | 577 ms |
| Điều hành: ghi nhận số nền trước khi mở hồ sơ | FAIL | GET /api/operations/summary: HTTP 403 forbidden | 327 ms |
| Mở hồ sơ liên đơn vị + phát lại cùng khóa | PASS | caseId 5e7a5eee-9e6a-41b9-ab0b-33526060d438 | 1925 ms |
| Bên nhận thấy hồ sơ dưới token của mình | PASS | chuyen-truong / running | 233 ms |
| Việc hôm nay: bước đầu trong hộp việc bên nhận | FAIL | task tiep-nhan-ho-so at phong-giao-duc-huyen-a/van-thu: timed out (GET /api/tasks: HTTP 403 forbidden) | 90258 ms |
