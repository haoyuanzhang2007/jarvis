import { isTagHue, type TagHue } from "./design-tokens";

// Standalone HTML files do not load the workspace theme.
const fallback: Record<TagHue,[string,string]>={
  "gray": [
    "#5a5a55",
    "#f1f1ef"
  ],
  "brown": [
    "#8a5a3b",
    "#f4eeee"
  ],
  "orange": [
    "#b5602a",
    "#faebdd"
  ],
  "yellow": [
    "#9a7621",
    "#fbf3db"
  ],
  "green": [
    "#3f7d54",
    "#edf3ec"
  ],
  "blue": [
    "#2a6bb0",
    "#e7f0fb"
  ],
  "purple": [
    "#6b4fa8",
    "#f0ecf9"
  ],
  "pink": [
    "#ad4a76",
    "#f9eef4"
  ],
  "red": [
    "#b03a38",
    "#fbeceb"
  ],
  "teal": [
    "#2c7a72",
    "#e8f2f1"
  ]
};

function span(value:unknown) {
  const n=Number(value);
  return Number.isSafeInteger(n)&&n>0&&n<=1000?n:1;
}

function widths(values:unknown,cols:number){
  const raw=typeof values==="string"?values.split(","):values;
  if(!Array.isArray(raw)||raw.length!==cols)return null;
  const px=raw.map(Number);
  return px.every(n=>Number.isSafeInteger(n)&&n>=1&&n<=16384)?px:null;
}

/** Accept only our palette and bounded integer widths. Never copy an
 * arbitrary inline style from the clipboard or the stored document. */
export function pastedCell(data:Record<string,string>){
  const colspan=span(data.colspan),rowspan=span(data.rowspan);
  const colwidth=widths(data.colwidth??data["data-colwidth"],colspan);
  const backgroundColor=data["data-cell-tone"],cellInk=data["data-cell-ink"];
  return {
    colspan,rowspan,...(colwidth&&{colwidth}),
    ...(isTagHue(backgroundColor)&&{backgroundColor}),
    ...(isTagHue(cellInk)&&{cellInk}),
  };
}

export function cellHtmlAttrs(attrs:Record<string,unknown>={}){
  const {backgroundColor:tone,cellInk:ink}=attrs;
  const colspan=span(attrs.colspan),rowspan=span(attrs.rowspan);
  const cols=widths(attrs.colwidth,colspan);
  const styles:string[]=[];
  let result="";
  if(colspan>1)result+=' colspan="'+colspan+'"';
  if(rowspan>1)result+=' rowspan="'+rowspan+'"';
  if(cols){
    result+=' colwidth="'+cols.join(",")+'"';
    styles.push("width:"+cols.reduce((n,x)=>n+x,0)+"px");
  }
  if(isTagHue(tone)){
    result+=' data-cell-tone="'+tone+'"';
    styles.push("background-color:var(--tag-"+tone+"-bg,"+fallback[tone][1]+")");
  }
  if(isTagHue(ink)){
    result+=' data-cell-ink="'+ink+'"';
    styles.push("color:var(--tag-"+ink+"-fg,"+fallback[ink][0]+")");
  }
  return result+(styles.length?' style="'+styles.join(";")+'"':"");
}
