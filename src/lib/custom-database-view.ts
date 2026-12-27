import {
  formatCell,
  rowValue,
  type QueryProperty,
  type QueryRow,
} from "./database-query";
import type { CustomView } from "./dashboard";
import { MAX_SOURCE } from "./visuals/spec";

// Labels, not identifiers. Never pass through a row object, relationship
// metadata, page URL, attached file URL, comments or raw column config.
function literal(value: unknown) {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}
export function customSource<P extends QueryProperty, R extends QueryRow>(
  config: CustomView,
  rows: R[],
  properties: P[],
  zh: boolean,
  computed?: (row: R, property: P) => string | undefined,
) {
  const fields = config.fields.flatMap((id) => {
    const field = properties.find((p) => p.id === id && !p.config?.primary);
    return field ? [field] : [];
  });
  const html = config.html.trim() ? config.html : customExample(zh);
  return customDocument(html,fields.map((p)=>p.name),records());

  function* records(){
    for (const row of rows) yield {
      title:row.title,
      values:fields.map((field)=>computed?.(row,field) ?? formatCell(rowValue(row,field),field)),
    };
  }
}

export type ProjectedRecord={title:string;values:string[]};

export function customDocument(html:string,columns:string[],records:Iterable<ProjectedRecord>){
  const prefix =
    "<script>window.columns=" +
    literal(columns) +
    ";window.records=[";
  const suffix = "];</script>" + html;
  const data: string[] = [];
  let budget = MAX_SOURCE - prefix.length - suffix.length;
  for (const row of records) {
    const item = literal(row);
    budget -= item.length + (data.length ? 1 : 0);
    if (budget < 0) break;
    data.push(item);
  }
  return { source: prefix + data.join(",") + suffix, shown: data.length };
}

export function customExample(zh: boolean) {
  return `<style>
  .finder {display:flex;align-items:center;gap:12px;margin:4px 0 18px;font:14px system-ui}
  .finder input {border:1px solid #8885;border-radius:7px;background:transparent;color:inherit;font:inherit;padding:7px 10px;flex:1}
  .finder span {opacity:.65;font-variant-numeric:tabular-nums}
  #more {cursor:pointer;background:transparent;color:inherit;padding:6px 9px;border-radius:6px;border:1px solid #8884;margin-top:12px}
  #grid {display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px}
  #grid article {min-height:86px;overflow-wrap:anywhere;padding:13px;border-radius:9px;border:1px solid #8884;box-shadow:0 1px 2px #0001}
  #grid strong {font-size:15px;font-weight:550;line-height:1.45}
  #grid p {margin:6px 0 0;font-size:13px;opacity:.72}
</style>
<div class="finder">
  <input type="search" placeholder="${zh ? "搜索记录…" : "Search records…"}">
  <span id="total"></span>
</div>
<div id="grid"></div>
<button id="more" type="button" hidden>${zh ? "下一页" : "Next page"}</button>
<script>
  const search = document.querySelector(".finder input");
  const grid = document.querySelector("#grid");
  const more = document.querySelector("#more");
  let start = 0, last = false;
  const size = Math.min(24, Math.floor(120 / (1 + window.columns.length)));
  function render() {
    const term = search.value.trim().toLowerCase();
    const matches = window.records.filter(row =>
      [row.title, ...row.values].join(" ").toLowerCase().includes(term));
    grid.replaceChildren();
    document.querySelector("#total").textContent = matches.length + " / " + window.records.length;
    more.hidden = matches.length <= size;
    last = start + size >= matches.length;
    more.textContent = last ? "${zh ? "回到首页" : "First page"}" : "${zh ? "下一页" : "Next page"}";
    for (const row of matches.slice(start, start + size)) {
      const card = document.createElement("article");
      const title = document.createElement("strong");
      title.textContent = row.title || "${zh ? "无标题" : "Untitled"}";
      card.appendChild(title);
      row.values.forEach((value, index) => {
        if (!value) return;
        const detail = document.createElement("p");
        detail.textContent = window.columns[index] + " · " + value;
        card.appendChild(detail);
      });
      grid.appendChild(card);
    }
  }
  more.addEventListener("click", () => {
    start = last ? 0 : start + size;
    render();
  });
  search.addEventListener("input", () => { start = 0; render(); });
  render();
</script>`;
}
