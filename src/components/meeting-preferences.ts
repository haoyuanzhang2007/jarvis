"use client";
import { meetingFilingSchema, readMeetingFiling, type MeetingFiling, type MeetingCreation } from "@/lib/meeting-filing";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { meetingDefaults, type MeetingDefaults } from "@/lib/meeting-options";
import {
  readPreference,
  useDevicePreference,
  writePreference,
} from "./device-preferences";

function defaultsKey(workspaceId: string) {
  return "latent.meeting.defaults." + workspaceId;
}
function parse(raw: string | null) {
  try {
    return meetingDefaults(raw && JSON.parse(raw));
  } catch {
    return meetingDefaults(null);
  }
}
export function getMeetingDefaults(workspaceId: string) {
  return parse(readPreference(defaultsKey(workspaceId)));
}
export function useMeetingDefaults(workspaceId: string, locale: string) {
  const key = defaultsKey(workspaceId);
  const defaults = parse(useDevicePreference(key));
  const update = (change: Partial<MeetingDefaults>) => {
    const value = meetingDefaults({
      ...getMeetingDefaults(workspaceId),
      ...change,
    });
    if (!writePreference(key, JSON.stringify(value)))
      toast.error(t(locale, "saveFailed"));
  };
  return [defaults, update] as const;
}
export function useAutoSummary(workspaceId: string, locale: string) {
  const key = "latent.meeting.auto." + workspaceId;
  const auto = useDevicePreference(key) !== "off";
  const save = (enabled: boolean) => {
    if (!writePreference(key, enabled ? "on" : "off"))
      toast.error(t(locale, "saveFailed"));
  };
  return [auto, save] as const;
}


const filingKey=(id:string)=>"latent.meeting.filing."+id;
export function getMeetingCreationOptions(workspaceId:string):MeetingCreation {
  const settings=readMeetingFiling(readPreference(filingKey(workspaceId)));
  return {...getMeetingDefaults(workspaceId),filing:settings};
}
export function useMeetingFiling(workspaceId:string,locale:string) {
  const key=filingKey(workspaceId);
  const current=readMeetingFiling(useDevicePreference(key));
  const save=(patch:Partial<MeetingFiling>)=>{
    const next=meetingFilingSchema.safeParse({...readMeetingFiling(readPreference(key)),...patch});
    const ok=next.success && writePreference(key,JSON.stringify(next.data));
    if(!ok)toast.error(t(locale,"saveFailed"));
    return ok;
  };
  return [current,save] as const;
}
export function useTranscriptionEnabled(workspaceId:string,locale:string){
  const key="latent.meeting.enabled."+workspaceId;
  const current=useDevicePreference(key)!=="off";
  const save=(enabled:boolean)=>{
    if(!writePreference(key,enabled?"on":"off"))toast.error(t(locale,"saveFailed"));
  };
  return [current,save] as const;
}
