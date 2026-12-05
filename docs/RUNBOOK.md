<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Runbook chạy Workspace 0.6.0

Tài liệu cho người vận hành buổi demo. Ba mức dưới đây tăng dần; mức 1 chỉ cần DX-OS, mức 2 thêm Workspace với từng cấu hình ngành, mức 3 là toàn bộ suite Y tế. Mỗi mức chạy độc lập: dừng stack của mức trước rồi mới chuyển mức để tránh tranh cổng và dữ liệu.

Nguyên tắc chung:

- Dùng tài khoản giả lập của stack demo; không dùng dữ liệu người thật và không chiếu màn hình chứa token, mật khẩu hay tệp cấu hình bí mật.
- Luôn có tài khoản chỉ xem để người xem tự bấm thử mà không làm thay đổi hồ sơ.
- Chạy trước toàn bộ kịch bản một lần trên máy demo, sau đó xoá dữ liệu phiên và khởi động lại sạch trước buổi thật.
- Nếu mạng hoặc stack lỗi tại buổi thật, chuyển sang video dự phòng ở cuối tài liệu; không sửa cấu hình trước mặt người xem.

## Mức 1 — chỉ DX-OS

Mục tiêu: chứng minh Tầng 1 chạy và có danh tính, nhật ký, quy trình.

```sh
git clone https://github.com/vku2-open-source-2026/junctura-dxos.git
cd junctura-dxos
npm run setup
npm run doctor
npm run local:demo
npm run healthcheck
```

Mở Console ở `http://127.0.0.1:3000/#/getting-started`, API ở `http://127.0.0.1:8080`. Dùng tài khoản `demo` chỉ xem trong `.junctura/demo-accounts.json` (tệp cục bộ, không chiếu lên màn hình) để xem trạng thái, hoặc tài khoản quản trị do `local:demo` tạo để đi qua các tab. Kết thúc bằng `npm run local:down`; giữ volume nếu muốn dùng lại.

Điểm cần nói: DX-OS là lõi trung lập, không có nhãn ngành; Workspace và các ứng dụng Tầng 3 gọi lõi thay mặt người dùng.

## Mức 2 — DX-OS + Workspace với từng cấu hình ngành

Mục tiêu: cùng một bản build Workspace trình bày hai cấu hình ngành khác nhau và mọi nhãn đến từ cấu hình ngành đang cài.

