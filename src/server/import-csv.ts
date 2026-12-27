import type { Prisma,Property } from "@prisma/client";
import { coerceCsvValue, type CsvPropertyConfig } from "@/lib/csv-value-coercion";
import type { ImportCounts } from "@/lib/importers";
import { pageSearchText } from "@/lib/search";

type Field=Pick<Property,"id"|"name"|"type"|"config">;
type Target={parentId:string;workspaceId:string;userId:string};
const primary=(property:Field)=>!!(property.config as {primary?:boolean}|null)?.primary;
export const tableTransaction={timeout:30_000,maxWait:10_000};

/** The caller has checked the parent workspace and edit rights. Keep all
 * pages and their values in the same transaction, including a new database's
 * schema. Batch by both width and height to bound SQL parameter counts. */
export async function writeTableRows(tx:Prisma.TransactionClient,
  target:Target,properties:Field[],matrix:string[][]):Promise<ImportCounts>{
  const {parentId:databasePageId,workspaceId,userId}=target;
  const byName=new Map(properties.map(field=>[field.name.toLowerCase(),field]));
  const columns=matrix[0].map(name=>byName.get(name.trim().toLowerCase()));
  const titleIndex=columns.findIndex(column=>column&&primary(column));
  const counts:ImportCounts={
    imported:0,skippedColumns:columns.filter(column=>!column).length,
    skippedCells:0,failed:0
  };
  const last=await tx.page.findFirst({where:{workspaceId,parentId:databasePageId},orderBy:{position:"desc"},select:{position:true}});
  let position=last?.position??0;
  const stride=Math.max(1,Math.min(500,Math.floor(4000/columns.length)));
  for(let start=1;start<matrix.length;start+=stride){
    const batch=matrix.slice(start,start+stride).filter(row=>row.some(cell=>cell.trim()));
    if(!batch.length)continue;
    const data=batch.map(row=>{
      const title=row[titleIndex<0?0:titleIndex]?.trim()||"Untitled";
      position+=1000;
      return {workspaceId,parentId:databasePageId,createdById:userId,title,position,searchText:pageSearchText(title,null)};
    });
    const select={id:true,position:true} as const;
    const saved=data.length===1?
      [await tx.page.create({data:data[0],select})]:
      await tx.page.createManyAndReturn({data,select});
    // INSERT RETURNING doesn't guarantee input order. Positions are unique
    // within this batch, even when titles are identical.
    saved.sort((a,b)=>a.position-b.position);
    const values:Prisma.PropertyValueCreateManyInput[]=[];
    for(const [index,row] of batch.entries()){
      for(const [i,column] of columns.entries()){
        if(!column||primary(column))continue;
        const raw=row[i]?.trim();
        if(!raw)continue;
        const value=coerceCsvValue(raw,column.type,column.config as CsvPropertyConfig|null);
        if(value===null){counts.skippedCells++;continue}
        values.push({propertyId:column.id,pageId:saved[index].id,value});
      }
    }
    if(values.length)await tx.propertyValue.createMany({data:values});
    counts.imported+=saved.length;
  }
  return counts;
}
