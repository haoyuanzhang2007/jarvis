import {describe,expect,it} from "vitest";
import {galleryItems,matchesGalleryItem,type TemplateSummary} from "./personal-gallery";
import {notebookContent,notebooks} from "./notebook-templates";

describe("personal template collection",()=>{
 const saved:TemplateSummary={
   id:"lecture",name:"My course",scope:"workspace",outline:["Introduction to dynamics"],
   blockCount:3,sourcePageId:"database",createdAt:"",updatedAt:"",usageCount:0
 };
 it("uses stable, distinct keys across included and personal entries",()=>{
  const rows=galleryItems(false,[saved],[],[]);
  expect(rows.filter(x=>x.own)).toHaveLength(1);
  expect(new Set(rows.map(x=>x.key)).size).toBe(rows.length);
  expect(rows.find(x=>x.source==="saved")?.key).toBe("saved-lecture");
  expect(rows.filter(x=>x.source==="preset").length).toBeGreaterThan(0);
 });
 it("finds localized templates and workspace outline terms",()=>{
   const items=galleryItems(false,[saved],[],[]);
   const match=(s:string)=>items.filter(i=>matchesGalleryItem(i,s)).map(i=>i.key);
   expect(match("课堂笔记")).toEqual(["lecture"]);
   expect(match("ExaMPLE lecture")).toEqual(["lecture"]);
   expect(match("dynamics course")).toEqual(["saved-lecture"]);
   expect(match("nonexistent")).toEqual([]);
 });
 for(const zh of [false,true])it("creates the exact preview, without repeating the page title "+zh,()=>{
   for(const n of notebooks){
     const blocks=notebookContent(n.id,zh);
     const preview=galleryItems(zh,[],[],[]).find(item=>item.key===n.id)!;
     expect(blocks.map(b=>b.content?.[0].text)).toEqual(preview.lines);
     expect(preview.lines).not.toContain(preview.title);
     expect(preview.icon).toBe(n.icon);
   }
 });
});
