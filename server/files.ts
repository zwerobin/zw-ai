// Uploaded files: text is extracted once on upload (PDF, Word, Excel, text);
// images are kept as bytes and shown to the model directly (vision).
import { inflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import mammoth from "mammoth";
import { extractText } from "unpdf";

export const MAX_FILE_BYTES = 15 * 1024 * 1024;
/** Text beyond this is cut off (the model's context is limited). */
export const MAX_TEXT_CHARS = 120_000;

export class FileError extends Error {
  constructor(message: string, public readonly status = 422) {
    super(message);
  }
}

export interface Extracted {
  kind: "text" | "image";
  text?: string;
  /** stored only for images */
  data?: Uint8Array;
  mime: string;
}

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const TEXT_EXTENSIONS = new Set(["txt", "md", "csv", "json", "xml", "log", "html", "htm", "yaml", "yml", "ini"]);

const ext = (name: string) => name.toLowerCase().split(".").pop() ?? "";

function truncate(text: string): string {
  const clean = text.replace(/\u0000/g, "").trim();
  return clean.length > MAX_TEXT_CHARS
    ? `${clean.slice(0, MAX_TEXT_CHARS)}\n\n[… gekürzt: Datei zu lang für den Kontext]`
    : clean;
}

/** Sniffed from the bytes, not trusted from the browser. */
function imageMime(bytes: Uint8Array): string | undefined {
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return "image/webp";
  return undefined;
}

async function excelToText(bytes: Uint8Array): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const parts: string[] = [];
  wb.eachSheet((sheet) => {
    const rows: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values = (row.values as unknown[]).slice(1).map((v: any) => {
        if (v == null) return "";
        if (typeof v === "object") return String(v.result ?? v.text ?? v.richText?.map((r: any) => r.text).join("") ?? "");
        return String(v);
      });
      rows.push(values.join("\t"));
    });
    parts.push(`## Tabellenblatt: ${sheet.name}\n${rows.join("\n")}`);
  });
  return parts.join("\n\n");
}

/** Limits for .docx/.xlsx (ZIP archives): a few MB can unpack to gigabytes ("zip bomb"). */
const ZIP_MAX_ENTRIES = 5_000;
const ZIP_MAX_TOTAL = 40 * 1024 * 1024;

/**
 * Checks a ZIP archive BEFORE mammoth/exceljs unpack it: entry count, total
 * size, and that every entry really unpacks to no more than it declares
 * (the declared sizes could lie, so each entry is test-inflated with a hard cap).
 */
export function assertSafeZip(bytes: Uint8Array): void {
  const bad = () => new FileError("Datei ist beschädigt oder entpackt zu groß");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => dv.getUint16(o, true);
  const u32 = (o: number) => dv.getUint32(o, true);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65_557); i--) {
    if (u32(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw bad();
  const count = u16(eocd + 10);
  let p = u32(eocd + 16);
  if (count > ZIP_MAX_ENTRIES) throw bad();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.byteLength || u32(p) !== 0x02014b50) throw bad();
    const method = u16(p + 10);
    const compressed = u32(p + 20);
    const size = u32(p + 24);
    const local = u32(p + 42);
    if (compressed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw bad(); // ZIP64: not needed for Office files
    total += size;
    if (total > ZIP_MAX_TOTAL) throw bad();
    if (local + 30 > bytes.byteLength || u32(local) !== 0x04034b50) throw bad();
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const data = bytes.subarray(start, start + compressed);
    if (data.byteLength !== compressed) throw bad();
    if (method === 8) {
      try {
        inflateRawSync(data, { maxOutputLength: Math.max(size, 1) });
      } catch {
        throw bad();
      }
    } else if (method !== 0 || compressed !== size) {
      throw bad();
    }
    p += 46 + u16(p + 28) + u16(p + 30) + u16(p + 32);
  }
}

export async function extract(name: string, bytes: Uint8Array): Promise<Extracted> {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new FileError("Datei ist größer als 15 MB", 413);
  const e = ext(name);

  const image = imageMime(bytes);
  if (image && IMAGE_TYPES.has(image)) return { kind: "image", data: bytes, mime: image };

  try {
    if (e === "pdf") {
      const { text } = await extractText(new Uint8Array(bytes), { mergePages: true });
      const t = truncate(Array.isArray(text) ? text.join("\n") : text);
      if (!t) throw new FileError("Aus dem PDF ließ sich kein Text lesen (eingescannt?)");
      return { kind: "text", text: t, mime: "application/pdf" };
    }
    if (e === "docx" || e === "xlsx") assertSafeZip(bytes);
    if (e === "docx") {
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      return { kind: "text", text: truncate(value), mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
    }
    if (e === "xlsx") {
      return { kind: "text", text: truncate(await excelToText(bytes)), mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    }
    if (TEXT_EXTENSIONS.has(e)) {
      return { kind: "text", text: truncate(new TextDecoder("utf-8", { fatal: false }).decode(bytes)), mime: "text/plain" };
    }
  } catch (err) {
    if (err instanceof FileError) throw err;
    throw new FileError(`Datei konnte nicht gelesen werden (${e.toUpperCase()})`);
  }
  throw new FileError("Dateityp nicht unterstützt (PDF, Word .docx, Excel .xlsx, Text/CSV, PNG/JPG/GIF/WebP)", 415);
}
