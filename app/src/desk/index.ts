// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

export {
  isDeskApiError,
  DeskProvider,
  useDesk,
  type DeskApi,
  type DeskApiError,
  type DeskStaff,
} from "./context";
export { ASSISTANT_ROUTE, DESK_ROUTES, type DeskSpaceRoute } from "./routes";
export { deskPageFor, isDeskRoute, DeskRedirect, DeskNotFound } from "./pages";
export { deskStrings, statusLabel } from "./strings";
export { TodayPage } from "./today";
export { NoticesPage } from "./notices";
export { DirectoryPage } from "./directory";
export { DocumentsPage } from "./documents";
export { SearchPage } from "./search";
export { AssistantPage } from "./assistant";
export { PersonalPage } from "./personal";
export { ExecutionsPage } from "./executions";
export { OpenCasePage } from "./open";
export { CaseDetailPage } from "./detail";
