<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Định dạng cấu hình ngành Junctura Workspace (v1)

Workspace dùng cấu hình ngành để lấy nhãn, vai trò, nhóm, loại đơn vị, loại hồ sơ, biểu mẫu và quy trình. Mỗi cấu hình ngành gồm ba thành phần trong cùng một thư mục:

```text
<pack-id>/
  pack.json             Bản kê khai gói: nhãn, nhóm, loại đơn vị, loại hồ sơ, quy trình, cách mở hồ sơ và bước xử lý
  units.json            Đơn vị mẫu dùng khi cài gói lên một stack trống
  workflows/*.bpmn20.xml  Quy trình BPMN 2.0, một tệp cho mỗi quy trình
```

Cấu hình mẫu của Workspace nằm ở `examples/packs/health/` (Y tế). Mẫu chỉ dùng dữ liệu tổng hợp, không có người hay đơn vị thật. Junctura Health giữ cấu hình Y tế thật trong kho `junctura-health` và cấu hình này phải theo đặc tả ở đây. Workspace ghim phiên bản Health tương ứng trong `.junctura-health-version`. CI checkout cả `pack/` rồi dùng `scripts/check-health-pack.mjs` để kiểm cấu hình ngành thật qua `readPack`. CI đối chiếu HEAD của checkout với bản ghim, đồng thời kiểm mã cấu hình ngành `health` và hai khóa định nghĩa thật (`recordTypes`, `workflows`). Danh sách nhóm và loại đơn vị không được ghim. CI dừng nếu bản ghim không phải SHA đầy đủ, HEAD lệch bản ghim hoặc cấu hình ngành thiếu hay sai.

## Kiểm tra hợp đồng

Bước kiểm tra dùng JSON Schema draft 2020-12 qua thư viện `jsonschema` của Python. Phiên bản thư viện được ghim theo mẫu `requirements-contracts.txt` của Junctura DX-OS. Từ checkout sạch, cài thư viện rồi chạy lệnh kiểm tra:

```sh
python -m pip install -r requirements-contracts.txt
python scripts/check-pack-schemas.py
```

Lệnh kiểm tra chỉ dùng khi phát triển và không cần phụ thuộc production. Lệnh xác thực hai schema trong `schemas/` theo draft 2020-12, rồi kiểm `pack.json` và `units.json` của mọi cấu hình ngành trong `examples/packs/`. Các ca đầu vào sai xác nhận schema từ chối tài liệu trong những trường hợp sau: thiếu trường bắt buộc, `formatVersion` không được hỗ trợ, `outcome` có giá trị ngoài danh sách cho phép, hoặc `options` xuất hiện sai chỗ hay bị thiếu trên trường `select`. Khi có lỗi, lệnh trả mã thoát khác 0 và in đường dẫn JSON cùng thông báo cho từng vi phạm. CI chạy bước này sau kiểm tra REUSE/SPDX và Compose, trước các bước backend và giao diện.

## Quan hệ với Directory

Workspace lưu đơn vị, loại đơn vị, thành viên và nhóm trong Directory (Keycloak groups). Cấu hình ngành khai báo những tài nguyên cần tạo trong Directory khi cài:

- `groups[]` khai báo các nhóm vai trò xử lý hồ sơ. `pack:install` tạo các nhóm tương ứng trong Directory. Workspace dựa vào nhóm để kiểm quyền đọc và ghi hồ sơ ở từng bước.
- `unitTypes[]` khai báo các loại đơn vị trong ngành. `pack:install` tạo các loại tương ứng trong Directory.
- `units.json` khai báo các đơn vị mẫu. Trên stack trống, `pack:install` gọi API Directory để tạo các đơn vị này. Người dùng thêm đơn vị thật sau khi cài.

Directory và Keycloak dùng đúng ID nhóm trong cấu hình ngành. Khi cài lại hoặc nâng phiên bản, bộ cài phải dùng lại nhóm đã tạo.

## `pack.json`

