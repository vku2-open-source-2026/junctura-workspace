<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Junctura Workspace

**Tầng 2 của Junctura: không gian làm việc chung cho tổ chức có nhiều đơn vị cùng xử lý hồ sơ và công việc.** Mọi dữ liệu nằm ở lõi Junctura DX-OS (Tầng 1); Workspace chỉ thêm giao diện, quy trình và quyền theo từng đơn vị. Muốn dùng cho ngành nào, chỉ cần cài một bộ cấu hình ngành gồm nhãn, vai trò, loại hồ sơ, biểu mẫu và quy trình; mã nguồn không chứa từ ngữ của riêng ngành nào.

## Làm được gì

| Phần | Việc |
| --- | --- |
| Làm việc | Việc hôm nay của đơn vị, bảng tin, danh bạ liên thông, kho tài liệu của đơn vị |
| Hồ sơ | Mở hồ sơ theo biểu mẫu, hoàn tất từng bước của quy trình (BPMN 2.0), trao đổi và đính kèm tệp |
| Điều hành | Số liệu sống theo trạng thái, loại hồ sơ, đơn vị gửi, đơn vị nhận, đọc từ DX-OS |
| Trợ lý hỏi đáp | Tuỳ chọn, tắt mặc định; chỉ trả lời từ nội dung người hỏi được phép đọc |

Giao diện tiếng Việt, dùng được bằng bàn phím, có chế độ sáng/tối và cỡ chữ. Đăng nhập bằng danh tính Junctura (OIDC + PKCE); quyền hành động chỉ tính theo nhóm của đúng đơn vị đang chọn.

## Thành phần

```text
app/          cổng web (React, Vite)
packages/ui   thư viện giao diện dùng chung @junctura/ui
server/       API /api (Node 24): giữ bí mật ứng dụng, ghi dữ liệu vào DX-OS, giới hạn tần suất
examples/     hai bộ cấu hình ngành mẫu (education, health) và ví dụ gọi API; chỉ dữ liệu tổng hợp
schemas/      JSON Schema cho định dạng cấu hình ngành
docs/         hướng dẫn chạy, API, định dạng, nghiệm thu, kế hoạch
```

## Chạy thử

Cần Node 24 và một stack Junctura DX-OS đang chạy; các bước đầy đủ ở [docs/RUNBOOK-DEMO.md](docs/RUNBOOK-DEMO.md).

```sh
npm --prefix packages/ui ci && npm --prefix packages/ui run build
npm --prefix server ci
npm --prefix app ci
npm --prefix app run dev
```

Kiểm tra trước khi đóng góp:

```sh
npm --prefix packages/ui test
npm --prefix server test
npm --prefix app test
npm run check:neutral && npm run test:guards
```

Chạy bằng container (Caddy phục vụ cổng, API nằm sau): xem `compose.yaml` và [docs/PORTAL.md](docs/PORTAL.md).

## Bảo mật và chất lượng

- Cổng không giữ bí mật nào ở trình duyệt; API kiểm tra danh tính bằng chính bearer của người gọi và giới hạn tần suất theo phiên, theo địa chỉ và theo lần đăng nhập thất bại.
- CI: kiểm tra kiểu, kiểm thử, quét bí mật (gitleaks), CodeQL, SBOM, kiểm lỗ hổng phụ thuộc và kiểm tra lịch sử commit. Ảnh container ghim theo digest, bỏ mọi capability.
- Xem [SECURITY.md](SECURITY.md) để báo lỗ hổng.

## Tài liệu

[Cổng và biến môi trường](docs/PORTAL.md) · [API](docs/API.md) · [Định dạng cấu hình ngành](docs/PACK_FORMAT.md) · [Nghiệm thu](docs/ACCEPTANCE.md) · [Kế hoạch Tầng 2](docs/PLAN.md) · [Đóng góp](CONTRIBUTING.md) · [Lịch sử thay đổi](CHANGELOG.md)

Giấy phép Apache-2.0.
