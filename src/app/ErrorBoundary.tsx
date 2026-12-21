import { Component, type ErrorInfo, type ReactNode } from "react";
import { DiagnosticsButton } from "../components/DiagnosticsButton";

/** Keeps one failing component from blanking the whole window; resets automatically when `resetKey` changes. */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string; resetKey?: string | number | null }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey?: string | number | null }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="error" role="alert">
        <span>
          {this.props.label ?? "Something went wrong."} {this.state.error.message}
        </span>
        <button onClick={() => this.setState({ error: null })}>Try again</button>
        <DiagnosticsButton error={this.state.error} />
      </div>
    );
  }
}
