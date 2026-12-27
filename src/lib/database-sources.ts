import type { DesktopViewType } from "./dashboard";
import type { PropertyType } from "@prisma/client";

export const sourceNames={
  empty:["New database","新建数据库"],
  tasks:["Tasks Tracker","任务跟踪"],
  projects:["Projects","项目"],
  documents:["Document Hub","文档中心"],
  meetings:["Meeting Notes","会议记录"],
  courses:["Course notes","课程笔记"],
  reading:["Reading list","阅读清单"],
} as const;
export type SourcePreset=keyof typeof sourceNames;
export function databasePreset(input:unknown):input is SourcePreset {
  return typeof input==="string" && Object.hasOwn(sourceNames,input);
}
type Seed={name:string;type:PropertyType};

export function sourceColumns(kind:SourcePreset,type:DesktopViewType,zh:boolean):Seed[]{
  const name:Seed={name:zh?"名称":"Name",type:"TEXT"};
  const status:Seed={name:zh?"状态":"Status",type:"STATUS"};
  const date:Seed={name:zh?"日期":"Date",type:"DATE"};
  const due:Seed={name:zh?"截止日期":"Due",type:"DATE"};
  const fields:Record<SourcePreset,Seed[]>={
    empty:[],
    tasks:[status,due,{name:zh?"完成":"Done",type:"CHECKBOX"}],
    projects:[status,due,{name:zh?"进度":"Progress",type:"NUMBER"}],
    documents:[{name:zh?"标签":"Tags",type:"MULTI_SELECT"},{name:zh?"网址":"URL",type:"URL"},date],
    meetings:[date,{name:zh?"议程":"Agenda",type:"TEXT"},{name:zh?"后续事项":"Follow-up",type:"TEXT"}],
    courses:[{name:zh?"课程":"Course",type:"TEXT"},{name:zh?"讲次":"Lecture",type:"NUMBER"},date,{name:zh?"已复习":"Reviewed",type:"CHECKBOX"}],
    reading:[{name:zh?"作者":"Author",type:"TEXT"},status,{name:zh?"链接":"Link",type:"URL"}],
  };
  const columns=[name,...fields[kind]];
  if(type==="BOARD" && !columns.some(c=>c.type==="STATUS"))columns.push(status);
  if((type==="TIMELINE"||type==="CALENDAR") && !columns.some(c=>c.type==="DATE"))columns.push(date);
  if(type==="MAP")columns.push({name:zh?"地点":"Place",type:"PLACE"});
  return columns;
}
