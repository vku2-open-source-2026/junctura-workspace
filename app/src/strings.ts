// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Every string shown by the portal that does not come from the installed pack,
 * in plain Vietnamese. The pack supplies its own labels, record types, forms,
 * groups and workflows at runtime; these strings describe the workspace itself
 * and stay identical no matter which pack is served.
 */

export const strings = {
  app: {
    name: "Cổng Junctura Workspace",
    shortName: "Junctura Workspace",
    tagline: "Một nơi làm việc chung cho mọi đơn vị",
    lead:
      "Bạn thấy ngay việc của mình hôm nay. Hồ sơ đi qua các đơn vị theo đúng quy trình, không thất lạc. Lãnh đạo xem số liệu điều hành, mỗi con số đều có nguồn.",
    note: "Dữ liệu trong bản demo là dữ liệu giả lập, không có thông tin người thật.",
    signIn: "Vào không gian làm việc",
  },
  signIn: {
    title: "Không gian làm việc liên thông",
    subtitle: "Dành cho nhân viên các đơn vị tham gia. Đăng nhập bằng tài khoản Junctura của bạn.",
    note: "Người dân và khách hàng không đăng nhập ở đây. Họ dùng ứng dụng riêng của đơn vị.",
    notStaff: "Tài khoản này không thuộc đơn vị nào trong không gian làm việc, nên không mở được mục làm việc.",
    unitTitle: "Chọn đơn vị làm việc",
    unitHelp: "Tài khoản của bạn thuộc nhiều đơn vị. Hãy chọn đơn vị bạn muốn làm việc trong phiên này.",
    unitLabel: "Đơn vị làm việc",
    unitPlaceholder: "Chọn một đơn vị",
    unitContinue: "Vào làm việc",
    signOut: "Đăng xuất",
    failed: "Không mở được trang đăng nhập. Hãy thử lại.",
    badRedirect: "Đăng nhập chưa hoàn tất. Hãy đăng nhập lại.",
    sessionEnded: "Phiên đăng nhập đã hết. Hãy đăng nhập lại.",
  },
  landing: {
    layersTitle: "Về Junctura",
    layersLead: "Cổng này chạy trên nền tảng Junctura. Nền tảng chia làm ba phần.",
    layers: [
      { title: "Nền tảng lõi", text: "Lo đăng nhập, lưu trữ dữ liệu và tệp, chạy quy trình và ghi lại mọi lần truy cập. Mọi dữ liệu đều được lưu ở đây." },
      { title: "Không gian làm việc chung", text: "Chính là cổng này: nơi các đơn vị của tổ chức cùng xử lý hồ sơ, đọc bảng tin và xem số liệu điều hành." },
      { title: "Ứng dụng chuyên môn", text: "Phần mềm riêng cho từng nghề, gắn thêm khi cần. Ứng dụng không giữ dữ liệu riêng mà lưu trên nền tảng lõi." },
    ],
    benefitsTitle: "Bạn làm được gì ở đây",
    benefitsLead: "Dành cho nhân viên, trưởng đơn vị và cơ quan điều phối của tổ chức.",
    benefits: [
      { title: "Việc của bạn hôm nay", text: "Mở ra là thấy việc đang chờ bạn và nhóm của bạn, việc nào sắp đến hạn hay đã quá hạn." },
      { title: "Hồ sơ liên thông", text: "Mở hồ sơ một lần, hồ sơ tự đi tới đơn vị kế tiếp theo quy trình, kèm trao đổi và tệp đính kèm." },
      { title: "Điều hành có nguồn", text: "Xem hồ sơ đang chờ ở đâu, xử lý mất bao lâu. Mỗi con số mở được tới hồ sơ gốc." },
      { title: "Trợ lý hỏi đáp", text: "Hỏi về bảng tin và tài liệu bạn được đọc. Câu trả lời luôn kèm nguồn để kiểm tra lại." },
    ],
    howTitle: "Một hồ sơ đi qua các đơn vị như thế nào",
    how: [
      { title: "Đơn vị gửi mở hồ sơ", text: "Nhân viên chọn loại hồ sơ, điền biểu mẫu và gửi đi." },
      { title: "Đơn vị nhận xử lý", text: "Nhóm phụ trách thấy hồ sơ trong mục Việc hôm nay, điền phần của mình và chọn quyết định, kèm lý do khi cần." },
      { title: "Cơ quan điều phối theo dõi", text: "Ở mục Điều hành, cơ quan điều phối thấy hồ sơ đang ở bước nào, đơn vị nào đang giữ và đã mất bao lâu. Mọi lần xem dữ liệu đều được ghi lại." },
    ],
    catalogTitle: "Loại hồ sơ dùng chung",
    catalogLead: "Các đơn vị mở và xử lý hồ sơ theo đúng loại và quy trình dưới đây.",
    packFailedTitle: "Chưa tải được danh mục hồ sơ",
    packFailed: "Máy chủ chưa trả lời. Hãy tải lại trang để thử lại.",
    facilityTitle: "Các loại đơn vị tham gia",
    facilityLead: "Đơn vị gửi hồ sơ, đơn vị nhận và xử lý, đơn vị điều phối.",
    faqTitle: "Câu hỏi thường gặp",
    faq: [
      { q: "Ai dùng cổng này?", a: "Phần công khai dành cho bất kỳ ai muốn biết cách các đơn vị phối hợp. Phần làm việc dành cho nhân viên các đơn vị tham gia, đăng nhập bằng tài khoản Junctura." },
      { q: "Người dân có đăng nhập ở đây không?", a: "Không. Người dân và khách hàng dùng ứng dụng riêng của đơn vị để xem dữ liệu và quyền của mình." },
      { q: "Dữ liệu được lưu ở đâu?", a: "Mọi dữ liệu, kể cả của các ứng dụng chuyên môn, đều lưu trên nền tảng lõi Junctura. Cổng này chỉ hiện những gì bạn được phép xem, và mọi lần xem đều được ghi lại." },
      { q: "Loại hồ sơ và quy trình do ai đặt?", a: "Do tổ chức cấu hình khi cài đặt: loại hồ sơ, biểu mẫu, nhóm xử lý, hạn xử lý và các bước. Cổng hiện đúng cấu hình đang dùng." },
    ],
  },
  catalog: {
    workflowCount: "quy trình",
    openDetail: "Xem chi tiết",
  },
} as const;
