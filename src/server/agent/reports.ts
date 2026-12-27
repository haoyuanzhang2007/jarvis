import { inlineText, parseMarkdown, type Block, type Inline } from "@/lib/markdown";
import { check } from "./common";

function paragraphs(blocks: Block[]) {
  const all: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case "heading": case "paragraph": all.push(inlineText(b.content)); break;
      case "quote": all.push(...paragraphs(b.blocks)); break;
      case "code": all.push(b.value); break;
      case "image": if (b.alt || b.caption) all.push(b.alt || b.caption || ""); break;
      case "hr": break;
      case "list":
        for (const [i, item] of b.items.entries()) {
          const bullet = item.checked != null ? item.checked ? "☑ " : "☐ " : b.ordered ? (i + 1) + ". " : "• ";
          all.push(bullet + inlineText(item.content), ...paragraphs(item.children).map(line => "   " + line));
        }
        break;
      case "table":
        for (const row of [b.header, ...b.rows]) all.push(row.map(inlineText).join("    |    "));
        break;
    }
  }
  return all.filter(Boolean);
}

export async function wordDocument(title: string, content: string) {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType } = await import("docx");
  const blocks = parseMarkdown(content);
  const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [];
  const inline = (nodes: Inline[], style: { bold?: boolean; italics?: boolean; strike?: boolean } = {}): InstanceType<typeof TextRun>[] =>
    nodes.flatMap(node => {
      if (node.type === "br") return [new TextRun({ break: 1 })];
      if(node.type==="math")return [new TextRun({...style,text:node.value,italics:true})];
      if (node.type === "code") return [new TextRun({ ...style, text: node.value, font: "Courier New" })];
      if (node.type === "text" || node.type === "ref") return [new TextRun({
        ...style, text: node.type === "text" ? node.value : node.title,
      })];
      // Render labels only. The generated document never fetches linked media.
      if (node.type === "link") return inline(node.children, style);
      return inline(node.children, { ...style, [node.type === "strong" ? "bold" : node.type === "em" ? "italics" : "strike"]: true });
    });
  const heading = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
  for (const block of blocks) {
    if (block.type === "heading") {
      children.push(new Paragraph({ heading: heading[Math.min(block.level, 3) - 1],
        children: inline(block.content), keepNext: true }));
    } else if (block.type === "paragraph") {
      children.push(new Paragraph({ spacing: { after: 150, line: 315 }, children: inline(block.content) }));
    } else if (block.type === "table") {
      check(block.header.length > 0 && block.header.length <= 20 && block.rows.length <= 500 &&
        block.rows.every(row => row.length === block.header.length), "Use a rectangular table of up to 20 columns and 500 rows.");
      const width = Math.floor(9100 / block.header.length);
      children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        columnWidths: block.header.map(() => width),
        margins: { top: 80, bottom: 80, left: 100, right: 100 },
        rows: [block.header, ...block.rows].map((row, i) => new TableRow({
          tableHeader: i === 0,
          children: row.map(cell => new TableCell({
            ...(i === 0 && { shading: { fill: "E1EDF7" } }),
            children: [new Paragraph({ children: inline(cell, { bold: i === 0 }) })],
          })),
        })),
      }), new Paragraph({ spacing: { after: 125 } }));
    } else {
      for (const line of paragraphs([block])) {
        for (const text of line.split("\n")) {
          children.push(new Paragraph({
            children: [new TextRun({ text, ...(block.type === "code" ? { font: "Courier New", size: 19 } : {}) })],
            spacing: { after: 80 }, indent: { left: block.type === "quote" ? 400 : 0 },
          }));
        }
      }
    }
  }
  check(children.length && children.length <= 3000, "Supply a document of up to 3,000 paragraphs.");
  return Packer.toBuffer(new Document({
    title, creator: "Jarvis", sections: [{ children }],
    styles: { default: { document: { run: { font: { ascii: "Aptos", eastAsia: "PingFang SC" }, size: 22, color: "252523" } } } },
  }));
}

export async function slideDeck(title: string, markdown: string) {
  const { default: Presentation } = await import("pptxgenjs");
  const pptx = new Presentation();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "Jarvis";
  pptx.title = title;
  const slides: { heading: string; lines: string[] }[] = [];
  let heading = "", lines: string[] = [];
  const commit = () => {
    if (heading || lines.length) slides.push({ heading: heading || title, lines });
    heading = "";
    lines = [];
  };
  for (const block of parseMarkdown(markdown)) {
    if (block.type === "hr") { commit(); continue; }
    if (block.type === "heading" && block.level <= 2) {
      commit();
      heading = inlineText(block.content);
    } else lines.push(...paragraphs([block]));
  }
  commit();
  check(slides.length && slides.length <= 40, "Provide up to 40 slides. Start each with a Markdown heading.");
  for (const [i, current] of slides.entries()) {
    const cover = !i && current.lines.length <= 2 && current.lines.join("").length <= 180;
    const units = (text: string) => Array.from(text).reduce((total, ch) => total + (ch.charCodeAt(0) >= 256 ? 2 : 1), 0);
    const rows = current.lines.join("\n").split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(units(line) / 84)), 0);
    check(rows <= 11 && units(current.heading) <= 92,
      "Slide " + (i + 1) + " has too much text. Split it across two headings.");
    const slide = pptx.addSlide();
    slide.background = { color: cover ? "1A3537" : "FBFBF8" };
    const color = cover ? "F5F6F2" : "1A3537";
    const base = { color, fontFace: "Aptos", margin: 0, fit: "shrink" as const };
    slide.addText(current.heading, {
      ...base, x: .85, y: cover ? 2.05 : .55, w: 11.5, h: cover ? 1.7 : 1.1,
      bold: true, fontSize: cover ? 44 : 32, valign: "middle",
    });
    if (current.lines.length) {
      slide.addText(current.lines.join("\n"), {
        ...base, x: .89, y: cover ? 4.0 : 1.99, w: 11.4, h: cover ? 2.05 : 4.5,
        fontSize: rows > 8 ? 18 : 21, paraSpaceAfter: 10, valign: "top",
        color: cover ? "CDE6DD" : "344542",
      });
    }
    if (!cover) {
      slide.addText(String(i + 1) + " / " + slides.length, {
        ...base, x: 11.1, y: 6.78, w: 1.3, h: .25, fontSize: 11, color: "596B68", align: "right",
      });
    }
  }
  const result = await pptx.write({ outputType: "nodebuffer", compression: true });
  check(result instanceof Uint8Array, "Could not build this deck.");
  return Buffer.from(result);
}
