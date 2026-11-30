### Mức 2 — gói education 0.2.0

| Kiểm tra | Kết quả | Chi tiết | Thời gian |
| --- | --- | --- | --- |
| GET /api/pack công khai | PASS | Gói Giáo dục 0.2.0 | 194 ms |
| GET /api/me xác minh đơn vị/nhóm người gửi | PASS | truong-tieu-hoc-a1/hoc-vu | 201 ms |
| GET /api/cases/options theo gói | PASS | Chuyển trường → 1 đơn vị nhận | 569 ms |
| Điều hành: ghi nhận số nền trước khi mở hồ sơ | PASS | 0 | 631 ms |
| Mở hồ sơ liên đơn vị + phát lại cùng khóa | PASS | caseId 3cdf5e2e-52c7-4dc9-ab9f-a8583690849f | 4901 ms |
| Bên nhận thấy hồ sơ dưới token của mình | PASS | chuyen-truong / running | 747 ms |
| Việc hôm nay: bước đầu trong hộp việc bên nhận | PASS | tiep-nhan-ho-so tại phong-giao-duc-huyen-a | 847 ms |
| Hoàn tất bước tiep-nhan-ho-so (tiep-nhan) | PASS | 0f93263b-ecea-11f1-a1ee-4e7cd6829bf9 @ phong-giao-duc-huyen-a | 2037 ms |
| Hoàn tất bước xet-duyet (chap-nhan) | PASS | 14723f18-ecea-11f1-a1ee-4e7cd6829bf9 @ phong-giao-duc-huyen-a | 2716 ms |
| Hoàn tất bước thong-bao-ket-qua (hoan-tat) | PASS | 15cb1863-ecea-11f1-a1ee-4e7cd6829bf9 @ truong-tieu-hoc-a1 | 3035 ms |
| Hồ sơ hoàn tất và lịch sử đủ bước | PASS | 3 bước | 4162 ms |
| Ghi chú hồ sơ + phát lại | PASS | fbcd671a-2b33-49bd-a4dd-4388cc03bf59 | 3985 ms |
| Tệp hồ sơ: tải lên, quét sạch, tải về | PASS | 6b6cb727-0606-4adb-8d95-5b44b1064915 | 4680 ms |
| Kho tài liệu đơn vị + chia sẻ chỉ đọc | PASS | 9ce6fc52-44fd-40ef-986e-3f7df7b9e200 | 8402 ms |
| Bảng tin: đọc tin đúng người nhận | PASS | 1 tin | 1353 ms |
| Bảng tin: đơn vị khác không thấy tin | PASS | 0 tin | 1469 ms |
| Bảng tin: đăng/ghim qua API | SKIP | chưa chạy — quyền đăng tin hiện ghim cứng đơn vị so-y-te và nhóm ban-tin (chính sách #9), không có đơn vị đó trong cả hai gói mẫu; đường đọc bảng tin vẫn được kiểm bằng một tin do chính người nhận ghi qua bearer ủy quyền trong cùng đơn vị. | 0 ms |
| Tìm kiếm hợp nhất: hồ sơ, tin, tài liệu | PASS | Hồ sơ nghiệm thu education 20261130T181036Z f44a279b / Nghiệm thu education 20261130T181036Z / tai-lieu-20261130T181036Z.pdf | 6510 ms |
| Đối soát audit: trang sự kiện + xác minh chuỗi | PASS | 20 sự kiện, đầu chuỗi sha256:20b30d6d94b16a868d73b8a9a2e54697ef32c3f78fe8d8a934ead4fb0a42eea4 | 720 ms |
| Hồ sơ thứ hai: quyết định kèm lý do | PASS | caseId 7d92cbb1-3ff9-4234-b9ba-6a468ae7cc5e | 3205 ms |
| Điều hành: số tăng đúng và nhóm trạng thái khớp | PASS | 2 hồ sơ (nền 0), undefined | 694 ms |
