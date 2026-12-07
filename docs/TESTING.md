<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Kiểm thử Workspace

## Kiểm tra cục bộ

Dùng [Node.js 24](../.node-version) và chạy các lệnh từ thư mục gốc của repo. Trước khi kiểm tra cổng, hãy cài phụ thuộc và build UI theo hướng dẫn [Bắt đầu nhanh](../README.md#bắt-đầu-nhanh).

| Lệnh | Phạm vi và điều kiện |
| --- | --- |
| `npm run test:guards` | Kiểm tra các ràng buộc của repo bằng dữ liệu mẫu trong checkout Git. Bạn có thể chạy lệnh này trước khi cài phụ thuộc. |
| `npm run check:neutral` | Kiểm tra xem mã chạy có dùng từ ngữ hoặc phụ thuộc riêng của ngành hay không. |
| `npm run check:storage` | Kiểm tra các ràng buộc về lưu trữ trong mã chạy. |
| `npm --prefix server test` | Kiểm thử API, phân quyền, việc gửi lại yêu cầu và tích hợp với Core giả lập. Cài phụ thuộc backend trước khi chạy. |
| `npm --prefix packages/ui test` | Kiểm thử các thành phần UI, khả năng truy cập và độ tương phản. Cài phụ thuộc UI trước khi chạy. |
| `npm --prefix app test` | Dùng Vitest để kiểm thử giao diện, biểu mẫu và các luồng thao tác trên cổng. Cài phụ thuộc của UI và cổng trước khi chạy. |
| `npm --prefix packages/ui run typecheck`, `npm --prefix app run typecheck` | Kiểm tra kiểu TypeScript. Build thư viện UI trước khi kiểm tra kiểu của cổng. |
| `npm --prefix app run build` | Build cổng tĩnh và chép các thông báo giấy phép vào bản build. |
| `npm --prefix server run pack:list` | Đối chiếu các cấu hình ngành đã ghi nhận trong DX-OS. Dùng cấu hình vận hành đã được cấp. |

Xem [cách cài phụ thuộc Python và kiểm hợp đồng OpenAPI cùng ví dụ API](API.md#kiểm-tra-hợp-đồng).

## Chạy thử và nghiệm thu

Chạy cổng, rồi gọi `curl -fsS http://localhost:5180/api/pack`. API trả về JSON chứa tên, phiên bản và loại hồ sơ của cấu hình ngành đang chọn. Xem [cách kiểm tuyến công khai mà không cần stack DX-OS](PORTAL.md#kiểm-tra-nhanh-không-cần-stack).

Khi nghiệm thu với DX-OS và Health, hãy dùng stack demo, cấu hình ngành đã kích hoạt và tài khoản mẫu. Làm theo [Runbook](RUNBOOK.md) để chuẩn bị môi trường. Kịch bản và kết quả có trong tài liệu [Nghiệm thu](ACCEPTANCE.md).

## Kiểm tra tự động

[CI](../.github/workflows/ci.yml) chạy các bài kiểm tra cục bộ và kiểm tra cấu hình ngành, phụ thuộc, REUSE và lịch sử commit. Các tác vụ [quét bí mật](../.github/workflows/secrets-scan.yml), [phân tích CodeQL](../.github/workflows/codeql.yml) và [tạo SBOM SPDX](../.github/workflows/sbom.yml) chạy trong các workflow riêng.
