"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  failed: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { failed: false };

  public static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  public componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Intentionally omit the thrown value: SDK errors can contain request data.
    void _error;
    void _info;
  }

  public render(): ReactNode {
    if (this.state.failed) {
      return (
        <main className="relay-fatal-error" role="alert">
          <div>
            <p className="relay-fatal-error__eyebrow">Relay needs a restart</p>
            <h1>Something unexpected interrupted the app.</h1>
            <p>Your locally saved drafts are still available.</p>
            <button type="button" onClick={() => window.location.reload()}>
              Reload Relay
            </button>
          </div>
        </main>
      );
    }

    return this.props.children;
  }
}
