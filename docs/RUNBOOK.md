<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Runbook chạy Workspace 0.6.0

Runbook này dành cho người vận hành buổi demo. Mức 1 chỉ chạy DX-OS. Mức 2 chạy thêm Workspace với từng cấu hình ngành. Mức 3 chạy toàn bộ suite Y tế. Mỗi mức chạy độc lập. Khi chuyển mức, dừng stack đang chạy trước để tránh xung đột cổng và dữ liệu.

Nguyên tắc chung:

- Dùng tài khoản giả lập của stack demo. Không dùng dữ liệu người thật. Không chiếu màn hình có token, mật khẩu hay tệp cấu hình bí mật.
- Luôn có tài khoản chỉ xem để người xem tự bấm thử mà không làm thay đổi hồ sơ.
- Chạy thử toàn bộ kịch bản một lần trên máy demo. Trước buổi thật, xoá dữ liệu phiên rồi khởi động lại để bắt đầu từ trạng thái sạch.
- Nếu mạng hoặc stack gặp lỗi trong buổi demo, chuyển sang ảnh chụp màn hình đã chuẩn bị. Đừng sửa cấu hình trước mặt người xem.

## Mức 1 — chỉ DX-OS

Ở mức này, cho người xem thấy Tầng 1 hoạt động với danh tính, nhật ký và quy trình.

```sh
git clone https://github.com/vku2-open-source-2026/junctura-dxos.git
cd junctura-dxos
npm run setup
npm run doctor
npm run local:demo
npm run healthcheck
```

Mở Console ở `http://127.0.0.1:3000/#/getting-started`. API chạy ở `http://127.0.0.1:8080`. Để xem trạng thái, dùng tài khoản chỉ xem `demo` trong tệp cục bộ `.junctura/demo-accounts.json`. Đừng chiếu tệp này lên màn hình. Để đi qua các tab, dùng tài khoản quản trị do `local:demo` tạo. Khi demo xong, chạy `npm run local:down`. Giữ volume nếu muốn dùng lại.

Khi trình bày, nói rõ DX-OS là lõi trung lập và không có nhãn ngành. Workspace và các ứng dụng Tầng 3 gọi lõi thay mặt người dùng.

## Mức 2 — DX-OS + Workspace với từng cấu hình ngành

Dùng cùng một bản build Workspace để demo từng cấu hình ngành. Mọi nhãn Workspace hiển thị đều lấy từ cấu hình ngành đang cài.

