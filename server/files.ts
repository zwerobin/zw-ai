// Uploaded files: text is extracted once on upload (PDF, Word, Excel, text);
// images are kept as bytes and shown to the model directly (vision).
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
