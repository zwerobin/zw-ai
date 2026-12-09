// Backup of the ZW KI database to Azure Blob Storage (run nightly as a
// Kubernetes CronJob with the app's image: `bun backup.js`).
//
//  1. consistent copy with SQLite's own VACUUM INTO (safe while the app runs)
//  2. check the copy (integrity_check + it really contains the tables)
//  3. gzip, upload as a NEW blob via a SAS URL that may only create blobs
//     (it can't read, list, overwrite or delete - old backups stay safe)
//
// Env: DATA_DIR (default /data), BACKUP_SAS_URL (container URL + SAS token).
// Restore: see README ("Backup & restore") and server/restore.ts.
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const dataDir = process.env.DATA_DIR ?? "/data";
const sasUrl = process.env.BACKUP_SAS_URL ?? "";
const tmp = join(process.env.TMPDIR ?? "/tmp", `backup-${process.pid}.sqlite`);

const log = (level: "info" | "error", msg: string, extra: Record<string, unknown> = {}) =>
  console[level === "error" ? "error" : "log"](JSON.stringify({ level, msg, ...extra, at: new Date().toISOString() }));

/** Blob URL inside the container from the SAS URL (https://acc.blob.core.windows.net/container?sv=...). */
export function blobUrl(containerSasUrl: string, name: string): string {
  const u = new URL(containerSasUrl);
  if (!u.searchParams.get("sig")) throw new Error("BACKUP_SAS_URL has no SAS signature");
  u.pathname = `${u.pathname.replace(/\/+$/, "")}/${name}`;
  return u.toString();
}

/** Checks a database copy; returns row counts of the main tables. */
export function verify(file: string): Record<string, number> {
  const db = new Database(file, { readonly: true });
  try {
    const ok = db.query("PRAGMA integrity_check").get() as { integrity_check: string };
    if (ok.integrity_check !== "ok") throw new Error(`integrity_check: ${ok.integrity_check}`);
    const counts: Record<string, number> = {};
    for (const t of ["users", "rooms", "messages", "docs", "versions", "files", "previews"]) {
      counts[t] = (db.query(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    }
    return counts;
  } finally {
    db.close();
  }
}

async function main() {
  if (!sasUrl) throw new Error("BACKUP_SAS_URL is not set");
  const source = join(dataDir, "room.sqlite");
  if (!existsSync(source)) throw new Error(`${source} not found`);

  rmSync(tmp, { force: true });
  const db = new Database(source, { readonly: true });
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
  const counts = verify(tmp);
  const raw = readFileSync(tmp);
  const gz = Bun.gzipSync(raw, { level: 9 });
  rmSync(tmp, { force: true });

  const name = `room-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite.gz`;
  const res = await fetch(blobUrl(sasUrl, name), {
    method: "PUT",
    headers: { "x-ms-blob-type": "BlockBlob", "Content-Type": "application/gzip", "x-ms-version": "2023-11-03" },
    body: gz,
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`upload failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  log("info", "backup ok", { blob: name, bytes: raw.byteLength, gzipBytes: gz.byteLength, counts });
}

if (import.meta.main) {
  main().catch((e) => {
    rmSync(tmp, { force: true });
    // never print the SAS URL
    log("error", "backup FAILED", { error: String(e?.message ?? e).replace(/sig=[^&\s]+/g, "sig=***") });
    process.exit(1);
  });
}
