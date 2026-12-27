import type { SlashRow, SlashGroupId } from "./slash-menu";
import type { ChartKind } from "@/lib/chart-options";

export const chartCommands: ReadonlyArray<{label:string;kind:ChartKind}> = [
  {label:"Vertical bar chart",kind:"vertical"},
  {label:"Horizontal bar chart",kind:"bar"},
  {label:"Line chart",kind:"line"},
  {label:"Donut chart",kind:"donut"},
  {label:"Number chart",kind:"number"},
];

export const providerCommands = [
  ["Google Drive","googledrive","Docs Sheets Slides"],
  ["Tweet","twitter","Twitter X"],
  ["Figma","figma","Design FigJam"],
  ["Whimsical","whimsical","Board wireframe"],
  ["Loom","loom","Recording"],
  ["CodePen","codepen","Code"],
  ["YouTube","youtube","Video"],
  ["Vimeo","vimeo","Video"],
  ["CodeSandbox","codesandbox","Code"],
  ["SoundCloud","soundcloud","Audio"],
  ["Spotify","spotify","Audio"],
] as const;

// Keep command ids stable for shortcuts, recent commands, translations and
// existing documents. Several labels have different names in the desktop menu.
export const slashTitles: Record<string,string> = {
  "AI Meeting Notes":"Notetaker",
  "Database":"Database - Full page",
  "Linked database":"Linked view of data source",
  "Bookmark":"Web bookmark",
  "Form view":"Form",
  "Equation":"Block equation",
  "Toggle":"Toggle list",
  "PDF preview":"PDF",
  "Date":"Date or reminder",
  "Mermaid diagram":"Code - Mermaid",
  "Columns · 2":"2 columns",
  "Columns · 3":"3 columns",
  "Columns · 4":"4 columns",
  "Columns · 5":"5 columns",
};
const catalogue: [SlashGroupId,string[]][]=[
  ["basic",["Text","Heading 1","Heading 2","Heading 3","Heading 4","Bulleted list","Numbered list","To-do list","Toggle","Page","Callout","Quote","Table","Divider","Link to page"]],
  ["media",["Image","Video","Audio","Code","File","Bookmark"]],
  ["database",["Table view","Board view","Gallery view","List view","Feed view","Dashboard view","Custom view","Calendar view","Timeline view","Map view", ...chartCommands.map(item=>item.label),"Form view","Database - Inline","Database","Linked database"]],
  ["advanced",["Table of contents","Equation","Button","Custom page","Custom block","Breadcrumb","Tabs","Synced block","Toggle heading 1","Toggle heading 2","Toggle heading 3","Columns · 2","Columns · 3","Columns · 4","Columns · 5","AI Meeting Notes","Mermaid diagram","AI block"]],
  ["inline",["Mention an agent","Mention a page or data source","Date","Emoji","Inline equation"]],
  ["embeds",["Embed","HTML","Google Drive","X post","Tweet","Map","Figma","Whimsical","PDF preview",...providerCommands.map(([name])=>name)]],
];

/** Suggestions are shortcuts to canonical actions. The ranked search results
 * stay unique and the first group never displaces a block from its section. */
export function desktopSlashRows(entries: readonly {id:string;group:string}[],recent:readonly string[]):SlashRow[]{
  const remaining=new Map(entries.map(item=>[item.id,item.group]));
  const rows:SlashRow[]=[];
  let index=0;
  function section(group:SlashGroupId,commands:string[]){
    if(!commands.length)return;
    rows.push({kind:"header",group});
    for(const id of commands) rows.push({kind:"item",id,index:index++});
  }
  const suggested = [...new Set([...recent,"AI Meeting Notes","HTML","Page","Table view"])]
    .filter(id=>remaining.has(id)&&!["Delete","Move to","Duplicate"].includes(id)).slice(0,4);
  section("suggested",suggested);
  for (const [group,commands] of catalogue) section(group,commands.filter(id=>remaining.delete(id)));
  const extra=Array.from(remaining.keys()).filter(id=>id!=="Chart view");
  section("more",extra.filter(id=>!["ai","colors"].includes(remaining.get(id)!)));
  section("ai",extra.filter(id=>remaining.get(id)==="ai"));
  section("colors",extra.filter(id=>remaining.get(id)==="colors"));
  return rows;
}
