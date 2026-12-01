# ZW Raum – collaboration room

Shared AI chat for several people plus a shared document, live:

- **Chat** (left): everyone sees everything in real time. Messages go to the AI;
  "Nur Team" messages are for colleagues only (the AI does not answer, but reads
  them as context).
- **Document** (right): formatted text (headings, lists, tables), edited by
  everyone at the same time (Yjs/TipTap). The AI writes and revises it on
  request; every AI change is a **version** (view / restore), plus
  "Version speichern" by hand.
- **Rooms**: anyone creates rooms and invites colleagues; only members see a room.
- **Model**: chosen per room from the models the admin offers (`AI_MODELS`); each AI answer shows its model.

```
room/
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
1. **Entra app registration** "ZW Raum" (single tenant):
   - Platform **Single-page application**, redirect URIs
     `https://room.horus.zw-lab.net` and `http://localhost:5173`.
   - **Expose an API**: Application ID URI `api://<client-id>`, add scope
     `access_as_user` (who can consent: admins and users), enabled.
   - **API permissions**: add *My APIs → ZW Raum → access_as_user*, then
     *Grant admin consent*.
2. **GitHub repository variable** `ROOM_ENTRA_CLIENT_ID` = the client id
   (`VITE_ENTRA_TENANT_ID` already exists for the portal).
3. **DNS**: `room.horus.zw-lab.net` → the ingress load balancer IP (like the
   other `*.horus.zw-lab.net`).
4. **Secret** in the cluster:
   ```bash
   kubectl create secret generic room-secrets -n zworld \
     --from-literal=ENTRA_TENANT_ID="<tenant id>" \
     --from-literal=ENTRA_CLIENT_ID="<client id>" \
     --from-literal=AI_BASE_URL="https://zw-ai.services.ai.azure.com/openai/v1" \
     --from-literal=AI_API_KEY="<Azure OpenAI key>"
   ```
   Optional `AI_MODELS`: models users can pick per room, comma-separated Azure
   deployment names (first = default), e.g. `--from-literal=AI_MODELS="gpt-5-mini,gpt-5"`.
   Without it only `gpt-5-mini` is offered. Only list models deployed in Azure.
5. Push to `main` → "Build Room Image" runs, then **Actions → Deploy Room**.

## Local development
```bash
cd room && bun install
# server without Microsoft login and with a fake AI:
DEV_AUTH=1 AI_MOCK=1 bun run dev:server
# web app, logged in as a test user:
VITE_DEV_USER=anna@x bun run dev:web     # http://localhost:5173
```
Tests: `bun test server` (end-to-end: rooms, chat, AI, live document, versions).

## Known limits (first version)
- Invite: only colleagues who have opened the room once (directory search via
  Microsoft Graph later).
- The AI replaces the whole document when it writes; earlier states are kept as versions.
- One server replica (SQLite on a volume); back up the volume like other data.
