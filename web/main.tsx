import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ensureSignedIn } from "./auth";
import { ErrorBoundary } from "./ErrorBoundary";
import { applyTheme, SettingsProvider, storedLang, storedTheme, translate } from "./settings";
import "./styles.css";

// Theme before the first render, so dark mode does not flash white.
applyTheme(storedTheme());

const root = createRoot(document.getElementById("root")!);
ensureSignedIn()
  .then((signedIn) => {
    if (signedIn) {
      root.render(
        <StrictMode>
          <SettingsProvider>
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
          </SettingsProvider>
        </StrictMode>
      );
    }
  })
  .catch((e) =>
    root.render(<div className="center">{translate(storedLang(), "signInFailed", { msg: String(e?.message ?? e) })}</div>)
  );
