import { isSvgSafe } from "@/lib/svg-safety";

export const MAX_CHART_BYTES = 940_000;
const header = Buffer.from([137,80,78,71,13,10,26,10]);
const trailer = Buffer.from([0,0,0,0,73,69,78,68,174,66,96,130]);
const svgTags = new Set(["svg","g","rect","line","text","path","circle","defs","linearGradient","stop"]);

export function validChartImage(bytes: Buffer, kind: "png" | "svg") {
  if (!bytes.length || bytes.length > MAX_CHART_BYTES) return false;
  if (kind === "png") {
    if (bytes.length < 57 || !bytes.subarray(0,8).equals(header) ||
      bytes.toString("ascii",12,16)!=="IHDR" || !bytes.subarray(-12).equals(trailer)) return false;
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    return width>0 && height>0 && width<=16000 && height<=16000 && width*height <= 24_000_000;
  }
  const svg = bytes.toString("utf8");
  if (!svg.startsWith("<svg ") || !svg.endsWith("</svg>") || !isSvgSafe(svg) ||
      /<!|<\?|\s(?:style|href|src|on[a-z]+|[\w-]+:[\w-]+)\s*=/i.test(svg)) return false;
  for (const match of svg.matchAll(/<\/?([^\s/>]+)/g)) if (!svgTags.has(match[1])) return false;
  return true;
}

export function chartFileName(title: string, kind: "png" | "svg") {
  const label = Array.from(title.replace(/[^\p{L}\p{N}_ -]/gu,"").trim()).slice(0,40).join("");
  return `Chart-${label || "Jarvis"}.${kind}`;
}
