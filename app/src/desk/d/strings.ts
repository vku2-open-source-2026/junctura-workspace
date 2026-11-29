// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

/** Strings of space D (Điều hành), in plain Vietnamese for the coordinating unit and facility staff. */
export const dataStrings = {
  overview: {
    title: "Tổng quan điều hành",
    lead: "Số liệu sống từ Tầng 1: hồ sơ đang chạy ở đâu, xử lý mất bao lâu, đơn vị nào đang giữ.",
    running: "Hồ sơ đang chạy",
    completed: "Hồ sơ hoàn tất",
    cancelled: "Hồ sơ đã huỷ",
    activeApps: "Ứng dụng đơn vị đang hoạt động",
    activeAppsHint: "Ứng dụng Tầng 3 có hoạt động gần đây.",
    waitingTitle: "Hồ sơ đang chờ theo đơn vị",
    waitingHint: "Căn theo bước đang chờ của từng hồ sơ, trong 100 hồ sơ gần nhất.",
    waitingNone: "Không có hồ sơ nào đang chờ.",
    overdue: "quá 24 giờ",
    waitingAt: "hồ sơ chờ",
    durationTitle: "Thời gian xử lý",
    durationHint: "Theo hồ sơ hoàn tất gần nhất của từng quy trình của gói.",
    median: "Trung vị",
    max: "Lâu nhất",
    durationNone: "Chưa có hồ sơ hoàn tất nào để tính thời gian xử lý.",
    perWorkflow: "Theo từng quy trình",
    columnWorkflow: "Quy trình",
    columnRunning: "Đang chạy",
    columnCompleted: "Hoàn tất",
    columnCancelled: "Đã huỷ",
    columnSteps: "Các bước",
    columnFacilities: "Đơn vị phụ trách",
    noStep: "—",
    refresh: "Làm mới",
    updatedAt: "Cập nhật lúc",
  },
  exchange: {
    title: "Trao đổi dữ liệu",
    lead: "Sự kiện trao đổi dữ liệu giữa các đơn vị, đọc từ nhật ký có chuỗi băm của Tầng 1.",
    sourceNote: "Nhật ký chuỗi băm của Tầng 1",
    rangeLabel: "Khoảng thời gian",
    range24h: "24 giờ qua",
    range7d: "7 ngày qua",
    rangeAll: "Tất cả",
    countsTitle: "Sự kiện theo loại",
    countsNone: "Chưa có sự kiện nào trong khoảng thời gian này.",
    perAppTitle: "Sự kiện theo ứng dụng",
    perAppHint: "Ghi nhận trao đổi dữ liệu và truy cập theo ứng dụng.",
    perAppNone: "Không có sự kiện trao đổi nào gắn với ứng dụng.",
    recentTitle: "Sự kiện gần nhất",
    columnTime: "Thời điểm",
    columnType: "Loại",
    columnActor: "Ứng dụng / tác nhân",
    columnOutcome: "Kết quả",
    recentNone: "Chưa có sự kiện nào.",
    emergencyTitle: "Truy cập cấp cứu cần rà soát",
    emergencyHint: "Các lần truy cập dữ liệu ở chế độ cấp cứu. Đơn vị điều phối rà soát từng lần để bảo đảm đúng quy định.",
    emergencyNone: "Không có truy cập cấp cứu nào trong khoảng thời gian này.",
    appsTitle: "Hoạt động gần nhất của ứng dụng đơn vị",
    columnApp: "Ứng dụng",
    columnState: "Trạng thái",
    columnActivity: "Hoạt động gần nhất",
    columnOutgoing: "Gọi ra (24 giờ)",
    columnIncoming: "Được gọi (24 giờ)",
    purpose: "Mục đích",
  },
  catalog: {
    title: "Danh mục loại hồ sơ",
    lead: "Các loại hồ sơ của gói ngành đang được phục vụ. Xem chi tiết tại thư viện loại hồ sơ.",
    columnRecordType: "Loại hồ sơ",
    columnDescription: "Mô tả",
    columnVersion: "Phiên bản gói",
    viewRecordType: "Xem loại hồ sơ",
  },
  sharing: {
    title: "Chia sẻ dữ liệu và năng lực",
    lead: "Quy trình nào của gói đi từ loại đơn vị nào tới loại đơn vị nào, kèm danh mục loại hồ sơ của gói.",
    flowTitle: "Luồng hồ sơ giữa các loại đơn vị",
    columnSender: "Đơn vị gửi",
    columnWorkflow: "Quy trình",
    columnReceiver: "Đơn vị nhận",
    consoleNote: "Cấp hoặc thu hồi quyền làm ở Console của Tầng 1; trang này chỉ xem.",
  },
  dataMap: {
    title: "Bản đồ dữ liệu",
    lead: "Mỗi ứng dụng đơn vị giữ dữ liệu của mình trên Tầng 1; trang này chỉ thấy tên và số đếm.",
    explanation: "Dữ liệu nằm ở đơn vị sở hữu; Tầng 2 chỉ thấy bản đồ, không đọc nội dung.",
    collectionsTitle: "Bộ sưu tập",
    collectionsNone: "Chưa có dữ liệu.",
    columnCollection: "Bộ sưu tập",
    columnRecords: "Số bản ghi",
    columnUpdated: "Cập nhật",
    filesTitle: "Tệp",
    filesCount: "tệp",
    quarantined: "cách ly",
    filesNone: "Chưa có tệp nào.",
    fieldsTitle: "Các trường",
    fieldName: "Trường",
    fieldType: "Kiểu",
    fieldFillRate: "Tỉ lệ điền",
    fieldsNone: "Không có thông tin trường nào.",
    showFields: "Xem tên trường",
    hideFields: "Ẩn tên trường",
    loadingFields: "Đang tải tên trường…",
  },
  report: {
    title: "Số hồ sơ theo chiều điều hành",
    lead: "Số hồ sơ trong sổ hồ sơ của Workspace, đếm bằng API tổng hợp của DX-OS trong đúng phạm vi quyền của bạn. Mỗi con số kèm nguồn truy vấn để tái lập.",
    download: "Xuất CSV",
    failed: "Không tải được báo cáo điều hành từ DX-OS. Các số liệu khác của trang vẫn hoạt động.",
    total: "Tổng số hồ sơ",
    collection: "Bộ sưu tập",
    source: "Nguồn",
    sourceQuery: "Truy vấn tái lập",
    none: "Chưa có hồ sơ nào ở chiều này.",
    columnValue: "Giá trị",
    columnCount: "Số hồ sơ",
  },
  audit: {
    title: "Đối soát audit",
    lead: "Tra cứu lượt mở hồ sơ và hoạt động trên chuỗi audit của Tầng 1 theo đơn vị, hành động, đối tượng và thời gian. Chỉ tài khoản có quyền audit.read xem được.",
    sourceNote: "Nguồn: DX-OS · nhật ký audit có chuỗi băm",
    forbiddenTitle: "Không có quyền đối soát audit",
    forbidden: "Tài khoản chưa được cấp quyền audit.read. Liên hệ đơn vị điều phối để được cấp quyền rồi thử lại.",
    unit: "Đơn vị",
    unitHint: "Đơn vị trong danh bạ, ví dụ ten-don-vi.",
    action: "Hành động",
    actionHint: "Mã hành động hoặc sự kiện audit, ví dụ execution.accepted.",
    subject: "Đối tượng",
    subjectHint: "Mã đối tượng dữ liệu hoặc người thực hiện.",
    from: "Từ thời điểm",
    to: "Đến thời điểm",
    search: "Tìm",
    searching: "Đang tìm…",
    reset: "Xoá bộ lọc",
    filterInvalid: "Bộ lọc chưa hợp lệ. Kiểm tra lại mã đơn vị, mã hành động và khoảng thời gian.",
    resultsTitle: "Kết quả",
    resultsNone: "Không có lượt nào khớp bộ lọc.",
    resultsFailed: "Không tải được kết quả đối soát. Hãy thử lại.",
    loadMore: "Tải thêm",
    loadingMore: "Đang tải thêm…",
    columnTime: "Thời điểm",
    columnAction: "Hành động",
    columnUnit: "Đơn vị",
    columnSubject: "Đối tượng",
    columnObject: "Đối tượng tác động",
    columnOutcome: "Kết quả",
    columnReason: "Lý do",
    verifyTitle: "Xác minh chuỗi băm",
    verifyHint: "Kiểm tra toàn bộ chuỗi audit của tenant và niêm phong các mục còn chờ.",
    verify: "Xác minh chuỗi",
    verifying: "Đang xác minh…",
    verified: "Chuỗi băm toàn vẹn",
    broken: "Phát hiện chuỗi bị đứt",
    verifyEntries: "Số mục đã niêm phong",
    verifyHead: "Đầu chuỗi băm",
    verifyTime: "Xác minh lúc",
    verifyBreak: "Đứt tại mục",
    verifyNoHead: "Chưa có đầu chuỗi",
    verifyFailed: "Không xác minh được chuỗi. Hãy thử lại.",
    verifyForbidden: "Tài khoản không có quyền xác minh chuỗi audit.",
    export: "Tải NDJSON",
    exporting: "Đang tải…",
    exportHint: "Tệp NDJSON dùng cùng bộ lọc đang áp dụng; dòng đầu là đầu chuỗi băm (chain head).",
    exportFailed: "Không tải được tệp NDJSON. Hãy thử lại.",
    exportForbidden: "Tài khoản không có quyền xuất audit.",
    loadFailed: "Không tải được dữ liệu đối soát. Hãy thử lại.",
  },
  notFound: {
    title: "Trang không tồn tại",
    action: "Về Tổng quan điều hành",
  },
} as const;

