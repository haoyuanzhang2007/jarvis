import { makeVisual, visualMarkdown } from "../visuals/spec";

// ChatGPT's copy button escapes Markdown *again* around TeX. Do not unescape
// code examples or ordinary backslashes in LaTeX matrices.
export function copiedMarkdown(source: string) {
  let fence = "";
  return source
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line, index, lines) => {
      if (fence) {
        if (line.trim().startsWith(fence) && /^[`~]+$/.test(line.trim())) {
          fence = "";
        }
        return line;
      }
      const open = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
      if (open) {
        fence = open[1];
        if (open[2].trim() === "heatmap-tsv") {
          const end = lines.indexOf(fence, index + 1);
          if (end > index && end - index <= 34) {
            const chart = heatmap(lines.slice(index + 1, end));
            if (chart) {
              lines.fill("", index + 1, end + 1);
              fence = "";
              return chart;
            }
          }
        }
        return open[2].trim() === "mermaid" ? fence + "mermaid-live" : line;
      }
      if (/^\\?#chatgpt-mermaid-[^{}]{1,100}\{font-family:/.test(line)) {
        const labels = line.slice(line.lastIndexOf("}") + 1).trim();
        return (
          labels + "\n\n> Mermaid · 请在原图选择“显示源代码”后重新复制回答。"
        );
      }
      line = line
        .replace(/^(?:&#x20;|&#32;|&nbsp;)+/i, "")
        .replace(/(?<!\\)\\$/, "  ");
      return line.replace(
        /`+[^`]*`+|\\\\\[[^\n]{1,8192}?\\\\\]|\\\\\([^\n]{1,8192}?\\\\\)/g,
        (part) =>
          part.startsWith("`")
            ? part
            : part
                .slice(1, -3)
                .replace(/\\([_*])/g, "$1")
                .replaceAll("\\\\|", "\\|") +
              "\\" +
              part.at(-1),
      );
    })
    .join("\n");
}

const escapeText = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

// Two copies of the same answer before and after changing a two-way selector.
// Infer neither the second distribution nor its equation. Accept only aligned
// labels and numbers, and keep the entire message untouched on a mismatch.
export function combineSnapshots(body: string, other: string) {
  const a = body.trim().split("\n"),
    b = other.trim().split("\n");
  if (a.length !== b.length) return;
  const first = a.findIndex((line, i) => line !== b[i]);
  if (first < 0) return;
  for (let start = Math.max(0, first - 52); start < first; start++) {
    const questions = /^([^?？\n]{1,110}[?？])\s*([^?？\n]{1,110}[?？])$/.exec(
      a[start],
    );
    if (!questions || a[start] !== b[start]) continue;
    let i = start + 1;
    const fields: { label: string; values: string[] }[] = [];
    while (i < a.length && fields.length < 12) {
      while (a[i] === "" && b[i] === "") i++;
      if (!a[i] || a[i] !== b[i] || a[i].length > 64) break;
      const label = a[i++];
      while (a[i] === "" && b[i] === "") i++;
      if (
        ![a[i], b[i]].every((v) => /^(?:0(?:\.\d{1,8})?|1(?:\.0+)?)$/.test(v))
      ) {
        if (fields.length < 2 || !/[：:]$/.test(label)) break;
        const formula = [a[i], b[i]].map(
          (v) => /^\\\[(.{1,640})\\\]$/.exec(v ?? "")?.[1],
        );
        if (
          !formula[0] ||
          !formula[1] ||
          !fields.some((f) => f.values[0] !== f.values[1])
        )
          break;
        if (a.some((v, j) => (j < start || j > i) && v !== b[j])) break;
        const panel = (n: number) => {
          const rows = fields
            .map(
              (f) =>
                '<div class="metric"><span>' +
                escapeText(f.label) +
                '</span><div><b style="width:' +
                Number(f.values[n]) * 100 +
                '%"></b></div><strong>' +
                f.values[n] +
                "</strong></div>",
            )
            .join("");
          // The sandbox accepts HTML and SVG but strips MathML. Keep
          // arithmetic and labelled indices readable without active code.
          const eq = escapeText(formula[n]!.trim())
            .replace(/\\(?:text|mathrm)\{([^{}]+)\}/g, "$1")
            .replace(/_\{([^{}]+)\}|_([a-z0-9])/gi, "<sub>$1$2</sub>")
            .replace(/\^\{([^{}]+)\}|\^([a-z0-9])/gi, "<sup>$1$2</sup>")
            .replace(/([+=])/g, " $1 ");
          return (
            "<section>" +
            rows +
            "<p>" +
            escapeText(label) +
            '</p><div class="eq">' +
            eq +
            "</div></section>"
          );
        };
        const option = (n: number) =>
          '<input id="q' +
          n +
          '" name="question" type="radio" ' +
          (n ? "" : "checked") +
          '><label for="q' +
          n +
          '">' +
          escapeText(questions[n + 1]) +
          "</label>";
        const style =
          "<style>body{font:15px system-ui;padding:12px 16px;color:inherit}input{position:absolute;opacity:0}label{display:inline-block;border-radius:20px;padding:8px 13px;margin:0 5px 5px 0;cursor:pointer;background:#8881}input:focus-visible+label{outline:2px solid #5586d3}input:checked+label{background:#136b5a;color:white}section{display:none;margin-top:22px}#q0:checked~section:first-of-type,#q1:checked~section:last-of-type{display:block}.metric{display:grid;grid-template-columns:minmax(74px,auto) 1fr 40px;align-items:center;gap:14px;margin:14px 0;font-variant-numeric:tabular-nums}.metric div,b{display:block;background:#8882;height:10px;border-radius:12px}b{background:#22a689}p{margin:24px 0 10px}.eq{text-align:center;font:italic 21px Georgia,serif;padding:0 0 6px}.eq sub,.eq sup{font-size:70%;font-style:normal}</style>";
        const html = style + option(0) + option(1) + panel(0) + panel(1);
        if (html.length > 120000) return;
        const visual = visualMarkdown({
          ...makeVisual("html", html, label.slice(0, -1)),
          height: 175 + fields.length * 36,
        });
        return [...a.slice(0, start), visual, ...a.slice(i + 1)].join("\n");
      }
      fields.push({ label, values: [a[i], b[i]] });
      i++;
    }
  }
}

// A visible chart may copy as a caption alone. Accept a tab-separated
// matrix transcribed from the source, never extrapolate missing cells.
function heatmap(lines: string[]) {
  if (lines.length < 2 || lines.some((l) => l.length > 1024)) return;
  const [header, ...rows] = lines.map((l) => l.split("\t"));
  if (
    header.length < 2 ||
    header.length > 25 ||
    rows.some(
      (row) =>
        row.length !== header.length ||
        row.slice(1).some((v) => !/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(v)),
    )
  )
    return;
  const html =
    "<style>body{padding:10px;font:16px system-ui}table{border-spacing:7px;width:100%}th{font-weight:500}td,th{padding:11px 8px;text-align:center;border-radius:6px;font-variant-numeric:tabular-nums}td:hover{outline:2px solid #447dea}</style><table><thead><tr>" +
    header.map((v) => "<th>" + escapeText(v) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        ([label, ...cells]) =>
          "<tr><th>" +
          escapeText(label) +
          "</th>" +
          cells
            .map(
              (v) =>
                '<td style="background:rgba(47,98,226,' +
                (0.11 + 0.85 * Number(v)) +
                ");color:" +
                (Number(v) > 0.5 ? "white" : "#142b52") +
                '">' +
                v +
                "</td>",
            )
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table>";
  return visualMarkdown({
    ...makeVisual("html", html, "Heatmap"),
    height: Math.min(900, 90 + rows.length * 52),
  });
}
