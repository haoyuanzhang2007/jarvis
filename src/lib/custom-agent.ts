import {decodeChoice} from "./codex-routing";

export const AGENT_ICONS=["✳️","🗂️","📚","🎓","📝","🔎","🧠","🌿","🎯","🎨","💡","📊","🧩","🔬","🪐","🗓️","🌲","📐","✏️","🪴","💬","🤖","☕️","🌊"] as const;
export const MAX_AGENT_PAGES=12;
export const MAX_AGENT_SKILLS=12;
export const MAX_AGENT_INSTRUCTIONS=12000;
export type AgentCard={
 id:string;
 name:string;
 description:string;
 icon:string;
 model:string|null;
 version:string;
 hasTriggers?:boolean;
};
export type AgentSettings=AgentCard&{
 useMemories?:boolean;
 instructions:string;
 pageIds:string[];
 skillIds:string[];
 triggers?:import("./agent-trigger").TriggerDraft[];
};
export type AgentEdit=Omit<AgentSettings,"id"|"version">&{id?:string;version?:string};
export function blankAgent():AgentEdit{
 return {name:"",description:"",useMemories:false,icon:AGENT_ICONS[0],model:null,pageIds:[],skillIds:[],triggers:[],instructions:""};
}
export function agentChoice(encoded?:string|null){
 return decodeChoice(encoded);
}
export const startupAgents=[
 {name:["Study partner","学习搭档"],description:["Explains course notes with worked examples and diagrams.","结合例题和交互图解，讲清课件的知识点。"],
  icon:"🎓",instructions:[
   "Use the linked course material first. Identify the relevant sections before answering. Teach the main idea with a small worked example, then illustrate how a parameter changes the outcome with an interactive diagram when helpful. Distinguish examples you created from the source. When asked to write notes, preserve useful content and put the interactive visual directly on the page.",
   "优先参考关联的课程资料，先定位原文。用具体例题解释核心概念，适合时提供可以调节参数的交互式图解。区分课件原例和补充示例。用户要求整理笔记时保留已有的有效内容，把交互图直接嵌进页面。"]},
 {name:["Report editor","报告编辑"],description:["Checks structure, consistency, sources and readability.","检查结构、前后一致性、引用和可读性。"],
  icon:"📝",instructions:[
   "Read the whole document, including headings, figures and conclusions. Follow the requested scope. Check that statements agree across sections and flag unsupported claims. Keep the writer’s tone. When editing, preserve references, equations and interactive blocks. Finish with a brief account of important changes.",
   "阅读整篇报告，包括标题、图表和结论。遵循本次要求的范围，检查跨章节表述的一致性，指出缺乏证据的论断。保留作者语气、引用、公式与交互区块。修改后简要列出关键改动。"]},
 {name:["Meeting organizer","会议整理"],description:["Finds decisions and action items in saved meeting notes.","从会议记录提取决议、任务和未决问题。"],
  icon:"🗓️",instructions:[
   "Read the saved meeting notes and transcripts that relate to this task. Extract decisions, open questions and next steps. State owners and deadlines only when mentioned. Cite the original meeting pages and preserve the transcript when organizing notes.",
   "阅读与当前任务相关的会议笔记和转写，提取决议、未决问题与下一步行动。只记录原文明确提及的负责人和期限。标出来源页面，整理时保留完整转写。"]},
] as const;
