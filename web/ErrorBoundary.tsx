import { Component, type ReactNode } from "react";
import { storedLang, translate } from "./settings";

/** Instead of a blank page: show what went wrong and offer a reload. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error("UI error:", error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="center">
        <div>
          <h2>{translate(storedLang(), "somethingWrong")}</h2>
          <p className="hint">{this.state.error.message}</p>
          <button className="new big" onClick={() => location.reload()}>
            {translate(storedLang(), "reload")}
          </button>
        </div>
      </div>
    );
  }
}
