// Microsoft login (MSAL, company tenant only) and access tokens for the room
// server (scope api://<clientId>/access_as_user). Ids are not secret and are
// built in via Vite env: VITE_ENTRA_CLIENT_ID, VITE_ENTRA_TENANT_ID.
// Local development without Microsoft: VITE_DEV_USER=anna@x (server needs DEV_AUTH=1).
import { PublicClientApplication, type AccountInfo } from "@azure/msal-browser";

const clientId = import.meta.env.VITE_ENTRA_CLIENT_ID as string | undefined;
const tenantId = import.meta.env.VITE_ENTRA_TENANT_ID as string | undefined;
const devUser = import.meta.env.VITE_DEV_USER as string | undefined;

const API_SCOPE = `api://${clientId}/access_as_user`;
const LOGIN_REQUEST = { scopes: [API_SCOPE] };

const pca =
  clientId && tenantId
    ? new PublicClientApplication({
        auth: {
          clientId,
          authority: `https://login.microsoftonline.com/${tenantId}`,
          redirectUri: window.location.origin,
        },
        cache: { cacheLocation: "localStorage" },
      })
    : null;

/** true = signed in; false = redirecting to Microsoft. */
export async function ensureSignedIn(): Promise<boolean> {
  if (devUser) return true;
  if (!pca) throw new Error("Login nicht konfiguriert (VITE_ENTRA_CLIENT_ID / VITE_ENTRA_TENANT_ID)");
  await pca.initialize();
  const result = await pca.handleRedirectPromise();
  if (window.location.hash.includes("code=")) history.replaceState(null, "", window.location.pathname);
  const account: AccountInfo | null = result?.account ?? pca.getActiveAccount() ?? pca.getAllAccounts()[0] ?? null;
  if (!account) {
    await pca.loginRedirect(LOGIN_REQUEST);
    return false;
  }
  pca.setActiveAccount(account);
  return true;
}

/** Fresh access token for the room server (renewed silently by MSAL). */
export async function getToken(): Promise<string> {
  if (devUser) return devUser;
  if (redirecting) return redirecting;
  const account = pca!.getActiveAccount();
  if (!account) return reLogin();
  try {
    return (await pca!.acquireTokenSilent({ ...LOGIN_REQUEST, account })).accessToken;
  } catch (e) {
    // Silent renewal is not possible - e.g. the refresh token expired (24 h for
    // browser apps) and the hidden-iframe fallback was blocked by the browser
    // ("timed_out"), or Microsoft wants an interaction (MFA, consent). Then sign
    // in again via redirect; usually no password is needed.
    console.warn("Silent token renewal failed, signing in again:", e);
    return reLogin();
  }
}

let redirecting: Promise<never> | null = null;
const RELOGIN_KEY = "zw-room-relogin";

/** One redirect for all parallel requests; stops after repeated failures (no endless loop). */
function reLogin(): Promise<never> {
  if (redirecting) return redirecting;
  const recent = JSON.parse(sessionStorage.getItem(RELOGIN_KEY) ?? "[]") as number[];
  const now = Date.now();
  const lastTwoMinutes = recent.filter((t) => now - t < 120_000);
  if (lastTwoMinutes.length >= 2) {
    sessionStorage.removeItem(RELOGIN_KEY);
    return Promise.reject(
      new Error("Die Anmeldung bei Microsoft klappt gerade nicht. Bitte die Seite neu laden oder sich abmelden und neu anmelden.")
    );
  }
  sessionStorage.setItem(RELOGIN_KEY, JSON.stringify([...lastTwoMinutes, now]));
  redirecting = pca!
    .acquireTokenRedirect({ ...LOGIN_REQUEST, account: pca!.getActiveAccount() ?? undefined })
    .then(() => new Promise<never>(() => {})); // the page navigates to Microsoft
  return redirecting;
}

export async function signOut(): Promise<void> {
  if (devUser || !pca) return;
  await pca.logoutRedirect({ account: pca.getActiveAccount() ?? undefined });
}
