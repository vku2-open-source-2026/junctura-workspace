<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Nghiệm thu stack thật với gói Giáo dục và Y tế

Tài liệu này ghi bằng chứng chạy **thật, không mock** của Workspace trên DX-OS
cho Workspace #27. Script `scripts/acceptance.sh` dựng stack DX-OS tạm trong
worktree `jx-*`, cài và chọn từng gói mẫu, chạy đúng các route HTTP mà cổng sử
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

Các biến có thể đổi: `DXOS_DIR` (mặc định `/home/nguyen/jx-acc-dxos`),
`DXOS_PORT` (18080), `PORTAL_PORT` (5180), `JUNCTURA_ACCEPTANCE_TENANT`
(`production`), `COMPOSE_PROJECT_NAME` (phải bắt đầu bằng `jx-`),
`EVIDENCE_DIR`, `SECRET_DIR`, `DXOS_PUBLIC_URL`.

Script không tự đọc, sao chép hay in giá trị `.env`: tiến trình helper chạy
trong worktree DX-OS và để chính DX-OS nạp môi trường bằng `--env-file=.env`.
Nó chạy `scripts/dev-stack.sh` và các lệnh `npm run` của DX-OS bằng
`flock /tmp/jx-stack.lock` trong đúng worktree `jx-*`. Workspace là một Compose project
riêng (`jx-ws27-acc`), không bao giờ đụng stack `junctura`, `junctura-health*`
hay `/home/nguyen/junctura-dxos`. Hai service dùng `network_mode: host` để
backend gọi gateway qua loopback đúng điều kiện phát triển của DX-OS; Caddy chỉ
lắng nghe `127.0.0.1:$PORTAL_PORT` và API chỉ lắng nghe `127.0.0.1:5190`, nên
không mở thêm cổng ra ngoài loopback. Đây là cấu hình của compose riêng sinh
trong thư mục bí mật của lần chạy, không sửa `compose.yaml` của repo.

Credential chỉ nằm trong `SECRET_DIR` (quyền 0600/0700, đã bị `.gitignore`
che). Log bằng chứng không chứa token, mật khẩu hay nội dung tệp env.
`config.json` công khai (không chứa secret) được mount vào cổng để giao diện dùng
đúng client `same-client`; redirect URI của cổng được đăng ký cùng client.

Khi chuyển sang gói thứ hai, script giữ `deploymentUnits` của gói trước và thêm
đơn vị của gói mới. DX-OS từ chối bỏ một đơn vị còn assignment đang hoạt động
(`409 resource_conflict`); bản thân một deployment unit không cấp quyền cho
người dùng nào, quyền vẫn do assignment quyết định.

## Kịch bản và kết quả mong đợi

