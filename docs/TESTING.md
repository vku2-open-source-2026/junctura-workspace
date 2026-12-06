<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Kiểm thử Workspace

## Kiểm tra cục bộ

Dùng [Node.js 24](../.node-version) và chạy từ gốc repo. Cài và dựng UI theo [Bắt đầu nhanh](../README.md#bắt-đầu-nhanh) trước khi kiểm tra cổng.

| Lệnh | Phạm vi và điều kiện |
| --- | --- |
| `npm run test:guards` | Kiểm thử các ràng buộc của repo bằng bộ dữ liệu mẫu trong checkout Git. Có thể chạy trước khi cài phụ thuộc. |
| `npm run check:neutral` | Kiểm từ ngữ và phụ thuộc riêng của ngành trong mã chạy. |
| `npm run check:storage` | Kiểm ràng buộc lưu trữ của mã chạy. |
| `npm --prefix server test` | Kiểm API, phân quyền, gửi lại yêu cầu và tích hợp với Core giả lập. Cài phụ thuộc backend trước. |
| `npm --prefix packages/ui test` | Kiểm thành phần, khả năng truy cập và tương phản. Cài phụ thuộc UI trước. |
| `npm --prefix app test` | Kiểm giao diện, biểu mẫu và luồng cổng với Vitest. Cài phụ thuộc UI và cổng trước. |
| `npm --prefix packages/ui run typecheck`, `npm --prefix app run typecheck` | Kiểm TypeScript. Dựng thư viện UI trước khi kiểm kiểu cổng. |
| `npm --prefix app run build` | Dựng cổng tĩnh và sao chép các thông báo giấy phép vào bản build. |
| `npm --prefix server run pack:list` | Đối chiếu các cấu hình ngành đã ghi nhận trong DX-OS. Cần cấu hình vận hành đã cấp. |

Xem [cách cài phụ thuộc Python và kiểm hợp đồng OpenAPI cùng ví dụ API](API.md#kiểm-tra-hợp-đồng).

## Chạy thử và nghiệm thu

Sau khi chạy cổng, gọi `curl -fsS http://localhost:5180/api/pack`. Kết quả là JSON có tên, phiên bản và loại hồ sơ của cấu hình ngành đang chọn. Xem [cách kiểm tuyến công khai mà không cần stack DX-OS](PORTAL.md#kiểm-tra-nhanh-không-cần-stack).

Nghiệm thu với DX-OS và Health dùng stack demo, cấu hình ngành đã kích hoạt và tài khoản mẫu. Xem [Runbook](RUNBOOK.md) để chuẩn bị môi trường và [Nghiệm thu](ACCEPTANCE.md) để xem kịch bản và kết quả.

## Kiểm tra tự động

[CI](../.github/workflows/ci.yml) chạy các kiểm tra cục bộ, kiểm cấu hình ngành, kiểm phụ thuộc, REUSE và lịch sử commit. Các workflow riêng [quét bí mật](../.github/workflows/secrets-scan.yml), [phân tích CodeQL](../.github/workflows/codeql.yml) và [tạo SBOM SPDX](../.github/workflows/sbom.yml).
