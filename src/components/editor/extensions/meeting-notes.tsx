"use client";

import { getMeetingDefaults } from "@/components/meeting-preferences";
import {Node} from "@tiptap/core";
import {NodeViewWrapper,ReactNodeViewRenderer} from "@tiptap/react";
import dynamic from "next/dynamic";
import {meetingText} from "@/lib/meeting-notes";
const Note=dynamic(()=>import("../meeting-card").then(m=>m.MeetingCard),{ssr:false});

type Options={workspaceId:string;pageId:string;locale:string};
declare module "@tiptap/core"{
  interface Commands<ReturnType>{
    meetingNotes:{insertMeetingNotes:()=>ReturnType};
  }
}

export const MeetingNotes=Node.create<Options>({
  name:"meetingNotes",
  group:"block",
  atom:true,
  draggable:false,
  isolating:true,
  addOptions(){return {workspaceId:"",pageId:"",locale:"en"}},
  addAttributes(){
    // Do not spread raw transcript arrays or arbitrary block data into HTML.
    return {
      id:{default:null,rendered:false}, notes:{default:"",rendered:false},
      summaryDecision:{default:null,rendered:false},transcript:{default:[],rendered:false},summary:{default:"",rendered:false},
      language:{default:"auto",rendered:false},style:{default:"standard",rendered:false},
      duration:{default:0,rendered:false},
    };
  },
  parseHTML(){return [{tag:"section[data-meeting-notes]",getAttrs:el=>({notes:el.textContent?.slice(0,32000)??""})}]},
  renderHTML({node}){return ["section",{"data-meeting-notes":""},meetingText(node.attrs)]},
  renderText({node}){return meetingText(node.attrs)},
  addCommands(){return {
    insertMeetingNotes:()=>({commands})=>commands.insertContent({type:"meetingNotes",attrs:getMeetingDefaults(this.options.workspaceId)}),
  }},
  addKeyboardShortcuts(){return {
    "Mod-Shift-y":()=>this.editor.isEditable&&this.editor.commands.insertMeetingNotes()
  }},
  addNodeView(){
    const options=this.options;
    return ReactNodeViewRenderer(props=><NodeViewWrapper contentEditable={false} className="meeting-wrapper">
      <Note {...props} {...options}/>
    </NodeViewWrapper>,{
      stopEvent:({event})=>{
        if(event.type==="dragstart"){event.preventDefault();return true}
        return !event.type.startsWith("drag")&&event.type!=="drop";
      },
    });
  },
});
