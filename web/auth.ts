// Microsoft login (MSAL, company tenant only) and access tokens for the room
// server (scope api://<clientId>/access_as_user). Ids are not secret and are
// built in via Vite env: VITE_ENTRA_CLIENT_ID, VITE_ENTRA_TENANT_ID.
// Local development without Microsoft: VITE_DEV_USER=anna@x (server needs DEV_AUTH=1).
import { InteractionRequiredAuthError, PublicClientApplication, type AccountInfo } from "@azure/msal-browser";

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

/** Fresh access token for the room server (refreshed silently by MSAL). */
export async function getToken(): Promise<string> {
  if (devUser) return devUser;
  const account = pca!.getActiveAccount()!;
  try {
    return (await pca!.acquireTokenSilent({ ...LOGIN_REQUEST, account })).accessToken;
  } catch (e) {
    if (e instanceof InteractionRequiredAuthError) {
      await pca!.acquireTokenRedirect(LOGIN_REQUEST);
    }
    throw e;
  }
}

export async function signOut(): Promise<void> {
  if (devUser || !pca) return;
  await pca.logoutRedirect({ account: pca.getActiveAccount() ?? undefined });
}
