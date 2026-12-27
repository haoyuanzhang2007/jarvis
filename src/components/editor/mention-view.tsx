"use client";

import { useContext } from "react";
import { InlineDate } from "./inline-date-panel";
import { validDay } from "@/lib/date-draft";
import { PageGlyph } from "@/components/page-glyph";

import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { useRouter } from "next/navigation";
import { Link2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { useRecentVisits, useWorkspacePages } from "@/components/workspace-pages";
import { buildBlockDeepLink } from "@/lib/deep-links";
import { useCustomAgents } from "../custom-agents-context";
import { AgentAvailable } from "../agent-available";
import { AgentAvatar } from "../agent-avatar";
import { useAgentIdentity } from "../agent-profile-context";
import { useSkills } from "../skill-context";
import { assistantDisplayName } from "@/lib/agent-profile";
import { discussMention, editorAgents } from "./agent-mention";
import { followBlock } from "./block-navigation";

function AgentChip({editor,node,getPos,extension}:NodeViewProps) {
  const {profile}=useAgentIdentity();
  const {agents}=useCustomAgents();
  const {skills,zh,available}=useSkills();
  const canAsk=useContext(AgentAvailable)&&available&&editor.isEditable;
  const {id,label}=node.attrs;
  const target=canAsk?editorAgents(profile.name,skills,zh,"",agents).find(item=>item.id===id):undefined;
  const caption=target?.label||(id==="agent" ? assistantDisplayName(label) : label)||(zh?"助手":"Agent");
  const title=zh?"和 "+caption+" 讨论此段":"Discuss this block with "+caption;
  return <NodeViewWrapper as="span" className="latent-mention" data-mention="agent" data-id={id} data-label={caption} contentEditable={false}>
    {target?<button type="button" className="focus-ring" title={title} aria-label={title}
      onMouseDown={event=>event.preventDefault()}
      onClick={event=>{
        event.preventDefault();event.stopPropagation();
        if(editor.isDestroyed)return;
        const pos=getPos();
        if(typeof pos!=="number"||!discussMention(editor,extension.options.pageId,pos,target)){
          toast.message(zh?"该段落已更改，请重新选择。":"The paragraph changed. Select it again.");
        }
      }}>
      {target.icon ? <span className="agent-avatar" aria-hidden>{target.icon}</span> : <AgentAvatar compact accessory={profile.accessory}/>}<span>{caption}</span>
    </button>:<span>@{caption}</span>}
  </NodeViewWrapper>;
}

export function MentionView(props: NodeViewProps) {
  const { node } = props;
  const pages = useWorkspacePages();
  const router = useRouter();
  const { openInTab } = useRecentVisits();
  const { workspaceSlug, pageId, inPeek } = props.extension.options;
  const { type, id, label } = node.attrs;
  const page = type === "page" ? pages.get(id) : null;
  if(type==="agent")return <AgentChip {...props}/>;
  if (type === "date" && typeof id === "string" && validDay(id)) {
    return (
      <NodeViewWrapper as="span" className="latent-mention" data-mention="date"
        data-id={id} data-label={label} contentEditable={false}>
        <InlineDate {...props} />
      </NodeViewWrapper>
    );
  }
  const isBlock = type === "block";
  const targetPage = isBlock ? node.attrs.pageId || pageId : id;
  const link = (type === "page" || isBlock) && typeof id === "string" && id
    ? buildBlockDeepLink(targetPage, isBlock ? id : undefined, { workspaceSlug })
    : undefined;
  return (
    <NodeViewWrapper
      as={link ? "a" : "span"}
      href={link}
      className={isBlock ? "latent-mention latent-mention--block focus-ring" : "latent-mention focus-ring"}
      data-mention={type}
      data-child-page={page?.parentId===pageId&&pageId?true:undefined}
      data-id={id}
      data-label={page?.title ?? label}
      contentEditable={false}
      onMouseDown={link ? (event: React.MouseEvent) => event.preventDefault() : undefined}
      onClick={link ? (event: React.MouseEvent) => {
        event.preventDefault();
        if (props.editor.isDestroyed) return;
        if (isBlock && targetPage === pageId) {
          if (!followBlock(props.editor.view, id, inPeek)) toast.error("This block is no longer available.");
        } else if (openInTab && (event.metaKey || event.ctrlKey) && pages.has(targetPage)) {
          openInTab(targetPage, isBlock ? id : undefined);
        }
        else router.push(link);
      } : undefined}
    >
      {type === "page" ? <PageGlyph icon={page?.icon} type={page?.type} />
        : isBlock ? <Link2 aria-hidden /> : <UserRound aria-hidden />}{" "}
      <span>{page?.title || label || "Untitled"}</span>
    </NodeViewWrapper>
  );
}
