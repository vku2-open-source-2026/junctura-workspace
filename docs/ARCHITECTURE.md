<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Kiến trúc

Junctura Workspace là Tầng 2 của Junctura: không gian làm việc dùng chung cho nhân viên nhiều đơn vị, độc lập với ngành. Workspace không có cơ sở dữ liệu riêng. Mọi trạng thái nằm ở Tầng 1 (Junctura DX-OS) và Workspace truy cập qua API có xác thực.
Hợp đồng API cho Tầng 3 nằm trong [API.md](API.md). Cổng, biến môi trường và chế độ đăng nhập nằm trong [PORTAL.md](PORTAL.md).
Vai trò và quyền nằm trong [ROLES.md](ROLES.md). Định dạng cấu hình ngành nằm trong [PACK_FORMAT.md](PACK_FORMAT.md).
Làm theo [Runbook](RUNBOOK.md) để chạy thử toàn bộ suite. [Mô hình ba tầng](https://github.com/vku2-open-source-2026/junctura-dxos/blob/main/docs/TIER_MODEL.md) của Tầng 1 mô tả luật gọi giữa các tầng.

<p align="center">
  <a href="images/architecture.svg"><img src="images/architecture.svg" alt="Kiến trúc Tầng 2 Junctura Workspace" width="100%"></a>
</p>

## Vị trí của Tầng 2

| Tầng | Vai trò | Repo |
| --- | --- | --- |
| Tầng 1 | Nền tảng headless: định danh, dữ liệu, tệp, quy trình, năng lực, kiểm toán | [junctura-dxos](https://github.com/vku2-open-source-2026/junctura-dxos) |
| **Tầng 2** | **Không gian làm việc dùng chung: giao diện cho người dùng cuối, API cho Tầng 3** | **repo này** |
| Tầng 3 | Cấu hình ngành và ứng dụng nghiệp vụ | Repo riêng |

Tầng 2 chỉ làm ba việc. Workspace hiển thị việc, hồ sơ, bảng tin, danh bạ và tài liệu cho nhân viên. Workspace cung cấp API để ứng dụng Tầng 3 dùng lại các thành phần đó. Workspace còn đọc cấu hình ngành để biết hiển thị và chạy quy trình nào.

## Nguyên tắc thiết kế

1. **Trung lập ngành.** Mã nguồn không chứa tên ngành, tên ứng dụng, tên đơn vị hay quy trình nghiệp vụ. Nhãn, vai trò xử lý, loại đơn vị, loại hồ sơ, biểu mẫu và BPMN đều đến từ cấu hình ngành lúc chạy. `npm run check:neutral` chặn từ vựng ngành trong mã chạy, và danh sách ngoại lệ hiện để trống.
2. **Không lưu trữ cục bộ.** Backend không dùng SQLite, không ghi tệp lên đĩa và không đọc dữ liệu mẫu lúc chạy. `npm run check:storage` kiểm tra điều này trong CI. Xóa container không làm mất dữ liệu vì Tầng 1 giữ toàn bộ trạng thái.
3. **Danh tính đến từ Tầng 1.** Backend không tin `tenant`, đơn vị hay nhóm do trình duyệt gửi. Backend lấy danh tính, đơn vị và nhóm đã xác minh từ DX-OS bằng bearer của chính người gọi.
4. **Đóng khi lỗi (fail-closed).** Thiếu danh tính, phản hồi mâu thuẫn hoặc không truy cập được Tầng 1 thì từ chối thao tác. Workspace không có dữ liệu dự phòng.
5. **Vai trò thuộc Tầng 2, tài khoản và đơn vị thuộc Tầng 1.** Tầng 1 chỉ biết tenant, đơn vị, tài khoản và ứng dụng. Workspace tự lưu vai trò và quyền thao tác (`notices.publish`, `roles.manage`) rồi kiểm tra ở mỗi lần gọi.

## Các thành phần

| Thành phần | Công nghệ | Vai trò |
| --- | --- | --- |
| `app/` | React, Vite, TypeScript | Cổng web: trang công khai và không gian làm việc theo bốn mô-đun H–P–D–I |
| `packages/ui` | React, Tailwind, `lucide-react` | Thư viện `@junctura/ui`: khung ứng dụng, bảng, biểu mẫu, trạng thái, trang đăng nhập |
| `server/` | Node.js 24 (`node:http`), `@junctura/server-client`, `ajv`, `saxes` | API `/api`: xác minh token, kiểm tra quyền, ghi vào Tầng 1, giới hạn tần suất |
| `Caddyfile`, `Dockerfile` | Caddy 2 | Phục vụ cổng tĩnh, đặt header bảo mật (CSP) và chuyển tiếp `/api` cùng OIDC trên một origin |
| `examples/packs/`, `schemas/` | JSON, BPMN, JSON Schema | Cấu hình ngành mẫu và đặc tả định dạng v1 |

Backend chia thành các mô-đun theo việc:

| Nhóm | Mô-đun trong `server/` |
| --- | --- |
| Xác thực và danh tính | `jwt.mjs`, `oidc-token.mjs`, `staff.mjs`, `core-user.mjs` |
| Vai trò và quyền | `roles.mjs` |
| Hồ sơ và việc | `cases.mjs`, `tasks.mjs`, `bpmn-diagram.mjs` |
| Tài liệu và tìm kiếm | `documents.mjs`, `search.mjs`, `assistant.mjs` |
| Điều hành và kiểm toán | `operations.mjs`, `audit.mjs`, `access-review.mjs` |
| Cấu hình ngành | `packs.mjs`, `pack-lifecycle.mjs`, `pack-projection.mjs` |
| An toàn yêu cầu | `idempotency.mjs`, `rate-limit.mjs`, `errors.mjs` |

## Sơ đồ triển khai khi chạy

[compose.yaml](../compose.yaml) chạy hai dịch vụ: Caddy phục vụ cổng và API Node.js. Workspace không kèm cơ sở dữ liệu. DX-OS chạy ở stack riêng và Workspace gọi qua cổng API của nó.

```mermaid
flowchart LR
  User["Nhân viên"] --> Caddy["Caddy<br/>(cổng tĩnh, header bảo mật)"]
  Caddy --> SPA["Giao diện<br/>(React)"]
  Caddy -->|"/api"| API["Backend Workspace<br/>(Node.js 24)"]
  Caddy -->|"/v1/* · /identity/*"| Gateway
  SPA --> Caddy
  Pack["Cấu hình ngành<br/>(JUNCTURA_PACK_DIR)"] --> API
  API -->|"@junctura/server-client"| Gateway["Tầng 1: cổng API DX-OS"]
  Gateway --> Core["Core<br/>dữ liệu · tệp · quy trình · kiểm toán"]
  Gateway --> Identity["Đăng nhập<br/>(Keycloak)"]
```

Sơ đồ chỉ vẽ đường gọi chính. Trình duyệt chỉ nói chuyện với một origin do Caddy phục vụ. Caddy chuyển `/api` tới backend, còn `/v1/*` và `/identity/*` (đăng nhập OIDC, danh bạ) thẳng tới cổng API Tầng 1. Backend không mở ra ngoài trực tiếp. Mặc định Compose chỉ mở cổng Caddy trên loopback.

Image container ghim theo digest. Cả hai dịch vụ bỏ toàn bộ Linux capability (Caddy chỉ được cấp lại `NET_BIND_SERVICE`), giới hạn bộ nhớ và số tiến trình, đồng thời bật kiểm tra sức khỏe. Backend không có Docker socket và không cần ghi đĩa. Chi tiết cấu hình nằm trong [PORTAL.md](PORTAL.md#docker).

## Bốn mô-đun H–P–D–I

| Mô-đun | Màn hình | Tuyến API | Dịch vụ Tầng 1 dùng |
| --- | --- | --- | --- |
| **H · Con người số** (Làm việc) | Việc hôm nay, Bảng tin, Danh bạ, Tài liệu đơn vị, Tìm kiếm | `/api/tasks`, `/api/notices`, `/api/directory`, `/api/documents`, `/api/search` | Định danh, Danh bạ, Quy trình, Dữ liệu, Tệp, Tìm kiếm |
| **P · Quy trình số** (Hồ sơ) | Mở hồ sơ mới, Danh sách hồ sơ, chi tiết và lịch sử | `/api/cases`, `/api/tasks/{id}/complete` | Quy trình, Dữ liệu, Tệp |
| **D · Dữ liệu số** (Điều hành) | Số liệu điều hành, Đối soát nhật ký, Rà soát truy cập ngoại lệ | `/api/operations/summary`, `/api/audit/*`, `/api/exceptional-accesses` | Quy trình (tổng hợp), Kiểm toán |
| **I · Trí tuệ số** (Trợ lý) | Hỏi đáp trong cổng, tùy chọn, mặc định tắt | `/api/assistant/ask` | Tìm kiếm (kiểm tra quyền với từng kết quả) |

Hướng dẫn theo vai trò nằm trong [WORKSPACE_GUIDE.md](WORKSPACE_GUIDE.md).

## Luồng yêu cầu và ranh giới tin cậy

1. Trình duyệt đăng nhập OIDC với Tầng 1 và giữ access token trong bộ nhớ. Token hết hạn thì API trả 401 và cổng yêu cầu đăng nhập lại. Cổng không tự làm mới token.
2. Backend xác thực token (RS256 qua JWKS, kiểm tra `iss`, `exp` và `azp`). Trước khi xử lý, backend gọi `GET /v1/identity` của Tầng 1 bằng chính bearer của người gọi để lấy tenant, tài khoản, đơn vị và nhóm đã xác minh.
3. Backend đối chiếu kết quả. Tenant phải khớp `JUNCTURA_TENANT`. `sub` trong token phải khớp `subject` trong phản hồi. Mỗi mục `unitPaths` phải khớp mã đơn vị đã khai báo. Nếu lệch, backend trả 403 và không cấp tư cách thành viên. Nếu phản hồi sai định dạng hoặc Tầng 1 không truy cập được, backend trả 503 `junctura_unavailable`, tách biệt với 401 và 403.
4. Người thuộc đúng một đơn vị dùng đơn vị đó. Người thuộc nhiều đơn vị phải chọn qua `?unit=` và chỉ được chọn đơn vị đã xác minh. Khi xét quyền theo cấu hình ngành, backend chỉ tính nhóm của đơn vị đang chọn (`/{đơn-vị}/{nhóm}`). Nhóm ở đơn vị khác không cấp quyền ở đơn vị này.
5. Backend kiểm tra vai trò Workspace của người gọi (`ws_role_grants`) trước khi cho các thao tác như đăng tin hoặc cấp vai trò. Quyền đọc dữ liệu thuộc về Tầng 1, vì Tầng 1 kiểm tra lại bằng bearer của người gọi.
6. Với thao tác ghi, backend yêu cầu `Idempotency-Key`. Gửi lại cùng khóa không tạo bản ghi trùng. Hệ thống giới hạn tần suất theo phiên (băm của bearer), theo địa chỉ và theo số lần xác thực thất bại. Khi vượt giới hạn, backend trả 429 kèm `Retry-After`.

Backend dùng hai loại thông tin xác thực với Tầng 1:

| Việc | Thông tin dùng | Ghi chú |
| --- | --- | --- |
| Đọc danh tính, hộp việc, hồ sơ, kiểm toán | Bearer của người gọi qua `server/core-user.mjs` | Chỉ gọi các đường dẫn cố định thuộc `/v1` và `/v2`. Không nhận tenant hay ứng dụng từ trình duyệt |
| Báo cáo Điều hành | Bearer ủy quyền ngắn hạn, đổi qua `POST /v1/token-exchange` | Bị từ chối thì trả 403, không quay về bearer người gọi hay bearer backend |
| Ghi dữ liệu của chính Workspace (`ws_*`) | Định danh ứng dụng đã đăng ký, qua `@junctura/server-client` | Backend đã xác minh người gọi và đơn vị trước khi ghi |

Chế độ `same-client` dùng chính client ứng dụng đã đăng ký làm client đăng nhập. Một broker cùng origin (`POST /api/auth/token`) đổi authorization code kèm PKCE ở phía máy chủ, nên client secret không đến trình duyệt. Broker chỉ nhận grant `authorization_code`. Không có refresh token. Xem [PORTAL.md](PORTAL.md#backend-server).

Mạng và container giới hạn đường vào Tầng 1. Workspace tin Tầng 1 về danh tính, nhóm và kết quả quét mã độc. Workspace không tin dữ liệu trình duyệt gửi lên.

## Dữ liệu Workspace lưu ở Tầng 1

Workspace chỉ lưu dữ liệu riêng của mình qua API dữ liệu công khai (`/v2/data`, `/v2/objects`) vào các bộ sưu tập có tiền tố `ws_`. Dữ liệu danh tính, đơn vị và nhóm vẫn do Tầng 1 giữ. Workspace chỉ đọc lớp dữ liệu này.

| Bộ sưu tập | Nội dung | Ghi chú |
| --- | --- | --- |
| `ws_notices` | Bảng tin | Bản ghi thuộc đơn vị của người đăng. Người đăng chỉ gửi cho đơn vị mình hoặc một nhóm trong đơn vị |
| `ws_role_grants` | Vai trò đã cấp | Gồm tên đăng nhập, đơn vị, vai trò, người cấp, thời điểm. Thu hồi đặt `active=false` và giữ lại bản ghi để truy vết |
| `ws_unit_documents` | Metadata tài liệu đơn vị | Mỗi tài liệu có đúng một đơn vị sở hữu, có thể chia sẻ chỉ đọc với đơn vị khác |
| `ws_case_notes` | Ghi chú trên hồ sơ | Thuộc ứng dụng, không chia theo đơn vị, nên các đơn vị tham gia thấy cùng dòng thời gian |
| `ws_case_files` | Metadata tệp đính kèm hồ sơ | Tạo ở trạng thái `pending` và chỉ thành `available` khi quét sạch |
| `ws_packs`, `ws_pack_selections` | Phiên bản cấu hình ngành đã cài và con trỏ phiên bản đang dùng | Chọn hoặc gỡ cấu hình ngành là một giao dịch `POST /v2/data:batch` nguyên tử |

Tệp luôn đi qua `/v2/objects`. Workspace tạo metadata ở trạng thái `pending` trước, tải tệp lên với `recordRef` trỏ tới metadata, rồi chỉ công bố khi Tầng 1 quét sạch mã độc.

Hồ sơ và việc không nằm trong `ws_*`. Chúng là lượt thực thi quy trình của Tầng 1 (Flowable). Workspace khởi chạy, đọc và hoàn tất bước qua API quy trình. Khi hoàn tất bước, `POST /api/tasks/{taskId}/complete` có thể ghi kèm tối đa 10 bản ghi `ws_case_notes` hoặc `ws_case_files` trong cùng giao dịch với lệnh chuyển bước. Tầng 1 giữ lệnh này trong outbox bền vững. Biên nhận 202 xác nhận Tầng 1 đã ghi yêu cầu. Lịch sử xác nhận bước đã chuyển.

## Cấu hình ngành

Workspace đọc cấu hình ngành (pack) gồm `pack.json`, `units.json` và các tệp BPMN. Backend dừng ngay khi khởi động nếu `JUNCTURA_PACK_DIR` thiếu hoặc cấu hình hỏng.

- **Công khai, chỉ đọc.** `GET /api/pack` trả phép chiếu theo danh sách cho phép: nhãn, nhóm, loại đơn vị, loại hồ sơ, biểu mẫu mở, bước xử lý và sơ đồ nút–cạnh. XML BPMN thô, chú thích và biểu thức điều kiện nội bộ ở lại máy chủ.
- **Cài vào Tầng 1.** `pack:install` tạo nhóm và loại đơn vị trong Directory, đăng ký schema các bộ sưu tập `ws_*`, rồi lưu phiên bản vào `ws_packs`. Chọn hoặc nâng phiên bản chỉ đổi con trỏ trong `ws_pack_selections`.
- **Đổi ngành bằng cấu hình.** Đổi `JUNCTURA_PACK_DIR`, khởi động lại backend rồi tải lại trang. Cổng dùng bản build hiện tại và đọc cấu hình mới qua `GET /api/pack`.

Định dạng v1 và cách kiểm tra nằm trong [PACK_FORMAT.md](PACK_FORMAT.md).

## Vai trò và quyền

Hai lớp dữ liệu thuộc hai tầng khác nhau:

| Lớp | Thuộc | Nội dung |
| --- | --- | --- |
| Tài khoản, đơn vị, nhóm | Tầng 1 | Ai thuộc đơn vị nào, nhóm nào. Bộ máy quy trình giao việc theo nhóm. Workspace chỉ đọc |
| Vai trò và quyền thao tác | Tầng 2 | Ai được đăng thông báo, ai được cấp vai trò. Workspace tự lưu và tự kiểm tra |

Workspace định nghĩa hai quyền dùng chung cho mọi ngành: `notices.publish` (đăng và ghim thông báo) và `roles.manage` (cấp, thu hồi vai trò). Vai trò chỉ có hiệu lực khi cả tên đăng nhập và đơn vị khớp bản ghi cấp vai trò. Các quyền xem số liệu điều hành, đối soát kiểm toán và rà soát truy cập ngoại lệ vẫn do Tầng 1 quyết định vì chúng cần quyền đọc dữ liệu ở Tầng 1. Nếu Tầng 1 lỗi khiến Workspace không đọc được bản ghi vai trò, người dùng mất quyền thao tác nhưng vẫn đăng nhập và làm việc bình thường. Xem [ROLES.md](ROLES.md).

## Nguồn gốc dữ liệu

Khi `config.json` có `provenance` hợp lệ (URL Console và UUID đăng ký của Workspace), cổng hiện nút **Xem nguồn gốc** ở chi tiết tài liệu đơn vị, ghi chú và tệp đính kèm. Nút mở màn nguồn gốc của Console. Nếu thiếu hoặc sai một giá trị, cổng bỏ qua `provenance` và vẫn dùng các thiết lập còn lại.

## Hợp đồng nền tảng

- Workspace truy cập Tầng 1 chỉ qua API hoặc `@junctura/server-client` có tài liệu, không truy cập cơ sở dữ liệu của Tầng 1 hay của ứng dụng khác.
- Xác thực và kiểm tra quyền **tại backend**. Ẩn nút trên giao diện chưa đủ.
- Ứng dụng Tầng 3 dùng API Workspace cho hồ sơ, việc, bảng tin, danh bạ và tài liệu đơn vị. Hợp đồng OpenAPI 3.1 nằm ở [contracts/workspace-api.openapi.json](contracts/workspace-api.openapi.json) và CI kiểm tra hợp đồng này.
- Tầng 3 không gọi thẳng Tầng 3 khác. Trao đổi chéo ứng dụng đi qua vé dùng một lần của Tầng 1.
- Workspace chạy được khi gỡ toàn bộ Tầng 3. Tầng 1 chạy được khi không có Workspace.

## Quyết định chính

- Backend dùng `node:http` với ít phụ thuộc (`@junctura/server-client`, `ajv`, `saxes`) thay vì framework web.
- Mọi trạng thái nằm ở Tầng 1. Workspace không có cơ sở dữ liệu, không ghi tệp và không dùng dữ liệu mẫu lúc chạy.
- Đọc dữ liệu thay mặt người dùng bằng bearer của chính họ. Chỉ dùng định danh ứng dụng để ghi dữ liệu `ws_*` sau khi đã xác minh người gọi.
- Vai trò nghiệp vụ nằm ở Tầng 2. Tầng 1 không cần biết vai trò dùng để làm gì.
- Cấu hình ngành đổi nhãn, quy trình và biểu mẫu mà không sửa mã. Phần công khai của cấu hình chỉ gồm trường nằm trong danh sách cho phép.
- Chế độ `same-client` giữ client secret ở backend. Bản ổn định của Tầng 1 tắt refresh token cho client ứng dụng, nên phiên hết hạn thì đăng nhập lại.
- Không dùng quyền gốc của Tầng 1 hay dữ liệu mẫu để vá lỗi. Khi Tầng 1 chưa hỗ trợ, Workspace ghi vào bảng khoảng trống trong [API.md](API.md#khoảng-trống-dx-os) thay vì tự dựng cơ chế thay thế.

## Hạn chế

- Danh bạ của Tầng 1 chưa có quan hệ cha–con giữa các đơn vị. Cấp trên chưa gửi được tin xuống nhiều đơn vị cấp dưới. Workspace không tự đọc dữ liệu giữa các đơn vị để giả lập tính năng này.
- Tầng 1 cách ly bản ghi và tệp theo đơn vị ghi. Bảng tin liên đơn vị và tài liệu chia sẻ phụ thuộc chính sách đọc của Tầng 1. Xem bảng khoảng trống trong [API.md](API.md#khoảng-trống-dx-os).
- Hộp việc quét có trần mỗi lệnh (20 trang × 100 việc đang hoạt động), nên đơn vị có rất nhiều việc có thể thấy danh sách chưa đủ.
- Bearer ủy quyền chỉ sống 1–60 giây. Mỗi yêu cầu của Tầng 3 đổi bearer mới, nên mỗi lượt tốn thêm một lệnh gọi.
- Tìm kiếm hợp nhất chỉ gồm bản ghi và tệp văn bản sạch có trường `searchable`. Lượt thực thi quy trình không nằm trong chỉ mục.
- Phiên đăng nhập không làm mới token. Token hết hạn thì người dùng đăng nhập lại.
- Trợ lý hỏi đáp mặc định tắt. Khi bật chế độ `model`, câu hỏi và các đoạn trích đã kiểm quyền được gửi tới endpoint mô hình do người vận hành chỉ định.
