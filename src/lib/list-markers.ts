export const orderedMarkers=["decimal","lower-alpha","lower-roman"] as const;
export const bulletMarkers=["disc","circle","square"] as const;
export type ListMarker = (typeof orderedMarkers)[number] | (typeof bulletMarkers)[number];

export function listMarker(value:unknown):ListMarker|null{
  return typeof value==="string"&&[...orderedMarkers,...bulletMarkers].some(marker=>marker===value)?value as ListMarker:null;
}
export function orderedStart(value:unknown){
  const n=typeof value==="string"?Number(value):value;
  return typeof n==="number"&&Number.isSafeInteger(n)&&n>=1&&n<=2147483647?n:1;
}
export function listItemAttrs(value:unknown){
  const format=listMarker(value);
  if(!format)return "";
  const key=orderedMarkers.some(fmt=>fmt===format)?"ordered":"bullet";
  return ' data-list-format="'+format+'" style="--'+key+'-format:'+format+';list-style-type:'+format+'"';
}

// In standalone exports, a child's own format overrides an inherited one.
export const exportedListStyles=`
  ol { --n0:var(--n-next,decimal); --n1:var(--n-last,lower-alpha); --n2:var(--n-first,lower-roman); }
  ol>li { --n-first:var(--n0); --n-next:var(--n1); --n-last:var(--n2); list-style-type:var(--ordered-format,var(--n0)); }
  ul { --b0:var(--b-next,disc); --b1:var(--b-last,circle); --b2:var(--b-first,square); }
  ul:not(.tasks,.todo-list)>li { --b-first:var(--b0); --b-next:var(--b1); --b-last:var(--b2); list-style-type:var(--bullet-format,var(--b0)); }`;
