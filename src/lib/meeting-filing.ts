import { z } from "zod";
import type { MeetingDefaults } from "./meeting-options";

export const filingSources=["any","new","event","import"] as const;
export type MeetingSource=Exclude<(typeof filingSources)[number],"any">;
export const RULE_LIMIT=32;
const identifier=z.string().trim().min(1).max(120);
const rule=z.object({
  id:identifier,source:z.enum(filingSources),contains:z.string().trim().max(96),
  databaseId:identifier,enabled:z.boolean()
});
export const meetingFilingSchema=z.object({
  workspace:identifier.nullable(),
  personal:identifier.nullable(),
  rules:z.array(rule).max(RULE_LIMIT),
}).refine(({rules})=>new Set(rules.map(item=>item.id)).size===rules.length);
export type MeetingFiling=z.infer<typeof meetingFilingSchema>;
export type FilingRule=z.infer<typeof rule>;
export type MeetingCreation=MeetingDefaults & {filing?:MeetingFiling};

export function readMeetingFiling(raw:string|null):MeetingFiling {
  if(raw)try{
    const parsed=meetingFilingSchema.safeParse(JSON.parse(raw));
    if(parsed.success)return parsed.data;
  }catch{/* A damaged device preference cannot grant access to a destination. */}
  return {workspace:null,personal:null,rules:[]};
}
const normal=(s:string)=>s.normalize("NFKC").toLowerCase().trim();
export function resolveMeetingDatabase(filing:MeetingFiling,source:MeetingSource,title:string){
  const subject=normal(title);
  const first=filing.rules.find(item=>item.enabled &&
    (item.source==="any"||item.source===source) &&
    subject.includes(normal(item.contains)));
  return first?.databaseId??filing.personal??filing.workspace;
}