Để dựng lại Workspace `0.6.0`, vào [Releases](https://github.com/vku2-open-source-2026/junctura-workspace/releases) và tải `junctura-workspace-0.6.0.tar.gz` cùng tệp checksum có cùng tên và thêm hậu tố `.sha256`. Sau đó chạy các lệnh dưới đây.

```sh
sha256sum -c junctura-workspace-0.6.0.tar.gz.sha256
tar -xzf junctura-workspace-0.6.0.tar.gz
cd junctura-workspace-0.6.0
```

Chạy các lệnh chuẩn bị sau một lần trong thư mục Workspace.

```sh
npm --prefix packages/ui ci
npm --prefix server ci
npm --prefix app ci
npm --prefix packages/ui run build
```

Chạy DX-OS ở chế độ nền như mức 1. Lấy tệp môi trường portal do `demo:setup` của Junctura Health tạo và lưu thành `.junctura/portal-api.env` theo hướng dẫn trong `docs/PORTAL.md`. Sau đó chạy backend và giao diện.

```sh
node --env-file=.junctura/portal-api.env server/main.mjs
npm --prefix app run dev
```

Giao diện chạy ở `http://localhost:5180`. Backend chạy ở `http://127.0.0.1:5190`. Trình duyệt chỉ kết nối với giao diện. Vite chuyển tiếp `/api` sang backend.

Lặp lại các bước sau cho từng cấu hình ngành.

1. Cấu hình Y tế: `JUNCTURA_PACK_DIR=examples/packs/health node --env-file=.junctura/portal-api.env server/main.mjs`.
2. Mở các trang công khai `#/hop-dong`, `#/quy-trinh`, `#/co-so` và kiểm tra xem loại hồ sơ, quy trình và loại đơn vị có đổi theo cấu hình ngành đang chạy không. Sau đó đăng nhập và xem các trang `#/lam-viec`, `#/lam-viec/bang-tin`, `#/lam-viec/tim-kiem`, `#/ho-so`.

Nếu cấu hình đăng nhập dùng chung client (`OIDC_PORTAL_MODE=same-client`), dùng chính định danh của backend Workspace để cài và kích hoạt gói. Chuẩn bị biến môi trường và quyền vận hành theo [hướng dẫn cài gói](PACK_FORMAT.md#cài-thật-và-kiểm-tra-bản-đã-cài-issue-12). Đặt `PACK_DIR` trỏ tới thư mục gói mà backend dùng.

Archive của repo Health ở tag `v0.2.0` chứa **pack `0.1.0`**. Để dựng từ Git đúng bản pack `0.2.0` đang chạy trên live, lấy thư mục `pack/` theo SHA của [commit Health `55ac969`](https://github.com/vku2-open-source-2026/junctura-health/tree/55ac969f9398bc2ef9b60b5688687b7a20b1099a/pack). Archive Health `0.6.0` cũng chứa pack `0.2.0` này tại `pack/`.

```sh
node scripts/pack-install.mjs "$PACK_DIR"
node scripts/pack-install.mjs "$PACK_DIR" --select
node scripts/pack-install.mjs --list
```

Đối chiếu `selection.version` và `selection.contentHash` với gói đã cài. Pack Health `0.2.0` đã nghiệm thu có mã băm `49a9ae8351e40df128782b5548caf31e06f2e0867c33095483c73361cc435060`. Gọi `GET /api/pack` để xem Workspace đang dùng gói nào. Sau đó đăng nhập bằng tài khoản nghiệp vụ và kiểm tra `GET /api/cases/options` trả mã `200` kèm quy trình và đơn vị nhận.

Dùng tài khoản thành viên đơn vị không thuộc nhóm vai trò nào của cấu hình ngành làm tài khoản chỉ xem. Người dùng vẫn xem được việc, bảng tin, danh bạ, tài liệu được chia sẻ và hồ sơ mình tham gia. Vì thiếu nhóm vai trò, họ không thể mở hồ sơ mới hay hoàn tất bước. Nếu cần tài khoản cho người xem bấm thử, tạo trước qua API Directory của DX-OS. Chỉ gán tư cách thành viên đơn vị và để tài khoản ngoài các nhóm nghiệp vụ.

Để bật trợ lý hỏi đáp, thêm các dòng sau vào tệp môi trường backend.

```sh
JUNCTURA_ASSISTANT_ENABLED=true
JUNCTURA_ASSISTANT_URL=http://127.0.0.1:11434/v1/chat/completions
JUNCTURA_ASSISTANT_MODEL=<tên-mô-hình>
```

Dùng endpoint tương thích OpenAI chạy trong mạng của bạn. Đừng đưa URL hay khoá mô hình vào trình duyệt. Mặc định, trợ lý hỏi đáp tắt. Khi tắt, mục Trợ lý hỏi đáp sẽ ẩn và route sẽ trả 404 `feature_disabled` như dự kiến.

## Mức 3 — toàn bộ suite Y tế

Ở mức này, chạy nhiều ứng dụng Tầng 3 trên cùng một DX-OS. Nhân viên dùng Workspace để xử lý hồ sơ liên thông.

1. Chạy DX-OS như ở mức 1. Chạy `demo:setup` của Junctura Health cho tenant demo và domain cục bộ để tạo client, tài khoản và tệp môi trường cho các ứng dụng.
2. Khởi động các ứng dụng trong suite (Clinic, Hospital, MyHealth, Pharmacy, Insurance) theo README của Junctura Health. Dùng tài khoản mẫu của từng ứng dụng để kiểm tra xem có mở được ứng dụng đó không.
3. Chạy Workspace với `JUNCTURA_PACK_DIR=examples/packs/health` và tệp `.junctura/portal-api.env` do `demo:setup` tạo.
4. Để demo một vòng xử lý, mở hồ sơ ở đơn vị gửi tại `#/ho-so/mo`. Sau đó đăng nhập bằng tài khoản của đơn vị nhận, xử lý bước trong `#/lam-viec` rồi thêm ghi chú/tệp. Cuối cùng, xem lại lịch sử và số liệu ở `#/dieu-hanh`.
5. Tắt thử một ứng dụng Tầng 3 (ví dụ ứng dụng của đơn vị nhận) và lặp lại bước xử lý trong Workspace để chứng minh hồ sơ vẫn đi tiếp mà không phụ thuộc ứng dụng đó.
6. Kết thúc demo bằng cách mở `#/dieu-hanh/doi-soat` và `#/dieu-hanh/hau-kiem` với tài khoản có quyền đọc audit. Dùng tài khoản chỉ xem để mở lại hai trang này mà không thay đổi dữ liệu.

Trước buổi demo, vào thư mục gốc của Workspace rồi chạy `npm run release:package` và `npm run release:verify` để chốt tệp nguồn phát hành, SHA-256 và SBOM. Với bản `0.6.0`, đối chiếu `release/junctura-workspace-0.6.0.tar.gz.sha256` với bản đã ghi trong hồ sơ phát hành. Dùng cùng tag với các thành phần nêu trong [quy ước phát hành Suite](https://github.com/vku2-open-source-2026/junctura-health/blob/main/docs/SUITE.md#phát-hành-đồng-bộ). Hoàn tất việc gắn tag và phát hành trước khi demo.

## Tài khoản chỉ xem

- **DX-OS:** `demo` là tài khoản chỉ xem của suite, do `local:demo` tạo. Mật khẩu nằm trong `.junctura/demo-accounts.json`. Đừng in mật khẩu ra màn hình.
- **Workspace:** tạo một tài khoản thành viên đơn vị không thuộc nhóm vai trò nào của cấu hình ngành. Chỉ dùng tài khoản này cho phần thao tác tự do. Dùng tài khoản nghiệp vụ riêng cho mọi thao tác ghi (mở hồ sơ, hoàn tất bước, đăng tin, tải tài liệu, cấp đồng thuận).
- **Ứng dụng Tầng 3:** nếu ứng dụng có tài khoản mẫu chỉ xem, dùng tài khoản đó. Đừng dùng tài khoản quản trị cho phần người xem bấm thử.
