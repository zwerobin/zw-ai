import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ensureSignedIn } from "./auth";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
ensureSignedIn()
  .then((signedIn) => {
    if (signedIn) {
      root.render(
        <StrictMode>
          <App />
        </StrictMode>
      );
    }
  })
  .catch((e) => root.render(<div className="center">Anmeldung fehlgeschlagen: {String(e?.message ?? e)}</div>));
