import {describe,it,expect,vi} from "vitest";
import type {Prisma} from "@prisma/client";
import {normalizeSuggestionBase, validateSync, syncReviewSession, type ReviewSync} from "./review-session";
import {type ReviewSummary} from "@/lib/review-diff";

const edit:ReviewSummary={key:"replace:a",blockId:"a",kind:"text",added:"green",removed:"blue"};
const paragraph={type:"paragraph",attrs:{id:"a"},content:[{type:"text",text:"Blue 🔹",marks:[{type:"bold"}]}]};
const base=[{type:"paragraph",id:"a",text:"Blue 🔹",json:JSON.stringify(paragraph)}];
const revision="2026-12-24T10:01:11.001Z";
const next="2026-12-24T10:01:12.010Z";
const session:ReviewSync={paused:false,zh:false,changes:[edit],decisions:[],revision};
function client(){
  const db={
    $queryRaw:vi.fn().mockResolvedValue([{id:"p"}]),
    pageSuggestionSession:{
      findUnique:vi.fn().mockResolvedValue({updatedAt:new Date(revision)}),
      upsert:vi.fn().mockResolvedValue({updatedAt:new Date(next)}),
      deleteMany:vi.fn().mockResolvedValue({count:1}),
    },
    comment:{
      findMany:vi.fn().mockResolvedValue([{id:"thread",suggestion:edit}]),
      update:vi.fn(),
      createMany:vi.fn(),
    },
  };
  const run=(patch:Partial<ReviewSync>,end=false)=>syncReviewSession(db as unknown as Prisma.TransactionClient,"p","u",end?null:base,validateSync({...session,...patch})!);
  return {db,run};
}
describe("persistent review sessions",()=>{
  it("validates the complete rich snapshot before writing",()=>{
    expect(normalizeSuggestionBase(base)).toEqual(base);
    expect(normalizeSuggestionBase([{id:"legacy",text:"plain"}])).toEqual([{id:"legacy",text:"plain"}]);
    for(const bad of [null,[],[...base,...base],[{...base[0],json:"{"}],[{...base[0],id:"other"}],[{...base[0],type:"blockquote"}],[{id:"a",text:{}}]])
      expect(normalizeSuggestionBase(bad)).toBeNull();
    expect(validateSync({...session,changes:[edit,edit]})).toBeNull();
    expect(validateSync({...session,changes:[{...edit,decision:"accepted"}]})).toBeNull();
    expect(validateSync({...session,changes:[{...edit,removed:"a".repeat(762)}]})).toBeNull();
    expect(validateSync({...session,changes:[{...edit,blockId:"b"}]})).toBeNull();
  });
  it("rejects a stale window and a page locked since authorization before touching discussions",async()=>{
    const {db,run}=client();
    await expect(run({revision:null})).resolves.toHaveProperty("error");
    db.$queryRaw.mockResolvedValueOnce([]);
    await expect(run({})).resolves.toHaveProperty("error");
    expect(db.comment.findMany).not.toHaveBeenCalled();
    expect(db.pageSuggestionSession.upsert).not.toHaveBeenCalled();
  });
  it("pauses tracking without accepting a pending suggestion or duplicating roots",async()=>{
    const {db,run}=client();
    expect(await run({paused:true})).toEqual({ok:true,revision:next,changed:false});
    expect(db.pageSuggestionSession.upsert).toHaveBeenCalledWith(expect.objectContaining({update:{base,tracking:false}}));
    expect(db.comment.update).not.toHaveBeenCalled();
    expect(db.comment.createMany).not.toHaveBeenCalled();
  });
  it("keeps the conversation id when text changes and only allocates new threads for new edits",async()=>{
    const {db,run}=client();
    const extra:ReviewSummary={key:"insert:b",blockId:"b",kind:"insert",added:"New",removed:""};
    expect(await run({changes:[{...edit,added:"yellow"},extra]})).toMatchObject({ok:true,changed:true});
    expect(db.comment.update).toHaveBeenCalledWith({where:{id:"thread"},data:expect.objectContaining({suggestion:{...edit,added:"yellow"}})});
    expect(db.comment.createMany).toHaveBeenCalledWith({data:[expect.objectContaining({pageId:"p",authorId:"u",blockId:"b",suggestion:extra})]});
  });
  it.each(["accepted","rejected","withdrawn"] as const)("preserves the %s outcome and replies after the last decision",async outcome=>{
    const {db,run}=client();
    const decisions=outcome==="withdrawn"?[]:[{key:edit.key,outcome}];
    expect(await run({changes:[],decisions},true)).toEqual({ok:true,changed:true,revision:null});
    expect(db.comment.update).toHaveBeenCalledWith({where:{id:"thread"},data:{resolved:true,suggestion:{...edit,decision:outcome}}});
    expect(db.pageSuggestionSession.deleteMany).toHaveBeenCalledWith({where:{pageId:"p"}});
  });
});
