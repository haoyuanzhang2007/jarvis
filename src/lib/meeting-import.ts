import { z } from "zod";
import { SEGMENT_LIMIT, TRANSCRIPT_LIMIT } from "./meeting-notes";
import { meetingFilingSchema } from "./meeting-filing";
import { SPEECH_LANGUAGES, SUMMARY_STYLES } from "./meeting-options";

const time=z.number().finite().min(0).max(359999);
const clean=z.string().trim().refine(s=>!s.includes("\0"));
const segment=z.object({
  at:time,
  speaker:clean.pipe(z.string().max(60)).transform(s=>s.replace(/\s+/g," ")),
  text:clean.pipe(z.string().min(1).max(TRANSCRIPT_LIMIT)),
}).strict();

// Import only visible text and timestamps. Audio, prompts, arbitrary editor
// attributes and client-supplied block identifiers are never part of this API.
export const meetingImportSchema=z.object({
  workspaceId:z.string().trim().min(1).max(120),
  title:clean.pipe(z.string().min(1).max(200)),
  transcript:z.array(segment).min(1).max(SEGMENT_LIMIT)
    .refine(lines=>lines.reduce((n,l)=>n+l.text.length,0)<=TRANSCRIPT_LIMIT),
  duration:time,
  options:z.object({
    language:z.enum(SPEECH_LANGUAGES),style:z.enum(SUMMARY_STYLES),filing:meetingFilingSchema.optional(),
  }).strict()
}).strict();

export const isCaptionFile=(name:string)=>/\.(md|txt|srt|vtt)$/i.test(name);
