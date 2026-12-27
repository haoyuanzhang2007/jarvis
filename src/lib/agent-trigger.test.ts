import {describe,expect,it} from "vitest";
import {copyTriggers,newTrigger,nextAgentTime,validTrigger,validZone,type AgentSchedule} from "./agent-trigger";
const schedule:AgentSchedule={frequency:"daily",time:"09:00",zone:"Asia/Shanghai",weekday:1,month:2,day:31};
const next=(from:string,extra:Partial<AgentSchedule>={})=>nextAgentTime({...schedule,...extra},Date.parse(from))?.toISOString();
describe("agent trigger calendar",()=>{
 it("uses the selected local time, never the host zone or the current instant",()=>{
   expect(next("2026-12-25T00:59:59.999Z")).toBe("2026-12-25T01:00:00.000Z");
   expect(next("2026-12-25T01:00:00Z")).toBe("2026-12-26T01:00:00.000Z");
   expect(next("2026-12-25T01:00:00Z",{zone:"Asia/Kathmandu"})).toBe("2026-12-25T03:15:00.000Z");
 });
 it("skips a nonexistent clock time and never repeats a fall-back hour",()=>{
   const zone="America/New_York";
   expect(next("2026-03-08T06:12Z",{zone,time:"02:30"})).toBe("2026-03-09T06:30:00.000Z");
   expect(next("2026-11-01T04:30Z",{zone,time:"01:30"})).toBe("2026-11-01T05:30:00.000Z");
   expect(next("2026-11-01T05:30Z",{zone,time:"01:30"})).toBe("2026-11-02T06:30:00.000Z");
 });
 it("keeps the weekday and the intended end-of-month day",()=>{
   expect(next("2026-12-25T01:00Z",{frequency:"weekdays"})).toBe("2026-12-28T01:00:00.000Z");
   expect(next("2026-12-25T01:00Z",{frequency:"weekends"})).toBe("2026-12-26T01:00:00.000Z");
   expect(next("2026-12-25T01:00Z",{frequency:"weekly",weekday:5})).toBe("2027-01-01T01:00:00.000Z");
   expect(next("2026-01-31T01:00Z",{frequency:"monthly"})).toBe("2026-02-28T01:00:00.000Z");
   expect(next("2026-02-28T01:00Z",{frequency:"monthly"})).toBe("2026-03-31T01:00:00.000Z");
   expect(next("2027-02-28T01:00Z",{frequency:"yearly"})).toBe("2028-02-29T01:00:00.000Z");
 });
 it("rejects invalid time zones, clocks, empty jobs and missing event sources",()=>{
  expect(validZone("Fake/Place")).toBe(false);
  expect(next("2026-01-01T12:00Z",{time:"24:01"})).toBeUndefined();
  const draft=newTrigger("schedule");
  expect(draft.enabled).toBe(false);
  expect(validTrigger(draft)).toBe(false);
  expect(validTrigger({...draft,instruction:"Summarize"})).toBe(true);
  const property={...newTrigger("property"),id:"old",enabled:true,instruction:"Write a brief"};
  expect(validTrigger(property)).toBe(false);
  expect(validTrigger({...property,pageId:"table"})).toBe(true);
  expect(copyTriggers([property])[0]).toMatchObject({id:undefined,enabled:false,instruction:"Write a brief"});
 });
});