/** Friendly labels for the audit event families of Tầng 1; unknown events stay as-is. */
const EVENT_FAMILIES: Readonly<Record<string, string>> = {
  application: "Quản trị ứng dụng",
  approval: "Phê duyệt",
  resource: "Chia sẻ tài nguyên",
  capability: "Đăng ký năng lực",
  grant: "Cấp quyền",
  delegation: "Ủy quyền",
  composition: "Kết hợp năng lực",
  execution: "Thực thi năng lực",
  invocation: "Gọi năng lực",
  authorization: "Ủy nhiệm truy cập",
  audit: "Kiểm toán",
};

/** The two execution events that record a capability call naming a data subject. */
const EXECUTION_EVENTS: Readonly<Record<string, string>> = {
  "execution.subject_accessed": "Thực thi năng lực (chủ dữ liệu bị truy cập)",
  "execution.emergency_access": "Truy cập cấp cứu",
};

/** The audit event as one readable line: the specific event, else the family. */
export const eventLabel = (event: string): string => {
  const [family, action] = event.split(".");
  const familyLabel = EVENT_FAMILIES[family];
  if (!familyLabel) return event;
  const specific = action != null ? EXECUTION_EVENTS[`${family}.${action}`] : undefined;
  if (specific) return specific;
  return familyLabel;
};

/** Friendly labels for audit outcomes. */
export const outcomeLabel = (outcome: string): string => {
  const labels: Readonly<Record<string, string>> = {
    success: "Thành công",
    denied: "Bị từ chối",
    failed: "Lỗi",
    unknown: "Không rõ",
  };
  return labels[outcome] ?? outcome;
};

/** Friendly labels for application states. */
export const appStateLabel = (state: string): string => {
  const labels: Readonly<Record<string, string>> = {
    active: "Đang hoạt động",
    pending: "Chờ duyệt",
    suspended: "Tạm dừng",
    revoked: "Đã thu hồi",
  };
  return labels[state] ?? state;
};

/** Audit purpose codes arrive at runtime and are shown as-is: their friendly names are sector data of the pack and the calling apps, never portal constants. */
export const purposeName = (purpose: string): string => purpose;
