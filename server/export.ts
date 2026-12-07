// Word export of a chat's document: built from the document structure (the
// same TipTap/ProseMirror JSON the editor uses), so headings, lists and tables
// become real Word elements (headings usable for a table of contents etc.).
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IParagraphOptions,
  type ParagraphChild,
} from "docx";

type PMNode = { type: string; attrs?: Record<string, any>; content?: PMNode[]; text?: string; marks?: { type: string; attrs?: any }[] };
type Block = Paragraph | Table;

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];
const SAFE_LINK = /^(https?:|mailto:)/i;

interface Ctx {
  /** list nesting: bullet or numbered (with its own numbering instance) */
  list?: { kind: "bullet" | "ordered"; level: number; instance: number };
  quote?: boolean;
}

let numberingInstance = 0;

function inline(nodes: PMNode[] = [], extra: { italics?: boolean } = {}): ParagraphChild[] {
  const out: ParagraphChild[] = [];
  for (const n of nodes) {
    if (n.type === "hardBreak") {
      out.push(new TextRun({ break: 1 }));
      continue;
    }
    if (n.type !== "text" || !n.text) continue;
    const has = (t: string) => n.marks?.some((m) => m.type === t);
    const run = new TextRun({
      text: n.text,
      bold: has("bold"),
      italics: has("italic") || extra.italics,
      strike: has("strike"),
      underline: has("underline") ? {} : undefined,
      font: has("code") ? "Consolas" : undefined,
      style: has("link") ? "Hyperlink" : undefined,
    });
    const href = n.marks?.find((m) => m.type === "link")?.attrs?.href;
    out.push(typeof href === "string" && SAFE_LINK.test(href) ? new ExternalHyperlink({ link: href, children: [run] }) : run);
  }
  return out;
}

function paragraphOptions(ctx: Ctx, first: boolean): Partial<IParagraphOptions> {
  if (ctx.list) {
    if (!first) return { indent: { left: 720 * (ctx.list.level + 1) } }; // further paragraphs of a list item
    return ctx.list.kind === "bullet"
      ? { bullet: { level: ctx.list.level } }
      : { numbering: { reference: "ordered", level: ctx.list.level, instance: ctx.list.instance } };
  }
  if (ctx.quote) {
    return { indent: { left: 567 }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: "BFBFBF", space: 8 } } };
  }
  return {};
}

function blocks(nodes: PMNode[] = [], ctx: Ctx = {}): Block[] {
  const out: Block[] = [];
  let firstInItem = true;
  for (const n of nodes) {
    switch (n.type) {
      case "paragraph":
        out.push(new Paragraph({ children: inline(n.content, { italics: ctx.quote }), ...paragraphOptions(ctx, firstInItem) }));
        firstInItem = false;
        break;
      case "heading": {
        const level = Math.min(Math.max(Number(n.attrs?.level ?? 1), 1), 4);
        out.push(new Paragraph({ heading: HEADINGS[level - 1], children: inline(n.content) }));
        break;
      }
      case "bulletList":
      case "orderedList": {
        const level = ctx.list ? ctx.list.level + 1 : 0;
        const kind = n.type === "bulletList" ? "bullet" : "ordered";
        const instance = kind === "ordered" ? ++numberingInstance : 0;
        for (const item of n.content ?? []) {
          out.push(...blocks(item.content, { list: { kind, level: Math.min(level, 5), instance } }));
        }
        break;
      }
      case "blockquote":
        out.push(...blocks(n.content, { ...ctx, quote: true }));
        break;
      case "codeBlock": {
        const lines = (n.content ?? []).map((t) => t.text ?? "").join("").split("\n");
        out.push(
          new Paragraph({
            shading: { type: ShadingType.CLEAR, color: "auto", fill: "F2F4F7" },
            children: lines.map((line, i) => new TextRun({ text: line, font: "Consolas", size: 19, break: i > 0 ? 1 : 0 })),
          })
        );
        break;
      }
      case "horizontalRule":
        out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "BFBFBF", space: 1 } } }));
        break;
      case "table":
        out.push(table(n));
        out.push(new Paragraph({})); // Word needs a paragraph after a table
        break;
      default:
        if (n.content) out.push(...blocks(n.content, ctx));
    }
  }
  return out;
}

function table(n: PMNode): Table {
  const rows = (n.content ?? []).map(
    (row) =>
      new TableRow({
        children: (row.content ?? []).map((cell) => {
          const header = cell.type === "tableHeader";
          const content = blocks(cell.content);
          return new TableCell({
            children: content.length ? content : [new Paragraph({})],
            columnSpan: Number(cell.attrs?.colspan ?? 1) || 1,
            rowSpan: Number(cell.attrs?.rowspan ?? 1) || 1,
            shading: header ? { type: ShadingType.CLEAR, color: "auto", fill: "F2F4F7" } : undefined,
          });
        }),
      })
  );
  return new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } });
}

/** Document JSON (TipTap) -> .docx bytes. */
export async function toDocx(json: PMNode, title: string): Promise<Buffer> {
  numberingInstance = 0;
  const body = blocks(json.content ?? []);
  const doc = new Document({
    title,
    creator: "ZW KI",
    styles: {
      default: { document: { run: { font: "Calibri", size: 22 } } },
    },
    numbering: {
      config: [
        {
          reference: "ordered",
          levels: [0, 1, 2, 3, 4, 5].map((level) => ({
            level,
            format: level % 2 === 0 ? LevelFormat.DECIMAL : LevelFormat.LOWER_LETTER,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [{ children: body.length ? body : [new Paragraph({})] }],
  });
  return Packer.toBuffer(doc);
}

/** Safe file name from the chat title. */
export const fileName = (title: string, ext: string) =>
  `${(title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim() || "Dokument").slice(0, 80)}.${ext}`;
