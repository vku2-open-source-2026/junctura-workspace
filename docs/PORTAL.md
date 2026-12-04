<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Cổng Junctura Workspace (portal)

Ứng dụng giao diện của **Tầng 2**, không gian làm việc chung cho tổ chức nhiều đơn vị. Gồm hai phần:

- **Phần công khai** (`#/`, `#/hop-dong`, `#/quy-trinh`, `#/co-so`): Tầng 2 là gì, **thư viện loại hồ sơ** của cấu hình ngành đang cài (`#/hop-dong`, từng loại có sơ đồ quy trình, biểu mẫu, nhóm được phép và hạn xử lý), quy trình BPMN (`#/quy-trinh`) và các loại đơn vị (`#/co-so`). Nội dung lấy lúc chạy từ `GET /api/pack` — không nhãn cấu hình ngành nào được ghim vào bản build.
- **Không gian làm việc** (cần đăng nhập Junctura, OIDC + PKCE; client công khai do `OIDC_WEB_CLIENT_ID` đặt tên ở chế độ mặc định, hoặc client ứng dụng đã đăng ký ở `same-client`), với các chức năng:
  - **H · Con người số, Làm việc** (`#/lam-viec`): việc hôm nay của đơn vị, bảng tin của đơn vị điều phối, danh bạ liên thông (`/v1/directory`), kho tài liệu đơn vị (`#/lam-viec/tai-lieu`: tải lên có quét mã độc, nhãn, liên kết hồ sơ, chia sẻ chỉ đọc), tìm kiếm hợp nhất (`#/lam-viec/tim-kiem`: hồ sơ, bảng tin và tài liệu trong phạm vi quyền đọc), và trợ lý hỏi đáp tuỳ chọn (`#/lam-viec/tro-ly`: tắt mặc định; khi bật chỉ trả lời từ bảng tin và tài liệu người hỏi được đọc, luôn kèm nguồn).
  - **P · Quy trình số, Hồ sơ** (`#/ho-so`): mở hồ sơ theo biểu mẫu mở của cấu hình ngành, hoàn tất bước, trao đổi và tệp đính kèm. Chạy trên API workflow của Tầng 1; hồ sơ không chứa dữ liệu chuyên môn.
  - **D · Dữ liệu số, Điều hành** (`#/dieu-hanh`): số liệu sống: số hồ sơ theo trạng thái, loại, đơn vị gửi, đơn vị nhận và ngày bắt đầu lấy từ aggregate workflow execution của DX-OS kèm nguồn truy vấn tái lập được và xuất CSV UTF-8; hồ sơ chờ theo đơn vị, thời gian xử lý, trao đổi dữ liệu, đối soát audit (lọc đơn vị/hành động/đối tượng/thời gian, xác minh chuỗi băm, tải NDJSON kèm đầu chuỗi), hậu kiểm truy cập ngoại lệ của đơn vị quản lý (`#/dieu-hanh/hau-kiem`: hàng đợi, lý do truy cập, kết luận và người xử lý), bản đồ dữ liệu của từng đơn vị (chỉ số đếm, không nội dung), luồng quy trình giữa các loại đơn vị.
  - **I · Trí tuệ số**: mới có trợ lý hỏi đáp tuỳ chọn, tắt mặc định; khi bật, câu trả lời chỉ dựa trên bảng tin và tài liệu người hỏi được đọc và luôn kèm nguồn. Các phần trí tuệ số khác làm sau.

  Trang đối soát audit vẫn cần quyền `audit.read` mà `demo:setup` cấp cho tài khoản nhân viên. Bảng tin mới dùng `same-client` để đổi token qua DX-OS. Quyền đọc Danh bạ phụ thuộc DX-OS và bản tham chiếu hiện từ chối bearer ủy quyền ở route này. Trang đối soát audit gọi `GET /api/audit/events`, `POST /api/audit/verify` và `GET /api/audit/export` của backend; backend chuyển tiếp đúng bộ lọc `unit`/`action`/`actor`/`subjectId`/`from`/`to` (trên route đối soát, `unit` là bộ lọc DX-OS; người thuộc nhiều đơn vị chọn đơn vị cổng bằng `portalUnit`) và luôn dùng bearer của người gọi, nên người thiếu `audit.read` nhận 403 và thấy trang từ chối rõ ràng. Trang Điều hành đọc `GET /api/operations/summary` (aggregate workflow execution bằng bearer ủy quyền đổi qua `POST /v1/token-exchange`, nhãn loại hồ sơ ánh xạ từ `definitionKey` theo cấu hình ngành); CSV được dựng từ đúng các dòng đang hiển thị nên số trong tệp luôn khớp màn hình. Link cũ `#/dieu-phoi` chuyển về `#/lam-viec`.

  Danh tính nhân viên lấy từ DX-OS, không từ dữ liệu mẫu nào: backend gọi `GET /v1/identity` của Tầng 1 bằng **bearer người dùng của chính người gọi** (không dùng `identity()` của SDK — lệnh đó xác thực bằng ứng dụng — và không dùng lệnh liệt kê danh bạ của quản trị viên; không có fallback). Cổng nhận `tenantId`, `units`, `unitPaths` và `groups` đã xác minh; tenant phải khớp `JUNCTURA_TENANT`, `sub` của token đã xác minh phải không rỗng và phải khớp **chính xác** `subject` của phản hồi (lệch là 403, không cấp tư cách hay truy cập nào), và mỗi mục `unitPaths` phải ghép đúng mã đơn vị đã quảng bá với đúng đường dẫn `/{tenant}/{unit}` — phản hồi mâu thuẫn là sai hình dạng (503), không cấp truy cập. Đơn vị cổng là đơn vị đã xác minh của người gọi thuộc tenant đó: nếu tư cách thành viên chứa đúng **một** đơn vị thì đó là đơn vị cổng; người thuộc **nhiều đơn vị** phải chọn rõ qua `?unit=` (chỉ nhận khi tư cách thành viên đã xác minh cho phép), còn thiếu đơn vị, đơn vị lạ hay nhiều đơn vị không chọn đều bị từ chối (403, fail-closed xác định, không phụ thuộc thứ tự). Không có danh sách mã đơn vị ghim sẵn: nhân viên của ngành nào cũng vào được qua tư cách đã xác minh của chính họ; một triển khai muốn giới hạn thì cấu hình tập đơn vị chấp nhận. Phản hồi sai hình dạng hay lõi không truy cập được là 503 `junctura_unavailable`, tách biệt với 401/403. Quyền đăng bảng tin giữ nguyên như trước: cần nhóm đã xác minh `/so-y-te/ban-tin` (chính sách rộng hơn là việc riêng).

  Menu gồm **Việc của tôi** (Việc hôm nay, Hồ sơ, Mở hồ sơ mới nếu có quyền và Trợ lý nếu bật), **Trao đổi** (Bảng tin, Tài liệu, Danh bạ) và **Điều hành** (các mục theo quyền). Ô tìm kiếm ở trên cùng và liên kết cũ `#/lam-viec/tim-kiem` vẫn mở trang tìm kiếm.

  **Việc hôm nay** mở đầu bằng họ tên từ `GET /api/me`, vai trò ở đơn vị đang chọn và tên đơn vị. Tiếp theo là việc của bạn và nhóm (danh sách hoặc Kanban), hồ sơ đơn vị đã mở, tin mới, rồi hướng dẫn **Bắt đầu từ đây** có thể ẩn hoặc mở lại. Với hồ sơ same-client, mỗi dòng có loại hồ sơ, tiêu đề nếu có, đơn vị nhận, tình trạng xử lý và ngày cập nhật. Giao diện đọc các trang đơn vị từ `GET /api/directory?type=units` một lần mỗi phiên và dùng lại tên trên các trang. Khi thiếu tên hoặc bị từ chối đọc Danh bạ, giao diện dùng mã đơn vị.

  Quyền hành động trên cấu hình ngành được đối chiếu với **đơn vị đã chọn**: `GET /api/me` trả các nhóm đã xác minh, và giao diện chỉ đếm nhóm của đúng đơn vị đó (`/{đơn-vị}/{nhóm}`) khi so với nhóm vai trò trong cấu hình ngành — nhóm của đơn vị khác trong tư cách thành viên không mở được quyền nào. Người dùng cuối không đăng nhập ở đây: họ dùng ứng dụng riêng của Tầng 3. Chuỗi giao diện tiếng Việt nằm trong `app/src/strings.ts` và `app/src/desk/strings.ts`; nhãn của cấu hình ngành (loại hồ sơ, quy trình, nhóm, biểu mẫu) đến từ cấu hình ngành.