| Mức | Việc chạy | Kết quả mong đợi |
| --- | --- | --- |
| 1 | DX-OS `dev-stack.sh up`, `npm run healthcheck`, `npm run test:integration` | `/health` và `/ready` đạt; smoke tích hợp có sẵn đạt |
| 2 — Giáo dục | Cài + chọn gói `education` 0.2.0; mở hồ sơ chuyển trường liên đơn vị; phát lại cùng `Idempotency-Key`; bên nhận thấy hồ sơ; hoàn tất đủ ba bước; một hồ sơ khác có quyết định kèm lý do (từ chối ở bước tiếp nhận, kết thúc quy trình); ghi chú + tệp hồ sơ có quét mã độc; tài liệu đơn vị chia sẻ chỉ đọc; việc hôm nay; bảng tin; tìm kiếm hợp nhất; Điều hành khớp danh sách hồ sơ; xác minh chuỗi audit | Mọi kiểm tra Đạt, trừ mục đăng bảng tin được ghi Chưa chạy với lý do ở [Lỗi và giới hạn phát hiện](#lỗi-và-giới-hạn-phát-hiện) |
| 2 — Y tế | Cài + chọn gói `health` 0.1.0; cùng kịch bản trên quy trình chuyển tuyến; quyết định kèm lý do ở bước khám rồi hoàn tất các bước còn lại (BPMN mẫu tuyến tính, xem mục 6) | Mọi kiểm tra Đạt, cùng một mục bảng tin Chưa chạy |
| 3 | `docker compose down` rồi `up` lại **chỉ Workspace**, giữ nguyên DX-OS; đọc lại dữ liệu | Hồ sơ, ghi chú, tệp, tài liệu chia sẻ, tin, tìm kiếm, số Điều hành và audit còn nguyên |
| 4 | Sao gói Y tế sang thư mục tạm, nâng `version` 0.1.0 → 0.1.1, cài + chọn, dựng lại Workspace | `/api/pack` báo phiên bản mới; hồ sơ cũ vẫn đọc được ở cả hai bên |
| 5 | Toàn bộ suite Y tế (Capability Registry + các ứng dụng Tầng 3) | **Chưa chạy** — cần registry/app; không ghi kết quả giả |

Mỗi bước ghi `evidence/<mã>/run-<gói>.json`, `verify-<mốc>.json`, log rút gọn
và `results.tsv` (mức, vai trò, kết quả, ghi chú). Script không in token hay
mật khẩu; tên đăng nhập và mã hồ sơ là dữ liệu tổng hợp của stack tạm.

## Kết quả chạy

<!-- acceptance:results:start -->

Lần chạy: `20261130T150741Z` — 2026-11-30T15:07:50.457Z

### Môi trường

```text
run_id=20261130T150741Z
date_utc=2026-11-30T15:07:41Z
workspace_commit=d628d2601a250788a175c97241c9a459d876e460
dxos_commit=fc6228046a100b7bbc5c7fe6c4bcffd556cb7e00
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
| — | — | — | Chưa có kết quả. |

### Chi tiết kiểm tra

Chưa có bảng kiểm tra chi tiết.

### Tổng hợp

- Đạt: 0
- Không đạt: 0
- Chưa chạy: 0
- Bằng chứng thô (log đã lọc, không có token): `evidence/20261130T150741Z/`

<!-- acceptance:results:end -->

## Lỗi và giới hạn phát hiện

Các mục dưới đây là phát hiện thật khi rà mã/kịch bản; mục nào chưa sửa thì ghi
rõ cách tái hiện. Không có kết quả nào được suy đoán thay cho lần chạy.

| # | Phía | Mô tả | Cách tái hiện / trạng thái |
| --- | --- | --- | --- |
| 1 | Workspace | Quyền đăng bảng tin vẫn ghim cứng đơn vị `so-y-te` và nhóm `ban-tin` (`server/staff.mjs`, giữ nguyên chính sách #9). Gói Y tế mẫu dùng đơn vị `so-y-te-huyen-a`, gói Giáo dục không có đơn vị này, nên `POST /api/notices` trả 403 cho mọi tài khoản của hai gói. | Đã ghi nhận là **giới hạn chưa sửa** vì đổi chính sách bảng tin là việc riêng, không phải lỗi nhỏ. Kịch bản nghiệm thu vẫn kiểm đường đọc bảng tin, bộ lọc người nhận và tìm kiếm bằng một tin do chính người nhận ghi qua bearer ủy quyền (cùng đơn vị, nên DX-OS cho đọc); mục đăng/ghim qua API ghi Chưa chạy. Tái hiện: `POST /api/notices` bằng thành viên gói Giáo dục → 403 `forbidden`. |
| 2 | Workspace | `GET /api/operations/summary` dùng bearer đăng nhập trực tiếp với DX-OS, nên người xem phải có `audit.read` (đúng ghi chú các trang D trong `docs/PORTAL.md`). Tài khoản thành viên thường không có quyền này. | Kịch bản cấp `audit.read` cho tài khoản bên nhận dùng để đối soát Điều hành/audit; đây là yêu cầu triển khai, không phải lỗi dữ liệu. Tái hiện: gọi route bằng thành viên không có `audit.read` → 403 từ DX-OS. |
| 3 | DX-OS/Workspace | Các bảng chính sách `workflow_delegated_policies` và `workflow_definition_policies` không có route công khai; operator phải ghi bằng công cụ vận hành (DX-OS `docs/CORE_API.md`). | Helper nghiệm thu ghi đúng hàng chính sách qua helper `sql` của DX-OS trên stack tạm, không dùng route tự đặt và không sửa lõi. Đây là bước provisioning của môi trường nghiệm thu, không phải API Workspace mới. |
| 4 | Workspace | Mức 3 (suite Health đầy đủ) không dựng được trong phạm vi repo này. | Ghi Chưa chạy ở `evidence/<mã>/level3.md` và bảng mức; không bịa kết quả. |
| 5 | DX-OS/Workspace | DX-OS cách ly record `ws_notices` theo đơn vị ghi (migration 048): record do credential ứng dụng ghi có `resource_unit` NULL, còn bearer ủy quyền của người dùng mang đơn vị đã chọn nên không đọc được. Vì vậy bảng tin liên đơn vị thật vẫn bị chặn ở lõi (đúng khoảng trống #8 của `docs/API.md`). | Kịch bản ghi tin mồi bằng **bearer ủy quyền của chính người nhận trong cùng đơn vị**, nên chứng minh được đường đọc/lọc/tìm kiếm nhưng không tuyên bố bảng tin liên đơn vị đã chạy. Kịch bản cũng kiểm đơn vị gửi **không** thấy tin đó. Tái hiện: ghi `ws_notices` bằng credential ứng dụng rồi đọc bằng bearer đơn vị → không thấy record. |
| 6 | Gói mẫu Y tế | BPMN `chuyentuyen` mẫu là tuyến tính, không có cổng quyết định; quyết định kèm lý do vẫn được ghi vào lịch sử nhưng không đổi tuyến. | Kịch bản chọn quyết định `chuyen-tiep` (forward, cần lý do) ở bước khám rồi hoàn tất bước phản hồi, nên không giả định một quyết định từ chối sẽ kết thúc hồ sơ. Đây là đặc điểm của BPMN mẫu, không phải lỗi Workspace. Tái hiện: gửi `tu-choi-tiep-nhan` ở bước tiếp nhận rồi xem hồ sơ vẫn chuyển sang bước khám. |
| 7 | Workspace | Gói mẫu Y tế dùng `workflows[].id` có gạch ngang (`chuyen-tuyen`, `thanh-toan`), trái mẫu `definitionKey` của DX-OS; bộ lập kế hoạch cài gói từ chối nên gói Y tế không cài được. | **Đã sửa**: đổi id quy trình của mẫu thành `chuyentuyen`/`thanhtoan` và process id BPMN tương ứng, giữ nguyên `recordType` và nhãn; cập nhật test đọc gói, projection, cài gói, same-client và giao diện. Bộ lập kế hoạch vẫn từ chối khóa có gạch ngang (test dựng bản sao Education). |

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
