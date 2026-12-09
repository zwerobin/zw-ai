# ZW KI – AI chat with a document window

A normal AI chat (like ChatGPT/Claude) with extras:

- **Chats** (left, grouped by day): "Neuer Chat", automatic titles, rename/delete.
- **Answers** formatted (headings, lists, tables, code) with copy; **stop** a
  running answer, **regenerate** the last one.
- **Model** picker in the input box (per chat, from `AI_MODELS`).
- **Files** (📎, drag & drop, paste): PDF, Word (.docx), Excel (.xlsx), text/CSV
  are read; images (PNG/JPG/GIF/WebP) are shown to the model. Max 15 MB.
- **Document** (📄, right side): formatted text, edited by hand and written by
  the AI on request (opens automatically then). Every AI change is a version
  (view/restore), plus "Version speichern".
- **Share** a chat with colleagues: they see everything live and write along;
  "Nur Team" messages are for the people only (the AI does not answer).

```
  server/   Bun: REST API, WebSockets (chat + Yjs), AI (Azure OpenAI), SQLite
  web/      React + TipTap, Microsoft login (MSAL)
```

## Security
- Microsoft login, company tenant only. The server verifies the Entra access
  token (signature, tenant, audience, scope `access_as_user`) on every request.
- WebSockets use 60-second tickets (no login token in URLs or logs).
- Membership is checked on every request and every socket message.
- AI output is filtered through the editor schema before it is stored or shown
  (no scripts/attributes from the model).

## Setup (once)
1. **Entra app registration** "zw-ai" (single tenant):
   - Platform **Single-page application**, redirect URIs
     `https://ai.horus.zw-lab.net` and `http://localhost:5173`.
   - **Expose an API**: Application ID URI `api://<client-id>`, add scope
     `access_as_user` (who can consent: admins and users), enabled.
   - **API permissions**: add *My APIs → zw-ai → access_as_user*, then
     *Grant admin consent*.
2. **DNS**: `ai.horus.zw-lab.net` → the ingress load balancer IP (like the
   other `*.horus.zw-lab.net`).
3. **Secret** in the cluster:
   ```bash
   kubectl create secret generic room-secrets -n zworld \
     --from-literal=ENTRA_TENANT_ID="<tenant id>" \
     --from-literal=ENTRA_CLIENT_ID="<client id>" \
     --from-literal=AI_BASE_URL="https://zw-ai.services.ai.azure.com/openai/v1" \
     --from-literal=AI_API_KEY="<Azure OpenAI key>"
   ```
   Optional `AI_MODELS`: models users can pick per room, comma-separated Azure
   deployment names (first = default), e.g. `--from-literal=AI_MODELS="gpt-6-luna,gpt-5.6-luna"` (current setup: gpt-6-luna default, gpt-5.6-luna as backup).
   Without it only `gpt-5-mini` is offered. Only list models deployed in Azure.
4. **GitHub (this repo)**: secrets `DIGITALOCEAN_ACCESS_TOKEN`, `DO_CLUSTER_NAME`;
   variables `ENTRA_CLIENT_ID` (app registration above) and `ENTRA_TENANT_ID`.
5. Push to `main` → "Build Image" runs (image `zworld:ai-production-N`), then
   **Actions → Deploy** (tick "Confirm deploy").

## Local development
```bash
bun install
# server without Microsoft login and with a fake AI:
DEV_AUTH=1 AI_MOCK=1 bun run dev:server
# web app, logged in as a test user:
VITE_DEV_USER=anna@x bun run dev:web     # http://localhost:5173
```
Tests: `bun test server` (end-to-end: chats, sharing, AI, files, stop/regenerate, titles, live document, versions).

## Known limits (first version)
- Invite: only colleagues who have opened the room once (directory search via
  Microsoft Graph later).
- The AI replaces the whole document when it writes; earlier states are kept as versions.
- One server replica (SQLite on a volume); back up the volume like other data.
