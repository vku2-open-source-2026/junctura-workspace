<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# API Workspace cho ứng dụng Tầng 3 (bản dự thảo)

API Workspace phục vụ ứng dụng **Tầng 3** xử lý hồ sơ liên đơn vị, việc, tệp biểu mẫu, tài liệu đơn vị, bảng tin và danh bạ. [Hợp đồng OpenAPI 3.1.1](contracts/workspace-api.openapi.json) mô tả các thao tác. Các route hồ sơ chạy ở chế độ same-client. Bảng tin, danh bạ, tài liệu đơn vị, hộp việc, tìm kiếm hợp nhất, trợ lý hỏi đáp tuỳ chọn, Cổng cá nhân chủ dữ liệu và hậu kiểm truy cập ngoại lệ đã có triển khai trong backend. [Kế hoạch](PLAN.md)

Hợp đồng nền được đối chiếu với bản chép pinned của Junctura DX-OS tại `.junctura/dxos-reference/` — **commit `3e0ce519530057f47112f1a6b4f544202deb8bd9`**, tệp `docs/contracts/foundation-api.openapi.json` và SDK `@junctura/server-client` `0.3.0-rc.1` (`sdk/node/`). Luồng hồ sơ ủy quyền còn dùng hợp đồng DX-OS #116 được đối chiếu trong [quyết định #43](decisions/043-independent-participant-discovery-and-replay.md). Trường `x-workspace-upstream` ghi rõ các lời gọi thượng nguồn.

## Cổng hiện có và API Tầng 3

Repo đang có hai lớp API `/api` cần phân biệt:

**Lớp 1 — route cổng hiện có** (backend nhập từ Junctura Health, xem [PORTAL.md](PORTAL.md)): phục vụ giao diện Cổng, tên tài nguyên tiếng Việt, định danh lấy từ danh tính đã xác minh của người gọi qua DX-OS (`GET /v1/identity` bằng bearer người dùng, trong `server/staff.mjs`). Đây là nội dung demo của Cổng, không phải hợp đồng cho app ngoài:

| Route cổng hiện có | Ý nghĩa |
| --- | --- |
| `GET /api/pack` | **Công khai, chỉ đọc**: phép chiếu trắng danh sách của gói đã cài (nhãn, loại hồ sơ, nhóm, loại đơn vị, biểu mẫu, hạn, sơ đồ nút–cạnh). Xem ranh giới công khai/không công khai trong [PORTAL.md](PORTAL.md). |
| `GET /api/me` | Danh tính đã xác minh của người gọi (DX-OS `GET /v1/identity` bằng bearer người dùng; đơn vị là tư cách thành viên đã xác minh, kèm nhóm đã xác minh, quyền đăng bảng tin và cờ tính năng tuỳ chọn `features.assistant`) |
| `GET`/`POST` `/api/bang-tin` | Bảng tin phối hợp; đăng chỉ với tư cách thành viên `so-y-te` kèm nhóm đã xác minh `/so-y-te/ban-tin` |
| `GET`/`POST` `/api/ho-so/{executionId}/ghi-chu` | Ghi chú trên hồ sơ |
| `GET`/`POST` `/api/ho-so/{executionId}/tep` | Tệp đính kèm trên hồ sơ |
| `GET /api/tep/{fileId}` | Tải tệp đính kèm |
| `GET /api/operations/summary` | Báo cáo điều hành: tổng số hồ sơ và số theo trạng thái, loại hồ sơ (nhãn gói ánh xạ từ `definitionKey`), đơn vị gửi, đơn vị nhận, ngày bắt đầu (UTC), đọc bằng `GET /v1/workflows/executions:aggregate` với bearer ủy quyền đổi qua `POST /v1/token-exchange` ở phạm vi `delegated-participant`; mỗi con số kèm `source` và đường dẫn truy vấn tái lập được |
| `GET /api/audit/events` | Đối soát audit có phân trang: lọc `unit`, `action`, `actor`, `subjectId`, `from`, `to`, `limit`, `cursor`; gọi `GET /v1/audit-events` bằng bearer người dùng, 403 nếu thiếu `audit.read` |
| `POST /api/audit/verify` | Xác minh chuỗi băm tenant: gọi `POST /v1/audit-events/verify` bằng bearer người dùng, trả `verified`, `entries`, `headHash`, `firstBreak` |
| `GET /api/audit/export` | Tải NDJSON đã được cấp quyền từ `/v1/audit-events:export`, dòng đầu là đầu chuỗi băm; cùng bộ lọc với danh sách, không nhận `limit`/`cursor` |

Bốn route điều hành/đối soát trên là route nội bộ của Cổng (không thuộc hợp đồng Tầng 3), không đọc dữ liệu bằng định danh app và không nhận tham số tenant/app từ trình duyệt. Ba route đối soát gọi DX-OS bằng **bearer của người gọi**; route Điều hành đổi token người gọi qua `POST /v1/token-exchange` rồi đọc aggregate bằng bearer ủy quyền ngắn hạn — exchange bị từ chối là 403 và không có fallback sang bearer backend. Trên route đối soát, `unit` là bộ lọc audit của DX-OS; người thuộc nhiều đơn vị chọn đơn vị cổng bằng `portalUnit`, và backend bỏ tham số này trước khi gọi DX-OS.

**Lớp 2 — API Tầng 3 dự thảo** (tài liệu này): tên tài nguyên tiếng Anh ổn định, định danh người dùng thật và quyền chuyển tiếp qua DX-OS, hợp đồng có kiểm tra tự động. App Tầng 3 chỉ gọi lớp 2; lớp 1 không là một phần của cam kết này và sẽ được gỡ bỏ dần khi các module tương ứng chạy trên API mới.

## Định danh và chuyển tiếp quyền

Mọi thao tác đều mang **token người dùng** (`Authorization: Bearer`, token truy cập của Junctura). Backend Workspace xác minh người gọi và dùng loại bearer mà mỗi họ route DX-OS yêu cầu.

