import { describe,expect,it } from "vitest";
import { meetingFilingSchema,readMeetingFiling,resolveMeetingDatabase,type FilingRule } from "./meeting-filing";
import { meetingImportSchema } from "./meeting-import";
import { SEGMENT_LIMIT,TRANSCRIPT_LIMIT } from "./meeting-notes";
import { takeImportedSummary,requestImportedSummary } from "@/components/imported-meeting";

const rule:FilingRule={id:"first",enabled:true,source:"event",contains:"ＡＩ Review ",databaseId:"lectures"};
const fallback:FilingRule={id:"second",enabled:true,source:"any",contains:"",databaseId:"all"};
const config={workspace:"root",personal:"personal",rules:[rule,fallback]};
describe("local meeting destinations",()=>{
  it("uses first enabled matching rule across case, width and whitespace",()=>{
    expect(resolveMeetingDatabase(config,"event","weekly ai review")).toBe("lectures");
    expect(resolveMeetingDatabase(config,"import","AI Review")).toBe("all");
    expect(resolveMeetingDatabase({...config,rules:[fallback,rule]},"event","AI Review")).toBe("all");
    expect(resolveMeetingDatabase({...config,rules:[{...rule,enabled:false}]},"event","AI Review")).toBe("personal");
  });
  it("falls back to personal, workspace and root for nonmatches",()=>{
    const rules=[rule];
    expect(resolveMeetingDatabase({...config,rules},"new","other")).toBe("personal");
    expect(resolveMeetingDatabase({...config,personal:null,rules},"new","other")).toBe("root");
    expect(resolveMeetingDatabase(readMeetingFiling("bad"),"new","other")).toBeNull();
  });
  it("rejects duplicate IDs, unknown sources and blank destinations",()=>{
    for(const rules of [[rule,rule],[{...rule,source:"unknown"}],[{...rule,databaseId:" "}]])
      expect(meetingFilingSchema.safeParse({...config,rules}).success).toBe(false);
    expect(readMeetingFiling(JSON.stringify(config)).rules[0].contains).toBe("ＡＩ Review");
  });
});
const line={text:" Discuss collections  ",at:6,speaker:"Lin  Wang"};
const input={workspaceId:"paper",title:"Course",transcript:[line],duration:30,options:{style:"project",language:"zh-CN",filing:config}};
describe("meeting imports",()=>{
  it("accepts bounded text and known filing choices",()=>{
    expect(meetingImportSchema.parse(input).transcript[0]).toEqual({at:6,text:"Discuss collections",speaker:"Lin Wang"});
  });
  it("rejects unknown block attributes, excessive data and malformed times",()=>{
    for(const change of [
      {audio:"data:audio/mp3"},{options:{...input.options,auto:true}},{transcript:[]},
      {transcript:[{...line,at:-3}]},{title:"bad\0title"},{transcript:[{...line,at:Infinity}]},
      {transcript:[{...line,text:"x".repeat(TRANSCRIPT_LIMIT)},line]},
      {transcript:Array.from({length:SEGMENT_LIMIT+1},()=>line)},
    ])expect(meetingImportSchema.safeParse({...input,...change}).success).toBe(false);
  });
  it("only consumes summary intent in the matching page and block once",()=>{
    requestImportedSummary("page","block");
    expect(takeImportedSummary("other","block")).toBe(false);
    expect(takeImportedSummary("page","wrong")).toBe(false);
    expect(takeImportedSummary("page","block")).toBe(true);
    expect(takeImportedSummary("page","block")).toBe(false);
  });
});
