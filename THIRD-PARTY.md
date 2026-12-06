<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Thành phần bên thứ ba

Junctura Workspace phát hành theo [Apache License 2.0](LICENSE). Tài liệu này liệt kê những gì dự án dùng nhưng không phải do dự án viết, kèm giấy phép. **Không có mã nguồn bên thứ ba nào được chép vào repo**: thư viện được khai trong `package.json`, khóa phiên bản bằng `package-lock.json` và cài từ registry bằng `npm ci`.

Danh sách lấy từ trường `license` trong từng lockfile ở phiên bản hiện tại. Khi thêm hoặc nâng cấp thư viện, cập nhật lại tài liệu này.

## 1. Phần do dự án viết

| Thành phần | Thư mục | Giấy phép |
| --- | --- | --- |
| Backend của cổng (Node.js, không framework) | `server/` | Apache-2.0 |
| Giao diện cổng (React) | `app/` | Apache-2.0 |
| Thư viện giao diện dùng chung `@junctura/ui` | `packages/ui/` | Apache-2.0 |
| Công cụ kiểm tra và đóng gói | `scripts/` | Apache-2.0 |

`@junctura/server-client` là máy khách Node.js của lõi Junctura DX-OS, cùng nhóm tác giả và cùng giấy phép Apache-2.0; backend gọi lõi qua máy khách này.

## 2. Thư viện chạy cùng sản phẩm

### 2.1 Backend (`server/`)

| Thư viện | Phiên bản | Giấy phép | Dùng để |
| --- | --- | --- | --- |
| @junctura/server-client | ^0.4.0 (khóa ở 0.4.0) | Apache-2.0 | Gọi lõi Junctura DX-OS |
| ajv | 8.20.0 | MIT | Kiểm tra JSON Schema của cấu hình ngành |
| fast-deep-equal, json-schema-traverse, require-from-string | 3.1.3 / 1.0.0 / 2.0.2 | MIT | Phụ thuộc của ajv |
| fast-uri | 3.1.9 | BSD-3-Clause | Phụ thuộc của ajv |
| saxes | 6.0.0 | ISC | Đọc XML BPMN để kiểm tra định nghĩa quy trình |
| xmlchars | 2.2.0 | MIT | Phụ thuộc của saxes |

### 2.2 Giao diện (`app/` và `packages/ui/`)

| Thư viện | Phiên bản | Giấy phép | Dùng để |
| --- | --- | --- | --- |
| react, react-dom, scheduler | 19.3.1 / 19.3.1 / 0.28.0 | MIT | Dựng giao diện |
| lucide-react | 1.76.0 (app), 1.81.0 (ui) | ISC | Biểu tượng |
| @fontsource-variable/inter | 5.3.0 | OFL-1.1 | Phông chữ Inter |
| @fontsource-variable/jetbrains-mono | 5.3.0 | OFL-1.1 | Phông chữ JetBrains Mono |
| @types/react, csstype | 19.3.x / 3.2.4 | MIT | Kiểu TypeScript đi kèm |

**Phông chữ.** Inter và JetBrains Mono được phát hành theo [SIL Open Font License 1.1](https://openfontlicense.org/), cho phép dùng và phân phối kèm phần mềm. Tệp phông được `npm ci` tải từ registry và đóng vào bản dựng của cổng; phông không bị sửa đổi.

## 3. Công cụ phát triển và kiểm tra (không phân phối)

Chỉ dùng khi build và kiểm thử giao diện: TypeScript, Vite, Vitest, Testing Library, jsdom, Tailwind CSS và phụ thuộc của chúng. Bảng đếm theo giấy phép các mục `node_modules/` có `dev: true` trong `app/package-lock.json`.

| Giấy phép | Số thư viện |
| --- | --- |
| MIT | 199 |
| MPL-2.0 | 12 |
| ISC | 8 |
| Apache-2.0 | 6 |
| BSD-2-Clause, BSD-3-Clause | 2 + 2 |
| MIT-0, 0BSD, BlueOak-1.0.0, CC-BY-4.0 | 1 + 1 + 1 + 1 |

Các thư viện MPL-2.0 là công cụ biên dịch (như `lightningcss`), dùng nguyên bản, không sửa và không đóng vào sản phẩm. Thư viện CC-BY-4.0 là dữ liệu trình duyệt hỗ trợ (`caniuse-lite`), chỉ dùng lúc build.

Công cụ Python chỉ chạy trong CI: `reuse` 6.2.0 (kiểm tra SPDX, `requirements-reuse.txt`), `jsonschema` 4.23.0 cùng `referencing`, `attrs`, `rpds-py`, `jsonschema-specifications`, `typing-extensions` (kiểm tra schema, `requirements-contracts.txt`). Không công cụ nào được đưa vào sản phẩm.

## 4. Ảnh nền của container

| Ảnh | Giấy phép | Dùng để |
| --- | --- | --- |
| `node:24-alpine` | MIT (Node.js); Alpine Linux gồm nhiều thành phần với giấy phép riêng | Dựng giao diện (`Dockerfile`) và chạy backend (`server/Dockerfile`) |
| `caddy:2-alpine` | Apache-2.0 (Caddy) | Phục vụ giao diện và chuyển tiếp API (`Dockerfile`) |

Caddy do dự án Caddy phát hành theo Apache-2.0 và được dùng nguyên bản, không sửa đổi.

## 5. Dữ liệu và ví dụ

| Dữ liệu | Nguồn | Ghi chú |
| --- | --- | --- |
| Cấu hình ngành mẫu (`examples/packs/`) | Do dự án tự viết | Dữ liệu tổng hợp, không mô tả người thật hay tổ chức thật |
| Hợp đồng và schema (`schemas/`, `docs/contracts/`) | Do dự án tự viết | Theo đặc tả JSON Schema Draft 2020-12 và OpenAPI 3.1 |

## Thông báo đi cùng bản web

Bản build phục vụ `/notices/THIRD-PARTY-NOTICES.txt`, kèm toàn văn OFL ở hai thư mục phông dưới `app/dist/notices/`. Các tệp lấy từ phiên bản phụ thuộc trong lockfile và đi cùng tài sản trình duyệt.
