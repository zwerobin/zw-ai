import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ensureSignedIn } from "./auth";
import { ErrorBoundary } from "./ErrorBoundary";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
ensureSignedIn()
  .then((signedIn) => {
    if (signedIn) {
      root.render(
        <StrictMode>
          <ErrorBoundary>
            <App />
          </ErrorBoundary>
        </StrictMode>
      );
    }
  })
  .catch((e) => root.render(<div className="center">Anmeldung fehlgeschlagen: {String(e?.message ?? e)}</div>));