## Ranh giới với MyHealth cho cấu hình Y tế

- **Workspace là nơi làm việc của người trong tổ chức.** Workspace không có trang quản lý đồng thuận hay nhật ký truy cập của chủ dữ liệu; việc đó thuộc ứng dụng của chủ dữ liệu ở Tầng 3.
- **MyHealth là ứng dụng Tầng 3 dành cho người dùng cuối của cấu hình Y tế.** Bệnh nhân và người dùng cuối quản lý dữ liệu, đồng thuận và lịch sử truy cập của mình trong MyHealth, không đăng nhập vào Workspace. Với cùng một chủ thể, MyHealth và Workspace dùng chung họ `/v1/me/*` của DX-OS; lõi quyết định quyền theo token đã xác minh, không bên nào thay mặt bên kia hay sao chép dữ liệu.
- **Phần còn thiếu thuộc về lõi, không thuộc Workspace.** API khám phá năng lực/ứng dụng và phản hồi truy cập ngoại lệ chưa được lõi phục vụ, ghi ở [API.md](API.md#khoảng-trống-dx-os-cho-v1me). Đồng thuận tài nguyên và yêu cầu đồng thuận chờ đã có trong hợp đồng pinned và lõi nhưng thuộc luồng trực tiếp của ứng dụng chủ thể (MyHealth), nên #24 không mở lại; Workspace không tự đặt endpoint và không thay MyHealth làm cổng dữ liệu bệnh nhân.

## Dữ liệu công khai của cấu hình ngành (`GET /api/pack`)

Đúng một tuyến công khai, chỉ đọc: phép chiếu trắng danh sách của cấu hình ngành đã cài (`server/pack-projection.mjs`) — tên và phiên bản cấu hình ngành, nhóm vai trò, loại đơn vị, loại hồ sơ, biểu mẫu mở, bước xử lý với hạn và quyết định, và **sơ đồ quy trình dạng nút–cạnh** đã dựng sẵn phía máy chủ (không gửi XML thô; chú thích trong BPMN và biểu thức điều kiện nội bộ không bao giờ rời máy chủ, nhãn nhánh lấy từ quyết định của biểu mẫu). Điểm này cố tình công khai vì `pack.json` là cấu hình dùng chung của ngành theo đặc tả cấu hình ngành — chính là nội dung các trang công khai trình bày; nó không chứa dữ liệu người dùng. Được loại ra: `units.json` (dữ liệu cài đặt mẫu), mọi trường ngoài trắng danh sách, và mọi thứ về người gọi. Cấu hình ngành thiếu hoặc hỏng làm backend **từ chối khởi động**; khi trình duyệt không tải được phép chiếu, giao diện hiển thị trạng thái lỗi thấy được với nút tải lại, không bao giờ treo ở trạng thái đang tải hay lặng lẽ dùng nhãn mặc định của một cấu hình ngành khác. Mọi tuyến khác (`/api/me`, bảng tin, ghi chú, tệp) vẫn cần token đã xác minh như cũ.

Landing trước đây liệt kê các ứng dụng Tầng 3 của kế hoạch demo Health; đặc tả cấu hình ngành v1 không khai báo danh sách ứng dụng, nên mục "các loại đơn vị tham gia" giờ liệt kê `unitTypes` của cấu hình ngành — thay đổi này là cố ý, không có danh sách ứng dụng lấy từ repo khác.

## Cấp tư cách thành viên (provisioning)

Mỗi tài khoản nhân viên phải được thêm vào đơn vị của mình qua **API Directory của DX-OS** (`POST /v1/directory/units/{unit}/members` bằng bearer ứng dụng backend), ví dụ `tram-y-te`, `benh-vien` cho cấu hình Y tế hoặc `truong`, `phong-giao-duc` cho cấu hình Giáo dục. Người đăng bảng tin cần đơn vị `so-y-te` **và** nhóm `ban-tin` của đơn vị đó. Khi triển khai thật, thay tài khoản mẫu bằng người dùng thật của tenant và cấp thành viên theo cùng cách; backend không đọc `seed/` lúc chạy.

## Backend (`server/`)

Backend Cổng (`/api`, cùng origin, Node 24, `node:http` và `@junctura/server-client`) lưu dữ liệu ở Tầng 1. Bảng tin mới dùng `ws_notices` qua bearer ủy quyền. Route bảng tin cũ dùng `bang-tin`. Kho tài liệu đơn vị dùng `ws_unit_documents` và `/v2/objects`: danh tính và đơn vị được xác minh bằng bearer ủy quyền, bản ghi app-owned và object đọc/ghi bằng credential backend; metadata tạo `pending`, object tải lên với `recordRef`, rồi bản ghi chuyển `available` sau khi quét sạch. Mỗi tài liệu thuộc đúng một đơn vị sở hữu, và đơn vị sở hữu có thể chia sẻ chỉ đọc với một đơn vị đã cài; nhãn và liên kết hồ sơ nằm trong metadata. Ở chế độ same-client, quyền tham gia hồ sơ được kiểm bằng bearer ủy quyền; ghi chú và metadata tệp hồ sơ dùng `ws_case_notes` và `ws_case_files` qua credential backend (bản ghi app-owned, không chia theo đơn vị) để cả hai đơn vị tham gia thấy cùng dòng thời gian. Metadata tệp được tạo `pending`, object tải lên `/v2/objects` với `recordRef` trỏ bản ghi metadata, rồi bản ghi mới chuyển `available` sau khi quét sạch. Hai route cũ `/api/ho-so/{executionId}/ghi-chu` và `/api/ho-so/{executionId}/tep` vẫn dùng `ghi-chu`/`tep-dinh-kem` cho chế độ public-client cũ. Xác thực bằng token người dùng (RS256 qua JWKS, kiểm `iss`/`exp`/`azp`) với `health-portal-web` ở chế độ mặc định, hoặc client ứng dụng đã đăng ký khi bật `same-client`. Người dùng ngoài phạm vi nhân viên nhận 403. Tác giả đến từ danh tính đã xác minh. Xem [hợp đồng API](API.md) để biết giới hạn phân phối tin và đọc danh bạ. Bản `@junctura/server-client` đang ghim không có tham số `userToken`, nên các lượt đọc thay mặt người dùng (danh tính, execution, audit) đi qua `server/core-user.mjs`: chỉ đường dẫn `/v1`/`/v2` cố định, luôn gắn bearer của chính người gọi, không bao giờ dùng định danh app hay nhận tenant/app từ trình duyệt. Riêng báo cáo Điều hành đổi token người gọi qua `POST /v1/token-exchange` bằng credential app rồi đọc aggregate bằng bearer ủy quyền ngắn hạn, không fallback về bearer người gọi hay bearer backend.

| Biến môi trường | Ý nghĩa |
| --- | --- |
| `PORT`, `HOST` | Lắng nghe, mặc định `127.0.0.1:5190` |
| `JUNCTURA_URL` | Gateway Tầng 1 (HTTPS, hoặc HTTP loopback khi dev) |
| `JUNCTURA_APP_CLIENT_ID`, `JUNCTURA_APP_CLIENT_SECRET` | Client backend của ứng dụng `junctura-health-portal` (do `demo:setup` của Junctura Health cấp); ở chế độ `same-client`, broker dùng chính client này ở phía máy chủ để đổi mã authorization code |
| `OIDC_PORTAL_MODE` | Tuỳ chọn: đặt đúng `same-client` để trình duyệt đổi mã authorization code qua broker cùng origin `POST /api/auth/token`. **Bỏ hẳn biến** để giữ chế độ public client mặc định (gọi endpoint token của issuer qua proxy `/identity`). Mọi giá trị đã đặt khác `same-client`, kể cả chuỗi rỗng, là lỗi cấu hình và backend dừng ngay khi khởi động. |
| `OIDC_PORTAL_ORIGIN` | Bắt buộc khi bật `same-client`: origin chính xác của cổng (ví dụ `https://health.example.org`, không kèm đường dẫn); request tới broker phải có `Origin` khớp chính xác |
| `OIDC_PORTAL_REDIRECT_URI` | Bắt buộc khi bật `same-client`: redirect URI chính xác đã đăng ký với client, khớp URL trình duyệt quay về sau đăng nhập (ví dụ `https://health.example.org/`) |
| `JUNCTURA_TENANT` | Tenant mà danh tính đã xác minh phải thuộc (tệp env do `demo:setup` tạo đã mang sẵn) |
| `JUNCTURA_PACK_DIR` | **Bắt buộc**, không có mặc định: thư mục cấu hình ngành đã cài để phục vụ `GET /api/pack`, ví dụ `examples/packs/education` hoặc `examples/packs/health` (hoặc cấu hình ngành khác theo đặc tả). Thiếu biến hoặc cấu hình ngành hỏng làm backend dừng. |
| `OIDC_WEB_CLIENT_ID` | Bắt buộc ở chế độ public client mặc định (không đặt `OIDC_PORTAL_MODE`): `azp` mà token của trình duyệt phải mang. Không dùng ở `same-client`, nơi client ứng dụng tự là client công khai. |
| `JUNCTURA_WORKSPACE_ADMINS` | Tuỳ chọn: tên đăng nhập của những người quản trị Workspace đầu tiên, cách nhau bằng dấu phẩy. Họ có quyền `roles.manage` để cấp vai trò (xem [ROLES.md](ROLES.md)); quyền đăng bảng tin đi theo vai trò đã cấp, không còn theo đơn vị và nhóm cấu hình. Không đặt và chưa cấp vai trò nào thì bảng tin chỉ đọc (`POST /api/notices` trả 403). |
| `JUNCTURA_ASSISTANT_ENABLED` | Tuỳ chọn, mặc định tắt: chỉ `true` mới bật trợ lý hỏi đáp; `false` hoặc bỏ hẳn là tắt. Giá trị khác làm backend dừng. Khi tắt, `POST /api/assistant/ask` trả 404 `feature_disabled`, giao diện ẩn trang và menu. |
| `JUNCTURA_ASSISTANT_URL` | Bắt buộc khi bật trợ lý: endpoint chat-completions tương thích OpenAI do người vận hành cấu hình; trình duyệt không bao giờ nhận hay gửi URL này. |
| `JUNCTURA_ASSISTANT_MODEL` | Bắt buộc khi bật trợ lý: tên mô hình gửi tới endpoint. |
| `JUNCTURA_ASSISTANT_API_KEY` | Tuỳ chọn khi bật: khoá gửi tới endpoint mô hình; không ghi log, không trả về trình duyệt. |
| `JUNCTURA_ASSISTANT_TIMEOUT_MS` | Tuỳ chọn khi bật: thời gian chờ endpoint mô hình, mặc định 15000 ms (1–120000). Lỗi hoặc hết giờ trả 503 `assistant_unavailable`, không có câu trả lời một nửa. |
| `JUNCTURA_TRUST_PROXY` | Tuỳ chọn, mặc định `false`. Đặt `true` khi API chạy sau reverse proxy (Caddy): giới hạn tần suất theo địa chỉ lấy hop cuối của `X-Forwarded-For` do proxy tự thêm. Không đặt khi API mở thẳng ra Internet, vì client có thể giả header. |
| `JUNCTURA_RATE_LIMIT_SESSION` | Tuỳ chọn, mặc định 600: số yêu cầu mỗi phút cho một phiên (băm của bearer token, không lưu token). |
| `JUNCTURA_RATE_LIMIT_ADDRESS` | Tuỳ chọn, mặc định 300: số yêu cầu mỗi phút cho một địa chỉ khi chưa có token (ví dụ `/api/pack`). |
| `JUNCTURA_RATE_LIMIT_FAILURES` | Tuỳ chọn, mặc định 60: số lần xác thực thất bại mỗi phút từ một địa chỉ trước khi bị khóa tạm. Vượt giới hạn trả 429 `rate_limited` kèm `Retry-After`. |
| `OIDC_ISSUER` | Issuer mà token phải mang trong `iss` (mặc định lấy `JUNCTURA_ISSUER`) |
| `OIDC_KEYS_URL` | Tuỳ chọn: nơi lấy JWKS khi issuer không truy cập được từ trong container |

Chế độ `same-client` là tuỳ chọn bật rõ ràng, không phải mặc định: `OIDC_ISSUER` (hoặc `JUNCTURA_ISSUER`) vẫn là issuer dùng cho đăng nhập/đăng xuất, `JUNCTURA_APP_CLIENT_ID`/`JUNCTURA_APP_CLIENT_SECRET` là client backend đã đăng ký, và `OIDC_PORTAL_REDIRECT_URI` phải trùng khớp URL quay về của cổng. Không có secret nào trong `config.json` hay bundle trình duyệt; trình duyệt chỉ gọi broker cùng origin.

Broker chỉ nhận grant `authorization_code` + PKCE (các grant khác, kể cả `refresh_token`, bị từ chối 400 `unsupported_grant_type`) và chỉ đổi mã; nó không trả `refresh_token` hay `refresh_expires_in` kể cả khi upstream có. DX-OS ổn định cố ý không cấp refresh token cho client ứng dụng đã đăng ký (`use.refresh.tokens=false`) để giữ chính sách grant/assignment đã áp dụng, nên không có cơ chế làm mới ẩn: broker trả access token ngắn hạn kèm thời hạn (`expires_in`) và `id_token` dùng cho đăng xuất. Khi access token hết hạn, yêu cầu API nhận 401, phiên trong bộ nhớ bị xoá và cổng trình bày đăng nhập lại — không tự thử làm mới. Phạm vi này không thêm scope API hay thay đổi API nào.

Tệp công khai `config.json` vẫn giữ `juncturaUrl`, `issuer`, `clientId`. **Thiếu `oidcMode` là hợp lệ** và giữ chế độ public client cũ (chế độ public client dùng `clientId` trùng `OIDC_WEB_CLIENT_ID` và không đặt `oidcMode`). Bật broker bằng cách thêm `"oidcMode": "same-client"`. Ở chế độ này, `clientId` công khai phải trùng **chính xác** `JUNCTURA_APP_CLIENT_ID`, `issuer` phải trùng **chính xác** `OIDC_ISSUER`, và client confidential đã đăng ký phải hỗ trợ luồng authorization-code + PKCE tiêu chuẩn cùng thông tin đăng nhập service account, với redirect URI chính xác; việc cấp refresh token cho client ứng dụng đã đăng ký vẫn theo hành vi đăng ký hiện có của DX-OS (không bật thêm). Một giá trị `oidcMode` sai hình dạng (không phải `undefined` hay `"same-client"`) làm giao diện coi `config.json` là hỏng và rơi về cấu hình mặc định như trước.

`config.json` có thể thêm `provenance` với `consoleUrl` là URL HTTP(S) của Console và `ownerAppId` là UUID đăng ký của Workspace trong Junctura. Khi cả hai hợp lệ, nút **Xem nguồn gốc** xuất hiện ở chi tiết tài liệu đơn vị và trong hộp thoại chi tiết ghi chú, tệp đính kèm ở chế độ `same-client`. Nếu thiếu hoặc sai một giá trị, cổng bỏ qua mục `provenance` và tiếp tục dùng các thiết lập còn lại.

Thiết lập cho người vận hành (không đưa credential vào trình duyệt):

1. Trong tệp env hiện có (`.junctura/portal-api.env` khi dev, hoặc tệp do `PORTAL_API_ENV_FILE` chỉ định cho Compose), đặt `OIDC_PORTAL_MODE=same-client`, `OIDC_PORTAL_ORIGIN` và `OIDC_PORTAL_REDIRECT_URI`; giữ `JUNCTURA_APP_CLIENT_ID`/`JUNCTURA_APP_CLIENT_SECRET` và `OIDC_ISSUER` (hoặc `JUNCTURA_ISSUER`) trùng với client/issuer đã đăng ký.
2. Trong `config.json` công khai, đặt `clientId` đúng bằng `JUNCTURA_APP_CLIENT_ID`, `issuer` đúng bằng `OIDC_ISSUER` và thêm `"oidcMode": "same-client"`; bỏ `oidcMode` để giữ public client cũ.
3. Đăng ký redirect URI chính xác đó với client confidential và bảo đảm client hỗ trợ authorization-code + PKCE cùng service account credentials.

## Chạy dev

Từ thư mục gốc Workspace, dùng Node 24 (phiên bản CI nằm trong `.node-version`). Giao diện build được **chỉ từ kho này** (`packages/ui` + `app`): không cần checkout Junctura Health để chạy cổng. Checkout Health ghim (`.junctura-health-version`, hiện là Health PR #47 `a8917031…`) chỉ còn là đầu vào của CI để kiểm cấu hình Y tế thật qua `scripts/check-health-pack.mjs`.

```sh
npm --prefix packages/ui ci
npm --prefix server ci
npm --prefix app ci
npm --prefix app run dev
```

Giao diện mở tại http://localhost:5180 và nạp phép chiếu cấu hình ngành qua `GET /api/pack` của backend (Vite chuyển tiếp `/api` tới `http://127.0.0.1:5190`), nên trang công khai hiện cấu hình ngành ngay cả khi chưa đăng nhập. Để đăng nhập và dùng các trang gọi API, chạy Junctura DX-OS rồi dùng `npm run demo:setup` trong checkout Junctura Health để đăng ký ứng dụng. Sao chép tệp `.junctura/demo/junctura-health-portal.env` mà lệnh tạo ở repo Health vào `.junctura/portal-api.env` ở Workspace. Thêm `JUNCTURA_PACK_DIR` (và `OIDC_WEB_CLIENT_ID` nếu không dùng `same-client`) vào tệp đó, rồi chạy backend bằng `node --env-file=.junctura/portal-api.env server/main.mjs`.

Đổi cấu hình ngành đang trình bày bằng cấu hình backend: `JUNCTURA_PACK_DIR=examples/packs/education node --env-file=.junctura/portal-api.env server/main.mjs`. Bản build giao diện giữ nguyên — cùng một bundle hiển thị cấu hình ngành khác ngay sau khi backend đổi cấu hình và tải lại trang.

```sh
npm --prefix server test
npm --prefix app run typecheck
npm --prefix app test
npm --prefix app run build
```

### Kiểm tra nhanh không cần stack

Chỉ để xác nhận bản cài chạy được và `GET /api/pack` đọc đúng cấu hình ngành trên đĩa; các trang cần đăng nhập vẫn cần DX-OS. Đặt giá trị giả cho các biến bắt buộc, bind một cổng riêng rồi dừng ngay sau khi đọc:

```sh
PORT=5391 \
JUNCTURA_URL=http://127.0.0.1:18080 \
OIDC_ISSUER=http://127.0.0.1:18080/identity \
JUNCTURA_APP_CLIENT_ID=check JUNCTURA_APP_CLIENT_SECRET=check \
OIDC_WEB_CLIENT_ID=check-web JUNCTURA_PACK_DIR=examples/packs/education \
JUNCTURA_TENANT=demo node server/main.mjs &
server_pid=$!
curl --retry 20 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:5391/api/pack
kill "$server_pid"
```

Cấu hình giả này không dùng để triển khai; chỉ route công khai `/api/pack` được kiểm và không có lượt gọi DX-OS.

## Docker

Trong tệp `.junctura/portal-api.env`, đặt `JUNCTURA_URL` là địa chỉ HTTPS của DX-OS mà container truy cập được. Ảnh container chép sẵn các cấu hình mẫu và đặt `JUNCTURA_PACK_DIR=/workspace/examples/packs/health`; đặt `JUNCTURA_PACK_DIR` trong tệp env để chọn cấu hình ngành khác (ví dụ `/workspace/examples/packs/education`). Đặt thêm `JUNCTURA_WORKSPACE_ADMINS` (tên đăng nhập người quản trị đầu tiên) để có người cấp vai trò đăng bảng tin. Có thể chỉ định tệp cấu hình khác qua `PORTAL_API_ENV_FILE`. Nếu cần, đặt `JUNCTURA_UPSTREAM` cho Caddy.

```sh
docker compose up -d --build
```

`compose.yaml` mặc định chỉ mở cổng trên `127.0.0.1` (đổi bằng `PORTAL_BIND`), vì bản chạy thật luôn đứng sau một reverse proxy có TLS. `Caddyfile` phục vụ tệp tĩnh của `dist/` và chuyển `/v1/*`, `/identity/*` tới stack Junctura (`JUNCTURA_UPSTREAM`), nên trình duyệt chỉ nói chuyện với một origin và CSP `connect-src 'self'` giữ được; trang quản trị Keycloak (`/identity/admin`) bị chặn. CSP `style-src` cho phép `unsafe-inline` cho các kiểu nội tuyến của React; ngoài ra chỉ còn `self`.

## Triển khai trên subdomain

Ví dụ `workspace.junctura.studio`, cùng máy với stack Junctura và Caddy hệ thống:

1. DNS: bản ghi `A` cho `workspace.<domain>` (hoặc wildcard `*.<domain>`) trỏ về máy chủ.
2. Chạy cổng: `docker compose up -d --build`.
3. Thêm site vào Caddy hệ thống, Caddy tự xin chứng chỉ TLS:

   ```caddy
   workspace.junctura.studio {
     reverse_proxy 127.0.0.1:5180
   }
   ```

   Với stack demo Health: web app của từng cơ sở theo cùng mẫu — `clinic.junctura.studio` tới cổng `5181`, `hospital` `5182`, `myhealth` `5183`, `pharmacy` `5184`, `insurance` `5185`. `health.<domain>` dành cho trang giới thiệu Junctura Health (Tầng 3). Origin `https://workspace.<domain>` của Workspace được `scripts/acceptance-setup.mjs --portal-origin` đăng ký cho client của Workspace.
4. Đăng ký origin cho cổng và các ứng dụng bằng `npm --prefix .junctura-health run demo:setup -- --tenant <tenant> --domain junctura.studio` (lệnh demo:setup của Health vẫn dùng cho stack demo Health).
