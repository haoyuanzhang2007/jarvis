import PDFDocument from "pdfkit";
import sharp from "sharp";
import { prosemirrorToText } from "@/lib/blocks";
import type { RichBlock } from "@/lib/markdown";
import { exportedMedia } from "@/lib/media-export";
import { needsCjkFace, registerFonts } from "@/lib/pdf";
import {
  MAX_SELECTION_BYTES,
  type SelectionOptions,
} from "@/lib/selection-export";
import type { ExportTable } from "./selection-table";

const asText = (text: unknown) => (typeof text === "string" ? text : "");
function textOf(node: RichBlock): string {
  const a = node.attrs;
  switch (node.type) {
    case "inlineMath":
    case "blockMath":
      return asText(a?.latex);
    case "hardBreak":
      return "\n";
    case "inlineEmoji":
      return ":" + asText(a?.name) + ":";
    case "mention":
    case "pageMention":
    case "pageLink":
    case "subPage":
    case "bookmark":
    case "embed":
      return asText(a?.title) || asText(a?.label) || asText(a?.url);
    case "meetingNotes":
    case "interactiveVisual":
    case "umlDiagram":
      return prosemirrorToText({ content: [node] });
    default:
      return (
        node.text ?? node.content?.map(textOf).join("") ?? asText(a?.label)
      );
  }
}

// Decode only local raster bytes. Passing a path or a user URL to a renderer
// would make a document export an unintended filesystem or network reader.
async function raster(href: string, assets: ReadonlyMap<string, Uint8Array>) {
  const local = assets.get(href);
  const bytes =
    local ??
    (/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.test(href) &&
    href.length <= 12 * 1024 * 1024
      ? Buffer.from(href.slice(href.indexOf(",") + 1), "base64")
      : null);
  if (!bytes?.length) return;
  const sample = Buffer.from(
    bytes.buffer,
    bytes.byteOffset,
    Math.min(bytes.length, 12),
  );
  if (
    !/^(?:\x89PNG|\xff\xd8\xff|GIF8|RIFF....WEBP|....ftypavi[sf])/.test(
      sample.toString("latin1"),
    )
  )
    return;
  return sharp(bytes, { limitInputPixels: 48_000_000 })
    .rotate()
    .resize(1800, 2200, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "white" })
    .jpeg({ quality: 88 })
    .toBuffer({ resolveWithObject: true })
    .catch(() => undefined);
}

/** Flow text in the selected paper's real coordinate space. In particular,
 * a wrapped paragraph can occupy more than one page without colliding with
 * its successor. Tables repeat their header when crossing a sheet boundary. */
