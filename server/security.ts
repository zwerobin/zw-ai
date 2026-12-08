// HTTP security headers. The app page gets a strict Content-Security-Policy
// (only our own scripts, network only to ourselves and the Microsoft login,
// never embedded elsewhere); the preview frame is a separate page with its own,
// even stricter policy (no network at all) because it runs AI-written code.
import { join } from "node:path";
import { config } from "./config";

const https = config.publicUrl.startsWith("https://");
const wsOrigin = config.publicUrl.replace(/^http/, "ws").replace(/\/+$/, "");
const MICROSOFT = "https://login.microsoftonline.com";

export const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // React/TipTap set style attributes (cursor colors, avatars)
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' ${wsOrigin} ${MICROSOFT}`,
  // Also stops the AI preview frame from navigating itself to another site
  // (a sandbox can't prevent that) - so it can't carry data out that way.
  `frame-src 'self' ${MICROSOFT}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  `form-action 'self' ${MICROSOFT}`,
  "frame-ancestors 'none'",
  ...(https ? ["upgrade-insecure-requests"] : []),
].join("; ");

/** For the AI-code frame: inline scripts allowed (that is its job), but nothing may leave it. */
export const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
  // Even if opened directly (not in our iframe): own opaque origin, scripts only.
  "sandbox allow-scripts",
  // Firefox: no WebRTC (could leak data around connect-src); other browsers ignore it.
  "webrtc 'block'",
].join("; ");

const COMMON: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), display-capture=()",
  ...(https ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
};

/** Adds the security headers to every response (kind decides the CSP). */
export function secure(res: Response, kind: "app" | "api" | "preview"): Response {
  const h = res.headers;
  for (const [k, v] of Object.entries(COMMON)) if (!h.has(k)) h.set(k, v);
  if (kind === "app") {
    h.set("Content-Security-Policy", APP_CSP);
    h.set("X-Frame-Options", "DENY");
    h.set("Cross-Origin-Opener-Policy", "same-origin");
  } else if (kind === "preview") {
    h.set("Content-Security-Policy", PREVIEW_CSP);
  } else {
    h.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    h.set("X-Frame-Options", "DENY");
    // Chat data must not end up in browser or proxy caches.
    if (!h.has("Cache-Control")) h.set("Cache-Control", "no-store");
  }
  return res;
}

// ---- the preview frame page ----

let runtimeCache: string | null = null;
async function runtime(): Promise<string> {
  if (runtimeCache) return runtimeCache;
  const f = Bun.file(join(config.staticDir, "preview-runtime.js"));
  if (!(await f.exists())) throw new Error("preview-runtime.js missing (run: bun run build)");
  runtimeCache = (await f.text()).replace(/<\/script/gi, "<\\/script");
  return runtimeCache;
}

/**
 * The frame loads empty and waits for the code via postMessage (only from the
 * embedding app window). 3D: shown in the viewer. HTML: the AI page replaces
 * the frame's document (CSP and sandbox stay in force).
 */
/**
 * WebRTC can reach the network around connect-src (Chrome/Safari don't know
 * the "webrtc" CSP directive) - so the frame removes it before any AI code
 * runs (the code guard on the server refuses such code as well).
 */
const NO_WEBRTC =
  'for(const k of ["RTCPeerConnection","webkitRTCPeerConnection","mozRTCPeerConnection","RTCDataChannel","RTCSessionDescription","RTCIceCandidate","RTCRtpSender","RTCRtpReceiver","RTCRtpTransceiver"]){try{Object.defineProperty(window,k,{value:undefined,writable:false,configurable:false})}catch(e){}}';

const BOOTSTRAP = `
(() => {
  ${NO_WEBRTC}
  let loaded = false;
  const errorHook = '<script>${NO_WEBRTC.replace(/"/g, '\\"').replace(/'/g, "\\'")};addEventListener("error",e=>parent.postMessage({type:"error",message:String(e.error&&e.error.message||e.message).slice(0,2000)},"*"));<\\/script>';
  addEventListener("message", (ev) => {
    if (ev.source !== parent || loaded || !ev.data || ev.data.type !== "load") return;
    loaded = true;
    const { kind, code, theme } = ev.data;
    if (kind === "3d") { ZW.view3d(String(code), theme === "dark" ? "dark" : "light"); return; }
    let html = String(code);
    const m = /<head[^>]*>/i.exec(html);
    html = m ? html.replace(m[0], m[0] + errorHook) : errorHook + html;
    document.open(); document.write(html); document.close();
  });
  parent.postMessage({ type: "frame-ready" }, "*");
})();`;

export async function previewFrame(): Promise<Response> {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Vorschau</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}canvas{display:block}</style>
<script>${await runtime()}</script></head><body><script>${BOOTSTRAP}</script></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" } });
}
