import type { Editor } from "@tiptap/react";

export const CODE_CAPTION_EVENT="latent:code-caption";

export function editCodeCaption(editor:Editor,pos:number) {
  if(editor.isDestroyed||!editor.isEditable||editor.state.doc.nodeAt(pos)?.type.name!=="codeBlock")return false;
  const dom=editor.view.nodeDOM(pos);
  if(!(dom instanceof HTMLElement))return false;
  const block=dom.matches("[data-code-block]")?dom:dom.querySelector<HTMLElement>("[data-code-block]");
  if(!block)return false;
  block.dispatchEvent(new CustomEvent(CODE_CAPTION_EVENT));
  return true;
}