export async function renderSelectionPdf(
  title: string,
  blocks: RichBlock[],
  table: ExportTable | undefined,
  options: Pick<SelectionOptions, "scale" | "paper">,
  assets: ReadonlyMap<string, Uint8Array>,
) {
  const pdf = new PDFDocument({
    size: options.paper.toUpperCase(),
    margin: 48,
    info: { Title: title, Creator: "Jarvis" },
  });
  const chunks: Buffer[] = [];
  let bytes = 0;
  let issue: Error | undefined;
  pdf.on("data", (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes <= MAX_SELECTION_BYTES) chunks.push(chunk);
  });
  pdf.on("error", (e) => {
    issue = e;
  });
  const finished = new Promise<void>((resolve) => {
    pdf.on("end", resolve);
    pdf.on("error", resolve);
  });
  const cjk =
    needsCjkFace(title) ||
    blocks.some((b) => needsCjkFace(textOf(b))) ||
    table?.header.some(needsCjkFace) ||
    table?.rows.some((row) => row.some(needsCjkFace));
  const font = registerFonts(pdf, cjk),
    scale = options.scale / 100;
  const margin = pdf.page.margins.left;
  const width = pdf.page.width - 2 * margin;
  const bottom = pdf.page.height - margin;
  const gap = 6 * scale;
  const face = (points: number, heading = false) => {
    pdf
      .font(heading ? font.bold : font.body)
      .fontSize(points * scale)
      .fillColor(heading ? "#191919" : "#30302f");
  };
  const room = (height: number) => {
    if (pdf.y > margin && pdf.y + height > bottom) pdf.addPage();
  };
  const para = (value: string, points = 11, heading = false, indent = 0) => {
    if (!value.trim()) {
      pdf.y += gap;
      return;
    }
    if (heading) room((points * 1.55 + 20) * scale);
    else room(points * 1.6 * scale);
    face(points, heading);
    pdf.text(value, margin + indent, pdf.y, {
      width: width - indent,
      lineGap: 2.5 * scale,
    });
    pdf.y += gap;
  };
  const line = (x: number, y: number, length: number) => {
    pdf
      .moveTo(x, y)
      .lineTo(x + length, y)
      .lineWidth(0.55)
      .strokeColor("#dededb")
      .stroke();
  };
  const grid = (header: string[], rows: string[][]) => {
    if (!header.length) return;
    const cols = Math.max(2, Math.floor(width / (90 * scale)));
    for (
      let offset = 1;
      offset < header.length || offset === 1;
      offset += cols - 1
    ) {
      const group = (r: string[]) => [
        r[0] ?? "",
        ...r.slice(offset, offset + cols - 1),
      ];
      const head = group(header),
        w = width / head.length;
      const style = { width: w - 12, lineGap: scale };
      const size = (cells: string[], bold: boolean) => {
        face(10, bold);
        return (
          Math.ceil(
            Math.max(...cells.map((s) => pdf.heightOfString(s || " ", style))),
          ) + 10
        );
      };
      const draw = (cells: string[], h: number, bold = false) => {
        const y = pdf.y;
        if (bold) pdf.rect(margin, y, width, h).fill("#f4f4f2");
        face(10, bold);
        cells.forEach((s, i) =>
          pdf.text(s || " ", margin + i * w + 6, y + 5, style),
        );
        line(margin, y + h, width);
        pdf.x = margin;
        pdf.y = y + h;
      };
      const hh = size(head, true);
      const fits = hh < (bottom - margin) / 2;
      if (fits) {
        room(hh + 30 * scale);
        draw(head, hh, true);
      } else para(head.join("   ·   "), 10, true);
      for (const row of rows) {
        const cells = group(row);
        const h = size(cells, false);
        if (!fits || h + hh >= bottom - margin) {
          para(cells.map((s, i) => head[i] + "  " + s).join("\n"), 10);
          continue;
        }
        if (pdf.y + h > bottom) {
          pdf.addPage();
          draw(head, hh, true);
        }
        draw(cells, h);
      }
      pdf.y += gap * 2;
    }
  };
  const visit = async (
    node: RichBlock,
    depth = 0,
    prefix = "",
  ): Promise<void> => {
    const a = node.attrs,
      children = node.content ?? [];
    const indent = Math.min(depth, 6) * 16;
    switch (node.type) {
      case "horizontalRule":
      case "divider":
        room(12);
        line(margin, pdf.y + 4, width);
        pdf.y += 12;
        break;
      case "heading": {
        const level = Number(a?.level);
        pdf.y += gap;
        para(
          textOf(node),
          level === 1 ? 18 : level === 2 ? 15 : 13,
          true,
          indent,
        );
        break;
      }
      case "image":
      case "animatedImage":
      case "pdfPreview": {
        const { href, kind, caption, label } = exportedMedia(node);
        const bitmap =
          kind === "image" ? await raster(href, assets) : undefined;
        if (bitmap) {
          const { width: w, height: h } = bitmap.info;
          const k = Math.min(
            (width - indent) / w,
            (bottom - margin - 36) / h,
            0.8 * scale,
          );
          room(h * k + 24);
          const top = pdf.y;
          pdf.image(bitmap.data, margin + indent, top, {
            width: w * k,
            height: h * k,
          });
          pdf.y = top + h * k + gap;
        }
        const description = caption || (!bitmap ? label : "");
        if (description) para(description, 10, false, indent);
        break;
      }
      case "table": {
        const matrix = children.map((r) => r.content?.map(textOf) ?? []);
        grid(matrix[0] ?? [], matrix.slice(1));
        break;
      }
      case "bulletList":
      case "orderedList":
      case "taskList": {
        for (let i = 0; i < children.length; i++) {
          const item = children[i];
          const marker =
            node.type === "orderedList"
              ? String(i + Number(a?.start ?? 1)) + ". "
              : node.type === "taskList"
                ? item.attrs?.checked
                  ? "[x] "
                  : "[ ] "
                : "• ";
          for (const [j, nested] of (item.content ?? []).entries())
            await visit(nested, depth + 1, j ? "" : marker);
        }
        break;
      }
      case "columns":
      case "column":
      case "tabs":
      case "tabPanel":
      case "blockquote":
      case "callout":
      case "toggle": {
        const label =
          node.type === "tabPanel"
            ? asText(a?.label)
            : node.type === "toggle" && !a?.titleFirst
              ? asText(a?.summary)
              : "";
        if (label) para(label, 12, true, indent);
        for (const child of children) await visit(child, depth + 1);
        break;
      }
      default:
        para(
          prefix + textOf(node),
          node.type === "codeBlock" ? 10 : 11,
          false,
          indent,
        );
    }
  };
  try {
    para(title || "Untitled", 23, true);
    pdf.y += gap;
    if (table) grid(table.header, table.rows);
    for (const block of blocks) await visit(block);
    pdf.end();
    await finished;
    if (issue) throw issue;
    if (bytes > MAX_SELECTION_BYTES) throw new RangeError("PDF size");
    return Buffer.concat(chunks, bytes);
  } finally {
    pdf.destroy();
  }
}
