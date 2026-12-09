// Restore a backup (room-<time>.sqlite.gz from Azure) - see README "Backup & restore".
//   bun server/restore.ts <backup.sqlite.gz> <target-data-dir>
// The app must NOT be running on that data directory. The current database
// is kept as room.sqlite.before-restore-<time> (never overwritten silently).
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { verify } from "./backup";

const [file, dataDir] = process.argv.slice(2);
if (!file || !dataDir) {
  console.error("usage: bun server/restore.ts <backup.sqlite.gz> <target-data-dir>");
  process.exit(2);
}

const target = join(dataDir, "room.sqlite");
const staged = join(dataDir, "room.sqlite.restoring");
writeFileSync(staged, Bun.gunzipSync(readFileSync(file)));
let counts: Record<string, number>;
try {
  counts = verify(staged); // broken backup -> nothing is replaced
} catch (e) {
  rmSync(staged, { force: true });
  throw e;
}
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
if (existsSync(target)) renameSync(target, `${target}.before-restore-${stamp}`);
for (const ext of ["-wal", "-shm"]) {
  if (existsSync(target + ext)) renameSync(target + ext, `${target}${ext}.before-restore-${stamp}`);
}
renameSync(staged, target);
rmSync(staged, { force: true });
console.log(JSON.stringify({ restored: file, into: target, counts }));
