import {it, expect,describe} from "vitest";
import {trashPaths,filterTrashRows,type TrashRow,type TrashFilter} from "./sidebar-trash";

const day=86400000;
const now=10*day;
const live=[{id:"a",title:"Biology",parentId:null},{id:"b",title:"Week 4",parentId:"a"}];
const row=(id:string,title:string,parentId:string|null,ago:number,type="PAGE"):TrashRow=>({
  id,title,parentId,deletedAt:now-ago*day,type,icon:null
});
const data=[
 row("x","海水", "b",1),row("y","Ｓｔａｔｕｓ","x",3,"DATABASE"),row("z","","y",1),
 row("u","Unfiled","unknown",0),row("l","Left","r",0),row("r","Right","l",0)
];
describe("Sidebar trash",()=>{
 it("keeps actual ancestry for search across the live tree and deleted branches",()=>{
   const {rows,parents}=trashPaths(live,data,"Untitled");
   expect(rows[2]).toMatchObject({label:"Untitled",path:"Biology / … / Ｓｔａｔｕｓ",ancestry:["y","x","b","a"]});
   expect(rows[3].path).toBe("");
   expect(rows[4].ancestry).toEqual(["r"]);
   expect(rows[5].ancestry).toEqual(["l"]);
   expect(parents.map(([id])=>id)).not.toContain("unknown");
 });
 it("combines filters on type, location and age including exact boundaries",()=>{
   const {rows}=trashPaths(live,data,"Untitled");
   const find=(filter:Partial<TrashFilter>)=>filterTrashRows(rows,{kind:"",parent:"",days:0,term:"",...filter},now).map(r=>r.id);
   expect(find({term:"Status"})).toEqual(["y","z"]);
   expect(find({parent:"b",days:1})).toEqual(["x","z"]);
   expect(find({term:"海水",kind:"DATABASE",parent:"a",days:7})).toEqual(["y"]);
   expect(find({term:"week 4",kind:"PAGE"})).toEqual(["x","z"]);
   expect(find({term:"hidden",parent:"unknown"})).toEqual([]);
 });
});