| Trường | Bắt buộc | Ý nghĩa |
| --- | --- | --- |
| `formatVersion` | Có | Đặc tả này dùng phiên bản `1`. Bộ đọc từ chối mọi giá trị khác. |
| `id` | Có | ID cố định của cấu hình ngành (ví dụ `health`). Giữ nguyên ID khi nâng phiên bản. |
| `version` | Có | Phiên bản dạng `X.Y.Z`, có thể kèm hậu tố tiền phát hành (ví dụ `0.1.0-rc.1`). Schema kiểm theo mẫu quy định. |
| `name`, `description` | `name` | Nhãn hiển thị của cấu hình ngành. |
| `language` | Có | Mã ngôn ngữ gồm hai chữ cái (ví dụ `vi`), áp dụng cho mọi nhãn trong cấu hình ngành. |
| `unitsFile` | Có | Tên tệp danh mục đơn vị. V1 dùng cố định `units.json`. |
| `groups` | Có | Nhóm vai trò, xem [Quan hệ với Directory](#quan-hệ-với-directory). |
| `unitTypes` | Có | Loại đơn vị trong ngành (bệnh viện, trường học…). |
| `recordTypes` | Có | Loại hồ sơ của cấu hình ngành. |
| `workflows` | Có | Danh sách quy trình, mỗi quy trình một tệp BPMN. |

Mỗi quy trình trong `workflows[]` khai báo loại đơn vị và nhóm vai trò cho cả bên gửi lẫn bên nhận.

| Trường | Bắt buộc | Ý nghĩa |
| --- | --- | --- |
| `id` | Có | Định danh ổn định của quy trình, trùng `process/@id` trong tệp BPMN. |
| `name`, `description` | `name` | Nhãn hiển thị của quy trình. |
| `recordType` | Có | Trỏ tới `recordTypes[].id`. |
| `bpmn` | Có | Đường dẫn tương đối đến tệp BPMN. Junctura Health và DX-OS dùng phần mở rộng `.bpmn20.xml`. Định dạng này cũng chấp nhận `.bpmn`. |
| `senderUnitTypes` | Có | Loại đơn vị được mở hồ sơ. |
| `receiverUnitTypes` | Có | Loại đơn vị nhận và xử lý hồ sơ. |
| `senderGroups` | Có | Các nhóm vai trò của bên gửi. Nhóm trong `open` phải nằm trong danh sách này. |
| `receiverGroups` | Có | Nhóm vai trò phía đơn vị nhận. |
| `open` | Có | Cách mở hồ sơ, xem [Mở hồ sơ và xử lý bước](#mở-hồ-sơ-và-xử-lý-bước). |
| `steps` | Có | Các bước xử lý theo thứ tự liệt kê trong manifest. BPMN xác định luồng thực tế. |

Mỗi phần tử trong `steps[]` mô tả nhãn, vai trò, hạn xử lý, biểu mẫu và các quyết định của một bước.

| Trường | Bắt buộc | Ý nghĩa |
| --- | --- | --- |
| `id` | Có | Định danh ổn định của bước, khớp một `userTask` trong BPMN. |
| `name` | Có | Nhãn hiển thị của bước. |
| `role` | Có | Nhóm vai trò phụ trách bước. Giá trị trỏ tới `groups[].id` và phải thuộc `senderGroups` hoặc `receiverGroups`. |
| `unitTypes` | Có | Các loại đơn vị được thực hiện bước này. Từng loại phải nằm trong `senderUnitTypes ∪ receiverUnitTypes`. |
| `deadlineDays` | Có | Số ngày lịch tối đa để hoàn tất bước (từ 1 đến 90). Xem [Hạn xử lý](#hạn-xử-lý). |
| `form` | Không | Biểu mẫu của bước: `fields[]` với `id`, `label`, `type` (`text`, `text-multiline`, `number`, `date`, `select`, `file`), `required` và `options` (chỉ dành cho `select`). |
| `decisions` | Có | Các lựa chọn khi hoàn tất bước: `id`, `label`, `outcome` (`approve`, `reject`, `forward`, `request-info`) và `requiresReason`. |

Schema kiểm các điều kiện trong phạm vi một tài liệu. Quyết định `reject` hoặc `request-info` phải có `requiresReason: true`. Trường kiểu `select` phải có `options`. Các kiểu khác không được có `options`. Để hoàn tất một bước, người xử lý luôn phải chọn quyết định và nhập lý do nếu `requiresReason` yêu cầu. Workspace lưu lại quyết định và lý do để có thể tra cứu.

## Mở hồ sơ và xử lý bước

`workflows[].open` mô tả lúc tạo hồ sơ. Các bước xử lý diễn ra sau đó.

- **Mở hồ sơ.** Thành viên thuộc `open.role` ở đơn vị gửi điền `open.form` để tạo hồ sơ theo `recordType`. Loại đơn vị gửi phải thuộc `senderUnitTypes` và nằm trong `open.unitTypes` nếu có khai báo. Bước mở hồ sơ chỉ gửi biểu mẫu ban đầu, không có quyết định.
- **Xử lý bước.** Các bước trong `steps[]` chủ yếu diễn ra ở đơn vị nhận. Người thuộc `role` điền `steps[].form` và chọn một quyết định trong `steps[].decisions` để hoàn tất bước.

Quy trình dùng `senderUnitTypes` và `receiverUnitTypes` để xác định loại đơn vị của hai bên, rồi dùng `senderGroups` và `receiverGroups` để xác định nhóm vai trò. Một loại đơn vị có thể vừa gửi vừa nhận (ví dụ trường học trong quy trình cấp bản sao). Mỗi bên dùng nhóm vai trò riêng.

## `units.json`

| Trường | Bắt buộc | Ý nghĩa |
| --- | --- | --- |
| `formatVersion` | Có | Phải là `1`, khớp `pack.json`. |
| `units[]` | Có | Đơn vị mẫu: `id`, `unitType` (trỏ tới `unitTypes` của `pack.json`), `name` và `parent` (trỏ tới một đơn vị trong cùng tệp, `null` nếu là gốc). |

`pack:install` chỉ dùng đơn vị mẫu để tạo dữ liệu ban đầu. Người dùng thêm đơn vị thật sau khi cài.

## ID và phiên bản

- Mọi `id`, kể cả `id` của cấu hình ngành, dùng chung một quy tắc. ID bắt đầu bằng chữ cái thường, chỉ gồm chữ thường, số và gạch ngang, dài tối đa 63 ký tự (`^[a-z][a-z0-9-]{0,62}$`).
- Có thể đổi nhãn bất cứ lúc nào. Đổi ID đồng nghĩa với tạo cấu hình ngành khác. `pack:install` nhận diện cấu hình ngành bằng ID. Khi nâng phiên bản với cùng ID, lệnh cập nhật tại chỗ và không tạo thêm bản sao của loại đơn vị hay nhóm. Có thể thêm ID mới, nhưng không được dùng lại ID đã phát hành cho mục đích khác.
- Schema chỉ kiểm `version` theo dạng `X.Y.Z` với hậu tố tiền phát hành tùy chọn. Khi nâng cấp, `pack:install` (issue #12) kiểm phiên bản mới có lớn hơn phiên bản cũ hay không. Bộ đọc cấu hình ngành không so sánh phiên bản.

## Hạn xử lý

`deadlineDays` tính theo ngày lịch, không phụ thuộc vào múi giờ hay lịch làm việc. Hạn của bước bằng thời điểm mở bước cộng với `deadlineDays` × 24 giờ. Workspace tính theo UTC và ghi hạn ngay khi bước mở. Đặc tả này chưa định nghĩa lịch ngày làm việc. Nếu một ngành cần quy ước khác, phiên bản định dạng sau sẽ xử lý.

## BPMN

- Mỗi quy trình dùng một tệp BPMN 2.0 có phần mở rộng `.bpmn20.xml`. Đặt tên theo các tệp trong `junctura-health/workflows/` và DX-OS. Schema vẫn chấp nhận `.bpmn` cho cấu hình ngành cũ.
- Tệp phải khai báo `process/@id` trùng với `workflows[].id`. Phần tử `process` phải là con trực tiếp của `definitions`.
- Các `userTask` khớp với `steps[].id` phải nằm trong `process`, trực tiếp hoặc trong BPMN subprocess. Bộ đọc bỏ qua `userTask` ngoài `process` khi đối chiếu với manifest.
- V1 chưa cần phần tử điều kiện hay gateway. Workspace nạp các quyết định đã khai báo trong `steps[].decisions` để người xử lý chọn khi hoàn tất bước.

## Kiểm tra chéo của bộ đọc cấu hình ngành (issue #8)

Có những ràng buộc giữa các tệp hoặc giữa các phần tử trong một mảng mà schema của từng tài liệu không thể hoặc không nên kiểm. Các mục dưới đây mô tả những kiểm tra chéo của bộ đọc cấu hình ngành (issue #8), ngoài phần kiểm schema ở trên. Xem kiểu kết quả và mã lỗi ở phần [Bộ đọc cấu hình ngành và preflight](#bộ-đọc-cấu-hình-ngành-và-preflight-issue-8).

1. Mỗi mảng `groups`, `unitTypes`, `recordTypes` và `workflows` không được có `id` trùng. Quy tắc này cũng áp dụng cho `steps`, `decisions` và `fields` trong phạm vi cha của từng mảng.
2. `workflows[].recordType` phải là một `recordTypes[].id`.
3. `workflows[].bpmn` phải là tệp thật trong thư mục cấu hình ngành và có `process/@id` trùng `workflows[].id`.
4. Mỗi tham chiếu trong `senderUnitTypes`, `receiverUnitTypes`, `senderGroups`, `receiverGroups`, `open.role`, `steps[].role`, `steps[].unitTypes` và `open.unitTypes` phải trỏ tới mục tương ứng trong cấu hình ngành. `steps[].unitTypes` phải là tập con của `senderUnitTypes ∪ receiverUnitTypes`. Nhóm trong `open` phải thuộc `senderGroups`.
5. `units[].unitType` phải trỏ tới một `unitTypes[].id`. Nếu có giá trị, `units[].parent` phải trỏ tới một `units[].id` trong cùng tệp. Cây đơn vị phải có đúng một gốc và không được có chu trình.
6. `pack.json` và `units.json` phải dùng cùng `formatVersion`. Khi nâng cấp, `version` mới phải lớn hơn `version` cũ.

## Schema

Hai tệp `schemas/pack.schema.json` và `schemas/units.schema.json` chứa schema JSON có phiên bản (draft 2020-12) và quy định cấu trúc của từng tài liệu. Lệnh `scripts/check-pack-schemas.py` dùng `jsonschema.Draft202012Validator` để kiểm trực tiếp theo hai schema này.

## Bộ đọc cấu hình ngành và preflight (issue #8)

Module `server/packs.mjs` cung cấp hàm preflight `readPack(packDir)` cho `pack:install` và thư viện loại hồ sơ. Hàm chỉ đọc cấu hình ngành từ đĩa. Hàm không gọi API, ghi trạng thái, truy cập mạng hay cơ sở dữ liệu, cũng không xác thực. Mỗi lần gọi, hàm đọc lại từ đầu và trả cùng kết quả nếu dữ liệu đầu vào giữ nguyên.

Bộ đọc trả về một trong hai kết quả:

- Thành công, bộ đọc trả `{ ok: true, pack }`. `pack.manifest` và `pack.units` chứa dữ liệu gốc sau khi parse `pack.json` và `units.json`. `pack.workflows[]` giữ thứ tự trong manifest. Mỗi quy trình có `id`, `bpmn` (đường dẫn trong manifest), `processId`, `userTaskIds` (các `userTask` trong `process`, theo thứ tự xuất hiện trong tệp) và `xml` (nguyên văn BPMN để bộ cài nạp lên engine).
- Khi có lỗi, bộ đọc trả `{ ok: false, errors }`. Mỗi lỗi có `code` (mã ổn định, xem bảng dưới), `file` (đường dẫn trong cấu hình ngành, gồm `pack.json`, `units.json`, tệp BPMN hoặc `.` nếu lỗi ở chính thư mục cấu hình ngành), `path` (JSON pointer RFC 6901 cho JSON, vị trí kiểu XPath cho BPMN, để trống nếu lỗi ở cấp tệp) và `message`. Bộ đọc gom nhiều lỗi độc lập nhất có thể. Nếu manifest sai schema, bộ đọc dừng các lượt đọc phụ thuộc vào manifest. Việc kiểm `units.json` và BPMN độc lập với nhau.

| `code` | Khi nào |
| --- | --- |
| `PACK_DIR_UNREADABLE` | Thư mục cấu hình ngành thiếu hoặc không phải thư mục. |
| `PACK_MANIFEST_ESCAPE` / `PACK_UNITS_ESCAPE` / `PACK_BPMN_ESCAPE` | Đường dẫn tham chiếu trỏ ra ngoài thư mục cấu hình ngành, kể cả khi đi qua symlink. |
| `PACK_MANIFEST_UNREADABLE` / `PACK_UNITS_UNREADABLE` | Tệp thiếu hoặc không parse được JSON. |
| `PACK_MANIFEST_INVALID` / `PACK_UNITS_INVALID` | Vi phạm schema, một lỗi cho mỗi vi phạm, kèm JSON pointer. |
| `PACK_DUPLICATE_ID` | `id` trùng trong cùng phạm vi: mảng gốc của `pack.json`, `units[]`, `steps` trong một quy trình, `decisions` trong một bước, `fields` trong một biểu mẫu. |
| `PACK_REF_NOT_FOUND` | Tham chiếu trỏ tới id không tồn tại trong mảng đích (`recordType`, `unitTypes`, `groups`, các vai trò, `parent`). |
| `PACK_OPEN_ROLE_NOT_SENDER` | `open.role` là nhóm thật nhưng không thuộc `senderGroups`. |
| `PACK_OPEN_UNIT_TYPE_NOT_ALLOWED` | `open.unitTypes` là loại đơn vị thật nhưng không thuộc `senderUnitTypes`. |
| `PACK_STEP_ROLE_NOT_IN_WORKFLOW` | `steps[].role` là nhóm thật nhưng không thuộc `senderGroups` hay `receiverGroups`. |
| `PACK_STEP_UNIT_TYPE_NOT_ALLOWED` | `steps[].unitTypes` là loại đơn vị thật nhưng không thuộc `senderUnitTypes ∪ receiverUnitTypes`. |
| `PACK_UNIT_CYCLE` | Chuỗi `parent` tạo chu trình. |
| `PACK_UNIT_TREE_INVALID` | Cây đơn vị không có đúng một gốc. |
| `PACK_BPMN_MISSING` / `PACK_BPMN_UNREADABLE` | Tệp BPMN bị thiếu, đường dẫn gặp vòng lặp symlink hoặc đích không phải tệp thường. |
| `PACK_BPMN_XML_INVALID` | XML sai cú pháp, có DOCTYPE/DTD, hoặc phần tử gốc không phải `definitions` trong namespace BPMN 2.0. Mã này cũng áp dụng nếu `process` không phải là con trực tiếp của `definitions`, nếu tài liệu không có đúng một `process` với `@id`, hoặc nếu ID của `userTask` bị thiếu hay trùng. |
| `PACK_BPMN_PROCESS_ID_MISMATCH` | `process/@id` khác `workflows[].id`. |
| `PACK_BPMN_STEP_MISMATCH` | `steps[].id` và ID của `userTask` trong `process` phải khớp hai chiều. Mỗi bước phải có một `userTask` trong `process` và mỗi `userTask` trong `process` phải có một bước. |

Module cũng xuất `PackReadErrorCode` với các mã ở bảng trên. Ở mục kiểm tra số 6, schema buộc cả hai tệp dùng cùng `formatVersion` bằng `const 1`. Khi nâng cấp, `pack:install` (issue #12) đối chiếu hai manifest để bảo đảm phiên bản mới lớn hơn phiên bản cũ. Bộ đọc không có bộ so sánh phiên bản.

Bộ đọc dùng `Ajv2020` (`allErrors: true`) để nạp trực tiếp `schemas/*.schema.json` và kiểm cấu trúc từng tài liệu theo draft 2020-12. Với BPMN, bộ đọc dùng `saxes` để parse XML có xét namespace. Bộ đọc từ chối mọi DOCTYPE/DTD nên không nạp hay phân giải tham chiếu ngoài. Trước khi mở `pack.json`, `units.json` hay bất kỳ tệp BPMN nào, bộ đọc kiểm xem đường dẫn có nằm trong thư mục cấu hình ngành không. Bộ đọc chỉ đi theo symlink có đích trong thư mục này.

## Lệnh `pack:install --dry-run` (issue #12)

Lệnh cài cấu hình ngành nằm ở `scripts/pack-install.mjs`. Đợt đầu chỉ có chế độ dry-run. Chế độ này lập kế hoạch từ kết quả của bộ đọc cấu hình ngành:

```sh
node scripts/pack-install.mjs examples/packs/health --dry-run
npm run pack:install --prefix server -- ../examples/packs/health --dry-run
```

Lệnh kiểm cấu hình ngành bằng `readPack()`. Dry-run chỉ đọc, không gọi HTTP hay ghi tệp, và không cần cấu hình hay token. Lệnh in JSON ra stdout. Kết quả giống nhau từng byte giữa các lần chạy và không chứa mốc thời gian. Kế hoạch giữ nguyên ID nhóm và đơn vị trong cấu hình ngành, nên khi chạy lại kế hoạch cài thật, lệnh trỏ tới các tài nguyên đã tạo và không tạo bản sao.

Mỗi bước nạp BPMN ở trạng thái `planned` có `blockedBy: "junctura-dxos#112"`. Core chưa ghim thao tác triển khai định nghĩa và `/v1/workflows/definitions` chỉ cho đọc. Hai bước `ws_packs.schema.register` và `ws_packs.packRecord.write` có `blockedBy: "junctura-workspace#12"`. Core đã ghim endpoint data-schema (`PUT /v2/data-schemas/{collection}`, thao tác `registerCollectionSchema`), nhưng issue #12 chưa có thiết kế schema cho `ws_packs`. Các bước planned không có `method` hay `path`. Kế hoạch cũng không tạo dữ liệu giả.

Mã thoát phân biệt đầu vào sai với trường hợp chưa thể thực thi:

| Mã | Khi nào |
| --- | --- |
| `0` | Đã lập được kế hoạch dry-run, đã cài thật hoặc đã liệt kê bản ghi cấu hình ngành. |
| `1` | `readPack()` hoặc bộ lập kế hoạch từ chối đầu vào, hoặc lệnh cài thật hay liệt kê thất bại. Mỗi lỗi có `code` và `message`, kèm cờ `uncertain` nếu kết quả chưa chắc chắn. |
| `2` | Sai cú pháp do thiếu hoặc thừa tham số hay dùng tùy chọn lạ. |
| `3` | Lệnh từ chối và không thay đổi gì nếu thiếu cấu hình lifecycle (`JUNCTURA_URL`, `JUNCTURA_TENANT`, `JUNCTURA_APP_CLIENT_ID`, `JUNCTURA_APP_CLIENT_SECRET`, `JUNCTURA_OPERATOR_TOKEN`). Xem [Cài thật và kiểm tra bản đã cài](#cài-thật-và-kiểm-tra-bản-đã-cài-issue-12). |

### Thứ tự và hình dạng bước

Kế hoạch gồm ba nhóm bước theo thứ tự:

1. **Loại đơn vị.** Dùng `PUT /v1/directory/unit-types/{unitType}` với body `{ "name": … }`, theo thứ tự `unitTypes[]` trong manifest. Thao tác này theo hợp đồng `putDirectoryUnitType` đã ghim.
2. **Đơn vị mẫu.** Dùng `PUT /v1/directory/units/{unit}` với body `{ "unitType": …, "name": … }` theo hợp đồng `putDirectoryUnit`. Kế hoạch xếp cha trước con theo độ sâu tăng dần. Các đơn vị cùng độ sâu giữ thứ tự trong `units.json`. Hợp đồng `DirectoryUnitWrite` đã ghim không có trường `parent`, nên body không chứa liên kết cha. Kế hoạch ghi giới hạn này vào `notes`.
3. **Nhóm vai trò.** Dùng `PUT /v1/directory/units/{unit}/groups/{group}` với body `{ "name": … }` theo hợp đồng `putDirectoryGroup`. Kế hoạch xếp theo đơn vị mẫu, rồi theo thứ tự `groups[]` trong manifest.

Kế hoạch dựa vào khai báo quy trình để gán nhóm:

- Bộ lập kế hoạch tạo bước gán nhóm `g` cho đơn vị `u` nếu quy trình có một bước trong `steps[]` thỏa cả `role: g` và `u.unitType ∈ steps[].unitTypes`, hoặc nếu phần mở hồ sơ thỏa cả `open.role: g` và `u.unitType ∈ open.unitTypes ?? senderUnitTypes` của quy trình đó.
- Nếu không quy trình nào gán một nhóm đã khai báo cho loại đơn vị nào, bộ lập kế hoạch chỉ ghi điều đó vào `notes` và không tạo bước cho nhóm.

Sau các bước Directory là các bước `planned`. Kế hoạch thêm một bước `bpmn.definition.load` cho mỗi quy trình theo thứ tự trong manifest. Bước này dùng `definitionKey` trùng `workflows[].id`, đã được đối chiếu với `process/@id`. Nội dung BPMN lấy nguyên văn từ `pack.workflows[].xml`. Cuối cùng là hai bước `ws_packs.schema.register` và `ws_packs.packRecord.write` với `packId`, `version` và `definitionKeys`. Thiết kế nâng phiên bản và gỡ dùng lại các ID này.

### Kiểm riêng của bộ lập kế hoạch

Các ID dùng trong đường dẫn Directory (ID của `unitTypes`, `groups` và đơn vị mẫu) phải theo mẫu tham số đường dẫn đã ghim `^[a-z][a-z0-9-]{1,63}$`. Schema stableId của cấu hình ngành chấp nhận ID một ký tự, nhưng đường dẫn tài nguyên Directory không dùng được ID đó. Nếu ID sai mẫu, bộ lập kế hoạch từ chối đầu vào với mã `PLAN_DIRECTORY_ID_INVALID`, kèm `file` và `path` như lỗi của bộ đọc. Schema cấu hình ngành đã giới hạn độ dài `name` từ 1 đến 120 ký tự, khớp với các hợp đồng ghi của Directory.

Bộ lập kế hoạch dùng ID quy trình làm khóa định nghĩa BPMN. ID phải khớp mẫu `definitionKey` mà Core đã ghim, `^[a-z][a-z0-9_]{2,63}$`. Schema stableId của cấu hình ngành vẫn cho phép gạch ngang và ID dài một hoặc hai ký tự. validateDefinition sẽ từ chối các khóa này, nên bộ lập kế hoạch dừng trước khi lập kế hoạch, báo mã `PLAN_DEFINITION_KEY_INVALID` cùng `file` và `path` như lỗi của bộ đọc. Cấu hình mẫu Health cũ từng bị từ chối vì hai khóa `chuyen-tuyen` và `thanh-toan`. Mẫu trong repo cài được sau khi đổi khóa quy trình thành `chuyentuyen` và `thanhtoan`, giữ nguyên `recordType` và nhãn.

### Ranh giới với đợt cài thật

Dry-run chỉ lập kế hoạch. Để thực thi kế hoạch, xem [Cài thật và kiểm tra bản đã cài](#cài-thật-và-kiểm-tra-bản-đã-cài-issue-12). Để nâng hoặc đổi phiên bản, chọn một phiên bản đã cài mà không cần cài lại theo cấu hình. Xem [Chọn phiên bản hoạt động và gỡ an toàn](#chọn-phiên-bản-hoạt-động-và-gỡ-an-toàn-issue-12). Các tệp kiểm tra tự động gồm `server/tests/pack-install.test.mjs` (dry-run), `server/tests/pack-lifecycle.test.mjs` (cài thật) và `server/tests/pack-selection.test.mjs` (chọn/gỡ, dùng mock DX-OS trên loopback).

## Cài thật và kiểm tra bản đã cài (issue #12)

Bỏ `--dry-run` để cài thật. Dùng `--list` để đọc các bản ghi cấu hình ngành, kể cả những bản chưa cài xong. Lệnh liệt kê chỉ đọc.

```sh
node scripts/pack-install.mjs examples/packs/health
npm run pack:install --prefix server -- ../examples/packs/health
node scripts/pack-install.mjs --list
npm run pack:list --prefix server
```

Lệnh đọc cấu hình lifecycle từ biến môi trường và không bao giờ in hay ghi log các giá trị này. `JUNCTURA_URL` là origin của Gateway. `JUNCTURA_TENANT` là tenant nơi cài cấu hình ngành. `JUNCTURA_APP_CLIENT_ID` và `JUNCTURA_APP_CLIENT_SECRET` thuộc app backend đã đăng ký, app này sở hữu bản ghi `ws_packs`.

`JUNCTURA_OPERATOR_TOKEN` là bearer token của console-admin trực tiếp trong tenant, dùng để đăng BPMN. Danh tính dùng token này cũng phải được ghi danh làm Directory manager có quyền `directory.write`. Core quản lý ghi danh này riêng với vai trò console-admin, theo subject, issuer và client đã xác thực. Xem `infra/postgres/037-directory-management.sql` và `docs/CORE_API.md` trong Core. Thiếu cấu hình thì lệnh trả mã thoát 3 và không thay đổi gì.

### Trình tự cài (`server/pack-lifecycle.mjs`)

Junctura DX-OS đã kiểm độc lập hợp đồng đăng BPMN trong PR #113 (merge tại `bb6233f86633a42e1e1e5f58812a53064e6cd9b0`). Nghiệm thu phát hành là việc riêng. Để đăng BPMN, gọi `POST /v1/workflows/definitions` với body `{"xml": …}` và `Idempotency-Key` là UUID thường. Chỉ console-admin trực tiếp của tenant đã xác thực và có `core-writer` mới được đăng. Core luôn xác định tenant từ danh tính đã xác thực.

Core trả 201 khi đăng mới và 200 khi replay yêu cầu giống hệt. Core trả 409 `idempotency_conflict` nếu cùng khóa mà nội dung khác, hoặc 409 `deployment_pending_reconciliation` nếu yêu cầu khác đang giữ chỗ (thử lại cùng khóa). Khi chưa chắc về kết quả từ engine, Core trả 503 `workflow_unavailable`. Replay cùng khóa dùng tài nguyên đã triển khai.

Để ghi Directory, lệnh dùng PUT theo tên làm khóa, với nội dung là trạng thái mong muốn (`putDirectoryUnitType`, `putDirectoryUnit`, `putDirectoryGroup`). Để đọc Directory, lệnh dùng hợp đồng danh sách, đọc các trang danh sách đơn vị rồi đối chiếu đúng Unit ID. Route riêng cho một đơn vị chỉ ghim PUT.

Core quản lý quyền ghi Directory riêng với vai trò console-admin. Chỉ người đã ghi danh quản lý Directory theo subject, issuer và client đã xác thực mới có quyền ghi. Trước khi thay đổi bất cứ dữ liệu nào, lệnh gọi `GET /v1/directory/unit-types?limit=1` với bearer token của người vận hành. Lượt đọc này kiểm đúng quyền `directory.write` mà lệnh sẽ dùng khi cài, không dùng lối tắt qua danh sách đơn vị của Console.

Nếu nhận 403, lệnh giữ nguyên trạng thái của `ws_packs`, Directory và engine. Thông báo lỗi nêu rõ người vận hành có vai trò console-admin nhưng chưa được ghi danh Directory manager có quyền `directory.write`. Nếu preflight gặp lỗi đọc khác, lệnh báo kết quả chưa chắc chắn. Khi cài, lệnh dùng thông tin xác thực đã kiểm của người vận hành cho Directory và BPMN, và dùng thông tin xác thực của app backend cho bản ghi do app sở hữu.

Lệnh chạy `readPack()` như dry-run. Nếu cấu hình ngành sai, lệnh dừng trước khi lập kế hoạch hay thực thi. Nếu cấu hình hợp lệ, lệnh dựng kế hoạch thực thi từ kế hoạch dry-run. Các bước Directory giữ nguyên thứ tự trong bốn nhóm bước `ready` sau:

1. `ws_packs.schema.register` gọi `PUT /v2/data-schemas/ws_packs` trước khi đọc hay ghi bản ghi. Lệnh gửi trạng thái mong muốn và có thể replay an toàn.
2. `ws_packs.reservation.create` upsert bản ghi `ws_packs` theo `key` với trạng thái `installing`, trước khi thay đổi Directory hay Flowable. Bản ghi giữ đúng phiên bản và mã băm của nội dung (`contentHash` = SHA-256 canonical của manifest + units + BPMN nguồn). Khi đã giữ chỗ cho một phiên bản, lệnh từ chối nội dung khác dùng cùng phiên bản, kể cả khi chưa có bản ghi hoàn tất.
3. Lệnh chạy các bước Directory và gọi `POST /v1/workflows/definitions` cho từng quy trình. Mỗi quy trình dùng một khóa tạo từ `tenant|packId|version|publish|workflowId|contentHash`.
4. `ws_packs.packRecord.finalize` thay bản ghi theo `key`, dùng ETag vừa đọc trong `If-Match`. Lệnh chỉ cập nhật nếu bản ghi giữ chỗ vẫn ở trạng thái `installing` và thuộc lần cài này. Cập nhật thành công thì trạng thái chuyển sang `available`.

Lệnh tạo khóa idempotency theo quy tắc cố định từ `tenant|packId|version|op|contentHash`, gắn với cả phiên bản và nội dung. Khi chạy lại sau một kết quả chưa chắc chắn, lệnh dùng đúng khóa và body cũ, không tự tạo khóa mới. Trước khi hoàn tất bản ghi, lệnh kiểm phản hồi đăng BPMN có `id` là chuỗi khác rỗng, `key` trùng khóa định nghĩa đã yêu cầu và `version` là số nguyên dương. Phản hồi thiếu hoặc sai các điều kiện này thì lệnh dừng và giữ nguyên bản ghi giữ chỗ. Core quyết định BPMN nghiệp vụ có hợp lệ hay không. Nếu Core trả `definition_invalid` khi đăng BPMN, lệnh báo lỗi kèm `problems` và giữ bản ghi ở trạng thái chưa hoàn tất.

Lệnh đọc từng trang qua `GET /v1/directory/units` để tìm đơn vị có đúng ID. Nếu đơn vị đó đã tồn tại với `unitType` khác, lệnh từ chối dùng đơn vị đó và báo `DIRECTORY_SCOPE_MISMATCH`. Lệnh không tự ý ghi đè loại đơn vị, nhóm hay liên kết cha ngoài cấu hình ngành.

### Trạng thái `ws_packs` và phiên bản

Schema `ws_packs` lưu một bản ghi cho mỗi phiên bản cấu hình ngành, với `uniqueKey: "key"`. Schema chỉ dùng tập con regex PostgreSQL an toàn mà Core cho phép. Regex không dùng nhóm hay phép luân phiên, và dấu gạch ngang không escape phải đứng cuối lớp ký tự.

Trường `version` không đặt thêm giới hạn độ dài hay định dạng semver. Schema manifest đã kiểm phiên bản theo mẫu riêng, nên bản ghi chấp nhận mọi phiên bản hợp lệ theo manifest, kể cả phiên bản có hậu tố tiền phát hành dài. Nếu `key` dài hơn 128 ký tự, lệnh dùng mã băm SHA-256 thay thế. Phép ánh xạ vẫn đơn ánh. Bản ghi luôn chứa phiên bản đầy đủ để lệnh kiểm lại mỗi lần đọc.

Bộ cài kiểm điều kiện phiên bản mới phải lớn hơn phiên bản cũ theo quy tắc semver tham chiếu. Bộ so sánh dùng BigInt và xếp bản tiền phát hành trước bản phát hành tương ứng. Nếu phiên bản thấp hơn phiên bản đã cài, lệnh trả `VERSION_NOT_GREATER` và giữ nguyên trạng thái đã ghi.

Khi cài thật, lệnh in JSON `{ ok, outcome: "installed" | "replayed", pack, record }` ra stdout và in tiến trình từng bước ra stderr.

### Kiểm tra bản đã cài (`--list`)

`--list` dùng danh tính của app để đọc các bản ghi `ws_packs`. Lệnh đọc đến hết danh sách trong giới hạn số trang, không ghi dữ liệu hay đăng ký schema. Nếu collection chưa tồn tại vì phạm vi của chủ sở hữu còn trống, lệnh trả `{ collection: "absent", selection: null, packs: [] }`. Stack mới vì thế có danh sách rỗng. Các phản hồi 401/403/5xx và dữ liệu không đọc được đều được báo lỗi.

Mỗi mục có `packId`, `version`, `status`, `contentHash`, `complete` (`status === "available"`), `selected` (khớp con trỏ `active`), `definitions` và `directory`. Lệnh xếp các mục theo packId, với phiên bản mới nhất trước. Ở cấp kết quả, `selection` là con trỏ hoạt động (`null` nếu chưa chọn). Nếu bản ghi nằm ngoài phạm vi sở hữu của app hoặc lệnh không xếp được thứ tự phiên bản, lệnh dừng với mã `RECORD_SCOPE_MISMATCH`.

Lệnh đọc lựa chọn qua một trang nhỏ không lọc (xem [Cơ chế giao tác](#cơ-chế-giao-tác)). Nhờ vậy, `--list` chạy được ngay cả khi chủ sở hữu mới chưa đăng ký `ws_pack_selections`.

## Chọn phiên bản hoạt động và gỡ an toàn (issue #12)

Ba lệnh sau dùng cùng cấu hình lifecycle với lệnh cài thật để chọn, gỡ hoặc xem phiên bản hoạt động của app:

```sh
node scripts/pack-install.mjs examples/packs/health --select   # chọn phiên bản của thư mục gói đang gắn
npm --prefix server run pack:select -- ../examples/packs/health
node scripts/pack-install.mjs --retire health 0.1.0            # gỡ an toàn một phiên bản đã cài
npm --prefix server run pack:retire -- health 0.1.0
node scripts/pack-install.mjs --list                              # trạng thái cài + lựa chọn hoạt động
```

- `--select <pack-dir>` kiểm cấu hình ngành offline như dry-run. Lệnh chỉ chọn đúng phiên bản đã cài đầy đủ và ở trạng thái `available`. Mã băm nội dung của cấu hình ngành đang gắn phải trùng với mã đã lưu trong bản ghi của phiên bản. Đây là kiểm tra tối thiểu giữa cấu hình đang gắn và bản ghi đã lưu. Nếu mã băm khác, lệnh trả `VERSION_CONTENT_MISMATCH`. Nếu phiên bản bị thiếu, đang `installing` hay đã `retired`, lệnh trả `SELECTION_TARGET_INVALID`. Khi chọn lại phiên bản hiện tại, lệnh vẫn kiểm cấu hình đang gắn rồi replay mà không ghi gì.
- `--retire <pack-id> <version>` chỉ đánh dấu bản ghi của phiên bản là `retired`. Nếu phiên bản đang được chọn, lệnh trả `RETIRE_SELECTED`. Hãy chọn phiên bản khác trước khi gỡ. Lệnh giữ nguyên định nghĩa BPMN đã triển khai, tài nguyên Directory và mọi bản ghi hay tài nguyên cũ mà hồ sơ đang chạy cần dùng. Gỡ lại phiên bản đã `retired` là replay.
- Mỗi app có tối đa một phiên bản hoạt động tại một thời điểm.

### Cơ chế giao tác

App lưu lựa chọn trong collection `ws_pack_selections` do app sở hữu, với đúng một bản ghi có khóa `active`. Khi khởi tạo, lệnh tạo bản ghi theo key với con trỏ rỗng. Nếu hai lệnh cùng tạo, PUT theo key thiếu If-Match sẽ trả 428 khi bản ghi đã tồn tại, nên không ghi đè. Nếu chưa có collection, lệnh đọc hiểu là chưa có lựa chọn.

Mỗi lần chạy, lệnh đọc lại bản ghi cùng ETag mạnh hiện tại và không dùng biên nhận tạo cũ. Trên Core thật, replay cùng khóa có thể trả con trỏ rỗng và ETag gốc dù một lần chọn sau đó đã commit.

Mỗi lần chọn hoặc gỡ dùng một yêu cầu nguyên tử `POST /v2/data:batch`. Batch chạy từ 1 đến 50 thao tác theo thứ tự và rollback toàn bộ nếu bất kỳ thao tác nào lỗi. Biên nhận theo `Idempotency-Key` dùng mã băm của toàn bộ yêu cầu, gồm cả các điều kiện ghi.

- **Chọn.** Lệnh thay con trỏ `active` và ghi lại bản ghi đích trong `ws_packs` với nguyên dữ liệu cũ. Mỗi lần ghi dùng ETag vừa đọc của bản ghi tương ứng. Với ETag của bản ghi đích, lệnh kiểm lại ID, `packId`, `version`, `contentHash` và trạng thái `available`. Nếu một lệnh gỡ chen vào giữa lúc liệt kê và lúc đọc bản ghi, hoặc giữa lúc đọc và lúc commit, phiên bản đã gỡ không thể được chọn.
- **Gỡ.** Lệnh ghi lại con trỏ với nguyên dữ liệu cũ theo ETag vừa đọc, rồi đánh dấu bản ghi đích là `retired` theo ETag hiện tại của bản ghi đó. Trước lượt ghi đầu tiên, lệnh đăng ký lại schema `ws_packs` hiện tại (có `retired`) theo trạng thái mong muốn. Core kiểm tất cả bản ghi cũ và dựng lại chỉ mục trong cùng một giao tác, đồng thời giữ nguyên dữ liệu. Lệnh chỉ đăng ký `ws_pack_selections` một lần.

Cả lệnh chọn và lệnh gỡ đều dùng ETag vừa đọc của con trỏ. Khi hai lệnh chọn, hoặc một lệnh chọn và một lệnh gỡ, chạy đồng thời trên cùng ETag, chỉ một lệnh có thể commit. Lệnh còn lại nhận 412, rollback toàn bộ batch và dừng với lỗi xác định (`SELECTION_PRECONDITION` hoặc `RETIRE_PRECONDITION`).

Lệnh tạo khóa idempotency từ cặp ETag đã đọc. Mỗi cặp ETag dùng đúng một yêu cầu với cùng body qua các lần thử gửi (503/423/429/5xx thì thử lại cùng khóa). Khi chạy lại CLI, lệnh đọc trạng thái đã commit và không ghi gì nếu trạng thái đã đúng yêu cầu. Một lần chọn thủ công xen vào có thể làm thay đổi lựa chọn cần thực hiện hoặc điều kiện ghi. Trong cùng một lần gọi, lệnh không tự thử lại giao tác cũ với điều kiện mới. Nếu chưa xác định được kết quả, lệnh dừng với `PENDING_NOT_SETTLED`. Con trỏ trong bản ghi `active` duy nhất giúp xác nhận giao tác đã commit hay chưa.

### Liên hệ với `JUNCTURA_PACK_DIR` (runtime #13, PR #38)

Bản ghi lựa chọn trong DX-OS là trạng thái gốc. Portal Workspace Tầng 2 phục vụ `GET /api/pack` từ cấu hình ngành đang gắn tại `JUNCTURA_PACK_DIR`. Biến này bắt buộc phải đặt. Image container mặc định trỏ tới cấu hình mẫu đã chép sẵn.

Để nâng hoặc đổi phiên bản, người vận hành dùng `pack:select` để kiểm và chọn thư mục phiên bản (ví dụ `packs/health/0.2.0`). Sau đó, đặt `JUNCTURA_PACK_DIR` trỏ tới đúng thư mục và tải lại backend. Có thể xem lại lựa chọn bằng `pack:list`. Runtime đọc từ đường dẫn đang gắn, nên người vận hành cần giữ cấu hình triển khai khớp với con trỏ đã lưu. Các thay đổi frontend và khởi động của #13 nằm ngoài phạm vi PR này.

### Chưa thuộc PR này

- Nâng/đổi cấu hình ngành theo cấu hình Workspace và nghiệm thu trên stack thật (issue #27).
