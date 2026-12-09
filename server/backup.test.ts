// Backup -> upload (fake Azure) -> restore round trip.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blobUrl } from "./backup";

/** Runs a script without blocking this process (the fake Azure server must keep answering). */
async function runScript(args: string[], env: Record<string, string> = {}) {
  const p = Bun.spawn(["bun", ...args], { env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { stdout, stderr, exitCode };
}

test("blob URL keeps the SAS and adds the name; a URL without signature is refused", () => {
  expect(blobUrl("https://acc.blob.core.windows.net/c?sp=c&sig=abc", "x.gz")).toBe("https://acc.blob.core.windows.net/c/x.gz?sp=c&sig=abc");
  expect(() => blobUrl("https://acc.blob.core.windows.net/c", "x")).toThrow();
});

test("backup of a live WAL database uploads a verified copy; restore brings the data back", { timeout: 30_000 }, async () => {
  // a database like the app's (WAL, schema from db.ts via a minimal stand-in)
  const dir = mkdtempSync(join(tmpdir(), "bk-"));
  const db = new Database(join(dir, "room.sqlite"), { create: true });
  db.exec("PRAGMA journal_mode = WAL");
  for (const t of ["users", "rooms", "messages", "docs", "versions", "files", "previews"]) db.exec(`CREATE TABLE ${t} (id INTEGER PRIMARY KEY, v TEXT)`);
  db.exec("INSERT INTO messages (v) VALUES ('hallo'), ('welt')"); // stays in the WAL (db still open)

  // fake Azure: accepts PUT with a signature, refuses overwriting (like a create-only SAS)
  const blobs = new Map<string, Uint8Array>();
  const azure = Bun.serve({
    port: 0,
    async fetch(req) {
      const u = new URL(req.url);
      if (req.method !== "PUT" || u.searchParams.get("sig") !== "s3cret" || req.headers.get("x-ms-blob-type") !== "BlockBlob") return new Response("no", { status: 403 });
      if (blobs.has(u.pathname)) return new Response("exists", { status: 409 });
      blobs.set(u.pathname, new Uint8Array(await req.arrayBuffer()));
      return new Response(null, { status: 201 });
    },
  });

  const run = await runScript([join(import.meta.dir, "backup.ts")], {
    DATA_DIR: dir, TMPDIR: dir, BACKUP_SAS_URL: `http://localhost:${azure.port}/zw-ai-backup?sp=c&sig=s3cret`,
  });
  const out = run.stdout + run.stderr;
  expect(run.exitCode).toBe(0);
  expect(out).toContain('"messages":2');
  expect(out).not.toContain("s3cret");
  expect(blobs.size).toBe(1);
  const [path, gz] = [...blobs.entries()][0]!;
  expect(path).toMatch(/^\/zw-ai-backup\/room-.*\.sqlite\.gz$/);

  // restore into a fresh directory that already has a (different) database
  const target = mkdtempSync(join(tmpdir(), "rs-"));
  writeFileSync(join(target, "room.sqlite"), "old");
  const file = join(target, "dl.sqlite.gz");
  writeFileSync(file, gz);
  const restore = await runScript([join(import.meta.dir, "restore.ts"), file, target]);
  expect(restore.exitCode).toBe(0);
  const restored = new Database(join(target, "room.sqlite"), { readonly: true });
  expect((restored.query("SELECT v FROM messages ORDER BY id").all() as { v: string }[]).map((r) => r.v)).toEqual(["hallo", "welt"]);
  restored.close();
  expect(readdirSync(target).some((f) => f.startsWith("room.sqlite.before-restore-"))).toBe(true);

  // a broken backup never replaces anything
  writeFileSync(file, Bun.gzipSync(new TextEncoder().encode("kaputt")));
  const bad = await runScript([join(import.meta.dir, "restore.ts"), file, target]);
  expect(bad.exitCode).not.toBe(0);
  expect(existsSync(join(target, "room.sqlite"))).toBe(true);
  expect(readFileSync(join(target, "room.sqlite")).byteLength).toBeGreaterThan(100);

  // upload errors are reported without the SAS
  const fail = await runScript([join(import.meta.dir, "backup.ts")], {
    DATA_DIR: dir, TMPDIR: dir, BACKUP_SAS_URL: `http://localhost:${azure.port}/zw-ai-backup?sp=c&sig=wrong`,
  });
  expect(fail.exitCode).toBe(1);
  expect(fail.stderr).toContain("backup FAILED");
  expect(fail.stderr).not.toContain("sig=wrong");

  azure.stop();
  db.close();
});
