// Configuration from the environment. Entra ids are not secret; the Azure key is.
const env = (name: string, fallback = "") => (process.env[name] ?? fallback).trim();

export const config = {
  port: Number(env("PORT", "8080")),
  dataDir: env("DATA_DIR", "./data"),
  staticDir: env("STATIC_DIR", "./dist"),
  publicUrl: env("PUBLIC_URL", "http://localhost:5173"),

  entra: {
    tenantId: env("ENTRA_TENANT_ID"),
    clientId: env("ENTRA_CLIENT_ID"),
  },

  ai: {
    baseUrl: env("AI_BASE_URL"), // e.g. https://zw-ai.services.ai.azure.com/openai/v1
    apiKey: env("AI_API_KEY"),
    /**
     * Models users can choose per room (Azure deployment names, comma-separated;
     * the first is the default). Only list models that are deployed in Azure.
     */
    models: (env("AI_MODELS") || env("AI_MODEL") || "gpt-5-mini")
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean),
    /** Local tests without Azure: deterministic fake answers. */
    mock: env("AI_MOCK") === "1",
  },

  /**
   * LOCAL DEVELOPMENT ONLY: skip Microsoft login; the bearer token is used as
   * the user's email ("Bearer anna@x"). Refused unless explicitly enabled.
   */
  devAuth: env("DEV_AUTH") === "1",
};

export function assertConfig(): void {
  if (config.devAuth) {
    // Never on a real server: anyone could sign in as anyone.
    if (config.publicUrl.startsWith("https://") || process.env.NODE_ENV === "production") {
      throw new Error("DEV_AUTH=1 is only allowed locally (PUBLIC_URL is https / NODE_ENV=production)");
    }
    console.warn("WARNING: DEV_AUTH=1 - Microsoft login is DISABLED (local development only)");
    return;
  }
  if (!config.entra.tenantId || !config.entra.clientId) {
    throw new Error("ENTRA_TENANT_ID and ENTRA_CLIENT_ID must be set (or DEV_AUTH=1 locally)");
  }
  if (!config.ai.mock && (!config.ai.baseUrl || !config.ai.apiKey)) {
    throw new Error("AI_BASE_URL and AI_API_KEY must be set (or AI_MOCK=1)");
  }
}
