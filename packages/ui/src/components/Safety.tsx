// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { Component, type ErrorInfo, type ReactNode } from "react";
import { ErrorState } from "./States";

/** First focusable element of a page without the app shell: jumps over the header to `#main`. */
export function SkipLink({ target = "main", children = "Bỏ qua điều hướng" }: { target?: string; children?: ReactNode }) {
  return (
    <a href={`#${target}`} className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-brand focus:px-3 focus:py-2 focus:text-on-brand">{children}</a>
  );
}

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Called once per caught error, e.g. to report it. The message is never shown to the user. */
  onError?: (error: Error, info: ErrorInfo) => void;
  title?: string;
  message?: ReactNode;
}

/** Keeps a render error from blanking the whole page: shows a plain message and a retry button that remounts the children. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { this.props.onError?.(error, info); }
  render() {
    if (!this.state.failed) return <div key={this.state.attempt} className="contents">{this.props.children}</div>;
    return (
      <div className="grid min-h-dvh place-items-center bg-app p-4">
        <ErrorState title={this.props.title} onRetry={() => this.setState(state => ({ failed: false, attempt: state.attempt + 1 }))}>
          {this.props.message ?? "Trang gặp sự cố. Hãy thử lại; nếu vẫn lỗi, tải lại trang hoặc báo quản trị."}
        </ErrorState>
      </div>
    );
  }
}
