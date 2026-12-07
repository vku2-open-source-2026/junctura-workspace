<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Cổng Junctura Workspace (portal)

Cổng là giao diện của Tầng 2, không gian làm việc chung cho các tổ chức có nhiều đơn vị. Cổng có hai phần.

- **Phần công khai** (`#/`, `#/hop-dong`, `#/quy-trinh`, `#/co-so`) giới thiệu Tầng 2. Thư viện loại hồ sơ (`#/hop-dong`) hiển thị sơ đồ quy trình, biểu mẫu, nhóm được phép và hạn xử lý của từng loại trong cấu hình ngành đang cài. Người xem cũng có thể tra cứu quy trình BPMN (`#/quy-trinh`) và các loại đơn vị (`#/co-so`). Cổng lấy nội dung từ `GET /api/pack` lúc chạy. Bản build không gắn sẵn nhãn của cấu hình ngành nào.
- **Không gian làm việc** yêu cầu đăng nhập Junctura qua OIDC + PKCE. Chế độ mặc định dùng client công khai do `OIDC_WEB_CLIENT_ID` chỉ định. Chế độ `same-client` dùng client ứng dụng đã đăng ký.
  - **H · Con người số, Làm việc** (`#/lam-viec`) hiển thị việc hôm nay của đơn vị, bảng tin của đơn vị điều phối và danh bạ liên thông (`/v1/directory`). Trong kho tài liệu đơn vị (`#/lam-viec/tai-lieu`), người dùng có thể tải tệp lên, gắn nhãn, liên kết hồ sơ và chia sẻ chỉ đọc. Hệ thống quét mã độc cho tệp tải lên. Trang tìm kiếm hợp nhất (`#/lam-viec/tim-kiem`) tìm trong hồ sơ, bảng tin và tài liệu mà người dùng có quyền đọc. Trợ lý hỏi đáp (`#/lam-viec/tro-ly`) là tuỳ chọn và mặc định tắt. Khi bật, trợ lý chỉ dùng bảng tin và tài liệu người hỏi có quyền đọc và luôn dẫn nguồn.
  - **P · Quy trình số, Hồ sơ** (`#/ho-so`) cho phép người dùng mở hồ sơ theo biểu mẫu mở của cấu hình ngành. Người tham gia có thể hoàn tất các bước, trao đổi và đính kèm tệp. Trang dùng API workflow của Tầng 1. Hồ sơ không chứa dữ liệu chuyên môn.
  - **D · Dữ liệu số, Điều hành** (`#/dieu-hanh`) lấy số hồ sơ trực tiếp từ aggregate workflow execution của DX-OS. Số liệu được tổng hợp theo trạng thái, loại, đơn vị gửi, đơn vị nhận và ngày bắt đầu. Trang cung cấp nguồn để chạy lại truy vấn và cho phép xuất CSV UTF-8. Người dùng xem được hồ sơ chờ theo đơn vị, thời gian xử lý, trao đổi dữ liệu và luồng quy trình giữa các loại đơn vị. Bản đồ dữ liệu của từng đơn vị chỉ hiển thị số đếm. Khi đối soát audit, người dùng có thể lọc theo đơn vị, hành động, đối tượng và thời gian, xác minh chuỗi băm và tải NDJSON kèm đầu chuỗi. Trang hậu kiểm truy cập ngoại lệ của đơn vị quản lý (`#/dieu-hanh/hau-kiem`) hiển thị hàng đợi, lý do truy cập, kết luận và người xử lý.
  - **I · Trí tuệ số** hiện có trợ lý hỏi đáp tuỳ chọn, mặc định tắt. Khi bật, trợ lý chỉ trả lời dựa trên bảng tin và tài liệu người hỏi được đọc và luôn dẫn nguồn. Các phần trí tuệ số khác sẽ làm sau.

  Bảng tin mới dùng `same-client` để đổi token qua DX-OS. DX-OS quyết định quyền đọc Danh bạ. Bản tham chiếu hiện từ chối bearer ủy quyền trên route này.

  Trang đối soát audit cần quyền `audit.read`, do `demo:setup` cấp cho tài khoản nhân viên. Trang gọi `GET /api/audit/events`, `POST /api/audit/verify` và `GET /api/audit/export` của backend. Backend chuyển tiếp các bộ lọc `unit`/`action`/`actor`/`subjectId`/`from`/`to` và luôn dùng bearer của người gọi. Trên route đối soát, `unit` là bộ lọc của DX-OS. Người thuộc nhiều đơn vị chọn đơn vị cổng qua `portalUnit`. Người thiếu quyền `audit.read` nhận 403 và thấy trang thông báo từ chối truy cập.

  Trang Điều hành đọc `GET /api/operations/summary`. Backend dùng bearer ủy quyền đổi qua `POST /v1/token-exchange` để đọc aggregate workflow execution, rồi tra tên loại hồ sơ theo `definitionKey` trong cấu hình ngành. Trang xuất CSV từ chính các dòng đang hiển thị, nên số trong tệp khớp với màn hình. Link cũ `#/dieu-phoi` chuyển về `#/lam-viec`.

  Backend lấy danh tính nhân viên từ DX-OS bằng cách gọi `GET /v1/identity` của Tầng 1 với bearer của chính người gọi. Lệnh `identity()` của SDK xác thực bằng ứng dụng nên backend không dùng lệnh đó. Backend cũng không gọi lệnh liệt kê danh bạ của quản trị viên, không dùng dữ liệu mẫu và không có fallback.

  Cổng nhận `tenantId`, `units`, `unitPaths` và `groups` đã xác minh. Tenant phải khớp `JUNCTURA_TENANT`. Trường `sub` trong token đã xác minh phải có giá trị và khớp chính xác với `subject` trong phản hồi. Nếu lệch, cổng trả 403 và không cấp tư cách thành viên hay quyền truy cập. Mỗi mục `unitPaths` phải ghép đúng mã đơn vị đã khai báo với đường dẫn `/{tenant}/{unit}`. Cổng coi phản hồi mâu thuẫn là sai định dạng, trả 503 và từ chối truy cập.

  Nếu người gọi có đúng một đơn vị đã xác minh trong tenant đó, cổng dùng đơn vị này. Người thuộc nhiều đơn vị phải chọn qua `?unit=`. Cổng chỉ chấp nhận đơn vị mà người gọi đã được xác minh là thành viên. Nếu người gọi thiếu đơn vị, chọn đơn vị lạ hoặc có nhiều đơn vị mà chưa chọn, cổng trả 403. Cách từ chối này (fail-closed) cho cùng kết quả bất kể thứ tự đơn vị.

  Cổng không gắn sẵn danh sách mã đơn vị. Nhân viên ở bất kỳ ngành nào cũng có thể vào bằng tư cách thành viên đã xác minh. Nếu muốn giới hạn, người triển khai có thể cấu hình danh sách đơn vị được chấp nhận. Khi phản hồi sai định dạng hoặc không truy cập được lõi, cổng trả 503 `junctura_unavailable`, phân biệt với 401/403. Người đăng bảng tin vẫn cần nhóm đã xác minh `/so-y-te/ban-tin` (chính sách rộng hơn là việc riêng).

  Menu **Việc của tôi** có Việc hôm nay, Hồ sơ, Mở hồ sơ mới (nếu có quyền) và Trợ lý (nếu bật). Menu **Trao đổi** có Bảng tin, Tài liệu và Danh bạ. Menu **Điều hành** hiện các mục theo quyền. Người dùng vẫn có thể mở trang tìm kiếm từ ô trên cùng hoặc liên kết cũ `#/lam-viec/tim-kiem`.

  Đầu trang **Việc hôm nay** hiện họ tên từ `GET /api/me`, tên đơn vị đang chọn và vai trò của bạn tại đó. Bên dưới là việc của bạn và nhóm (dạng danh sách hoặc Kanban), hồ sơ đơn vị đã mở và tin mới. Ở cuối là hướng dẫn **Bắt đầu từ đây**, có thể ẩn hoặc mở lại.

  Với hồ sơ same-client, mỗi dòng hiện loại hồ sơ, tiêu đề (nếu có), đơn vị nhận, tình trạng xử lý và ngày cập nhật. Giao diện lấy các trang danh sách đơn vị qua `GET /api/directory?type=units` một lần mỗi phiên rồi dùng lại tên đơn vị trên các trang. Nếu thiếu tên hoặc bị từ chối đọc Danh bạ, giao diện hiện mã đơn vị.

  Giao diện lấy các nhóm đã xác minh từ `GET /api/me` để xác định người dùng được làm gì theo cấu hình ngành. Khi đối chiếu với nhóm vai trò trong cấu hình ngành, giao diện chỉ xét nhóm của đơn vị đang chọn (`/{đơn-vị}/{nhóm}`). Các nhóm thuộc đơn vị khác không cấp quyền tại đơn vị này.

  Người dùng cuối dùng ứng dụng riêng ở Tầng 3 và không đăng nhập vào cổng. Chuỗi giao diện tiếng Việt nằm trong `app/src/strings.ts` và `app/src/desk/strings.ts`. Cấu hình ngành cung cấp nhãn cho loại hồ sơ, quy trình, nhóm và biểu mẫu.

