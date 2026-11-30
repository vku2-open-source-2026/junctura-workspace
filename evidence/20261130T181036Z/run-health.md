### Mức 2 — gói health 0.1.0

| Kiểm tra | Kết quả | Chi tiết | Thời gian |
| --- | --- | --- | --- |
| GET /api/pack công khai | PASS | Gói Y tế 0.1.0 | 394 ms |
| GET /api/me xác minh đơn vị/nhóm người gửi | PASS | phong-kham-xa-b/bac-si | 150 ms |
| GET /api/cases/options theo gói | PASS | Chuyển tuyến → 1 đơn vị nhận | 222 ms |
| Điều hành: ghi nhận số nền trước khi mở hồ sơ | PASS | 0 | 368 ms |
| Mở hồ sơ liên đơn vị + phát lại cùng khóa | PASS | caseId 37b66e77-73b4-4a3f-91e2-e19a01623c99 | 1014 ms |
| Bên nhận thấy hồ sơ dưới token của mình | PASS | chuyen-tuyen / running | 266 ms |
| Việc hôm nay: bước đầu trong hộp việc bên nhận | PASS | tiep-nhan-benh-nhan tại benh-vien-huyen-a | 321 ms |
| Hoàn tất bước tiep-nhan-benh-nhan (tiep-nhan) | PASS | 5b3f1841-ecea-11f1-a1ee-4e7cd6829bf9 @ benh-vien-huyen-a | 461 ms |
| Hoàn tất bước kham-va-chi-dinh (dieu-tri) | PASS | 5cc5b84c-ecea-11f1-a1ee-4e7cd6829bf9 @ benh-vien-huyen-a | 1386 ms |
| Hoàn tất bước phan-hoi-ket-qua (gui-ket-qua) | PASS | 5d51a4a5-ecea-11f1-a1ee-4e7cd6829bf9 @ phong-kham-xa-b | 1284 ms |
| Hồ sơ hoàn tất và lịch sử đủ bước | PASS | 3 bước | 883 ms |
| Ghi chú hồ sơ + phát lại | PASS | 7911f1ff-69b9-41df-857e-389b486a345d | 1182 ms |
| Tệp hồ sơ: tải lên, quét sạch, tải về | PASS | eac0b7d9-4369-4da7-8c4a-97f50c4c4892 | 1195 ms |
| Kho tài liệu đơn vị + chia sẻ chỉ đọc | PASS | 6abaaa27-9456-467e-8011-72559d89f264 | 2759 ms |
| Bảng tin: đọc tin đúng người nhận | PASS | 1 tin | 331 ms |
| Bảng tin: đơn vị khác không thấy tin | PASS | 0 tin | 183 ms |
| Bảng tin: đăng/ghim qua API | SKIP | chưa chạy — quyền đăng tin hiện ghim cứng đơn vị so-y-te và nhóm ban-tin (chính sách #9), không có đơn vị đó trong cả hai gói mẫu; đường đọc bảng tin vẫn được kiểm bằng một tin do chính người nhận ghi qua bearer ủy quyền trong cùng đơn vị. | 0 ms |
| Tìm kiếm hợp nhất: hồ sơ, tin, tài liệu | PASS | Hồ sơ nghiệm thu health 20261130T181036Z 23476690 / Nghiệm thu health 20261130T181036Z / tai-lieu-20261130T181036Z.pdf | 2287 ms |
| Đối soát audit: trang sự kiện + xác minh chuỗi | PASS | 20 sự kiện, đầu chuỗi sha256:bb1df778951e559932b6d351d79a20161fd267fc146cde065c849c946fd102e5 | 338 ms |
| Hồ sơ thứ hai: quyết định kèm lý do | PASS | caseId d9feb2e8-2062-44d6-8be8-a9ba4fd02001 | 5970 ms |
| Điều hành: số tăng đúng và nhóm trạng thái khớp | PASS | 2 hồ sơ (nền 0), undefined | 835 ms |
