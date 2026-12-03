<!-- SPDX-FileCopyrightText: 2026 Junctura Contributors -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Bằng chứng nghiệm thu

Thư mục này nhận bằng chứng do `scripts/acceptance.sh` sinh ra, mỗi lần chạy
một thư mục con `<YYYYMMDDTHHMMSSZ>/`:

| Tệp | Nội dung |
| --- | --- |
| `environment.txt` | Commit Workspace/DX-OS, phiên bản Node, Docker Compose, tenant, origin, tên Compose project |
| `results.tsv` | Mức, vai trò, kết quả, ghi chú của từng mốc |
| `run-<gói>.json` / `.md` | Chi tiết kịch bản mức 2 cho Giáo dục và Y tế |
| `verify-<mốc>.json` / `.md` | Đối chiếu sau khi dựng lại container hoặc nâng phiên bản gói |
| `session-<gói>.json` | Mã hồ sơ, tệp, tài liệu và tin dùng cho bước đối chiếu |
| `packs/<gói>-<phiên bản>/` | Bản sao gói đã nâng phiên bản cho mức 4 (không chứa secret) |
| `level3.md` | Ghi chú mức 3 nếu chưa chạy |
| `*.log` | Log rút gọn của DX-OS và Workspace |

Không commit token, mật khẩu, khóa hay `.env`. Thư mục bằng chứng chỉ chứa dữ
liệu tổng hợp và mã định danh của stack tạm; credential của lần chạy nằm trong
`.junctura/acceptance/`, đã bị Git bỏ qua.

Đường dẫn máy của người chạy được thay bằng `<WORKSPACE_DIR>` (thư mục repo
này) và `<DXOS_DIR>` (worktree DX-OS dùng một lần) để bằng chứng không gắn với
một máy cụ thể.