Để dựng lại Workspace `0.6.0` từ [Releases](https://github.com/vku2-open-source-2026/junctura-workspace/releases), tải `junctura-workspace-0.6.0.tar.gz` và tệp checksum cùng tên có hậu tố `.sha256` rồi chạy:

```sh
sha256sum -c junctura-workspace-0.6.0.tar.gz.sha256
tar -xzf junctura-workspace-0.6.0.tar.gz
cd junctura-workspace-0.6.0
```

Chuẩn bị một lần trong thư mục Workspace:

```sh
npm --prefix packages/ui ci
npm --prefix server ci
npm --prefix app ci
npm --prefix packages/ui run build
```

Chạy nền DX-OS (mức 1) và lấy tệp môi trường portal do `demo:setup` của Junctura Health tạo, đặt thành `.junctura/portal-api.env` như `docs/PORTAL.md`. Sau đó chạy backend và giao diện:

```sh
node --env-file=.junctura/portal-api.env server/main.mjs
npm --prefix app run dev
```

Giao diện ở `http://localhost:5180`; backend ở `http://127.0.0.1:5190`. Trình duyệt chỉ nói chuyện với giao diện, Vite chuyển tiếp `/api` sang backend.

Lặp lại cho từng cấu hình ngành:

1. Cấu hình Y tế: `JUNCTURA_PACK_DIR=examples/packs/health node --env-file=.junctura/portal-api.env server/main.mjs`.
2. Cấu hình Giáo dục: dừng backend, chạy lại với `JUNCTURA_PACK_DIR=examples/packs/education`; tải lại trang, không build lại giao diện.
3. Kiểm tra trang công khai `#/hop-dong`, `#/quy-trinh`, `#/co-so` đổi đúng loại hồ sơ, quy trình và loại đơn vị của cấu hình ngành; đăng nhập, xem `#/lam-viec`, `#/lam-viec/bang-tin`, `#/lam-viec/tim-kiem`, `#/ho-so`.

Với cấu hình đăng nhập cùng client (`OIDC_PORTAL_MODE=same-client`), cài và kích hoạt gói bằng cùng định danh backend chạy Workspace. Chuẩn bị biến môi trường và quyền vận hành theo [hướng dẫn cài gói](PACK_FORMAT.md#cài-thật-và-kiểm-tra-bản-đã-cài-issue-12). `PACK_DIR` phải trỏ tới thư mục gói mà backend dùng.

Archive của repo Health gắn tag `v0.2.0` chứa **pack `0.1.0`**. Để dựng cùng pack `0.2.0` đang chạy trên live, lấy thư mục `pack/` từ [commit Health `55ac969`](https://github.com/vku2-open-source-2026/junctura-health/tree/55ac969f9398bc2ef9b60b5688687b7a20b1099a/pack). Dùng SHA này khi cần dựng pack từ Git. Archive Health `0.6.0` chứa cùng pack `0.2.0` tại `pack/`.

```sh
node scripts/pack-install.mjs "$PACK_DIR"
node scripts/pack-install.mjs "$PACK_DIR" --select
node scripts/pack-install.mjs --list
```

Đối chiếu `selection.version` và `selection.contentHash` với gói đã cài. Mã băm của pack Health `0.2.0` đã nghiệm thu là `49a9ae8351e40df128782b5548caf31e06f2e0867c33095483c73361cc435060`. `GET /api/pack` hiển thị gói đang được gắn vào Workspace. Đăng nhập bằng tài khoản nghiệp vụ và xác nhận `GET /api/cases/options` trả `200` cùng quy trình và đơn vị nhận.

Tài khoản chỉ xem: dùng một tài khoản thành viên đơn vị không có nhóm vai trò của cấu hình ngành. Tài khoản này xem được việc, bảng tin, danh bạ, tài liệu được chia sẻ và hồ sơ tham gia, nhưng không mở được hồ sơ mới hay hoàn tất bước vì thiếu nhóm. Nếu cần một tài khoản chỉ xem cho người xem bấm thử, tạo trước bằng API Directory của DX-OS và chỉ gán tư cách thành viên đơn vị, không gán nhóm nghiệp vụ.

Nếu bật trợ lý hỏi đáp, thêm vào tệp môi trường backend:

```sh
JUNCTURA_ASSISTANT_ENABLED=true
JUNCTURA_ASSISTANT_URL=http://127.0.0.1:11434/v1/chat/completions
JUNCTURA_ASSISTANT_MODEL=<tên-mô-hình>
```

Endpoint phải tương thích OpenAI và chạy trong mạng của bạn; không đưa URL hay khoá mô hình vào trình duyệt. Khi tắt (mặc định), mục Trợ lý hỏi đáp không xuất hiện và route trả 404 `feature_disabled`; đó là hành vi đúng, không phải lỗi.

## Mức 3 — toàn bộ suite Y tế

Mục tiêu: nhiều ứng dụng Tầng 3 cùng chạy trên một DX-OS, Workspace là nơi nhân viên xử lý hồ sơ liên thông.

1. Chạy DX-OS mức 1 và `demo:setup` của Junctura Health cho tenant demo, domain cục bộ; lệnh này tạo client, tài khoản và tệp môi trường cho các ứng dụng.
2. Khởi động các ứng dụng của suite (Clinic, Hospital, MyHealth, Pharmacy, Insurance) theo README của Junctura Health; kiểm tra mỗi ứng dụng mở được bằng tài khoản mẫu của chính nó.
3. Chạy Workspace với `JUNCTURA_PACK_DIR=examples/packs/health` và tệp `.junctura/portal-api.env` do `demo:setup` tạo.
4. Trình diễn một vòng hồ sơ: mở hồ sơ ở đơn vị gửi trong `#/ho-so/mo`, đăng nhập đơn vị nhận để xử lý bước trong `#/lam-viec`, thêm ghi chú/tệp, rồi xem lại lịch sử và số liệu ở `#/dieu-hanh`.
5. Tắt thử một ứng dụng Tầng 3 (ví dụ ứng dụng của đơn vị nhận) và lặp lại bước xử lý trong Workspace để chứng minh hồ sơ vẫn đi tiếp mà không phụ thuộc ứng dụng đó.
6. Kết thúc ở `#/dieu-hanh/doi-soat` và `#/dieu-hanh/hau-kiem` bằng tài khoản có quyền đọc audit; dùng tài khoản chỉ xem để mở lại các trang này mà không thay đổi dữ liệu.

Trước buổi thật, chạy `npm run release:package` và `npm run release:verify` ở gốc Workspace để chốt tệp nguồn phát hành, SHA-256 và SBOM. Với bản `0.6.0`, đối chiếu `release/junctura-workspace-0.6.0.tar.gz.sha256` với bản đã ghi trong hồ sơ phát hành. Dùng cùng tag với các thành phần trong [quy ước phát hành Suite](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md#phát-hành-đồng-bộ). Hoàn tất tag và phát hành trước khi trình diễn.

## Tài khoản chỉ xem

- **DX-OS:** `demo` do `local:demo` tạo là tài khoản chỉ xem của suite; mật khẩu nằm trong `.junctura/demo-accounts.json`, không in ra màn hình.
- **Workspace:** tạo một tài khoản thành viên đơn vị không thuộc nhóm vai trò nào của cấu hình ngành. Chỉ dùng tài khoản này cho phần thao tác tự do; mọi thao tác ghi (mở hồ sơ, hoàn tất bước, đăng tin, tải tài liệu, cấp đồng thuận) phải dùng tài khoản nghiệp vụ riêng.
- **Ứng dụng Tầng 3:** dùng tài khoản mẫu chỉ xem của từng ứng dụng nếu có; không dùng tài khoản quản trị để người xem bấm thử.

## Video dự phòng

Quay trước một video 6–8 phút, lưu cục bộ (không phát trực tiếp), có phụ đề tiếng Việt và không lộ token, mật khẩu hay tệp env:

1. 0:00–0:40 — trang công khai của cấu hình ngành, mở `#/hop-dong` và một loại hồ sơ có sơ đồ.
2. 0:40–1:40 — DX-OS Console, tài khoản `demo` chỉ xem, nhật ký và trạng thái.
3. 1:40–3:00 — Workspace `#/lam-viec`: việc hôm nay, bảng tin, tìm kiếm hợp nhất và mở đúng bản ghi nguồn.
4. 3:00–5:00 — mở hồ sơ, xử lý bước ở đơn vị nhận, ghi chú và tệp; quay lại lịch sử.
5. 5:00–6:00 — `#/dieu-hanh`: số liệu, lọc đơn vị, xuất CSV; đối soát audit và hậu kiểm.
6. 6:00–6:40 — đổi `JUNCTURA_PACK_DIR` sang cấu hình ngành còn lại và tải lại trang để thấy nhãn đổi theo cấu hình ngành, không build lại.
7. 6:40–7:00 — câu kết: dữ liệu ở DX-OS, Workspace chỉ là tầng trình bày và điều phối.

Trước khi chiếu, kiểm tra video phát được khi tắt mạng, âm lượng và phụ đề; chuẩn bị thêm ảnh chụp các màn hình chính trong cùng thư mục để dùng khi video không mở được.