1. **Xác minh token người dùng**: RS256 qua JWKS, kiểm `iss`/`exp`/`azp` như backend hiện có. Giá trị `azp` hợp lệ cho Tầng 3 **không tái dùng** giá trị hiện tại của Cổng (`health-portal-web`): chỉ danh mục cho phép khi onboarding quyết định các client browser/app đủ điều kiện gọi API Workspace.
2. **Hồ sơ same-client, bảng tin và danh bạ** gọi `POST /v1/token-exchange` qua SDK `@junctura/server-client`. Lệnh đổi dùng định danh app và token đăng nhập, trả về bearer ủy quyền dùng cho các lời gọi được cấp quyền.
3. **Hộp việc, nhận việc, hoàn tất và SSE** dùng thẳng bearer đăng nhập. Hợp đồng DX-OS dành các thao tác task cho bearer này và kiểm đơn vị, nhóm ứng viên cùng quyền ghi ở lõi. Runtime dùng vận chuyển chung tại `server/core-user.mjs` vì SDK npm đang ghim chỉ gắn bearer ứng dụng. Trường `caseId` của hộp việc lấy từ execution qua quyền tham gia ở chế độ same-client. Lệnh lưu tệp biểu mẫu qua `/v2/objects` cũng dùng bearer đăng nhập và phụ thuộc quyền tài nguyên của app đối với người dùng đó.
4. **Cổng cá nhân (`/api/me/*`)** dùng thẳng bearer đăng nhập cho họ `/v1/me/*` của DX-OS, không đổi token và không dùng credential backend. Lõi lấy chủ thể, tenant và issuer từ token đã xác minh; Workspace không nhận subject/tenant/app từ trình duyệt. Xem [Cổng cá nhân chủ dữ liệu](#cổng-cá-nhân-chủ-dữ-liệu).

Nguyên tắc sao chép từ hợp đồng DX-OS: "Tenant/app IDs in caller headers or JSON never supply authority" — mã tenant/app trong header hay thân yêu cầu không bao giờ tạo quyền. App identity chỉ dùng để bootstrap kết nối và để sở hữu các bản ghi `ws_*`; nó không bao giờ xuất hiện trong yêu cầu của app Tầng 3.

## Nguồn dữ liệu và thứ tự ưu tiên

Workspace là tầng ứng dụng: nó không có kho riêng ngoài DX-OS. Trọng số của từng nguồn được chốt như sau:

| Dữ liệu | Nguồn chuẩn (ưu tiên khi lệch nhau) | Nguồn bổ trợ |
| --- | --- | --- |
| Trạng thái hồ sơ | Execution workflow (`GET /v1/workflows/executions/{executionId}`) | Quyết định #43: execution là bản ghi hồ sơ; không có bản chiếu `ws_cases` cho same-client/Tầng 3 |
| Danh sách hồ sơ | Danh sách execution theo quyền tham gia (`GET /v1/workflows/executions` với bearer ủy quyền — [quyết định #43](decisions/043-independent-participant-discovery-and-replay.md), D2/D4) | Lọc đúng UUID `caseId` đi qua cùng route có kiểm phạm vi; trang lọc rỗng vẫn có thể mang `nextCursor` |
| Hạn xử lý | `dueAt` trong biên nhận mở hồ sơ của lõi (từ `dueInDays` của gói); gửi lại cùng key trả lại đúng hạn đã lưu | `startedAt`/`updatedAt` bền vững của lõi là nguồn thời gian; Workspace không tự đặt lại hạn |
| Việc đang chờ | `GET /v1/workflows/tasks` với đơn vị đã xác minh và bearer đăng nhập | `caseId` lấy từ execution đã xác minh quyền tham gia khi có, nếu thiếu trả `null` và việc vẫn xử lý được |
| Bước đã hoàn tất, quyết định, lý do | Lịch sử workflow (`GET /v1/workflows/executions/{executionId}/history`) | Dòng thời gian ghép từ lịch sử + tệp + ghi chú |
| Ghi chú, tệp đính kèm | Bản ghi thuộc app Workspace: `ws_case_notes`, `ws_case_files` (Workspace #17); quyền tham gia hồ sơ kiểm bằng bearer ủy quyền, dữ liệu app đọc/ghi bằng credential backend để cả hai đơn vị tham gia thấy cùng dòng thời gian | Byte tệp ở `/v2/objects` gắn `recordRef`; tên gốc chỉ nằm trong bản ghi metadata |
| Tài liệu đơn vị | `ws_unit_documents` (Workspace #20): đơn vị sở hữu xác minh bằng bearer ủy quyền, bản ghi app-owned đọc/ghi bằng credential backend để một tài liệu có thể chia sẻ chỉ đọc sang đúng một đơn vị đã cài | Byte ở `/v2/objects` gắn `recordRef`; nhãn và liên kết hồ sơ nằm trong metadata; chỉ bản ghi `available` mới hiện |
| Bảng tin | `ws_notices` | Lọc theo chỉ mục `audienceKey` và `pinned`. Dùng `created_at` của DX-OS để sắp tin trong từng trạng thái ghim |
| Danh bạ | Directory DX-OS (`/v1/directory/*`) | Giữ phạm vi quyền của bearer người dùng. Xem [Khoảng trống DX-OS](#khoảng-trống-dx-os) |
| Tìm kiếm | `GET /v1/search` của DX-OS cho trường tìm kiếm của `ws_notices`, `ws_unit_documents` và văn bản tệp sạch | Metadata hồ sơ lấy từ danh sách execution theo quyền tham gia; mỗi kết quả được kiểm lại quyền người nhận/đơn vị/chia sẻ trước khi trả |
| Đồng thuận, nhật ký truy cập | `/v1/me/*` của DX-OS bằng bearer của chính người đang đăng nhập: đồng thuận thuộc chủ thể đã xác minh, nhật ký hợp nhất lần gọi năng lực và sự kiện ứng dụng người đó được xem | Không có bản sao hay cache ở Workspace. Báo cáo lượt lạ và phản hồi truy cập khẩn cấp là bản ghi riêng của lõi, không sửa chuỗi audit hay hậu kiểm của đơn vị |

DX-OS giữ các bản ghi ghi chú, tệp và bảng tin theo phạm vi được cấp. Phần hoàn tất việc chỉ chấp nhận tạo `ws_case_notes` và `ws_case_files` gắn với chính việc. Route bảng tin giữ quyền đăng và ghim riêng. Báo cáo Điều hành đếm thẳng từ aggregate workflow execution (`GET /v1/workflows/executions:aggregate`) bằng bearer ủy quyền đổi qua `POST /v1/token-exchange`, với `source.scope` là `delegated-participant`.

Về hạn xử lý theo bước: `taskDueAt` trong hợp đồng pinned của DX-OS là **thời điểm tuyệt đối**, áp lại cho từng lần kích hoạt của bước; nó không thiết lập hạn **tương đối theo từng kích hoạt** (ví dụ `deadlineDays` của gói đếm từ khi mở hồ sơ) nếu chưa có ánh xạ runtime đã kiểm. Khi mở hồ sơ, DX-OS lưu hạn của execution từ `dueInDays` của bước đầu. Hạn riêng theo từng lần kích hoạt bước còn nằm ngoài hợp đồng.

## Phân trang

Mọi danh sách trả về `{ items, nextCursor }`:

- `limit` từ 1–100, mặc định 50 (của việc: vẫn 1–100, mặc định 50).
- `cursor` là chuỗi mờ dài tối đa 1024 lấy từ `nextCursor` của trang trước; dùng lại nó với **cùng bộ lọc** — đổi bộ lọc kèm cursor cũ là lỗi 400.
- `nextCursor: null` là trang cuối. Danh bạ có thể trả một trang rỗng kèm cursor khi đã quét hết số trang DX-OS cho một yêu cầu mà chưa thấy mục khớp.
- Bộ lọc của danh sách chỉ thu hẹp tập đã được phép đọc; không có bộ lọc nào mở rộng quyền (ngữ nghĩa của `GET /v1/workflows/tasks` và `GET /v2/data/{collection}`).

## Lỗi

Mọi lỗi đều là JSON `{ "error": "<code>", "requestId": "<uuid>?" }`, không bao giờ HTML:

| HTTP | `error` | Khi nào |
| --- | --- | --- |
| 400 | `invalid_input` | Sai cú pháp, thiếu trường, giá trị ngoài miền, `cursor` hỏng hoặc dùng lệch bộ lọc |
| 401 | `unauthorized` | Thiếu, sai hoặc hết hạn token người dùng |
| 403 | `forbidden` | Người dùng không thuộc đơn vị/nhóm được phép; mã từ chối của lõi (`task_group_required`, …) được giữ nguyên khi qua thẳng từ DX-OS |
| 403 | `task_group_required` | Người hoàn tất không thuộc nhóm ứng viên nào của bước |
| 404 | `not_found` | Không tồn tại hoặc bị ẩn khỏi người dùng |
| 404 | `feature_disabled` | Tính năng tuỳ chọn đang tắt trên triển khai (trợ lý hỏi đáp khi chưa đặt `JUNCTURA_ASSISTANT_ENABLED=true`) |
| 409 | `task_claimed` | Bước đang bị người khác giữ claim; kèm `claimedBy`, `claimedUntil` |
| 409 | `task_already_completed` | Bước đã hoàn tất với một lần gửi khác |
| 409 | `task_conflict` | Bước đang chuyển hoặc đã đổi trạng thái |
| 409 | `staging_conflict` | Có lần tải tệp đồng thời đang xử lý |
| 409 | `conflict` | Tài liệu đã rời trạng thái `available` hoặc đổi trong lúc sửa; lượt truy cập đã được đánh dấu với lý do khác; phản hồi truy cập khẩn cấp đã gửi với nội dung khác |
| 413 | `too_large` | Tệp vượt 5 MiB hoặc JSON vượt 64 KiB |
| 415 | `unsupported_type` | Loại nội dung không được nhận |
| 422 | `idempotency_key_reused` | `Idempotency-Key` còn hạn đã bị gán cho yêu cầu khác |
| 422 | `invalid_input` | DX-OS từ chối nội dung bản ghi trong lệnh hoàn tất |
| 422 | `malware_detected` | Tệp không qua quét mã độc; không bao giờ được công bố |
| 429 | `rate_limited` | DX-OS giới hạn tần suất cho họ `/v1/me/*`; thử lại sau |
| 503 | `junctura_unavailable` | DX-OS không trả lời được hoặc hết giờ; với lệnh ghi, kết quả có thể **không xác định** khi lõi đã nhận lệnh trước khi mất kết nối — xem ngay dưới bảng |
| 503 | `assistant_unavailable` | Endpoint mô hình của trợ lý hỏi đáp lỗi, hết giờ hoặc trả nội dung không dùng được; không có câu trả lời một nửa |

Mã `task_*` và ngữ nghĩa 403 của lõi đi thẳng từ DX-OS; Workspace không dịch lại thành mã riêng để app Tầng 3 xử lý nhất quán. Mã từ chối truy cập ứng dụng của lõi (`not_assigned_to_app`, `unit_mismatch`, …) luôn lộ ra ngoài dưới dạng `forbidden` kèm `requestId` để tra audit. `422 idempotency_key_reused` của lõi được giữ nguyên mã.

Mọi thao tác phụ thuộc lệnh gọi DX-OS dùng chung phản hồi 503 `junctura_unavailable`. Nếu lõi có thể đã nhận lệnh ghi trước khi hết giờ, kết quả là **không xác định**. Với lệnh có `Idempotency-Key`, app Tầng 3 gửi lại cùng key và thân yêu cầu để nhận kết quả đầu tiên hoặc thực thi một lần nếu lõi chưa nhận lệnh cũ.

## Idempotency

Các lệnh tạo hoặc hoàn tất hồ sơ nhận `Idempotency-Key` (UUID chữ thường). Key bắt buộc với `POST /api/cases`, `POST /api/tasks/{taskId}/complete` và `POST /api/tasks/{taskId}/files`, tùy chọn với `POST /api/cases/{caseId}/files`, `POST /api/cases/{caseId}/notes`, `POST /api/documents` và `POST /api/notices`. Với lệnh đăng tin, Workspace tạo một key DX-OS mới cho mỗi yêu cầu thiếu key. Ứng dụng phải gửi key của mình để phát lại sau lỗi kết nối.

- **Gửi lại đúng**: cùng key, cùng thân yêu cầu — trả lại đúng phản hồi đầu tiên trong cửa sổ phát lại, kể cả khi bước đã hoàn tất từ lần đầu. Không nhân đôi hồ sơ, không hoàn tất bước hai lần, không tạo bản ghi thứ hai.
- **Gửi lại lệch**: cùng key nhưng khác thân yêu cầu — `422 idempotency_key_reused`; dữ liệu cũ giữ nguyên.
- Ngữ nghĩa bắt nguồn từ DX-OS: start workflow phát lại 201 với key gốc; hoàn tất việc phát lại kết quả đầu tiên với key gốc trong thân lệnh. Workspace giữ nguyên hành vi này và truyền key qua từng lời gọi thượng nguồn.

Lệnh ghim nhận trạng thái đích `pinned`. Khi cờ đã đúng, Workspace trả lại tin hiện tại. Khi cần ghi, Workspace dùng ETag mới nhất. Sau lỗi 503, tải lại bảng tin để xác định trạng thái trước khi gửi tiếp. Route ghim dành cho tin người đăng có quyền đọc và trả 400 nếu gửi `Idempotency-Key`.

## `records` và hoàn tất bước qua outbox

`POST /api/tasks/{taskId}/complete` là lệnh duy nhất ghi dữ liệu nghiệp vụ cùng lúc với chuyển bước:

```json
{
  "taskRef": "<taskRef từ GET /api/tasks>",
  "decision": "tiep-nhan",
  "reason": "Không cần khi outcome là approve",
  "form": { "ma-chuyen-tuyen": "CT-2026-0001" },
  "records": [
    { "collection": "ws_case_notes", "data": { "caseId": "9f1d2c3a-…", "text": "Đã tiếp nhận bệnh nhân" } }
  ]
}
```

- `decision` là một `steps[].decisions[].id` của bước trong gói ngành; khi quyết định đặt `requiresReason: true` thì `reason` bắt buộc — luật này thuộc gói nên được Workspace kiểm lúc chạy theo gói đã cài, không ghi cứng trong schema.
- `taskRef` là tham chiếu có chữ ký mà hộp việc cấp theo chủ thể và `taskId`. Workspace kiểm đơn vị đã chọn và lấy `executionId` từ tham chiếu. DX-OS tái kiểm quyền hiện hành khi nhận và hoàn tất việc, kể cả phát lại sau khi việc rời hộp.
- `form` dùng các trường trong `steps[].form` của bước. Workspace gửi biểu mẫu dưới `output.form` vì tên trường gói có thể chứa dấu gạch. Trường tệp nhận `fileRef` từ route tải tệp của việc. Lõi quét byte trước khi Workspace cấp biên nhận gắn với người dùng và việc.
- `records` là 1–10 mục `{ collection, data }` thuộc `ws_case_notes` hoặc `ws_case_files`. Mỗi mục cần `caseId` hoặc `executionId` của chính việc. Workspace kiểm mọi định danh hồ sơ và đơn vị đi kèm, từ chối trường chủ sở hữu, tác giả và thời điểm do caller cung cấp, rồi chuyển nguyên các mục hợp lệ. DX-OS kiểm quyền và schema, lưu các bản ghi và lệnh hoàn tất trong cùng giao dịch với outbox bền vững.
- Khi nhận 202, đọc lại hồ sơ và lịch sử để thấy bước chuyển xong; các bước song song vẫn chờ. Trong lúc một lần hoàn tất đang chờ, việc hủy hồ sơ bị xung đột.

Biên nhận 202 xác nhận DX-OS đã ghi yêu cầu và outbox. Lịch sử xác nhận bước đã chuyển sau khi Flowable xử lý.

## Tham chiếu thao tác

| Thao tác | Lời gọi DX-OS thượng nguồn (`x-workspace-upstream`) |
| --- | --- |
| `POST /api/cases` — mở hồ sơ | `exchangeUserToken` → `POST /v1/workflows/executions` ủy quyền (kèm `definitionId` đã lưu bền của gói, `taskUnits` sinh theo `unitTypes` từng bước, `dueInDays` bước đầu của gói) → tra cứu đúng `caseId` qua danh sách có kiểm phạm vi để lấy thời gian bền vững |
| `GET /api/cases` — liệt kê hồ sơ | `exchangeUserToken` → `GET /v1/workflows/executions` theo quyền tham gia, mới nhất trước; nội dung biểu mẫu đã gửi không bao giờ nằm trong danh sách |
| `GET /api/cases/{caseId}` — xem hồ sơ | `exchangeUserToken` → tra cứu đúng `caseId` trên `GET /v1/workflows/executions` → `GET /v1/workflows/executions/{id}` (bản ghi thực thi ủy quyền; trang rỗng là 404) |
| `GET /api/tasks` — việc hôm nay | `listWorkflowTasks` với bearer đăng nhập, đơn vị đã xác minh, cursor và `overdue`. Same-client đọc execution với bearer ủy quyền để lấy `caseId` |
| `POST /api/tasks/{taskId}/claim` — nhận việc | Kiểm `taskRef`, gọi `claimWorkflowTask` với bearer đăng nhập |
| `POST /api/tasks/{taskId}/complete` — hoàn tất bước | `completeWorkflowTask` với bearer đăng nhập, quyết định và lý do trong `output`, biểu mẫu trong `output.form`, tùy chọn `records` và outbox bền vững |
| `POST /api/tasks/{taskId}/files` — tệp biểu mẫu | Kiểm `X-Task-Ref` và claim, gọi `PUT /v2/objects/{id}` với bearer đăng nhập và `Idempotency-Key`, trả `fileRef` |
| `GET /api/tasks/events` — sự kiện | `GET /v1/events` với bearer đăng nhập, chuyển tiếp sự kiện việc đã được DX-OS cấp quyền |
| `GET /api/cases/{caseId}/notes` — đọc ghi chú | `exchangeUserToken` → tra cứu đúng `caseId` theo quyền tham gia → `GET /v2/data/ws_case_notes` lọc `caseId` bằng credential backend (bản ghi app-owned, không chia theo đơn vị), mới nhất trước |
| `POST /api/cases/{caseId}/notes` — ghi chú | `exchangeUserToken` → tra cứu đúng `caseId` → `POST /v2/data/ws_case_notes` bằng credential backend; tác giả và đơn vị lấy từ danh tính đã xác minh |
| `GET /api/cases/{caseId}/files` — đọc tệp | `exchangeUserToken` → tra cứu đúng `caseId` → `GET /v2/data/ws_case_files` lọc `caseId` và `state=available` bằng credential backend; tệp đang chờ hoặc bị từ chối không xuất hiện |
| `POST /api/cases/{caseId}/files` — đính kèm tệp | `exchangeUserToken` → tra cứu đúng `caseId` → `POST /v2/data/ws_case_files` trạng thái `pending` bằng credential backend → `PUT /v2/objects/{objectId}` multipart với `recordRef` trỏ bản ghi metadata (quét mã độc) → `PATCH` bản ghi sang `available` dưới `If-Match`. Gửi lại cùng key và byte trả lại cùng bản ghi/object; tệp bị từ chối không bao giờ được liệt kê |
| `GET /api/documents` — đọc kho tài liệu đơn vị | `exchangeUserToken` → `GET /v1/identity` xác minh chủ thể và đơn vị → `GET /v2/data/ws_unit_documents` bằng credential backend, lọc `unit` hoặc `sharedUnit` của đơn vị gọi và `state=available`; lọc nhãn được áp trên các trang đã cấp, cursor gắn với bộ lọc |
| `POST /api/documents` — tải tài liệu | `exchangeUserToken` → kiểm danh tính đơn vị → (nếu có `caseId`) tra cứu đúng hồ sơ theo quyền tham gia → `POST /v2/data/ws_unit_documents` trạng thái `pending` → `PUT /v2/objects/{objectId}` multipart với `recordRef` trỏ bản ghi metadata → `PATCH` sang `available` dưới `If-Match`; tệp bị từ chối giữ `rejected` và không bao giờ hiện |
| `GET /api/documents/{documentId}` — xem tài liệu | `exchangeUserToken` → kiểm danh tính đơn vị → `GET /v2/data/ws_unit_documents/{id}` bằng credential backend; chỉ đơn vị sở hữu hoặc đơn vị được chia sẻ thấy, kèm trạng thái quét |
| `PATCH /api/documents/{documentId}` — sửa nhãn hoặc chia sẻ | `exchangeUserToken` → kiểm danh tính đơn vị → đọc bản ghi và ETag → chỉ đơn vị sở hữu được thay nhãn hoặc đặt/bỏ `sharedUnit` (một đơn vị đã cài, không phải chính chủ) → `PATCH` dưới `If-Match` |
| `GET /api/notices` — đọc bảng tin | `exchangeUserToken` → `GET /v1/identity` đối chiếu người dùng, đơn vị và nhóm → đăng ký schema `ws_notices` desired-state → `listFilteredRecords` theo `audienceKey` và `pinned` |
| `GET /api/notices/{noticeId}` — xem một tin | `exchangeUserToken` → `GET /v1/identity` → `GET /v2/data/ws_notices/{id}`; tin ngoài phạm vi người nhận trả 404 |
| `GET /api/search` — tìm hợp nhất | `exchangeUserToken` → `GET /v1/identity` → đăng ký schema tìm kiếm desired-state → `GET /v1/search` bằng credential backend cho bản ghi/tệp app-owned → đọc lại tin bằng bearer ủy quyền để Core kiểm đơn vị và kiểm `audienceKey`, kiểm trạng thái/đơn vị/chia sẻ của tài liệu và quyền tham gia hồ sơ → `GET /v1/workflows/executions` theo quyền tham gia cho metadata hồ sơ |
| `POST /api/assistant/ask` — trợ lý hỏi đáp tuỳ chọn | `GET /api/search` chỉ với `type=notice` và `type=document` (mỗi kết quả đã qua kiểm quyền của tìm kiếm hợp nhất) → `POST <JUNCTURA_ASSISTANT_URL>` bằng endpoint OpenAI-compatible và `JUNCTURA_ASSISTANT_MODEL` do người vận hành cấu hình; câu trả lời luôn được ghép với đúng danh sách nguồn đã tìm thấy, không có nguồn thì trả `chưa đủ dữ liệu` và không gọi mô hình |
| `POST /api/notices` — đăng bảng tin | `exchangeUserToken` → kiểm danh tính ủy quyền và schema → `createVersionedRecord` vào `ws_notices`. Tác giả đến từ danh tính đã xác minh, thời điểm đến từ DX-OS |
| `POST /api/notices/{noticeId}/pin` — ghim/bỏ ghim | `exchangeUserToken` → kiểm danh tính ủy quyền và schema → `getVersionedRecord` kiểm người nhận và lấy ETag → `replaceVersionedRecord` dưới `If-Match` |
| `GET /api/directory` — đọc danh bạ | `exchangeUserToken` → `listDirectoryUnitType` / `listDirectoryUnit` / `listDirectoryGroup` / `listDirectoryMember`. Workspace lọc `q` trên các trang được DX-OS cấp, không phân biệt hoa thường và dấu tiếng Việt |
| `GET /api/me/consents` — xem đồng thuận | `GET /v1/me/consents` bằng bearer người dùng; lõi lấy chủ thể, tenant và issuer từ token |
| `POST /api/me/consents` — cấp đồng thuận | `POST /v1/me/consents` bằng bearer người dùng kèm `Idempotency-Key`; Workspace chỉ chuyển các trường đã kiểm, không chuyển chủ thể/tenant |
| `POST /api/me/consents/{consentId}/revoke` — thu hồi đồng thuận | `POST /v1/me/consents/{consentId}/revoke` bằng bearer người dùng; quyền sở hữu do lõi quyết định |
| `GET /api/me/data-access` — xem nhật ký truy cập | `GET /v1/me/data-access` bằng bearer người dùng, chuyển `limit`/`cursor` của lõi |
| `POST /api/me/data-access/{accessId}/flag` — đánh dấu lượt lạ | `POST /v1/me/data-access/{accessId}/flag` bằng bearer người dùng; lõi kiểm lại lượt có hiển thị cho chủ thể hay không |
| `POST /api/me/emergency-accesses/{executionId}/feedback` — phản hồi truy cập khẩn cấp | `POST /v1/me/emergency-accesses/{executionId}/feedback` bằng bearer người dùng; biên nhận gắn đúng execution |
| `GET /api/exceptional-accesses` — hàng đợi hậu kiểm ngoại lệ | `GET /v1/exceptional-accesses` bằng bearer người dùng; lõi kiểm `audit.read` và nhóm hậu kiểm đã cấu hình, trả lý do truy cập và kết luận đã lưu |
| `POST /api/exceptional-accesses/{executionId}/review` — lưu kết luận hậu kiểm | `POST /v1/exceptional-accesses/{executionId}/review` bằng bearer người dùng, thân `{decision, reason}`; lõi niêm phong `execution.exceptional_reviewed` với chủ thể người xử lý |

Ví dụ đầy đủ yêu cầu/phản hồi cho từng ngữ cảnh nằm trong các fixture tại `examples/api/` (bảng ở phần sau).

## Làm mới Việc hôm nay

Trang Hôm nay hiển thị hộp việc cạnh hồ sơ đang chạy và tin mới. Hộp việc cuốn các trang theo `nextCursor`, tách việc người gọi đã nhận và việc của nhóm, đánh dấu quá hạn theo `dueAt` và `overdue`, dùng `definitionKey` cùng `stepKey` để lấy biểu mẫu từ gói.

SSE chuyển các sự kiện `workflow.task.created`, `workflow.task.due_soon` và `workflow.task.overdue` cùng heartbeat. Khi nhận sự kiện, trình duyệt tải lại hộp việc ngay. Sau khi kết nối đứt, trình duyệt thử lại và tải lại hộp việc khi kết nối mở vì DX-OS chỉ cung cấp luồng trực tiếp. Mục tiêu hiển thị việc mới là tối đa 2 giây trên kết nối hoạt động.

## Khoảng trống DX-OS

Đối chiếu với hợp đồng pinned `3e0ce51` và [điều kiện phát hành Tầng 1](https://github.com/vku2-open-source-2026/junctura-dxos/issues/50): những phần DX-OS đã hỗ trợ và những phần còn thiếu hoặc chưa đạt nghiệm thu như sau. Hợp đồng này được viết để không phụ thuộc phần còn thiếu; runtime của các phần đền bù được theo dõi ở các issue tính năng.

| # | Khoảng trống | Bằng chứng từ hợp đồng pinned | Cách hợp đồng Workspace xử lý |
| --- | --- | --- | --- |
| 1 | **Không có lệnh liệt kê execution** — `/v1/workflows/executions` chỉ có `POST`; không có `GET /v1/workflows/executions` để liệt kê hồ sơ theo đơn vị/trạng thái | `paths` chỉ khai báo `post` cho `/v1/workflows/executions`; `GET` chỉ có ở `/v1/workflows/executions/{executionId}` | **Đã đền bù bởi DX-OS #116** với các lệnh execution ủy quyền (xem [quyết định #43](decisions/043-independent-participant-discovery-and-replay.md)): `GET /v1/workflows/executions` theo quyền tham gia là nguồn danh sách của same-client/Tầng 3 (D2/D4), kèm `GET …/{id}` và lịch sử; bản chiếu `ws_cases` bị thôi dùng cho luồng này |
| 2 | **Directory thiếu bộ lọc tên và tên hiển thị thành viên** | Chỉ nhận `limit`/`cursor`. Mục thành viên cung cấp `subject`, `unit` và `groups` | Workspace lọc theo tên đơn vị hoặc mã tài khoản trên các trang đã được cấp. Tìm người theo tên hiển thị cần DX-OS cung cấp trường đó |
| 3 | **Quét hộp việc có trần** — mỗi lệnh `GET /v1/workflows/tasks` chỉ quét tối đa 20 trang × 100 task đang hoạt động trước khi lọc đơn vị/nhóm/quá hạn | Mô tả `listWorkflowTasks` | Hợp đồng giữ phân trang cursor bình thường nhưng ghi nhận: hộp việc quá lớn có thể hết cursor sớm; việc hiển thị "quá hạn" phụ thuộc lọc sau quét |
| 4 | **Metadata tệp không có tên gốc** — `ObjectMetadata` của `/v2/objects` chỉ gồm `id`, `size`, `recordRef`, `tags` | Schema `ObjectMetadata` | Tên gốc và loại tệp nằm trong bản ghi `ws_case_files`. Workspace tạo bản ghi `pending` trước để lấy `recordRef`, tải object, rồi chuyển bản ghi sang `available`; sự cố giữa chừng để lại bản ghi `pending` không bao giờ được liệt kê, và lần thử lại cùng key hoàn tất đúng bản ghi/object đó |
| 5 | **Lọc theo trường đòi schema chỉ mục** — `where` của `GET /v2/data/{collection}` chỉ nhận trường đã khai báo chỉ mục qua `PUT /v2/data-schemas/{collection}` | Mô tả tham số `where` và `sort` | `pack:install` (issue #12) đăng ký schema các bộ sưu tập `ws_*` kèm chỉ mục (`executionId`, `caseId`, `createdAt`, …) trước khi API mới tiếp nhận lưu lượng; cho đến khi đó, hợp đồng yêu cầu bộ lọc danh sách chỉ dùng trường đã chỉ mục |
| 6 | **Bearer ủy quyền ngắn hạn** — token đổi qua `/v1/token-exchange` có `expires_in` 1–60 giây | Schema phản hồi `exchangeUserToken` | Mỗi yêu cầu của app Tầng 3 đổi mới một bearer, không cache trên giây; chi phí một lần gọi thêm mỗi lượt là chấp nhận được cho đúng đắn |
| 7 | **Danh bạ chặn bearer ủy quyền** | DX-OS main chặn họ route `/v1/directory/*` cho người dùng của ứng dụng đã chọn đơn vị. Lệnh quản trị Directory còn yêu cầu `directory.write` | Workspace trả 403 theo Core. Danh bạ cho người dùng Workspace cần một đường đọc được DX-OS cấp quyền theo phạm vi |
| 8 | **Core cách ly bảng tin theo đơn vị ghi** | DX-OS main áp dụng `record_unit_isolation` theo đơn vị lưu bản ghi, độc lập với `audienceKey` | Bộ lọc Workspace thu hẹp bản ghi Core cho phép đọc. Phát tin liên đơn vị và áp quyền nhóm khi gọi Core trực tiếp cần chính sách ở DX-OS |
| 9 | **Core cách ly record/object v2 theo đơn vị của bearer** | Migration 048 của DX-OS gắn `resource_unit` cho record/object; bearer người dùng của đơn vị A không đọc được dữ liệu do đơn vị B ghi | Kho tài liệu đơn vị xác minh đơn vị bằng bearer ủy quyền rồi đọc/ghi bản ghi app-owned và object bằng credential backend; mọi danh sách, chi tiết và tải tệp lọc theo `unit` hoặc `sharedUnit` đã xác minh, và chia sẻ chỉ đọc tối đa một đơn vị đã cài |
| 10 | **Search không đánh chỉ mục workflow execution** — `/v1/search` chỉ trả tham chiếu `record` và `object` của các bộ sưu tập có trường `searchable` và tệp văn bản sạch; execution không phải bản ghi `ws_*` | Mô tả `searchReadableResources` và `renderRecord` của module search | Metadata hồ sơ được tìm trên danh sách execution theo quyền tham gia (chuỗi người/việc, mã hồ sơ, loại hồ sơ, quy trình, đơn vị gửi/nhận; không phân biệt hoa thường và dấu tiếng Việt). Bảng tin và tài liệu dùng `/v1/search` đúng như hợp đồng; nếu DX-OS đánh chỉ mục execution trong tương lai, nguồn hồ sơ có thể chuyển sang search mà không đổi hợp đồng Workspace |

Trong Workspace hiện tại, bảng tin mới dùng chế độ đăng nhập `same-client` để Core đổi được token. Các tin cũ trong `bang-tin` vẫn thuộc route cổng cũ. Việc chuyển dữ liệu sang `ws_notices` phụ thuộc vào chính sách quyền đọc của DX-OS và cần được kiểm trên stack thật.

## Tìm kiếm hợp nhất

`GET /api/search?q=…&type=all|case|notice|document&limit=…&cursor=…` trả một trang `{items,nextCursor}`. `q` là bắt buộc (1–256 ký tự, giữ nguyên tiếng Việt); `type` mặc định `all`; `limit` 1–100 mặc định 50. Mỗi mục có `type`, `id`, `title`, `subtitle?` và `target` trỏ đúng bản ghi nguồn: `{kind:"case",caseId,executionId}`, `{kind:"notice",noticeId}` hoặc `{kind:"document",documentId}`. Giao diện dùng `target` để mở `/ho-so/{caseId}`, `/lam-viec/bang-tin/{noticeId}` hoặc `/lam-viec/tai-lieu/{documentId}`.

- **Bảng tin và tài liệu** lấy từ `GET /v1/search`: `ws_notices` khai báo `title`, `body` là trường tìm kiếm; `ws_unit_documents` khai báo `name` và `objectId` (chỉ mục) để ánh xạ cả tham chiếu tệp sạch về bản ghi metadata. Search index đọc bằng credential backend vì ứng dụng Workspace sở hữu các bộ sưu tập `ws_*`; sau khi xác minh danh tính ủy quyền của người gọi (tenant, `sub`, đúng một đơn vị, nhóm), Workspace đọc lại từng tin bằng **bearer ủy quyền** để Core vẫn áp cách ly đơn vị như bảng tin và kiểm `audienceKey` thuộc người nhận đã xác minh; tài liệu đọc bằng credential backend và phải `available`, thuộc đơn vị sở hữu hoặc `sharedUnit`. Kết quả ngoài phạm vi bị bỏ, không lộ qua số lượng hay thứ tự.
- **Hồ sơ** được tìm trên `GET /v1/workflows/executions` theo quyền tham gia: Workspace ghép metadata `subject`/`urgency` của cùng trang như danh sách hồ sơ, rồi so khớp không phân biệt hoa thường và dấu tiếng Việt trên người/việc, mã hồ sơ, loại hồ sơ, quy trình, đơn vị gửi/nhận và người mở. Chỉ execution mà lõi trả cho người gọi mới được đọc.
- **Cursor** là chuỗi mờ gắn với người gọi (`sub` + đơn vị), `q` và `type`; dùng lại cursor với bộ lọc khác trả 400. Khi `type=all`, Workspace chia trang cho nguồn hồ sơ và nguồn search, giữ cursor riêng của từng nguồn trong cursor chung.
- **Giới hạn quét**: mỗi yêu cầu quét tối đa 20 trang nguồn; nếu chưa đủ trang, `nextCursor` tiếp tục từ trang kế tiếp. Trang lọc rỗng có thể vẫn còn cursor, đúng ngữ nghĩa của danh sách hồ sơ.

Kiểm hồi quy nằm ở `server/tests/search.test.mjs` (trang rỗng, phân trang, truy vấn tiếng Việt, dữ liệu ngoài quyền, ánh xạ đúng bản ghi nguồn) và `app/tests/desk-search.test.tsx` (trạng thái rỗng, nhãn nguồn, liên kết bản ghi, lọc và tải thêm).

## Trợ lý hỏi đáp (tuỳ chọn, tắt mặc định)

`POST /api/assistant/ask` nhận đúng một trường `question` (1–256 ký tự sau khi bỏ khoảng trắng đầu cuối) và trả `{answer, sources}`. Danh sách `sources` chỉ gồm tin bảng tin và tài liệu đơn vị mà người hỏi được đọc, mỗi mục có `kind` (`notice`/`document`), `id`, `title` và `url` mở đúng bản ghi (`#/lam-viec/bang-tin/{id}` hoặc `#/lam-viec/tai-lieu/{id}`). Workspace luôn ghép nguồn từ kết quả tìm kiếm đã kiểm quyền; mô hình không quyết định và không thể bỏ danh sách nguồn. Khi không có nguồn nào khớp, câu trả lời là đúng `chưa đủ dữ liệu`, `sources` rỗng, và endpoint mô hình không được gọi.

Tính năng tắt mặc định. Khi tắt, route trả `404 { "error": "feature_disabled" }` trước cả bước xác thực, `GET /api/me` báo `features.assistant = false`, và giao diện không hiện mục Trợ lý hỏi đáp. Bật bằng biến môi trường của backend (không có khoá bí mật nào trong bundle trình duyệt):

| Biến môi trường | Ý nghĩa |
| --- | --- |
| `JUNCTURA_ASSISTANT_ENABLED` | Chỉ `true` mới bật; bỏ hẳn hoặc `false` là tắt. Giá trị khác là lỗi cấu hình và backend dừng. |
| `JUNCTURA_ASSISTANT_MODE` | `model` (mặc định) hoặc `extractive` (bỏ qua cấu hình mô hình). Giá trị khác làm backend dừng. |
| `JUNCTURA_ASSISTANT_URL` | Bắt buộc khi bật chế độ `model`. Chỉ người vận hành đặt endpoint chat-completions tương thích OpenAI. |
| `JUNCTURA_ASSISTANT_MODEL` | Bắt buộc khi bật chế độ `model`. Đây là tên mô hình gửi trong trường `model`. |
| `JUNCTURA_ASSISTANT_API_KEY` | Tuỳ chọn: gửi dưới dạng `Authorization: Bearer …` tới endpoint; không bao giờ trả về trình duyệt hay ghi log. |
| `JUNCTURA_ASSISTANT_TIMEOUT_MS` | Tuỳ chọn: thời gian chờ endpoint, mặc định 15000 ms, trong khoảng 1–120000. |

Chế độ `extractive` trả tối đa 5 nguồn đã qua kiểm quyền. `answer` bắt đầu bằng `Tìm thấy N nguồn liên quan:` và liệt kê một dòng cho mỗi nguồn, gồm tiêu đề và đoạn trích sẵn có (tối đa 200 ký tự). Chế độ này chỉ dùng dữ liệu từ kết quả tìm kiếm. `sources` giữ cấu trúc cũ và chứa đúng các nguồn được liệt kê. Cả hai chế độ trả `chưa đủ dữ liệu` khi không có nguồn.

Với mỗi câu trả lời (kể cả `chưa đủ dữ liệu`), Workspace gửi `POST /v1/audit-events` bằng credential backend. Metadata chỉ gồm chế độ, số nguồn, danh sách `{kind,id}` mã hóa thành chuỗi JSON, độ dài và SHA-256 của câu hỏi đã bỏ khoảng trắng ở hai đầu. Nếu ghi thất bại, Workspace vẫn trả lời và ghi một dòng cảnh báo cố định.

Catalog audit thuộc ứng dụng. `PUT /v2/data-schemas/{collection}` trả về catalog hiện tại khi bỏ trường `auditActions` và thay thế toàn bộ catalog khi gửi trường đó. Khi trợ lý bật, Workspace lấy catalog qua PUT schema `ws_unit_documents` trước lượt ghi audit đầu tiên. Nếu cần cập nhật, Workspace gửi một PUT kèm đầy đủ schema, các action đang có và khai báo `{"action":"assistant.asked","sensitivity":"restricted","visibleToSubject":false}`. Tiến trình dùng chung kết quả đăng ký cho các lượt hỏi tiếp theo. Nếu đăng ký lỗi, Workspace vẫn trả lời, bỏ qua lượt ghi audit, ghi cảnh báo cố định và thử đăng ký lại ở lượt hỏi tiếp theo.

Ngữ cảnh lấy từ tìm kiếm hợp nhất với `type=notice` và `type=document`. Lỗi quyền của tìm kiếm được trả về dưới dạng `403`. Lỗi, hết giờ hoặc nội dung không dùng được từ endpoint mô hình trả `503 assistant_unavailable`.


## Cổng cá nhân chủ dữ liệu

Cổng cá nhân (`#/lam-viec/ca-nhan`) cho tài khoản đang đăng nhập xem và quản lý quyền dữ liệu của **chính mình**. Mọi lời gọi đi thẳng tới họ `/v1/me/*` của DX-OS bằng **bearer đăng nhập của người gọi** qua `server/core-user.mjs`: không đổi token ủy quyền, không dùng credential backend và không nhận `subjectId`, `tenantId` hay mã ứng dụng chọn hộ từ trình duyệt. Lõi lấy chủ thể từ token đã xác minh và chỉ trả bản ghi người đó được xem, nên một phiên không đọc hay sửa được quyền của người khác dù đoán đúng mã. Workspace không lưu bản sao, không cache; sau mỗi lần cấp, thu hồi hay đánh dấu, giao diện đọc lại danh sách để hiển thị đúng trạng thái lõi đã lưu.

| Thao tác Workspace | Lời gọi DX-OS (`x-workspace-upstream`) | Ghi chú |
| --- | --- | --- |
| `GET /api/me/consents` | `GET /v1/me/consents` bằng bearer người dùng | Danh sách đồng thuận của chủ thể, mới nhất trước; đọc mới mỗi lần |
| `POST /api/me/consents` | `POST /v1/me/consents` bằng bearer người dùng, kèm `Idempotency-Key` bắt buộc | Chỉ nhận `consumerAppId` hoặc `recipientUnit`, `capabilityId`, `purposes` (1–8) và `expiresAt`; trường chủ thể/tenant bị từ chối trước khi gọi lõi |
| `POST /api/me/consents/{consentId}/revoke` | `POST /v1/me/consents/{consentId}/revoke` bằng bearer người dùng | Thu hồi đúng đồng thuận của chủ thể; người khác nhận 404 |
| `GET /api/me/data-access` | `GET /v1/me/data-access` bằng bearer người dùng, `limit` 1–100 (mặc định 50) và cursor của lõi | Hợp nhất lần gọi năng lực và sự kiện ứng dụng chủ thể được xem, mới nhất trước |
| `POST /api/me/data-access/{accessId}/flag` | `POST /v1/me/data-access/{accessId}/flag` bằng bearer người dùng | Lý do `unrecognized` hoặc `other`. Gửi lại cùng lý do trả báo cáo đầu (200); đổi lý do trả 409 `conflict`; lượt ngoài phạm vi trả 404 |
| `POST /api/me/emergency-accesses/{executionId}/feedback` | `POST /v1/me/emergency-accesses/{executionId}/feedback` bằng bearer người dùng | Quyết định `recognized`, `unrecognized` hoặc `other`; ghi chú tùy chọn tối đa 500 ký tự. Gửi lại y hệt trả biên nhận đầu (200); đổi phản hồi trả 409 `conflict` |

Báo cáo lượt lạ và phản hồi truy cập khẩn cấp là bản ghi riêng của lõi, tách khỏi chuỗi audit và kết luận hậu kiểm của đơn vị. Lượt đã đánh dấu hiện `flaggedAt` khi đọc lại; phản hồi không làm thay đổi trạng thái của lượt truy cập. Lõi quyết định quyền theo chủ thể đã liên kết và trả 403/404 khi phiên không đủ điều kiện; Workspace giữ nguyên từ chối đó và không thay bằng credential ứng dụng.

### Khoảng trống DX-OS cho `/v1/me/*`

Các điểm dưới đây được đối chiếu với hợp đồng DX-OS đã ghim và mã lõi hiện hành; Workspace **không tự đặt endpoint** cho phần còn thiếu:

- **Đồng thuận tài nguyên và yêu cầu đồng thuận chờ có trong hợp đồng pinned nhưng ngoài phạm vi trang này.** Hợp đồng nền DX-OS khai báo `GET`/`POST /v1/me/resource-consents`, `POST /v1/me/resource-consents/{consentId}/revoke`, `GET /v1/me/resource-consent-requests` cùng `accept`/`decline`, và lõi phục vụ các path này. Cổng cá nhân #24 chỉ mở đồng thuận năng lực (`/v1/me/consents`) và nhật ký truy cập; đồng thuận tài nguyên và yêu cầu chờ vẫn là luồng trực tiếp của ứng dụng chủ thể (ví dụ MyHealth), cần một thay đổi riêng nếu muốn đưa vào Workspace.
- **Không có API khám phá năng lực/ứng dụng cho chủ thể.** Không có endpoint liệt kê năng lực hay ứng dụng dành cho chủ thể, nên biểu mẫu cấp đồng thuận năng lực của Cổng cá nhân cần mã năng lực và mã ứng dụng/đơn vị do bên yêu cầu cung cấp. Riêng yêu cầu đồng thuận tài nguyên đang chờ có `GET /v1/me/resource-consent-requests` trong hợp đồng pinned, nhưng trang này không mở.
- **Phản hồi truy cập ngoại lệ chưa được phục vụ.** Hợp đồng pinned khai báo `POST /v1/me/exceptional-accesses/{id}/feedback` (không deprecated), nhưng lõi hiện chỉ phục vụ `POST /v1/me/emergency-accesses/{id}/feedback` (đã deprecated). Workspace dùng route đang chạy và hiển thị phản hồi cho lượt có `emergency: true`/`exceptionalAccess: true`; không thêm route ngoại lệ tự đặt.
- **Nhật ký không có bộ lọc hay xuất cho chủ thể.** `GET /v1/me/data-access` chỉ trả trang hợp nhất mới nhất trước; không có lọc theo ứng dụng, hành động, thời gian hay xuất NDJSON, và không trả lại biên nhận phản hồi của chính chủ thể. Muốn các khả năng này cần bổ sung hợp đồng ở lõi.


## Hậu kiểm truy cập ngoại lệ theo đơn vị quản lý

Trang Điều hành `#/dieu-hanh/hau-kiem` cho đơn vị quản lý xem hàng đợi hậu kiểm truy cập ngoại lệ (break-glass) và lưu kết luận cho từng lượt. Mọi lời gọi đi thẳng tới họ `/v1/exceptional-accesses` của DX-OS bằng **bearer đăng nhập của người xử lý** qua `server/core-user.mjs`: không đổi token ủy quyền, không dùng credential backend và không nhận chủ thể, tenant, ứng dụng hay người xử lý từ trình duyệt. Workspace dùng đúng route ngoại lệ không deprecated của lõi (migration 071); route `/v1/emergency-accesses` cũ chỉ còn cho phản hồi của chủ thể ở Cổng cá nhân.

| Thao tác Workspace | Lời gọi DX-OS (`x-workspace-upstream`) | Ghi chú |
| --- | --- | --- |
| `GET /api/exceptional-accesses` | `GET /v1/exceptional-accesses` bằng bearer người dùng | Lõi kiểm `audit.read` và tư cách thành viên hiện hành trong nhóm hậu kiểm đã cấu hình; mỗi mục mang `taskId`, `executionId`, trạng thái `pending`/`valid`/`invalid`, người truy cập, chủ dữ liệu, năng lực, thời điểm, lý do truy cập, thời điểm và lý do kết luận đã lưu |
| `POST /api/exceptional-accesses/{executionId}/review` | `POST /v1/exceptional-accesses/{executionId}/review` bằng bearer người dùng | Quyết định `valid` hoặc `invalid`, lý do bắt buộc 1–500 ký tự. Gửi lại y hệt từ cùng người xử lý trả biên nhận đầu (200); kết luận khác trả 409 `conflict`; lượt ngoài hàng đợi trả 404 |

Workspace xác minh đơn vị đã chọn bằng `GET /v1/identity` và đòi người gọi có ít nhất một nhóm đã xác minh thuộc đơn vị đó trước khi gọi lõi; người ngoài đơn vị hoặc không có nhóm vai trò của đơn vị nhận 403 trước khi lõi nhận lệnh. Người có nhóm của đơn vị nhưng không thuộc nhóm hậu kiểm do lõi cấu hình cũng nhận 403 từ lõi, kèm `requestId` để tra audit. Hàng đợi pinned của lõi là theo tenant và áp cho nhóm hậu kiểm đã cấu hình; hợp đồng không trả đơn vị của từng lượt nên Workspace không tự lọc lại và không tự đặt bản sao.

Biên nhận của lõi gắn kết luận với đúng `taskId`/`executionId`, trạng thái và thời điểm; Workspace bổ sung `reason` đã kiểm và tham chiếu **người xử lý** đã xác minh (`subject`, tên hiển thị, đơn vị) vào phản hồi. Lõi lưu kết luận một lần và niêm phong sự kiện `execution.exceptional_reviewed` trong chuỗi audit với chủ thể người xử lý, nên kết luận truy vết được tới cả lượt truy cập và người xử lý.

**Khoảng trống DX-OS:** API hậu kiểm pinned trả lý do truy cập (`justification`) và kết luận đã lưu (`reason`), nhưng không trả phản hồi riêng của chủ thể dữ liệu; phản hồi đó chỉ hiện trong `/v1/me/*` của chính chủ thể ở Cổng cá nhân. Workspace không tự đặt endpoint cho phần còn thiếu. Hàng đợi cũng chưa có cursor hay bộ lọc theo đơn vị/thời gian; lõi trả tối đa 200 mục mới nhất.

## Luồng same-client đang chạy (Workspace #15)

Với `OIDC_PORTAL_MODE=same-client`, backend Cổng gắn các route hồ sơ same-client theo hợp đồng ở trên và [quyết định #43](decisions/043-independent-participant-discovery-and-replay.md); demo public-client giữ nguyên route cũ của nó:

| Route | Ý nghĩa |
| --- | --- |
| `GET /api/cases/options` | Tùy chọn mở hồ sơ đã ủy quyền của đơn vị đã xác minh: quy trình mở được theo nhóm đã xác minh, biểu mẫu mở, các đơn vị nhận **thực** theo danh sách đơn vị đã cài của bản ghi gói (`ws_packs.directory.units`), loại đơn vị và nhóm của gói |
| `POST /api/cases` | Mở hồ sơ với `Idempotency-Key` UUID bắt buộc; kiểm khóa thân (`recordType`, `receiverUnit`, `subject`, `urgency?`, `input`), loại hồ sơ của gói, đơn vị nhận là đơn vị đã cài đúng loại đơn vị nhận (không bao giờ là đơn vị gửi), và giá trị biểu mẫu theo kiểu trường (chọn đúng tùy chọn, số/ngày đúng dạng, trường bắt buộc khác rỗng) |
| `GET /api/cases` | Danh sách theo quyền tham gia với `limit` (1–100), `cursor`, `status`, `recordType`; `nextCursor` được giữ nguyên kể cả khi trang lọc rỗng |
| `GET /api/cases/{caseId}` | Tra cứu đúng `caseId` trên danh sách có kiểm phạm vi, rồi đọc bản ghi thực thi ủy quyền (`id`, `definitionId`, `status`, `input`, `dueAt`, `caseId`); trả rỗng là 404 |
| `GET /api/cases/{caseId}/history` | Lịch sử bước của hồ sơ với `limit` (1–100, mặc định 20) và `cursor`. Phản hồi `{items, nextCursor}` gồm các mục mang `taskId`, `stepKey`, `unit`, `decision`/`reason` tùy chọn và `completedAt` |
| `GET`/`POST /api/cases/{caseId}/notes` | Đọc ghi chú mới nhất trước hoặc thêm ghi chú vào `ws_case_notes`; tác giả/đơn vị lấy từ danh tính đã xác minh, gửi lại cùng `Idempotency-Key` và nội dung trả lại đúng bản ghi đầu |
| `GET`/`POST /api/cases/{caseId}/files` | Liệt kê metadata tệp đã quét sạch hoặc tải lên tệp mới (multipart `file` + `name`) qua `ws_case_files` và `/v2/objects`; tệp chờ/bị từ chối không xuất hiện |
| `GET /api/tep/{fileId}` | Tải byte của tệp đã `available`; backend kiểm quyền tham gia qua hồ sơ rồi đọc object bằng credential backend |
| `GET`/`POST /api/documents` | Trang tài liệu của đơn vị (hoặc `shared=true` để xem tài liệu được chia sẻ), lọc `label`, phân trang cursor; tải lên multipart `file` + `name` + `labels` (JSON, tùy chọn) + `caseId` (tùy chọn) qua `ws_unit_documents` và `/v2/objects`, chỉ hiện sau quét sạch |
| `GET`/`PATCH /api/documents/{documentId}` | Đọc metadata kèm trạng thái quét, hoặc đơn vị sở hữu sửa nhãn và đặt/bỏ chia sẻ chỉ đọc với một đơn vị đã cài; đơn vị được chia sẻ chỉ đọc |
| `GET /api/tai-lieu/{documentId}/tep` | Tải byte của tài liệu đã `available`; backend kiểm đơn vị sở hữu hoặc chia sẻ rồi đọc object bằng credential backend |

Mỗi lời gọi đều: đổi bearer người dùng lấy bearer ủy quyền qua `POST /v1/token-exchange` (SDK ứng dụng), kiểm danh tính ủy quyền khớp **đúng** chủ thể đã xác minh của phiên, **một** đơn vị duy nhất khớp đơn vị đã chọn và đúng tenant, rồi gọi lõi bằng bearer ủy quyền qua `fetch` (cấm redirect, có timeout, URL đã kiểm). Quyền tham gia hồ sơ và đơn vị tài liệu luôn được xác nhận bằng bearer ủy quyền đó. Bản ghi và object app-owned của dòng thời gian (`ws_case_notes`, `ws_case_files`, `/v2/objects`) và của kho tài liệu (`ws_unit_documents`) được đọc/ghi bằng credential backend sau bước xác nhận quyền: DX-OS chia phạm vi dữ liệu v2 theo đơn vị của bearer người dùng, nên nếu ghi bằng bearer người gửi thì bên nhận trong cùng hồ sơ hoặc đơn vị được chia sẻ tài liệu sẽ không đọc được. Mọi truy vấn tài liệu đều lọc theo đơn vị đã xác minh hoặc `sharedUnit` của đơn vị đó; bearer ứng dụng không bao giờ thay thế bước kiểm quyền và không rời khỏi tenant/app của Workspace.

Thân lệnh mở hồ sơ mang hình dạng `input` không xung đột: giá trị biểu mẫu lồng dưới `form`, còn `subject`, `urgency` và `openedBy` (từ danh tính người gửi đã xác minh) là metadata tóm tắt do server sinh và kiểm. `taskUnits` được sinh từ `unitTypes` của từng bước cùng hai đơn vị thực: bước nào loại đơn vị của đơn vị nhận định tuyến mặc định không nhận mà nhận được loại đơn vị của đơn vị gửi thì ghi đè về đơn vị gửi (bước cuối của cả hai quy trình kiểm chứng). `dueInDays` là hạn của bước đầu trong gói; hạn trả về luôn lấy từ biên nhận đã lưu của lõi.

Gửi lại **đúng key và đúng thân** với cùng cấu hình gói và danh tính người gửi sẽ nhận lại biên nhận của lõi. Workspace dùng `startedAt` làm thời điểm mở và dùng biên nhận để giữ nguyên trạng thái và hạn lúc mở. Khi Core báo `409 execution_pending_reconciliation`, Workspace trả `503 junctura_unavailable` để người gọi thử lại bằng đúng key. Core `422 idempotency_key_reused` được giữ nguyên. Quyền gán bị thu hồi trả 403, bearer hết hạn trả 401.

Bằng chứng fixture của #43 tại `examples/api/delegated/` là **bằng chứng thiết kế tĩnh** (không chạy workflow sống); nghiệm thu thật của luồng same-client là các kiểm trong `server/tests/same-client-cases.test.mjs` trên hai gói và việc chạy thật trên stack khi nối runtime.

## Kiểm tra hợp đồng

Kiểm tra tái dùng đúng mẫu dev-only của [`scripts/check-pack-schemas.py`](../scripts/check-pack-schemas.py): JSON Schema draft 2020-12 qua `jsonschema` của Python, pin giống `requirements-contracts.txt`, một lệnh từ checkout sạch, không phụ thuộc production:

```sh
python -m pip install -r requirements-contracts.txt
python scripts/check-api-contract.py
```

Lệnh kiểm hợp đồng `docs/contracts/workspace-api.openapi.json` và 74 fixture dưới `examples/api/`.

- Hợp đồng là OpenAPI 3.1.x hợp lệ, `operationId` không trùng, mọi `$ref` nội bộ trỏ tới được, mọi schema thành phần là draft 2020-12 hợp lệ, response dùng JSON, riêng luồng sự kiện dùng `text/event-stream`.
- Fixture **thành công** và **gửi lại**: thân yêu cầu khớp schema của thao tác; thân phản hồi khớp schema của mã trạng thái tương ứng.
- Fixture **thiếu quyền**: phản hồi 403 với đúng mã lỗi (`forbidden`, `task_group_required`).
- Fixture **đầu vào lỗi**: thân yêu cầu bị schema của thao tác từ chối và phản hồi ghi 400 `invalid_input`.
- Quy tắc phát lại: fixture `replay` dùng lại key với cùng thân và ghi đúng một phản hồi đầu tiên; fixture `replay-conflict` dùng lại key với thân khác và ghi 409/422 `idempotency_key_reused`.
- Phủ rộng: mỗi thao tác có ít nhất một fixture thành công; mỗi thao tác `POST` có ít nhất một fixture tiêu cực; thao tác `POST` có key bắt buộc phải có đủ cặp replay.

| Fixture | Ngữ cảnh |
| --- | --- |
| `createCase.success\|replay\|replay-conflict\|forbidden\|invalid-input.json` | Mở hồ sơ: thành công, gửi lại, gửi lại lệch key, thiếu nhóm gửi, thiếu trường bắt buộc |
| `getCaseOptions.success.json` | Biểu mẫu mở và đơn vị nhận theo gói |
| `listCases.success.json` | Trang hồ sơ, `nextCursor: null` |
| `listCaseHistory.success.json` | Trang lịch sử các bước đã hoàn tất |
| `getCase.success\|forbidden.json` | Xem hồ sơ của đơn vị mình; đơn vị ngoài bị 403 |
| `listDocuments.success.json` | Trang tài liệu đơn vị đã quét sạch, lọc theo nhãn |
| `uploadDocument.success\|invalid-input.json` | Tải tài liệu có nhãn và liên kết hồ sơ; nhãn sai miền bị từ chối trước khi ghi |
| `getDocument.success.json` | Tài liệu được chia sẻ chỉ đọc kèm trạng thái quét |
| `updateDocument.success\|invalid-input.json` | Đơn vị sở hữu sửa nhãn; nhãn sai mẫu bị từ chối |
| `attachCaseFile.success\|invalid-input.json` | Đính kèm tệp (multipart, không kiểm JSON); tên tệp không hợp lệ |
| `listCaseFiles.success.json` | Trang metadata tệp đã quét sạch của hồ sơ |
| `listCaseNotes.success.json` | Trang ghi chú đọc được của hồ sơ |
| `createCaseNote.success\|forbidden.json` | Ghi chú gắn đúng hồ sơ; người ngoài phạm vi tham gia bị 403 |
| `listTasks.success.json` | Việc hôm nay, có bước quá hạn và người giữ claim |
| `completeTask.success\|replay\|replay-conflict\|forbidden\|conflict\|invalid-input\|invalid-collection.json` | Hoàn tất bước kèm `records`; gửi lại, gửi lại lệch key, thiếu nhóm, xung đột claim, thiếu quyết định, dùng bộ sưu tập ngoài danh mục |
| `claimTask.success\|conflict.json` | Nhận việc và xung đột khi có người giữ claim |
| `streamTaskEvents.success.json` | Khung SSE `workflow.task.created` |
| `uploadTaskFile.success\|replay\|replay-conflict\|invalid-input.json` | Tệp biểu mẫu, phát lại biên nhận, đổi byte dưới cùng key, tên lỗi |
| `listNotices.success.json` | Bảng tin, có thông báo ghim và người nhận |
| `createNotice.success\|forbidden\|invalid-input.json` | Đăng tin: thành công, thiếu quyền đăng, tiêu đề rỗng |
| `setNoticePinned.success\|forbidden\|invalid-input.json` | Ghim tin: thành công, thiếu quyền đăng, cờ ghim sai kiểu |
| `listDirectory.success\|forbidden.json` | Danh bạ với bộ lọc `q`; nhân viên thường thiếu quyền quản trị danh bạ bị 403 |
| `getNotice.success.json` | Mở đúng một tin từ kết quả tìm kiếm |
| `searchWorkspace.success\|forbidden.json` | Trang tìm kiếm hợp nhất với hồ sơ, tin và tài liệu; phiên sai đơn vị bị 403 |
| `listConsents.success.json` | Đồng thuận của chủ thể: một đồng thuận ứng dụng đang hiệu lực và một đồng thuận đơn vị đã thu hồi |
| `createConsent.success\|replay\|replay-conflict\|forbidden\|invalid-input\|unit.success.json` | Cấp đồng thuận cho ứng dụng (kèm phát lại và lệch khóa), thiếu liên kết chủ thể, thiếu bên nhận, và cấp cho đơn vị |
| `revokeConsent.success\|forbidden.json` | Thu hồi đồng thuận của mình; phiên thiếu quyền chủ thể bị 403 |
| `listAccess.success\|forbidden.json` | Nhật ký hợp nhất gồm lần gọi năng lực khẩn cấp và sự kiện ứng dụng đã đánh dấu; phiên thiếu chủ thể bị 403 |
| `flagAccess.success\|invalid-input\|conflict.json` | Đánh dấu lượt lạ, lý do ngoài miền và xung đột khi đổi lý do |
| `emergencyFeedback.success\|invalid-input\|conflict.json` | Phản hồi truy cập khẩn cấp, quyết định ngoài miền và xung đột khi đổi phản hồi |
| `listExceptionalAccesses.success\|forbidden\|unit-forbidden.json` | Hàng đợi hậu kiểm của đơn vị quản lý; người ngoài vai trò và người ngoài đơn vị bị 403 |
| `reviewExceptionalAccess.success\|forbidden\|unit-forbidden\|invalid-input\|conflict.json` | Lưu kết luận kèm người xử lý; người ngoài vai trò/đơn vị bị 403, thiếu lý do bị 400, kết luận khác bị 409 |

Lệnh thoát khác 0 kèm từng vi phạm (đường dẫn JSON kèm thông báo) khi có lỗi. CI chạy bước này ngay sau bước kiểm schema gói ngành.

## Ngoài phạm vi

Các route bảng tin và danh bạ nằm trong `server/app.mjs`. Tìm kiếm hợp nhất nằm ở `server/search.mjs`: chỉ mục DX-OS đọc bằng credential backend, tin được đọc lại bằng bearer ủy quyền, tài liệu và hồ sơ được kiểm lại theo đơn vị/chia sẻ và quyền tham gia. Trợ lý hỏi đáp tuỳ chọn nằm ở `server/assistant.mjs`, chỉ nhận ngữ cảnh từ tìm kiếm hợp nhất với hai loại bảng tin và tài liệu, và luôn ghép danh sách nguồn do máy chủ kiểm quyền vào câu trả lời. `server/personal.mjs` là lối duy nhất tới `/v1/me/*` và luôn dùng bearer của người gọi. `server/workspace-api.mjs` dùng phiên bản SDK khóa trong repo để đăng ký schema và đổi token. Các lời gọi cần bearer ủy quyền dùng HTTPS đến cùng gateway vì SDK hiện tại chỉ gắn bearer ứng dụng. Việc nghiệm thu phân phối tin và danh bạ phụ thuộc các quyền trong [Khoảng trống DX-OS](#khoảng-trống-dx-os). Các route ghi chú và tệp hồ sơ Tầng 3 (`GET`/`POST /api/cases/{caseId}/notes`, `GET`/`POST /api/cases/{caseId}/files`) đã có triển khai same-client; byte tệp tải về qua route portal `/api/tep/{fileId}` sau khi backend kiểm quyền tham gia hồ sơ. Kho tài liệu đơn vị (`GET`/`POST /api/documents`, `GET`/`PATCH /api/documents/{documentId}`) dùng credential backend sau khi xác minh đơn vị; byte tải về qua route portal `/api/tai-lieu/{documentId}/tep`. Route tệp biểu mẫu của việc có triển khai riêng theo bước của gói. Các route cũ `/api/ho-so/{executionId}/ghi-chu` và `/api/ho-so/{executionId}/tep` chỉ còn phục vụ chế độ public-client cũ.