## Ranh giới với MyHealth cho cấu hình Y tế

- Workspace là nơi làm việc của người trong tổ chức. Các trang để chủ dữ liệu quản lý đồng thuận và xem nhật ký truy cập chỉ có trong ứng dụng riêng ở Tầng 3.
- MyHealth là ứng dụng Tầng 3 dành cho người dùng cuối của cấu hình Y tế. Bệnh nhân và người dùng cuối quản lý dữ liệu, đồng thuận và lịch sử truy cập trong MyHealth. Họ không đăng nhập vào Workspace. Với cùng một chủ thể, hai ứng dụng dùng chung nhóm API `/v1/me/*` của DX-OS. Lõi quyết định quyền dựa trên token đã xác minh. Hai ứng dụng không gọi API thay mặt nhau hay sao chép dữ liệu.
- Lõi chưa cung cấp API khám phá năng lực/ứng dụng và phản hồi truy cập ngoại lệ. Xem [API.md](API.md#khoảng-trống-dx-os-cho-v1me). Đồng thuận tài nguyên và yêu cầu đồng thuận đang chờ đã có trong hợp đồng được ghim và trong lõi. MyHealth xử lý trực tiếp các luồng này cho chủ thể, nên không mở lại #24. Workspace không tự đặt endpoint hay làm cổng dữ liệu bệnh nhân thay MyHealth.

## Dữ liệu công khai của cấu hình ngành (`GET /api/pack`)

Cổng chỉ có một route công khai và route này chỉ cho phép đọc. Backend dùng `server/pack-projection.mjs` để lọc các trường được phép trả về từ cấu hình ngành đã cài. Kết quả gồm tên và phiên bản cấu hình ngành, nhóm vai trò, loại đơn vị, loại hồ sơ, biểu mẫu mở, bước xử lý (kèm hạn và quyết định) và sơ đồ quy trình dạng nút–cạnh.

Máy chủ dựng sẵn sơ đồ và lấy nhãn nhánh từ quyết định trên biểu mẫu. XML thô, chú thích BPMN và biểu thức điều kiện nội bộ đều ở lại máy chủ. Theo đặc tả, `pack.json` là cấu hình dùng chung của ngành và không chứa dữ liệu người dùng, nên cổng dùng nó làm nguồn nội dung công khai. Backend không trả `units.json` (dữ liệu cài đặt mẫu), các trường ngoài danh sách cho phép hay thông tin về người gọi.

Backend dừng ngay khi khởi động nếu cấu hình ngành thiếu hoặc hỏng. Nếu trình duyệt không tải được dữ liệu, giao diện báo lỗi và hiện nút tải lại. Giao diện không giữ trạng thái đang tải hay tự lấy nhãn mặc định của cấu hình ngành khác. Các route còn lại (`/api/me`, bảng tin, ghi chú, tệp) vẫn cần token đã xác minh.

Trang giới thiệu trước đây liệt kê các ứng dụng Tầng 3 trong kế hoạch demo Health. Đặc tả cấu hình ngành v1 không khai báo danh sách ứng dụng, nên mục "các loại đơn vị tham gia" giờ hiển thị `unitTypes` của cấu hình ngành. Cổng không lấy danh sách ứng dụng từ repo khác.

## Cấp tư cách thành viên (provisioning)

Thêm từng tài khoản nhân viên vào đơn vị của họ qua API Directory của DX-OS. Gọi `POST /v1/directory/units/{unit}/members` bằng bearer của ứng dụng backend. Với cấu hình Y tế, ví dụ về mã đơn vị là `tram-y-te` và `benh-vien`. Người đăng bảng tin cần thuộc đơn vị `so-y-te` và nhóm `ban-tin` của đơn vị đó. Khi triển khai thật, thay tài khoản mẫu bằng người dùng thật của tenant và thêm họ vào đơn vị theo cách trên. Backend không đọc `seed/` lúc chạy.

## Backend (`server/`)

Backend của cổng phục vụ `/api` trên cùng origin, chạy Node 24 với `node:http` và `@junctura/server-client`. Dữ liệu nằm ở Tầng 1. Bảng tin mới dùng `ws_notices` với bearer ủy quyền. Route bảng tin cũ dùng `bang-tin`.

Kho tài liệu đơn vị dùng `ws_unit_documents` và `/v2/objects`. Backend xác minh danh tính và đơn vị bằng bearer ủy quyền, rồi dùng credential của mình để đọc và ghi bản ghi app-owned và object. Backend tạo metadata ở trạng thái `pending` và tải object lên với `recordRef`. Bản ghi chỉ chuyển sang `available` khi kết quả quét cho thấy tệp sạch. Mỗi tài liệu có đúng một đơn vị sở hữu. Đơn vị sở hữu có thể chia sẻ tài liệu ở chế độ chỉ đọc với một đơn vị đã cài. Metadata lưu nhãn và liên kết hồ sơ.

Ở chế độ same-client, backend dùng bearer ủy quyền để kiểm tra quyền tham gia hồ sơ. Backend dùng credential của mình để truy cập ghi chú trong `ws_case_notes` và metadata tệp trong `ws_case_files`. Các bản ghi này thuộc ứng dụng (app-owned) và không chia theo đơn vị, nên hai đơn vị tham gia thấy cùng dòng thời gian. Backend tạo metadata tệp ở trạng thái `pending`, rồi tải object lên `/v2/objects` với `recordRef` trỏ tới bản ghi metadata. Bản ghi chỉ chuyển sang `available` khi kết quả quét cho thấy tệp sạch. Trong chế độ public-client cũ, hai route `/api/ho-so/{executionId}/ghi-chu` và `/api/ho-so/{executionId}/tep` vẫn dùng `ghi-chu`/`tep-dinh-kem`.

Backend xác thực token người dùng (RS256 qua JWKS, kiểm tra `iss`/`exp`/`azp`). Chế độ mặc định dùng `health-portal-web`. Khi bật `same-client`, backend dùng client ứng dụng đã đăng ký. Người dùng ngoài phạm vi nhân viên nhận 403. Backend lấy thông tin tác giả từ danh tính đã xác minh. Xem giới hạn phân phối tin và đọc danh bạ trong [hợp đồng API](API.md).

Bản `@junctura/server-client` đang ghim không có tham số `userToken`. Khi đọc danh tính, execution hoặc audit thay mặt người dùng, backend gọi qua `server/core-user.mjs`. Mô-đun này chỉ gọi các đường dẫn cố định thuộc `/v1`/`/v2` và luôn gắn bearer của chính người gọi. Nó không dùng định danh app hay nhận tenant/app từ trình duyệt. Riêng báo cáo Điều hành dùng credential app để đổi token người gọi qua `POST /v1/token-exchange`, rồi đọc aggregate bằng bearer ủy quyền ngắn hạn. Backend không fallback về bearer người gọi hay bearer backend.

| Biến môi trường | Ý nghĩa |
| --- | --- |
| `PORT`, `HOST` | Cổng và địa chỉ lắng nghe. Mặc định là `127.0.0.1:5190`. |
| `JUNCTURA_URL` | Địa chỉ gateway Tầng 1. Dùng HTTPS hoặc HTTP loopback khi dev. |
| `JUNCTURA_APP_CLIENT_ID`, `JUNCTURA_APP_CLIENT_SECRET` | Client backend của ứng dụng `junctura-health-portal`, do `demo:setup` của Junctura Health cấp. Ở chế độ `same-client`, broker dùng client này ở phía máy chủ để đổi authorization code. |
| `OIDC_PORTAL_MODE` | Đặt `same-client` để trình duyệt đổi authorization code qua broker cùng origin `POST /api/auth/token`. Bỏ hẳn biến để dùng chế độ public client mặc định (gọi endpoint token của issuer qua proxy `/identity`). Nếu đặt giá trị khác `same-client`, kể cả chuỗi rỗng, backend báo lỗi cấu hình và dừng ngay khi khởi động. |
| `OIDC_PORTAL_ORIGIN` | Bắt buộc khi bật `same-client`. Điền origin của cổng (ví dụ `https://health.example.org`, không kèm đường dẫn). Header `Origin` của request gửi tới broker phải khớp chính xác. |
| `OIDC_PORTAL_REDIRECT_URI` | Bắt buộc khi bật `same-client`. Điền đúng redirect URI đã đăng ký với client. URI này phải khớp URL trình duyệt quay về sau đăng nhập (ví dụ `https://health.example.org/`). |
| `JUNCTURA_TENANT` | Tenant mà danh tính đã xác minh phải thuộc về. Tệp env do `demo:setup` tạo đã có biến này. |
| `JUNCTURA_PACK_DIR` | Bắt buộc, không có giá trị mặc định. Trỏ đến thư mục cấu hình ngành đã cài để phục vụ `GET /api/pack`, ví dụ `examples/packs/health` hoặc cấu hình ngành khác theo đặc tả. Backend dừng nếu thiếu biến hoặc cấu hình ngành bị hỏng. |
| `OIDC_WEB_CLIENT_ID` | Bắt buộc ở chế độ public client mặc định (khi không đặt `OIDC_PORTAL_MODE`). Trường `azp` trong token phải khớp giá trị này. Chế độ `same-client` dùng chính client ứng dụng làm client công khai và bỏ qua biến này. |
| `JUNCTURA_WORKSPACE_ADMINS` | Có thể điền tên đăng nhập của những người quản trị Workspace đầu tiên, cách nhau bằng dấu phẩy. Họ có quyền `roles.manage` để cấp vai trò (xem [ROLES.md](ROLES.md)). Quyền đăng bảng tin đi theo vai trò đã cấp. Đơn vị và nhóm cấu hình không còn quyết định quyền này. Nếu bỏ biến và chưa cấp vai trò nào, bảng tin chỉ đọc (`POST /api/notices` trả 403). |
| `JUNCTURA_ASSISTANT_ENABLED` | Trợ lý hỏi đáp mặc định tắt. Đặt `true` để bật. Đặt `false` hoặc bỏ hẳn biến để tắt. Giá trị khác làm backend dừng. Khi tắt, `POST /api/assistant/ask` trả 404 `feature_disabled` và giao diện ẩn trang cùng mục menu của trợ lý. |
| `JUNCTURA_ASSISTANT_URL` | Khi bật trợ lý, người vận hành phải đặt endpoint chat-completions tương thích OpenAI. Trình duyệt không nhận hay gửi URL này. |
| `JUNCTURA_ASSISTANT_MODEL` | Bắt buộc khi bật trợ lý. Backend gửi tên mô hình này tới endpoint. |
| `JUNCTURA_ASSISTANT_API_KEY` | Có thể đặt khoá khi bật trợ lý. Backend gửi khoá tới endpoint mô hình và không ghi log hay trả khoá về trình duyệt. |
| `JUNCTURA_ASSISTANT_TIMEOUT_MS` | Có thể đặt thời gian chờ endpoint mô hình khi bật trợ lý. Mặc định là 15000 ms (1–120000). Nếu có lỗi hoặc hết thời gian chờ, backend trả 503 `assistant_unavailable` và không gửi câu trả lời dở dang. |
| `JUNCTURA_TRUST_PROXY` | Tuỳ chọn, mặc định `false`. Đặt `true` khi API chạy sau reverse proxy (Caddy). Backend giới hạn tần suất theo địa chỉ ở hop cuối trong `X-Forwarded-For`, do proxy tự thêm. Bỏ biến này khi API mở thẳng ra Internet, vì client có thể giả header. |
| `JUNCTURA_RATE_LIMIT_SESSION` | Số yêu cầu mỗi phút cho một phiên. Mặc định là 600. Backend dùng giá trị băm của bearer token để nhận diện phiên và không lưu token. |
| `JUNCTURA_RATE_LIMIT_ADDRESS` | Số yêu cầu mỗi phút cho một địa chỉ khi chưa có token (ví dụ `/api/pack`). Mặc định là 300. |
| `JUNCTURA_RATE_LIMIT_FAILURES` | Số lần xác thực thất bại mỗi phút từ một địa chỉ trước khi địa chỉ đó bị khoá tạm. Mặc định là 60. Khi vượt giới hạn, backend trả 429 `rate_limited` kèm `Retry-After`. |
| `OIDC_ISSUER` | Issuer mà trường `iss` trong token phải khớp. Mặc định lấy từ `JUNCTURA_ISSUER`. |
| `OIDC_KEYS_URL` | Có thể đặt URL lấy JWKS khi container không truy cập được issuer. |

Bạn phải chủ động bật chế độ `same-client`. Cổng vẫn dùng `OIDC_ISSUER` (hoặc `JUNCTURA_ISSUER`) làm issuer khi đăng nhập và đăng xuất. Cặp `JUNCTURA_APP_CLIENT_ID`/`JUNCTURA_APP_CLIENT_SECRET` thuộc client backend đã đăng ký. Giá trị `OIDC_PORTAL_REDIRECT_URI` phải khớp URL quay về của cổng. Tệp `config.json` và bundle trình duyệt không chứa secret. Trình duyệt chỉ gọi broker cùng origin.

Broker chỉ nhận grant `authorization_code` + PKCE để đổi mã. Với grant khác, kể cả `refresh_token`, broker trả 400 `unsupported_grant_type`. Phản hồi không có `refresh_token` hay `refresh_expires_in`, kể cả khi upstream trả các trường đó.

Bản ổn định của DX-OS chủ động tắt refresh token cho client ứng dụng đã đăng ký (`use.refresh.tokens=false`) để giữ chính sách grant/assignment hiện hành. Broker trả access token ngắn hạn kèm thời hạn (`expires_in`) và `id_token` dùng khi đăng xuất. Khi access token hết hạn, API trả 401. Cổng xoá phiên trong bộ nhớ và yêu cầu đăng nhập lại. Cổng không tự làm mới token. Chế độ này giữ nguyên API và scope API.

Tệp công khai `config.json` vẫn giữ `juncturaUrl`, `issuer` và `clientId`. Bạn có thể bỏ `oidcMode` để dùng chế độ public client như trước. Ở chế độ public client, `clientId` phải trùng `OIDC_WEB_CLIENT_ID` và tệp không có `oidcMode`. Bật broker bằng cách thêm `"oidcMode": "same-client"`.

Ở chế độ này, `clientId` công khai phải khớp chính xác `JUNCTURA_APP_CLIENT_ID`. Trường `issuer` phải khớp chính xác `OIDC_ISSUER`. Client confidential đã đăng ký phải hỗ trợ luồng authorization-code + PKCE tiêu chuẩn và thông tin đăng nhập service account, với redirect URI chính xác. Việc cấp refresh token vẫn theo thiết lập đăng ký hiện có của client ứng dụng trong DX-OS. Chế độ này không bật thêm refresh token.

Nếu `oidcMode` có giá trị ngoài `undefined` và `"same-client"`, giao diện coi `config.json` là hỏng và dùng lại cấu hình mặc định.

Bạn có thể thêm `provenance` vào `config.json`. Trường `consoleUrl` là URL HTTP(S) của Console. Trường `ownerAppId` là UUID đăng ký của Workspace trong Junctura. Khi cả hai hợp lệ, cổng hiện nút **Xem nguồn gốc** ở chi tiết tài liệu đơn vị và trong hộp thoại chi tiết ghi chú, tệp đính kèm ở chế độ `same-client`. Nếu một trong hai giá trị bị thiếu hoặc sai, cổng bỏ qua `provenance` và vẫn dùng các thiết lập còn lại.

Người vận hành thiết lập theo các bước dưới đây. Giữ credential ở phía máy chủ, không đưa vào trình duyệt.

1. Mở tệp env hiện có (`.junctura/portal-api.env` khi dev hoặc tệp do `PORTAL_API_ENV_FILE` chỉ định cho Compose). Đặt `OIDC_PORTAL_MODE=same-client`, `OIDC_PORTAL_ORIGIN` và `OIDC_PORTAL_REDIRECT_URI`. Giữ `JUNCTURA_APP_CLIENT_ID`/`JUNCTURA_APP_CLIENT_SECRET` và `OIDC_ISSUER` (hoặc `JUNCTURA_ISSUER`) khớp với client và issuer đã đăng ký.
2. Trong `config.json` công khai, đặt `clientId` đúng bằng `JUNCTURA_APP_CLIENT_ID` và `issuer` đúng bằng `OIDC_ISSUER`. Thêm `"oidcMode": "same-client"` để bật broker. Nếu giữ public client cũ, bỏ `oidcMode`.
3. Đăng ký đúng redirect URI đó với client confidential. Đảm bảo client hỗ trợ authorization-code + PKCE và thông tin đăng nhập service account.

## Chạy dev

Chạy các lệnh dưới đây từ thư mục gốc Workspace với Node 24. Phiên bản CI nằm trong `.node-version`. Giao diện build từ `packages/ui` và `app` trong repo này. CI dùng checkout Health theo phiên bản ghim trong `.junctura-health-version` và chạy `scripts/check-health-pack.mjs` để kiểm tra cấu hình Y tế thật.

```sh
npm --prefix packages/ui ci
npm --prefix server ci
npm --prefix app ci
npm --prefix app run dev
```

Mở http://localhost:5180 để xem giao diện. Vite chuyển tiếp `/api` tới `http://127.0.0.1:5190`. Giao diện lấy dữ liệu cấu hình ngành đã lọc qua `GET /api/pack` của backend, nên trang công khai hiển thị nội dung ngay cả khi chưa đăng nhập.

Để đăng nhập và dùng các trang gọi API, chạy Junctura DX-OS. Sau đó chạy `npm run demo:setup` trong checkout Junctura Health để đăng ký ứng dụng. Lệnh tạo tệp `.junctura/demo/junctura-health-portal.env` trong repo Health. Sao chép tệp này sang `.junctura/portal-api.env` trong Workspace. Thêm `JUNCTURA_PACK_DIR` và thêm `OIDC_WEB_CLIENT_ID` nếu không dùng `same-client`. Chạy backend bằng `node --env-file=.junctura/portal-api.env server/main.mjs`.

Để chọn cấu hình ngành, đặt thư mục khi chạy backend, ví dụ `JUNCTURA_PACK_DIR=examples/packs/health node --env-file=.junctura/portal-api.env server/main.mjs`. Sau khi đổi cấu hình backend, tải lại trang để hiển thị cấu hình mới với cùng bundle giao diện.

```sh
npm --prefix server test
npm --prefix app run typecheck
npm --prefix app test
npm --prefix app run build
```

### Kiểm tra nhanh không cần stack

Lần kiểm tra này xác nhận bản cài chạy được và `GET /api/pack` đọc đúng cấu hình ngành trên đĩa. Các trang yêu cầu đăng nhập vẫn cần DX-OS. Đặt giá trị giả cho các biến bắt buộc và cho backend lắng nghe trên một cổng riêng. Dừng backend ngay sau khi đọc phản hồi.

```sh
PORT=5391 \
JUNCTURA_URL=http://127.0.0.1:18080 \
OIDC_ISSUER=http://127.0.0.1:18080/identity \
JUNCTURA_APP_CLIENT_ID=check JUNCTURA_APP_CLIENT_SECRET=check \
OIDC_WEB_CLIENT_ID=check-web JUNCTURA_PACK_DIR=examples/packs/health \
JUNCTURA_TENANT=demo node server/main.mjs &
server_pid=$!
curl --retry 20 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:5391/api/pack
kill "$server_pid"
```

Cấu hình giả này chỉ dùng để kiểm tra route công khai `/api/pack` và không dùng khi triển khai. Lần kiểm tra không gọi DX-OS.

## Docker

Trong tệp `.junctura/portal-api.env`, đặt `JUNCTURA_URL` thành địa chỉ HTTPS của DX-OS mà container truy cập được. Image có sẵn các cấu hình mẫu và đặt `JUNCTURA_PACK_DIR=/workspace/examples/packs/health`. Để chọn cấu hình ngành khác, đặt `JUNCTURA_PACK_DIR` trong tệp env theo đường dẫn bên trong container.

Đặt `JUNCTURA_WORKSPACE_ADMINS` thành tên đăng nhập người quản trị đầu tiên để có người cấp vai trò đăng bảng tin. Nếu dùng tệp cấu hình khác, chỉ định qua `PORTAL_API_ENV_FILE`. Có thể đặt `JUNCTURA_UPSTREAM` cho Caddy nếu cần.

```sh
docker compose up -d --build
```

Tệp `compose.yaml` mặc định chỉ mở cổng trên `127.0.0.1`. Dùng `PORTAL_BIND` nếu cần đổi địa chỉ bind. Khi triển khai thật, cổng luôn chạy sau reverse proxy có TLS.

`Caddyfile` phục vụ tệp tĩnh từ `dist/` và chuyển tiếp `/v1/*`, `/identity/*` tới stack Junctura (`JUNCTURA_UPSTREAM`). Nhờ vậy, trình duyệt chỉ kết nối với một origin và vẫn dùng được CSP `connect-src 'self'`. Caddy chặn trang quản trị Keycloak (`/identity/admin`). CSP `style-src` chỉ cho phép `self` và `unsafe-inline` để React dùng style nội tuyến.

## Triển khai trên subdomain

Ví dụ dưới đây đặt `workspace.junctura.studio` trên cùng máy với stack Junctura và Caddy hệ thống.

1. Tạo bản ghi DNS loại `A` cho `workspace.<domain>` (hoặc wildcard `*.<domain>`) trỏ về máy chủ.
2. Khởi động cổng bằng `docker compose up -d --build`.
3. Thêm site vào Caddy hệ thống theo cấu hình dưới đây. Caddy sẽ tự xin chứng chỉ TLS.

   ```caddy
   workspace.junctura.studio {
     reverse_proxy 127.0.0.1:5180
   }
   ```

   Với stack demo Health, dùng cùng mẫu cho web app của từng cơ sở. Trỏ `clinic.junctura.studio` tới cổng `5181`, `hospital` tới `5182`, `myhealth` tới `5183`, `pharmacy` tới `5184` và `insurance` tới `5185`. Dùng `health.<domain>` cho trang giới thiệu Junctura Health (Tầng 3). Lệnh `scripts/acceptance-setup.mjs --portal-origin` đăng ký origin `https://workspace.<domain>` cho client của Workspace.
4. Đăng ký origin cho cổng và các ứng dụng bằng `npm --prefix .junctura-health run demo:setup -- --tenant <tenant> --domain junctura.studio` (lệnh demo:setup của Health vẫn dùng cho stack demo Health).
