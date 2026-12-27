"use client";
import {createContext,useContext} from "react";
import type { JarvisMotion } from "./brand/jarvis-mark";
import { AgentAvatar } from "./agent-avatar";
import { useAgentIdentity } from "./agent-profile-context";
import type {AgentCard} from "@/lib/custom-agent";

type AgentContext={
 agents:AgentCard[];
 schedule?:(agentId?:string,rule?:string)=>void;
 preset?:(index:number)=>void;
 edit?:(id?:string,duplicate?:boolean)=>void;
};
export const CustomAgents=createContext<AgentContext>({agents:[]});
export function useCustomAgents(){return useContext(CustomAgents)}

export function DiscussionAgentAvatar({ id, motion }: { id?: string; motion?: JarvisMotion }) {
 const {profile}=useAgentIdentity();
 const {agents}=useCustomAgents();
 const agent=id && agents.find(a=>a.id===id);
 if(agent)return <span className="agent-avatar" aria-hidden>{agent.icon}</span>;
 return <AgentAvatar compact accessory={profile.accessory} motion={motion} />;
}
