export type TrashPathNode={id:string;parentId:string|null;title:string};
export type TrashRow=TrashPathNode & {icon:string|null;type:string;deletedAt:number};
export type TrashFilter={kind:string;parent:string;days:number;term:string};
export const trashKey=(value:string)=>value.normalize("NFKC").trim().toLowerCase();
export function trashPaths(live:readonly TrashPathNode[],trashed:readonly TrashRow[],fallback:string){
 const map=new Map<string,TrashPathNode>();
 for(const group of [live,trashed])for(const entry of group)map.set(entry.id,entry);
 const parents=new Map<string,string>();
 const rows=trashed.map(item=>{
    let cursor=item.parentId;
    const path:string[]=[];
    const ancestry:string[]=[];
    const seen=new Set([item.id]);
    while(cursor&&!seen.has(cursor)&&path.length<80){
       const parent=map.get(cursor);
       if(!parent)break;
       seen.add(cursor);
       const label=parent.title.trim()||fallback;
       parents.set(cursor,label);
       path.unshift(label);
       ancestry.push(cursor);
       cursor=parent.parentId;
    }
    const label=item.title.trim()||fallback;
    const location=path.length>3?[path[0],"…",path[path.length-1]]:path;
    return {...item,label,path:location.join(" / "),fullPath:path.join(" / "),ancestry,search:trashKey([label,...path].join(" "))};
 });
 return {rows,parents:[...parents].sort((a,b)=>a[1].localeCompare(b[1]))};
}

export function filterTrashRows(rows:ReturnType<typeof trashPaths>["rows"],filter:TrashFilter,now:number){
 const key=trashKey(filter.term);
 return rows.filter(row=>(!filter.parent||row.ancestry.includes(filter.parent))&&
   (!filter.kind||row.type===filter.kind)&&
   (!filter.days||row.deletedAt>=now-filter.days*86400000)&&
   (!key||row.search.includes(key)));
}
