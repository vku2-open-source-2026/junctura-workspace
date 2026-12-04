<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Nghiệm thu stack thật với cấu hình Giáo dục và Y tế

Tài liệu này ghi bằng chứng chạy **thật, không mock** của Workspace trên DX-OS
cho Workspace #27. Script `scripts/acceptance.sh` dựng stack DX-OS tạm trong
worktree `jx-*`, cài và chọn từng cấu hình mẫu, chạy đúng các route HTTP mà cổng sử
dụng, rồi hạ mọi stack `jx-` đã dựng. Kết quả thô nằm trong `evidence/<mã-lần-chạy>/`;
mục [Kết quả chạy](#kết-quả-chạy) được chính script cập nhật từ các tệp đó.

## Cách chạy

Chạy từ gốc worktree Workspace, trên máy có Docker Compose và worktree DX-OS đã
tạo sẵn:

```sh
# Kiểm tra offline, không cần Docker:
bash scripts/acceptance.sh --self-check

# Chạy đầy đủ; orchestrator dùng lệnh này:
bash scripts/acceptance.sh

# Giữ stack để điều tra sau khi lỗi (mặc định script tự hạ mọi stack jx-):
KEEP_STACKS=1 bash scripts/acceptance.sh
```

Các biến có thể đổi: `DXOS_DIR` (bắt buộc đặt: một worktree dùng một lần của DX-OS, tên bắt đầu bằng `jx-`),
`DXOS_PORT` (18080), `PORTAL_PORT` (5180), `JUNCTURA_ACCEPTANCE_TENANT`
(`production`), `COMPOSE_PROJECT_NAME` (phải bắt đầu bằng `jx-`),
`EVIDENCE_DIR`, `SECRET_DIR`, `DXOS_PUBLIC_URL`.

### Chọn quy trình và đơn vị nhận nghiệm thu

Mỗi cấu hình mẫu có một hợp đồng nghiệm thu mặc định (`education`: quy trình
`chuyentruong`, gửi `truong-tieu-hoc-a1`, nhận `phong-giao-duc-huyen-a`;
`health`: `chuyentuyen`, gửi `phong-kham-xa-b`, nhận `benh-vien-huyen-a`). Khi
nghiệm thu một cấu hình ngành thật có đơn vị khác (ví dụ cấu hình Y tế thật trong
`junctura-health` dùng `tram-y-te-y`, `benh-vien-x`, `so-y-te-x`), đặt các biến
sau cho `scripts/acceptance.sh`; chúng được chuyển thành `--sender-unit`,
`--receiver-unit`, `--workflow-id` của `scripts/acceptance-setup.mjs` ở chế độ
`pack` và `bump`:

| Biến | Ý nghĩa |
| --- | --- |
| `SENDER_UNIT` | Đơn vị gửi cho mọi cấu hình ngành |
| `RECEIVER_UNIT` | Đơn vị nhận cho mọi cấu hình ngành |
| `WORKFLOW_ID` | Quy trình nghiệm thu cho mọi cấu hình ngành |
| `SENDER_UNIT_<PACK>` | Ghi đè đơn vị gửi riêng cho một cấu hình ngành (id cấu hình ngành viết hoa, `-` thành `_`) |
| `RECEIVER_UNIT_<PACK>` | Ghi đè đơn vị nhận riêng cho một cấu hình ngành |
| `WORKFLOW_ID_<PACK>` | Ghi đè quy trình riêng cho một cấu hình ngành |

Ví dụ chạy cấu hình Y tế thật với đơn vị của chính nó:

```sh
SENDER_UNIT_HEALTH=tram-y-te-y RECEIVER_UNIT_HEALTH=benh-vien-x \
  bash scripts/acceptance.sh
```

Hai đơn vị phải có trong `units.json` của cấu hình ngành và khớp quy tắc mở/nhận của
`pack.json`: đơn vị gửi thuộc `senderUnitTypes` (và `open.unitTypes` nếu khai
báo), đơn vị nhận thuộc `receiverUnitTypes`, hai đơn vị khác nhau, và mỗi bước
có `unitTypes` chứa ít nhất một trong hai loại đơn vị đó. Sai điều kiện thì
lệnh dừng với thông báo rõ; bỏ trống thì giữ hành vi cũ. Người dùng nghiệm thu,
nhóm của người gửi và nhóm từng bước được sinh theo đúng đơn vị và vai trò đọc
từ cấu hình ngành, và được ghi vào `state-<gói>.json` để `scripts/acceptance-run.mjs`
dùng lại — không còn đơn vị nào gắn cứng ở bước chạy.

Script không tự đọc, sao chép hay in giá trị `.env`: tiến trình helper chạy
trong worktree DX-OS và để chính DX-OS nạp môi trường bằng `--env-file=.env`.
Nó chạy `scripts/dev-stack.sh` và các lệnh `npm run` của DX-OS bằng
`flock /tmp/jx-stack.lock` trong đúng worktree `jx-*`. Workspace là một Compose project
riêng (`jx-ws27-acc`), không bao giờ đụng stack `junctura`, `junctura-health*`
hay checkout `junctura-dxos` dùng chung. Hai service dùng `network_mode: host` để
backend gọi gateway qua loopback đúng điều kiện phát triển của DX-OS; Caddy chỉ
lắng nghe `127.0.0.1:$PORTAL_PORT` và API chỉ lắng nghe `127.0.0.1:5190`, nên
không mở thêm cổng ra ngoài loopback. Đây là cấu hình của compose riêng sinh
trong thư mục bí mật của lần chạy, không sửa `compose.yaml` của repo.

Credential chỉ nằm trong `SECRET_DIR` (quyền 0600/0700, đã bị `.gitignore`
che). Log bằng chứng không chứa token, mật khẩu hay nội dung tệp env.
`config.json` công khai (không chứa secret) được mount vào cổng để giao diện dùng
đúng client `same-client`; redirect URI của cổng được đăng ký cùng client.

Khi chuyển sang cấu hình ngành thứ hai, script giữ `deploymentUnits` của cấu hình ngành trước và thêm
đơn vị của cấu hình ngành mới. DX-OS từ chối bỏ một đơn vị còn assignment đang hoạt động
(`409 resource_conflict`); bản thân một deployment unit không cấp quyền cho
người dùng nào, quyền vẫn do assignment quyết định.

## Kịch bản và kết quả mong đợi

| Mức | Việc chạy | Kết quả mong đợi |
| --- | --- | --- |
| 1 | DX-OS `dev-stack.sh up`, `npm run healthcheck`, `npm run test:integration` | `/health` và `/ready` đạt; smoke tích hợp có sẵn đạt |
| 2 — Giáo dục | Cài + chọn cấu hình ngành `education` 0.2.0; mở hồ sơ chuyển trường liên đơn vị; phát lại cùng `Idempotency-Key`; bên nhận thấy hồ sơ; hoàn tất đủ ba bước; một hồ sơ khác có quyết định kèm lý do (từ chối ở bước tiếp nhận, kết thúc quy trình); ghi chú + tệp hồ sơ có quét mã độc; tài liệu đơn vị chia sẻ chỉ đọc; việc hôm nay; bảng tin; tìm kiếm hợp nhất; Điều hành khớp danh sách hồ sơ; xác minh chuỗi audit | Mọi kiểm tra Đạt, trừ mục đăng bảng tin được ghi Chưa chạy với lý do ở [Lỗi và giới hạn phát hiện](#lỗi-và-giới-hạn-phát-hiện) |
| 2 — Y tế | Cài + chọn cấu hình ngành `health` 0.1.0; cùng kịch bản trên quy trình chuyển tuyến; quyết định kèm lý do ở bước khám rồi hoàn tất các bước còn lại (BPMN mẫu tuyến tính, xem mục 6) | Mọi kiểm tra Đạt, cùng một mục bảng tin Chưa chạy |
| 3 | `docker compose down` rồi `up` lại **chỉ Workspace**, giữ nguyên DX-OS; đọc lại dữ liệu | Hồ sơ, ghi chú, tệp, tài liệu chia sẻ, tin, tìm kiếm, số Điều hành và audit còn nguyên |
| 4 | Sao cấu hình Y tế sang thư mục tạm, nâng `version` 0.1.0 → 0.1.1, cài + chọn, dựng lại Workspace | `/api/pack` báo phiên bản mới; hồ sơ cũ vẫn đọc được ở cả hai bên |
| 5 | Toàn bộ suite Y tế (Capability Registry + các ứng dụng Tầng 3) | **Chưa chạy** — cần registry/app; không ghi kết quả giả |

Mỗi bước ghi `evidence/<mã>/run-<gói>.json`, `verify-<mốc>.json`, log rút gọn
và `results.tsv` (mức, vai trò, kết quả, ghi chú). Script không in token hay
mật khẩu; tên đăng nhập và mã hồ sơ là dữ liệu tổng hợp của stack tạm.

## Kết quả chạy

<!-- acceptance:results:start -->

Lần chạy: `20261130T181036Z` — 2026-11-30T18:18:56.098Z

### Môi trường

```text
run_id=20261130T181036Z
date_utc=2026-11-30T18:10:36Z
workspace_commit=204e1d1d781b8abe3f6bb2773de8237b455b1b4d
dxos_commit=4066bf3070cb5466090169756bc2288847aeab50
node=v24.22.2
docker=Docker version 29.9.3, build 5457199
compose=5.7.0
tenant=production
portal_origin=http://127.0.0.1:5280
dxos_public_url=http://127.0.0.1:18080
compose_project=jx-ws27-acc
```

### Bảng mức và vai trò

| Mức | Vai trò | Kết quả | Ghi chú |
| --- | --- | --- | --- |
| 1 | DX-OS | Đạt | healthcheck /health và /ready |
| 1 | DX-OS | Đạt | npm run test:integration (smoke có sẵn) |
| 2 | Operator | Đạt | DX-OS provision + app enrollment + portal env |
| 2 | Workspace | Đạt | Compose project jx-ws27-acc phục vụ education |
| 2 | Giáo dục | Đạt | kịch bản đầy đủ trên cấu hình Giáo dục |
| 2 | Workspace | Đạt | Compose project jx-ws27-acc phục vụ health |
| 2 | Y tế | Đạt | kịch bản đầy đủ trên cấu hình Y tế |
| 3 | Workspace | Đạt | down/up giữ DX-OS; dữ liệu hồ sơ, tệp, tài liệu, tin, audit còn nguyên |
| 4 | Cấu hình ngành | Đạt | nâng phiên bản cấu hình ngành Health; dữ liệu cũ vẫn đọc được |
| 5 | Mức 3 | Chưa chạy | chưa chạy, cần registry/app — không bịa kết quả |

### Chi tiết kiểm tra

#### Mức 2 — cấu hình ngành education 0.2.0

| Kiểm tra | Kết quả | Chi tiết | Thời gian |
| --- | --- | --- | --- |
| GET /api/pack công khai | Đạt | Cấu hình Giáo dục 0.2.0 | 194 ms |
| GET /api/me xác minh đơn vị/nhóm người gửi | Đạt | truong-tieu-hoc-a1/hoc-vu | 201 ms |
| GET /api/cases/options theo cấu hình ngành | Đạt | Chuyển trường → 1 đơn vị nhận | 569 ms |
| Điều hành: ghi nhận số nền trước khi mở hồ sơ | Đạt | 0 | 631 ms |
| Mở hồ sơ liên đơn vị + phát lại cùng khóa | Đạt | caseId 3cdf5e2e-52c7-4dc9-ab9f-a8583690849f | 4901 ms |
| Bên nhận thấy hồ sơ dưới token của mình | Đạt | chuyen-truong / running | 747 ms |
| Việc hôm nay: bước đầu trong hộp việc bên nhận | Đạt | tiep-nhan-ho-so tại phong-giao-duc-huyen-a | 847 ms |
| Hoàn tất bước tiep-nhan-ho-so (tiep-nhan) | Đạt | 0f93263b-ecea-11f1-a1ee-4e7cd6829bf9 @ phong-giao-duc-huyen-a | 2037 ms |
| Hoàn tất bước xet-duyet (chap-nhan) | Đạt | 14723f18-ecea-11f1-a1ee-4e7cd6829bf9 @ phong-giao-duc-huyen-a | 2716 ms |
| Hoàn tất bước thong-bao-ket-qua (hoan-tat) | Đạt | 15cb1863-ecea-11f1-a1ee-4e7cd6829bf9 @ truong-tieu-hoc-a1 | 3035 ms |
| Hồ sơ hoàn tất và lịch sử đủ bước | Đạt | 3 bước | 4162 ms |
| Ghi chú hồ sơ + phát lại | Đạt | fbcd671a-2b33-49bd-a4dd-4388cc03bf59 | 3985 ms |
| Tệp hồ sơ: tải lên, quét sạch, tải về | Đạt | 6b6cb727-0606-4adb-8d95-5b44b1064915 | 4680 ms |
| Kho tài liệu đơn vị + chia sẻ chỉ đọc | Đạt | 9ce6fc52-44fd-40ef-986e-3f7df7b9e200 | 8402 ms |
| Bảng tin: đọc tin đúng người nhận | Đạt | 1 tin | 1353 ms |
| Bảng tin: đơn vị khác không thấy tin | Đạt | 0 tin | 1469 ms |
| Bảng tin: đăng/ghim qua API | Chưa chạy | chưa chạy — quyền đăng tin hiện ghim cứng đơn vị so-y-te và nhóm ban-tin (chính sách #9), không có đơn vị đó trong cả hai cấu hình mẫu; đường đọc bảng tin vẫn được kiểm bằng một tin do chính người nhận ghi qua bearer ủy quyền trong cùng đơn vị. | 0 ms |
| Tìm kiếm hợp nhất: hồ sơ, tin, tài liệu | Đạt | Hồ sơ nghiệm thu education 20261130T181036Z f44a279b / Nghiệm thu education 20261130T181036Z / tai-lieu-20261130T181036Z.pdf | 6510 ms |
| Đối soát audit: trang sự kiện + xác minh chuỗi | Đạt | 20 sự kiện, đầu chuỗi sha256:20b30d6d94b16a868d73b8a9a2e54697ef32c3f78fe8d8a934ead4fb0a42eea4 | 720 ms |
| Hồ sơ thứ hai: quyết định kèm lý do | Đạt | caseId 7d92cbb1-3ff9-4234-b9ba-6a468ae7cc5e | 3205 ms |
| Điều hành: số tăng đúng và nhóm trạng thái khớp | Đạt | 2 hồ sơ (nền 0), undefined | 694 ms |

#### Mức 2 — cấu hình ngành health 0.1.0

| Kiểm tra | Kết quả | Chi tiết | Thời gian |
| --- | --- | --- | --- |
| GET /api/pack công khai | Đạt | Cấu hình Y tế 0.1.0 | 394 ms |
| GET /api/me xác minh đơn vị/nhóm người gửi | Đạt | phong-kham-xa-b/bac-si | 150 ms |
| GET /api/cases/options theo cấu hình ngành | Đạt | Chuyển tuyến → 1 đơn vị nhận | 222 ms |
| Điều hành: ghi nhận số nền trước khi mở hồ sơ | Đạt | 0 | 368 ms |
| Mở hồ sơ liên đơn vị + phát lại cùng khóa | Đạt | caseId 37b66e77-73b4-4a3f-91e2-e19a01623c99 | 1014 ms |
| Bên nhận thấy hồ sơ dưới token của mình | Đạt | chuyen-tuyen / running | 266 ms |
| Việc hôm nay: bước đầu trong hộp việc bên nhận | Đạt | tiep-nhan-benh-nhan tại benh-vien-huyen-a | 321 ms |
| Hoàn tất bước tiep-nhan-benh-nhan (tiep-nhan) | Đạt | 5b3f1841-ecea-11f1-a1ee-4e7cd6829bf9 @ benh-vien-huyen-a | 461 ms |
| Hoàn tất bước kham-va-chi-dinh (dieu-tri) | Đạt | 5cc5b84c-ecea-11f1-a1ee-4e7cd6829bf9 @ benh-vien-huyen-a | 1386 ms |
| Hoàn tất bước phan-hoi-ket-qua (gui-ket-qua) | Đạt | 5d51a4a5-ecea-11f1-a1ee-4e7cd6829bf9 @ phong-kham-xa-b | 1284 ms |
| Hồ sơ hoàn tất và lịch sử đủ bước | Đạt | 3 bước | 883 ms |
| Ghi chú hồ sơ + phát lại | Đạt | 7911f1ff-69b9-41df-857e-389b486a345d | 1182 ms |
| Tệp hồ sơ: tải lên, quét sạch, tải về | Đạt | eac0b7d9-4369-4da7-8c4a-97f50c4c4892 | 1195 ms |
| Kho tài liệu đơn vị + chia sẻ chỉ đọc | Đạt | 6abaaa27-9456-467e-8011-72559d89f264 | 2759 ms |
| Bảng tin: đọc tin đúng người nhận | Đạt | 1 tin | 331 ms |
| Bảng tin: đơn vị khác không thấy tin | Đạt | 0 tin | 183 ms |
| Bảng tin: đăng/ghim qua API | Chưa chạy | chưa chạy — quyền đăng tin hiện ghim cứng đơn vị so-y-te và nhóm ban-tin (chính sách #9), không có đơn vị đó trong cả hai cấu hình mẫu; đường đọc bảng tin vẫn được kiểm bằng một tin do chính người nhận ghi qua bearer ủy quyền trong cùng đơn vị. | 0 ms |
| Tìm kiếm hợp nhất: hồ sơ, tin, tài liệu | Đạt | Hồ sơ nghiệm thu health 20261130T181036Z 23476690 / Nghiệm thu health 20261130T181036Z / tai-lieu-20261130T181036Z.pdf | 2287 ms |
| Đối soát audit: trang sự kiện + xác minh chuỗi | Đạt | 20 sự kiện, đầu chuỗi sha256:bb1df778951e559932b6d351d79a20161fd267fc146cde065c849c946fd102e5 | 338 ms |
| Hồ sơ thứ hai: quyết định kèm lý do | Đạt | caseId d9feb2e8-2062-44d6-8be8-a9ba4fd02001 | 5970 ms |
| Điều hành: số tăng đúng và nhóm trạng thái khớp | Đạt | 2 hồ sơ (nền 0), undefined | 835 ms |

#### Đối chiếu dữ liệu (bump) — cấu hình ngành health 0.1.1

| Kiểm tra | Kết quả | Chi tiết | Thời gian |
| --- | --- | --- | --- |
| Phiên bản cấu hình ngành đang phục vụ | Đạt | health 0.1.1 | 223 ms |
| Hồ sơ cũ còn đọc được ở cả hai bên | Đạt | 2 lượt đọc khớp | 749 ms |
| Ghi chú và tệp cũ còn nguyên | Đạt | 1 ghi chú, 1 tệp | 551 ms |
| Tài liệu đơn vị và chia sẻ còn nguyên | Đạt | tai-lieu-20261130T181036Z.pdf (available) | 206 ms |
| Bảng tin và tìm kiếm còn khớp | Đạt | 1 tin, 1 kết quả | 429 ms |
| Điều hành vẫn khớp số đã ghi | Đạt | 2 hồ sơ | 671 ms |
| Chuỗi audit vẫn xác minh | Đạt | 430 sự kiện | 371 ms |

#### Đối chiếu dữ liệu (recreate) — cấu hình ngành health 0.1.0

| Kiểm tra | Kết quả | Chi tiết | Thời gian |
| --- | --- | --- | --- |
| Phiên bản cấu hình ngành đang phục vụ | Đạt | health 0.1.0 | 168 ms |
| Hồ sơ cũ còn đọc được ở cả hai bên | Đạt | 2 lượt đọc khớp | 814 ms |
| Ghi chú và tệp cũ còn nguyên | Đạt | 1 ghi chú, 1 tệp | 522 ms |
| Tài liệu đơn vị và chia sẻ còn nguyên | Đạt | tai-lieu-20261130T181036Z.pdf (available) | 164 ms |
| Bảng tin và tìm kiếm còn khớp | Đạt | 1 tin, 1 kết quả | 687 ms |
| Điều hành vẫn khớp số đã ghi | Đạt | 2 hồ sơ | 1051 ms |
| Chuỗi audit vẫn xác minh | Đạt | 382 sự kiện | 246 ms |

### Tổng hợp

- Đạt: 54
- Không đạt: 0
- Chưa chạy: 2
- Bằng chứng thô (log đã lọc, không có token): `evidence/20261130T181036Z/`

### Mức 3 — toàn bộ suite Y tế

**Chưa chạy** — cần Capability Registry và các ứng dụng Tầng 3 của suite Health
(Clinic, Hospital, MyHealth, Pharmacy, Insurance) dựng trên cùng stack. Phạm vi
nghiệm thu này không dựng các ứng dụng đó, nên không ghi kết quả mức 3.

<!-- acceptance:results:end -->

## Cài từ tệp nguồn phát hành (30/11/2026)

Kiểm tra tệp nguồn phát hành 0.1.0 như máy sạch: đóng cấu hình ngành bằng script có sẵn, giải nén
vào thư mục tạm mới, rồi làm đúng các bước trong
[PORTAL.md](PORTAL.md#chạy-dev) và mục kiểm tra nhanh không cần stack. Không
chạy Docker và không dùng DX-OS.

### Môi trường đo

| Mục | Giá trị |
| --- | --- |
| Máy | Debian GNU/Linux 13 (trixie), Linux 6.12.118+deb13-cloud-amd64 x86_64, 2 vCPU |
| Node | v24.22.2 (`engines`: `>=24 <25`; `.node-version`: 24.21.0) |
| npm | 11.19.1 |
| tar | GNU tar 1.35 |
| Cache npm | có; các lần `npm ci` dùng `--prefer-offline`, nên máy không cache hoặc đường truyền chậm sẽ lâu hơn |
| Ngày chạy | 2026-11-30 |

### Cấu hình ngành đã kiểm

| Tệp | SHA-256 | Kích thước |
| --- | --- | --- |
| `junctura-workspace-0.1.0.tar.gz` | `a2cbffba19fc352fc483b4cac93279ec900794e2f4e0561df3355e0a51e43761` | 598823 byte |
| `SBOM.cdx.json` | `5d8c3d04b79cd1319cb583ce9c1148730b11ef4f1cfb29b8c516013135e0d04e` | 226816 byte |

Cấu hình ngành có 301 tệp. `npm run release:package` mất 6297 ms và
`npm run release:verify` mất 2954 ms; cả hai đạt. Cấu hình ngành được đóng trước khi thêm
mục nghiệm thu này, nên lần đóng cấu hình ngành lại từ cây sau khi cập nhật tài liệu sẽ có
SHA-256 khác; khi phát hành phải chạy lại hai lệnh và đối chiếu `release/`.

### Các bước trên thư mục tạm

| Bước | Lệnh | Kết quả | Thời gian |
| --- | --- | --- | --- |
| Giải nén | `tar -xzf junctura-workspace-0.1.0.tar.gz` | Đạt | 60 ms |
| Cài UI | `npm --prefix packages/ui ci --prefer-offline --no-audit --no-fund` | Đạt | 7621 ms |
| Typecheck UI | `npm --prefix packages/ui run typecheck` | Đạt | 6587 ms |
| Test UI | `npm --prefix packages/ui test` | 69/69 đạt | 9674 ms |
| Build UI | `npm --prefix packages/ui run build` | Đạt | 5105 ms |
| Cài backend | `npm --prefix server ci --prefer-offline --no-audit --no-fund` | Đạt | 911 ms |
| Test backend | `npm --prefix server test` | 258 đạt, 1 bỏ qua | 29671 ms |
| Cài frontend | `npm --prefix app ci --prefer-offline --no-audit --no-fund` | Đạt | 7712 ms |
| Typecheck frontend | `npm --prefix app run typecheck` | Đạt | 11368 ms |
| Test frontend | `npm --prefix app test` | 222/222 đạt | 99637 ms |
| Build frontend | `npm --prefix app run build` | Đạt | 9249 ms |
| Chạy dev server | `npm --prefix app run dev -- --host 127.0.0.1 --port 5392 --strictPort` rồi `curl /` | Trả HTML, tiêu đề `Cổng Junctura Workspace` | 954 ms |
| Server không cần stack | biến giả như mục kiểm tra nhanh trong PORTAL.md, `GET /api/pack` | Trả `health 0.1.0` | 623 ms |

Tổng các bước trên là 189172 ms (3 phút 9 giây), chưa kể đóng cấu hình ngành và verify.
Test backend bỏ qua đúng thiết kế là `health referral (pinned checkout)` vì cấu hình ngành
nguồn không kèm checkout Junctura Health ghim; test cấu hình mẫu vẫn chạy.

Các bước cài, build và test trong README/PORTAL.md đều đúng, không phải sửa.
Mục kiểm tra nhanh không cần stack được bổ sung vào PORTAL.md để máy sạch kiểm
được server chỉ với route công khai `/api/pack`, dùng cấu hình giả và không gọi
DX-OS; cấu hình đó không dùng để triển khai.

## Lỗi và giới hạn phát hiện

Các mục dưới đây là phát hiện thật khi rà mã/kịch bản; mục nào chưa sửa thì ghi
rõ cách tái hiện. Không có kết quả nào được suy đoán thay cho lần chạy.

| # | Phía | Mô tả | Cách tái hiện / trạng thái |
| --- | --- | --- | --- |
| 1 | Workspace | Quyền đăng bảng tin đi theo vai trò Workspace đã cấp (xem `docs/ROLES.md`; không ai được cấp thì bảng tin chỉ đọc). Môi trường nghiệm thu dùng chung cho hai cấu hình ngành, chưa cấp vai trò đăng tin cho tài khoản nào, và `POST /api/notices` trả 403 cho mọi tài khoản của hai cấu hình ngành. | Đã ghi nhận là **giới hạn chưa nghiệm thu**: đường đăng được kiểm bằng kiểm thử backend (`server/tests`), không bằng kịch bản nghiệm thu. Kịch bản vẫn kiểm đường đọc bảng tin, bộ lọc người nhận và tìm kiếm bằng một tin do chính người nhận ghi qua bearer ủy quyền (cùng đơn vị, nên DX-OS cho đọc); mục đăng/ghim qua API ghi Chưa chạy. Tái hiện: `POST /api/notices` bằng thành viên cấu hình Giáo dục khi chưa cấp vai trò đăng thông báo → 403 `forbidden`. |
| 2 | Workspace | `GET /api/operations/summary` dùng bearer đăng nhập trực tiếp với DX-OS, nên người xem phải có `audit.read` (đúng ghi chú các trang D trong `docs/PORTAL.md`). Tài khoản thành viên thường không có quyền này. | Kịch bản cấp `audit.read` cho tài khoản bên nhận dùng để đối soát Điều hành/audit; đây là yêu cầu triển khai, không phải lỗi dữ liệu. Tái hiện: gọi route bằng thành viên không có `audit.read` → 403 từ DX-OS. |
| 3 | DX-OS/Workspace | Các bảng chính sách `workflow_delegated_policies` và `workflow_definition_policies` không có route công khai; operator phải ghi bằng công cụ vận hành (DX-OS `docs/CORE_API.md`). | Helper nghiệm thu ghi đúng hàng chính sách qua helper `sql` của DX-OS trên stack tạm, không dùng route tự đặt và không sửa lõi. Đây là bước provisioning của môi trường nghiệm thu, không phải API Workspace mới. |
| 4 | Workspace | Mức 3 (suite Health đầy đủ) không dựng được trong phạm vi repo này. | Ghi Chưa chạy ở `evidence/<mã>/level3.md` và bảng mức; không bịa kết quả. |
| 5 | DX-OS/Workspace | DX-OS cách ly record `ws_notices` theo đơn vị ghi (migration 048): record do credential ứng dụng ghi có `resource_unit` NULL, còn bearer ủy quyền của người dùng mang đơn vị đã chọn nên không đọc được. Vì vậy bảng tin liên đơn vị thật vẫn bị chặn ở lõi (đúng khoảng trống #8 của `docs/API.md`). | Kịch bản ghi tin mồi bằng **bearer ủy quyền của chính người nhận trong cùng đơn vị**, nên chứng minh được đường đọc/lọc/tìm kiếm nhưng không tuyên bố bảng tin liên đơn vị đã chạy. Kịch bản cũng kiểm đơn vị gửi **không** thấy tin đó. Tái hiện: ghi `ws_notices` bằng credential ứng dụng rồi đọc bằng bearer đơn vị → không thấy record. |
| 6 | Cấu hình mẫu Y tế | BPMN `chuyentuyen` mẫu là tuyến tính, không có cổng quyết định; quyết định kèm lý do vẫn được ghi vào lịch sử nhưng không đổi tuyến. | Kịch bản chọn quyết định `chuyen-tiep` (forward, cần lý do) ở bước khám rồi hoàn tất bước phản hồi, nên không giả định một quyết định từ chối sẽ kết thúc hồ sơ. Đây là đặc điểm của BPMN mẫu, không phải lỗi Workspace. Tái hiện: gửi `tu-choi-tiep-nhan` ở bước tiếp nhận rồi xem hồ sơ vẫn chuyển sang bước khám. |
| 7 | Workspace | Cấu hình mẫu Y tế dùng `workflows[].id` có gạch ngang (`chuyen-tuyen`, `thanh-toan`), trái mẫu `definitionKey` của DX-OS; bộ lập kế hoạch cài cấu hình ngành từ chối nên cấu hình Y tế không cài được. | **Đã sửa**: đổi id quy trình của mẫu thành `chuyentuyen`/`thanhtoan` và process id BPMN tương ứng, giữ nguyên `recordType` và nhãn; cập nhật test đọc cấu hình ngành, projection, cài cấu hình ngành, same-client và giao diện. Bộ lập kế hoạch vẫn từ chối khóa có gạch ngang (test dựng bản sao Education). |

## Bằng chứng

- Thư mục `evidence/<mã-lần-chạy>/` chứa log đã lọc, `results.tsv`,
  `environment.txt` (commit Workspace/DX-OS, phiên bản Node/Docker/Compose),
  `run-<gói>.json/md`, `verify-<mốc>.json/md`, `session-<gói>.json`,
  `packs/<gói>-<phiên bản>/` (mức 4), `level3.md` và log Compose.
- Không có token, mật khẩu, khóa hay nội dung `.env` trong bằng chứng. Tệp bí
  mật của lần chạy nằm ngoài `evidence/`, trong `.junctura/acceptance/` đã bị
  Git bỏ qua.
- Kết quả trong [Kết quả chạy](#kết-quả-chạy) là nguồn duy nhất cho tuyên bố
  "đã chạy"; nếu khối đó còn câu "Chưa có lần chạy", nhiệm vụ mới chỉ hoàn
  thành phần script và kiểm tra offline.
