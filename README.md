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

## Backup & restore
- **What:** the whole database (`/data/room.sqlite`: chats, documents, versions,
  files, previews) every night at 02:00 (Europe/Berlin) - CronJob
  `k8s/ai-backup.yaml` (`server/backup.ts`): consistent copy via SQLite
  `VACUUM INTO`, `integrity_check`, gzip, upload.
- **Where:** Azure storage account `zwbackup` (resource group `zw-backup`,
  Germany West Central, ZRS, soft delete 14 days, delete lock on the group),
  container `zw-ai-backup`, blobs `room-<UTC time>.sqlite.gz`, deleted after
  30 days (lifecycle rule).
- **Access:** the cluster only has a SAS URL bound to the stored access policy
  `upload` with **Create** permission (can't read, list, overwrite or delete).
  Revoke it by deleting/changing that policy. Secret (made by hand):
  ```bash
  kubectl create secret generic ai-backup -n zworld --from-literal=BACKUP_SAS_URL='<Blob SAS URL>'
  ```
- **Check:** `kubectl get jobs -n zworld -l app=ai-backup` /
  `kubectl logs -n zworld job/<name>` ("backup ok" with row counts).
  Run once by hand: `kubectl create job -n zworld --from=cronjob/ai-backup ai-backup-manual`.
- **Volume:** the PersistentVolume has reclaim policy `Retain` (deleting the
  PVC does not delete the data).

**Restore** (replaces the current database; the old one is kept next to it as
`room.sqlite.before-restore-<time>`):
1. Azure portal → `zwbackup` → container `zw-ai-backup` → pick a blob → Download.
2. Stop the app: `kubectl scale deploy/room -n zworld --replicas=0`
3. Helper pod: `kubectl apply -f k8s/room-restore-pod.yaml` and wait until it runs.
4. `kubectl cp room-<time>.sqlite.gz zworld/room-restore:/tmp/backup.sqlite.gz`
5. `kubectl exec -n zworld room-restore -- bun restore.js /tmp/backup.sqlite.gz /data`
   (checks the backup first; a broken file replaces nothing; prints row counts)
6. `kubectl delete pod -n zworld room-restore` and
   `kubectl scale deploy/room -n zworld --replicas=1`

Locally (test): `bun server/restore.ts <file.sqlite.gz> <data-dir>`.

**Restore tests** (at least once a year; record each one here):

| Date | Backup | Result |
|---|---|---|
| 2026-12-14 | `room-2026-12-14T01-00-02-913Z.sqlite.gz` (nightly job) | Restored locally with `server/restore.ts`: integrity_check ok; 3 users, 6 chats, 33 messages, 5 documents (all readable as HTML), 5 versions, 1 file, 3 previews - **identical** to the live database as of the backup time (01:00 UTC). Test copies deleted afterwards. |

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
