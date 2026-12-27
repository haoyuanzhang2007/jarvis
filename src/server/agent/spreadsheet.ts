import type { TableData } from "@/lib/assistant-table";
import { columnNames, columnType } from "@/lib/assistant-table";

function letters(index: number) {
  let n = index + 1, out = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function width(value: string) {
  let n = 0;
  for (const c of value) n += c.charCodeAt(0) > 255 ? 2 : 1;
  return n;
}

const spreadsheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packages = "http://schemas.openxmlformats.org/package/2006/relationships";
const types = "application/vnd.openxmlformats-officedocument.spreadsheetml.";

/** One flat worksheet with a frozen header, auto filter, typed numeric and
 * date cells. Strings always use inlineStr, never formulas or external links. */
export async function workbook({ headers, rows }: TableData) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const add = (name: string, value: string) => zip.file(name,
    // Supply bytes so JSZip cannot bisect a UTF-16 surrogate pair.
    Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + value, "utf8"));
  const names = columnNames(headers);
  const kinds = headers.map((_, i) => columnType(rows, i));
  const cols = names.map((title, i) => {
    const max = rows.reduce((n, row) => Math.max(n, width(row[i])), width(title) + 3);
    return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(50, Math.max(13, max + 3))}" customWidth="1"/>`;
  }).join("");
  const sheet = [names, ...rows].map((row, i) => {
    const cells = row.map((value, j) => {
      const ref = letters(j) + (i + 1);
      if (i && !value) return "";
      if (i && kinds[j] === "NUMBER") return `<c r="${ref}" t="n"><v>${value}</v></c>`;
      if (i && kinds[j] === "DATE" && value >= "1900-03-01") {
        const serial = Date.parse(value) / 86400000 + 25569;
        return `<c r="${ref}" s="2" t="n"><v>${serial}</v></c>`;
      }
      if (i && kinds[j] === "CHECKBOX") return `<c r="${ref}" t="b"><v>${Number(value.toLowerCase() === "true")}</v></c>`;
      return `<c r="${ref}" s="${i ? 3 : 1}" t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
    });
    return `<row r="${i + 1}"${i ? "" : ' ht="24" customHeight="1"'}>${cells.join("")}</row>`;
  }).join("");
  const bounds = "A1:" + letters(headers.length - 1) + (rows.length + 1);
  add("[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="${types}sheet.main+xml"/>
    <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${types}worksheet+xml"/>
    <Override PartName="/xl/styles.xml" ContentType="${types}styles+xml"/></Types>`);
  add("_rels/.rels", `<Relationships xmlns="${packages}"><Relationship Id="rId1" Type="${rels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add("xl/workbook.xml", `<workbook xmlns="${spreadsheet}" xmlns:r="${rels}"><sheets><sheet name="Table" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  add("xl/_rels/workbook.xml.rels", `<Relationships xmlns="${packages}">
    <Relationship Id="rId1" Type="${rels}/worksheet" Target="worksheets/sheet1.xml"/>
    <Relationship Id="rId2" Type="${rels}/styles" Target="styles.xml"/></Relationships>`);
  add("xl/styles.xml", `<styleSheet xmlns="${spreadsheet}">
    <numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>
    <fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF203344"/><name val="Calibri"/></font></fonts>
    <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
      <fill><patternFill patternType="solid"><fgColor rgb="FFE1EDF7"/><bgColor indexed="64"/></patternFill></fill></fills>
    <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
    <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
    <cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
      <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
      <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
      <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`);
  add("xl/worksheets/sheet1.xml", `<worksheet xmlns="${spreadsheet}"><dimension ref="${bounds}"/>
    <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
    <cols>${cols}</cols><sheetData>${sheet}</sheetData><autoFilter ref="${bounds}"/></worksheet>`);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
