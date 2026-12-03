<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Quyết định #43 — Tìm hồ sơ theo quyền tham gia và xử lý gửi lại

Quyết định này chốt cách hai bên tìm cùng một hồ sơ và dùng fixture để kiểm cách định tuyến. Phần tích hợp API và giao diện thuộc [Workspace #15](https://github.com/vku2-open-source-2026/junctura-workspace/issues/15). [Workspace #43](https://github.com/vku2-open-source-2026/junctura-workspace/issues/43)

Nền tảng: các lệnh execution ủy quyền mới của lõi theo [DX-OS #116](https://github.com/vku2-open-source-2026/junctura-dxos/issues/116) (issue còn mở, chưa hợp nhất vào repo này) — `POST /v1/workflows/executions` (**mở** hồ sơ, nhận `definitionId` chuỗi định nghĩa engine, `input`, `unit` — đơn vị định tuyến mặc định lưu bền, `taskUnits` ghi đè từng bước, `dueInDays` 1–90 hoặc `dueAt`, bắt buộc `Idempotency-Key` UUID) và `GET /v1/workflows/executions` (danh sách theo `caseId`, `status`, `limit` 1–100 mặc định 20, `cursor`; trả `{items, limit, nextCursor}`; mỗi item gồm `caseId`, `id`, `definition {id,key,name,version}`, `status`, `dueAt`, `startedAt`, `updatedAt`, `senderUnit`, `receiverUnit`). Lịch sử chuẩn vẫn ở `GET /v1/workflows/executions/{id}/history`.

## Quyết định

**D1 — Execution là bản ghi chuẩn.** Workspace đọc trạng thái, hạn và dòng bước từ workflow execution của DX-OS. Cùng một execution ID và caseId được dùng khi hai bên mở chi tiết.

**D2 — Danh sách và tra cứu `caseId` theo phạm vi tham gia.** Cả liệt kê lẫn lọc đúng UUID `caseId` đi qua cùng một route `GET /v1/workflows/executions` có kiểm phạm vi: PostgreSQL chọn trước các bên tham gia hiện hành của app/client/tenant/đơn vị/nhóm, sau đó mới phân trang theo thời điểm tạo và UUID. Với #15, Workspace same-client chỉ dùng route này để liệt kê và tra cứu — không đường tra cứu `caseId` nào vượt ra ngoài phạm vi tham gia của người gọi. Vì `status` lấy từ Flowable sau khi chọn tham gia, một trang lọc rỗng vẫn có thể mang `nextCursor` — bên tiêu dùng phải cuốn đến `nextCursor: null` rồi mới kết luận "không có việc".

**D3 — Hai bên thấy cùng một execution dưới token của mỗi người.** Các bên tham gia chốt ngay lúc mở: `senderUnit` là đơn vị gửi đã xác minh của người mở, còn `receiverUnit` là đơn vị định tuyến mặc định được cung cấp lúc mở và lưu bền (`unit` trong thân lệnh); `taskUnits` ghi đè bên tham gia của từng bước — trong cả hai gói kiểm chứng, bước cuối trả về đơn vị gửi (BPMN kết thúc tại trạm/trường), nên bước đó cần override tường minh, còn bước không override thì mặc định là đơn vị nhận. Người gửi và người nhận gọi bằng token người dùng của chính mình (đổi bearer ủy quyền ngắn hạn qua `POST /v1/token-exchange`, [docs/API.md](../API.md#định-danh-và-chuyển-tiếp-quyền)), lõi kiểm tư cách tham gia của từng người rồi trả về **cùng một** execution — cùng `caseId`, cùng `id` engine, cùng `status`. Không ai thấy qua token người khác; không có fallback bearer ứng dụng tùy tiện cho các lệnh này. Nhãn, vai trò, loại đơn vị, biểu mẫu và hạn lấy từ gói đã cài. Khi quyền không đủ hoặc không xác minh được, Workspace trả lỗi hoặc tập rỗng theo kết quả đã kiểm của DX-OS, không mở rộng phạm vi bằng bearer ứng dụng, dữ liệu gương hay tenant/app ID do caller truyền.

**D4 — Nguồn danh sách của #15.** Workspace dùng danh sách theo quyền tham gia của DX-OS cho cả Cổng ở chế độ same-client và API Tầng 3, không cần bản sao `ws_cases` xuyên đơn vị, bản chiếu danh sách riêng hay kho dữ liệu cục bộ. Quyết định này thay đề xuất dùng bản chiếu `ws_cases` trong bảng nguồn dữ liệu và khoảng trống #1 của [docs/API.md](../API.md#nguồn-dữ-liệu-và-thứ-tự-ưu-tiên) cùng bảng lưu hồ sơ trong [kế hoạch](../PLAN.md#gói-ngành-và-dữ-liệu). Phần liên kết ghi chú và tệp vào hồ sơ thuộc [Workspace #17](https://github.com/vku2-open-source-2026/junctura-workspace/issues/17).

**D5 — Phát lại phục hồi sau khi chuyển giao dở dang.** Khi 503 `junctura_unavailable` với kết quả không xác định, app Tầng 3 gửi lại **đúng key `Idempotency-Key` UUID và đúng thân yêu cầu**: nếu lệnh gốc đã xong thì nhận lại biên nhận gốc (`caseId`/`dueAt`) và vẫn chỉ một execution; nếu chưa thì lệnh gốc được thực hiện một lần. Mỗi lần thử lại đều đi qua token người dùng như lần đầu — không bao giờ đổi sang bearer ứng dụng để "cứu" lệnh gửi. Theo hợp đồng API Workspace, cùng key với thân khác bị từ chối. [API Workspace về idempotency](../API.md#idempotency)

## Ma trận quyền

Ma trận áp dụng cho một hồ sơ cụ thể. Quyền đọc của bên nhận đến từ nhóm ứng viên được định tuyến tới đơn vị đã xác minh, theo tư cách tham gia hiện hành. Vai trò của bước đang xử lý điều khiển quyền thực hiện bước. Quyền mở hồ sơ và quyền đọc hồ sơ được kiểm riêng. Mọi ô đều theo cùng nguyên tắc: token người dùng → bearer ủy quyền → lõi kiểm tenant, đơn vị, nhóm cho từng lời gọi; mã tenant/app trong header hay thân không bao giờ tạo quyền.

| Người gọi | `POST …/executions` (mở) | `GET …/executions` (liệt kê) | `GET …/executions?caseId=` | `GET …/executions/{id}` | `GET …/executions/{id}/history` | Bằng chứng |
| --- | --- | --- | --- | --- | --- | --- |
| Thành viên đơn vị gửi đủ nhóm `open.role` (VD: `y-ta` tại Trạm Y tế xã Y, nhóm `y-ta` của gói Y tế) | 201 biên nhận `caseId`/`dueAt` | 200, items trong tư cách gửi | 200, item cùng execution | 200, cùng execution | 200, lịch sử đầy đủ | Suite `integration/workflow-delegated.mjs` của [#116](https://github.com/vku2-open-source-2026/junctura-dxos/issues/116) (token người gửi) + xác minh độc lập 588/118 |
| Thành viên đơn vị nhận đủ nhóm bước (`receiverGroups` của bước hiện hành; VD: `y-ta` tại Bệnh viện X) | Từ chối — không phải bên gửi đã xác minh¹ | 200, items trong tư cách nhận | 200, cùng execution | 200, cùng execution | 200, lịch sử đầy đủ | Suite #116 (token người nhận) + xác minh độc lập 588/118 |
| Đồng nghiệp cùng đơn vị nhưng không thuộc phạm vi tham gia nào | Từ chối¹ | 200, không item khớp | 200, không item khớp | 404 | 404 | Suite #116 (cùng đơn vị không tham gia) |
| Token hợp lệ của app khác | Theo chính sách định nghĩa của app đó | 200, không item khớp | 200, không item khớp | 404 | 404 | Suite #116 và điều kiện ghép app/client trong migration 077 |
| Token từ tenant khác | Theo chính sách của tenant đó | Suite từ chối token trực tiếp. Truy vấn ủy quyền lọc theo tenant đã xác minh. | Không có kết quả chéo tenant | 404 cho ID hồ sơ của tenant gửi | Áp dụng cùng quyền với chi tiết | Suite #116 và migration 077 |
| Quyền gán đã bị thu hồi (token còn hợp lệ) | `403 not_assigned_to_app` | `403 not_assigned_to_app` | `403 not_assigned_to_app` | `403 not_assigned_to_app` | `403 not_assigned_to_app` | Suite #116 (thu hồi) + nguyên tắc lõi trong docs/API.md |
| Token hết hạn hoặc không hợp lệ | 401 | 401 | 401 | 401 | 401 | Hợp đồng xác thực |
| Backend Workspace | Chỉ giữ vai trò đổi token và sở hữu bản ghi `ws_*`; không tự quyết quyền, không xuất hiện trong yêu cầu của app Tầng 3 | | | | | docs/API.md (định danh và chuyển tiếp quyền) |

¹ Ô này chưa được suite thượng nguồn kích riêng — #15 phải đối chiếu khi nối runtime; luật gửi nằm ở lựa chọn bên tham gia của lõi (chỉ đơn vị gửi đã xác minh mở được).

## Bằng chứng

| Nguồn | Nội dung |
| --- | --- |
| [DX-OS #116](https://github.com/vku2-open-source-2026/junctura-dxos/issues/116) (issue thượng nguồn còn mở, chờ quy trình tích hợp của repo đó) | Hợp đồng excerpt của các lệnh execution ủy quyền như tóm tắt đầu trang |
| Suite tích hợp thượng nguồn `integration/workflow-delegated.mjs` của DX-OS | Chạy Keycloak và Flowable thật: token người gửi và người nhận tổng hợp, đồng nghiệp cùng đơn vị không tham gia, khác app, tenant lạ, thu hồi, phát lại, tra cứu đúng UUID, phân trang |
| Xác minh độc lập trên bản #116 đã rà (bằng chứng cục bộ thượng nguồn, ghi nhận cho #43) | 588 unit test và 118 phản hồi sống khớp hợp đồng Foundation trên 17 thao tác |
| Hợp đồng pinned `.junctura/dxos-reference/` (commit `3e0ce51…`, docs/API.md đối chiếu) | Khoảng trống #1 trước đây "không có lệnh liệt kê execution" — cơ sở của D4 |
| `.junctura-health-version` = `a8917031…` và `.junctura-health/pack/pack.json` | Gói Y tế ghim hiện hành: `chuyentuyen` (Trạm Y tế xã Y → Bệnh viện X, nhóm `y-ta`) — một trong hai quy trình kiểm chứng |
| `examples/packs/education/pack.json` (bản chạy được, v0.2.0) | `chuyentruong` (Tiểu học A1 → Phòng Giáo dục Huyện A, nhóm `hoc-vu` → `van-thu`) — quy trình kia |
| `scripts/check-health-pack.mjs` + CI | Xác minh ghim (full SHA, HEAD đúng bản ghim, tệp gói không có sửa cục bộ, khóa `chuyentuyen`/`thanhtoan` không trôi) trước khi dùng gói thật |

## Kiểm chứng hai gói

Bằng chứng fixture nằm ở `examples/api/delegated/` (education `chuyentruong`, health ghim `chuyentuyen`): mở bằng POST ủy quyền kèm `Idempotency-Key` và `taskUnits`, biên nhận rút gọn thành cặp khẳng định `caseId`/`dueAt`, trang liệt kê không lọc của người gửi sau khi gửi lại (đúng một execution, không còn cursor), tra cứu `caseId` của người nhận trả cùng execution, và phát lại cùng key/cùng thân trả lại biên nhận gốc. Fixture là bằng chứng thiết kế tĩnh — chúng **không chạy workflow sống**; nghiệm thu thật là việc #15 trên stack thật.

Kiểm bằng một lệnh, không mạng, tái dùng bộ đọc gói (`readPack`) và toàn bộ bằng chứng HEAD/ghim của helper có sẵn:

```sh
npm --prefix server ci   # ajv, saxes cho bộ đọc gói
node scripts/check-delegated-discovery.mjs
```

Lệnh dùng gói Y tế ghim khi `.junctura-health/pack` có mặt — `checkHealthCheckout` (scripts/check-health-pack.mjs) xác minh `.junctura-health-version`, HEAD đúng bản ghim, tệp gói không có sửa cục bộ và các khóa không trôi trước khi fixture được đối với gói thật — và báo `health: skipped` (Education vẫn verified) khi checkout ghim vắng, thay vì lấy gói nháp đứng thay. Checkout sai ghim, thiếu gói hoặc có sửa cục bộ báo lỗi. Kiểm tra là probe `node:assert/strict` trên **định tuyến thật**: người tham gia mỗi bước là ghi đè `taskUnits` tường minh của nó (fixture ghi đè bước cuối trả về đơn vị gửi: `thong-bao-ket-qua` → `truong-tieu-hoc-a1`, `phan-hoi-ket-qua` → `tram-y-te-y`), nếu không là đơn vị định tuyến mặc định, và cả hai phải thuộc `unitTypes` của bước; step id lạ và unit id lạ bị từ chối. Cùng với đó là trường bắt buộc của biểu mẫu mở, danh tính gửi/nhận theo loại đơn vị của gói, và đúng một lượt phát lại. Bộ kiểm hồi quy trong `server/tests/delegated-discovery.test.mjs` từ chối bước trả kết quả còn ở đơn vị nhận mặc định, ID engine khác ở phía nhận, cursor còn lại sau gửi lại, thân gửi lại lệch và `dueAt` bị đổi trong biên nhận. Thoát khác 0 kèm từng vi phạm. Lệnh này chạy tường minh, không nằm trong CI; CI tiếp tục xác minh ghim qua `node scripts/check-health-pack.mjs`, hợp đồng Tầng 3 qua `python scripts/check-api-contract.py`, và `npm --prefix server test` giữ kiểm hồi quy trong `server/tests/delegated-discovery.test.mjs`.

## Nghiệm thu trên stack thật

Trên stack có DX-OS #116 và migration 077, mở từng quy trình rồi bỏ phản hồi mở và gửi lại cùng key/thân. Kiểm đúng một execution, cùng `caseId`/`dueAt` ở biên nhận, hai người dùng thấy cùng `caseId`/`id` qua danh sách và tra cứu, và đọc chi tiết/lịch sử bằng token riêng. Kiểm bước đầu đi tới bên nhận và bước trả kết quả về bên gửi, các từ chối trong ma trận, trang lọc rỗng vẫn có cursor và việc không ghi bản sao `ws_cases`. Việc nối route, giao diện và cập nhật OpenAPI Tầng 3 thuộc [#15](https://github.com/vku2-open-source-2026/junctura-workspace/issues/15).

## Ngoài phạm vi

Giao diện người dùng chạy thật, route runtime và việc cập nhật `docs/contracts/workspace-api.openapi.json` theo lệnh mới: tất cả thuộc [#15](https://github.com/vku2-open-source-2026/junctura-workspace/issues/15). Bằng chứng upstream (suite và xác minh độc lập) tách khỏi kết quả của Workspace — Workspace chỉ dẫn tham chiếu.
