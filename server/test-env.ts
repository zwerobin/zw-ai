// Loaded before every test file (bunfig.toml): the config module reads the
// environment once, so it must be set before any server module is imported.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.PORT = String(18000 + Math.floor(Math.random() * 1000));
process.env.DEV_AUTH = "1";
process.env.AI_MOCK = "1";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "room-test-"));
// Minimal web build for the tests (index page + a stub preview runtime).
const STATIC = mkdtempSync(join(tmpdir(), "room-static-"));
writeFileSync(join(STATIC, "index.html"), "<!doctype html><title>t</title>");
writeFileSync(join(STATIC, "preview-runtime.js"), "window.ZW = { view3d() {} };");
process.env.STATIC_DIR = STATIC;
