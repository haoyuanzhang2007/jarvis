import { prosemirrorToText, type BlockDoc, type RichNode } from "./blocks";
import { contentHashOf } from "./page-snapshots";

/** A path is a series of child indices, not a text offset. It also works for
 * tables inside a callout, a column or an inactive tab. */
export function sourceTableAt(content: unknown, path: number[]) {
  if(!Array.isArray(path)||!path.length||path.length>128) return null;
  let node = content as RichNode | undefined;
  if(node?.type!=="doc")return null;
  for(const index of path){
    if(!Number.isSafeInteger(index)||index<0||!Array.isArray(node?.content))return null;
    node=node.content[index];
  }
  return node?.type==="table"?node:null;
}

type SourceRow={ values:string[]; content?:BlockDoc };
export type TableSource={names:string[];rows:SourceRow[];revision:string};

function text(node:RichNode):string {
  if(node.type==="text")return node.text??"";
  if(node.type==="hardBreak")return "\n";
  if(node.type==="inlineMath"||node.type==="blockMath")return String(node.attrs?.latex??"");
  if(node.type==="mention")return "@"+String(node.attrs?.label??node.attrs?.id??"");
  if(node.content?.length)return node.content.map(text).join(node.type==="paragraph"||node.type==="heading"?"":"\n");
  return prosemirrorToText({content:[node]});
}

function uniqueNames(headers:string[],zh:boolean) {
  const used=new Set<string>();
  const counts=new Map<string,number>();
  return headers.map((label,i)=>{
    const title=label.trim().replace(/\s+/g," ") || (i===0?(zh?"名称":"Name"):(zh?"列 ":"Column ")+(i+1));
    const root=Array.from(title).slice(0,80);
    const key=root.join("").toLowerCase();
    let n=counts.get(key)??0;
    let candidate:string;
    do{
      n++;
      const suffix=n===1?"":" "+n;
      candidate=root.slice(0,80-suffix.length).join("")+suffix;
    }while(used.has(candidate.toLowerCase()));
    used.add(candidate.toLowerCase());counts.set(key,n);
    return candidate;
  });
}

/** Keep leading zeroes, whitespace and blank rows. Types are intentionally
 * TEXT. Any rich cell also lives in its row page so its links, formatting
 * and math remain available after conversion. */
export function tableSource(table:RichNode,zh=false):TableSource|null{
  const data=table.content;
  const width=data?.[0]?.content?.length??0;
  if(table.type!=="table"||!width||!data?.length)return null;
  if(data.some(row=>row.type!=="tableRow"||row.content?.length!==width||
    row.content.some(cell=>!["tableCell","tableHeader"].includes(cell.type??"")||
      (cell.attrs?.colspan??1)!==1||(cell.attrs?.rowspan??1)!==1)))return null;
  const hasHeader=data[0].content!.every(cell=>cell.type==="tableHeader");
  const labels=data[0].content!.map(cell=>hasHeader?text(cell):"");
  const names=uniqueNames(labels,zh);
  const rows=data.slice(hasHeader?1:0).map((row):SourceRow=>{
    const blocks:RichNode[]=[];
    const values=row.content!.map((cell,i)=>{
      const contents=cell.content??[];
      if(contents.length>1||contents.some(block=>block.type!=="paragraph"||
        block.content?.some(inline=>inline.type!=="text"||inline.marks?.length))){
        blocks.push({type:"heading",attrs:{level:3},content:[{type:"text",text:names[i]}]},...contents);
      }
      return text(cell);
    });
    return blocks.length?{values,content:{type:"doc",content:blocks}}:{values};
  });
  return {names,rows,revision:contentHashOf({hasHeader,labels,values:rows.map(row=>row.values)})};
}
