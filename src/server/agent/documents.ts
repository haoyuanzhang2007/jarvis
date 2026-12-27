import { blockKeys, bodyFrom, checkSlot, childCount, childScope, locate, moveWithin, normalizeScope, sameLevel } from "./child-blocks";
import { randomUUID } from "node:crypto";
import type { BlockDoc, RichNode } from "@/lib/blocks";
import { arrange, blockFormat, calloutIcon, columnWidths, tones } from "./layout";
import { docToMarkdownFidelity } from "@/lib/markdown-fidelity";
import { docToMarkdown } from "@/lib/blocks";
import { isEmptyPageDocument } from "@/lib/empty-page";
import {checkOpenUI} from "@/lib/visuals/validate";
import { checkTexSource, fullDocument } from "@/lib/full-latex";
import {revisePassages, type OnMatch} from "./revise-passages";
import {readLiveChart} from "@/lib/visuals/live-chart";
import {parseVisual} from "@/lib/visuals/spec";
import { markdownToTipTap } from "@/lib/markdown";
import { MAX_PAGE_CONTENT_BYTES, parsePageContent, sanitizeHref } from "@/lib/validation";
import { asObject, check, type Args, str } from "./common";

const newId = () => "blk_" + randomUUID();
const allowed = new Set([
  "indentGroup", "callout", "columns", "column", "toggle", "tabSet", "tabPanel",
  "paragraph", "heading", "bulletList", "orderedList", "taskList", "listItem", "taskItem","interactiveVisual",
  "codeBlock", "blockquote", "horizontalRule", "table", "tableRow", "tableCell", "tableHeader", "hardBreak", "text", "inlineMath", "blockMath",
]);
const marks = new Set(["bold", "italic", "code", "link", "strike", "underline", "highlight", "subscript", "superscript"]);
const top = new Set(["tabSet","blockMath","indentGroup","columns","callout","toggle","paragraph", "heading", "bulletList", "orderedList", "taskList", "interactiveVisual", "codeBlock", "blockquote", "horizontalRule", "table"]);

/** New content uses the approved document nodes and isolated visuals. Existing embeds, mentions, synced
 * blocks and media survive edits to their neighbours byte for byte. */
function safeNode(value: unknown, depth = 0): RichNode {
  const node = asObject(value);
  const type = str(node.type);
  check(depth < 32 && allowed.has(type) && (depth > 0 || top.has(type)),
    "Unsupported block. Use Markdown, columns, callouts, toggle lists or tables.");
  const attrs = asObject(node.attrs);
  const result: RichNode = { type };
  if (type === "text") {
    check(typeof node.text === "string" && node.text, "Text cannot be empty.");
    result.text = node.text;
    if (Array.isArray(node.marks)) {
      result.marks = node.marks.map(value => {
        const mark = asObject(value);
        const type = str(mark.type);
        check(marks.has(type), "Unsupported text format.");
        if (type !== "link") return { type };
        const href = sanitizeHref(asObject(mark.attrs).href);
        check(href, "Invalid link.");
        return { type, attrs: { href } };
      });
    }
    return result;
  }
  if(type==="inlineMath"||type==="blockMath"){
    const latex=str(attrs.latex);
    check(!checkTexSource(latex)&&(type==="blockMath"||(latex.length<=10000&&!fullDocument(latex))),
      "Use a self-contained equation. Put LaTeX documents in a block, up to 131,072 characters.");
    check(!node.content||Array.isArray(node.content)&&node.content.length===0,"An equation cannot contain nested blocks.");
    result.attrs={latex};
  }
  if(type==="interactiveVisual"){
    const spec=parseVisual(attrs);
    check(spec&&spec.source.trim()&&(!node.content||Array.isArray(node.content)&&node.content.length===0),"Invalid interactive visual. Use a non-empty openui or html-live fence.");
    if(spec.kind==="database")check(readLiveChart(spec.source,spec.state),"Use visual_guide with kind database and a valid database-live JSON fence.");
    if(spec.kind==="openui"){
      const validation=checkOpenUI(spec.source);
      check(validation.ok,"Correct the OpenUI fence, then retry. "+validation.issues.join(" "));
    }
    result.attrs={...spec};
  }
  if (type === "heading") result.attrs = { level: [1, 2, 3, 4, 5, 6].includes(Number(attrs.level)) ? Number(attrs.level) : 1 };
  if (type === "toggle") result.attrs = { titleFirst:true,open:attrs.open!==false };
  if (type === "heading" && attrs.toggleHeading===true) result.attrs = {...result.attrs,toggleHeading:true};
  if (type === "callout") result.attrs={emoji:calloutIcon(attrs.emoji)};
  if (type === "column" && attrs.width!=null) {
    check(typeof attrs.width==="number" && Number.isFinite(attrs.width) && attrs.width>0 && attrs.width<=10000);
    result.attrs={width:attrs.width};
  }
  if(attrs.blockColor!=null){
    check(tones.includes(str(attrs.blockColor)));
    if(attrs.blockColor!=="default")result.attrs={...result.attrs,blockColor:attrs.blockColor};
  }
  if (type === "taskItem") result.attrs = { checked: attrs.checked === true };
  if (type === "orderedList" && Number.isInteger(attrs.start)) result.attrs = { start: attrs.start };
  if (type === "codeBlock") result.attrs = { language: str(attrs.language, "plaintext").slice(0, 50) };
  if (!depth) result.attrs = { ...result.attrs, id: newId() };
  const nodes = node.content ?? [];
  check(Array.isArray(nodes));
  const kids = nodes.map(child => safeNode(child, depth + 1));
  if (type === "paragraph" || type === "heading") check(kids.every(v => v.type === "text" || v.type === "hardBreak" || v.type === "inlineMath"));
  if (type === "codeBlock") check(kids.every(v => v.type === "text"));
  if (type === "horizontalRule" || type === "hardBreak") check(!kids.length);
  if (["taskItem", "listItem"].includes(type)) {
    check(kids[0]?.type === "paragraph" && kids.slice(1).every(k => top.has(k.type ?? "")));
  }
  if (type === "toggle") {
    if(attrs.summary){
      const summary=str(attrs.summary);
      check(summary.length<=500 && summary.trim() && !/[\r\n]/.test(summary));
      kids.unshift({type:"paragraph",content:[{type:"text",text:summary}]});
    }
    check(kids[0]?.type==="paragraph" && kids.slice(1).every(k=>top.has(k.type??"")),"Start a toggle with a paragraph for the title.");
  }
  if(type==="tabSet"){
    check(kids.length>0 && kids.every(panel=>panel.type==="tabPanel"),"Each tab set requires tab panels.");
    kids.forEach((panel,index)=>{
      if(!panel.attrs?.label)panel.attrs={...panel.attrs,label:"Tab "+(index+1)};
    });
  }
  if(type==="tabPanel"){
    check(kids.length && kids.every(child=>top.has(child.type??"")),"Each tab requires a block.");
    result.attrs={tabId:newId(),label:str(attrs.label).trim().slice(0,160)};
  }
  if(type==="columns"){
    check(kids.length>=2 && kids.length<=5 && kids.every(c=>c.type==="column"),"Use two to five column nodes.");
    const widths=columnWidths(kids.map(c=>c.attrs?.width??1),kids.length);
    kids.forEach((c,i)=>{c.attrs={...c.attrs,width:widths[i]};});
  }
  if (type==="indentGroup")check(kids.length>=2 && kids.every(k=>top.has(k.type??""))&&["paragraph","heading"].includes(kids[0].type??""),
    "A nested group needs a paragraph or heading followed by its children.");
  if (type==="column" || type==="callout" || type === "blockquote" || type === "tableCell" || type === "tableHeader") check(kids.length && kids.every(k => top.has(k.type ?? "")));
  if (type === "bulletList" || type === "orderedList") check(kids.length && kids.every(v => v.type === "listItem"));
  if (type === "taskList") check(kids.length && kids.every(v => v.type === "taskItem"));
  if (type === "tableRow") check(kids.length && kids.every(v => v.type === "tableHeader" || v.type === "tableCell"));
  if (type === "table") check(kids.length && kids.every(v => v.type === "tableRow" && v.content?.length === kids[0].content?.length));
  if (kids.length) result.content = kids;
  return result;
}

export function original(content: unknown) {
  if (content == null) return [];
  const body = asObject(content);
  check(body.type === "doc" && Array.isArray(body.content), "This page cannot be read as blocks.");
  return structuredClone(body.content) as RichNode[];
}

export function documentOf(nodes: RichNode[]): BlockDoc {
  const ids = new Set<string>();
  if (!nodes.length) nodes.push(safeNode({ type: "paragraph" }));
  for (const node of nodes) {
    let id = str(node.attrs?.id);
    if (!id || ids.has(id)) {
      id = newId();
      node.attrs = { ...node.attrs, id };
    }
    ids.add(id);
  }
  const wire = JSON.stringify({ type: "doc", content: nodes });
  check(Buffer.byteLength(wire) <= MAX_PAGE_CONTENT_BYTES, "The resulting page is too large.");
  const result = parsePageContent(wire);
  check(result.ok, "Invalid page content.");
  return result.doc as BlockDoc;
}

export function fromMarkdown(markdown: string): BlockDoc {
  return documentOf(markdownToTipTap(markdown).map(node => safeNode(node)));
}

function markdownBlocks(markdown: unknown) {
  check(typeof markdown === "string" && markdown.trim(), "Supply non-empty Markdown.");
  return fromMarkdown(markdown).content;
}
/** Exact replacement can span inline marks, but not a mention or a paragraph.
 * Only matched leaves change. The inserted text takes the first leaf's marks. */
export function replaceText(nodes: RichNode[], find: string, value: string, all = false) {
  return revisePassages(nodes,[{find,text:value,all}]);
}

function taskItems(node: RichNode, result: RichNode[] = []) {
  if (node.type === "taskItem") result.push(node);
  for (const child of node.content ?? []) taskItems(child, result);
  return result;
}

function setChecked(node: RichNode, args: Args) {
  const all = taskItems(node);
  const index = args.taskIndex === undefined && all.length === 1 ? 0 : args.taskIndex;
  check(Number.isSafeInteger(index) && typeof index === "number" && all[index],
    "Select the zero-based taskIndex for this block using read_page.");
  check(typeof args.checked === "boolean", "Provide checked=true or checked=false.");
  all[index].attrs = { ...asObject(all[index].attrs), checked: args.checked };
}

export function editDocument(content: unknown, args: Args, onMatch?: OnMatch): BlockDoc {
  const nodes = original(content);
  const blockId = str(args.blockId);
  const op = str(args.action);
  const parentId=str(args.parentBlockId);
  check(!("parentBlockId" in args)||parentId && (op==="append"||op==="prepend") && !blockId,
    "Use parentBlockId with append or prepend only.");
  if(op==="revise_passages"){
    check(!blockId && !("all" in args) && !("find" in args) && !("text" in args),
      "Supply blockId, find, text and all inside each passage.");
    return documentOf(revisePassages(nodes,args.passages, {onMatch}));
  }
  check(!("passages" in args),"Use action=revise_passages with passages.");
  if (op === "replace_text") {
    check(typeof args.text === "string", "Supply replacement text.");
    const match = str(args.find);
    return documentOf(revisePassages(nodes, [{
      find:match, text:args.text, all:args.all === true, ...(blockId ? {blockId} : {}),
    }], {onMatch}));
  }
  if (op === "replace_all") return documentOf(markdownBlocks(args.markdown));
  if (op === "append" || op === "prepend") {
    check(!blockId,"To add inside a group, use parentBlockId instead of blockId.");
    const added = markdownBlocks(args.markdown);
    if(parentId){
      const scope=childScope(locate(nodes,parentId));
      const at=op==="append"?scope.nodes.length:bodyFrom(scope.parent);
      checkSlot(scope,at);
      scope.nodes.splice(at,0,...added);
      return documentOf(nodes);
    }
    if (isEmptyPageDocument(content)) return documentOf(added);
    return documentOf(op === "append" ? [...nodes, ...added] : [...added, ...nodes]);
  }
  const target=locate(nodes,blockId);
  const {nodes:siblings,at,node}=target;
  if (op === "remove_block") {
    checkSlot(target,at);
    siblings.splice(at,1);
    normalizeScope(target);
  } else if (op === "set_checked") setChecked(node, args);
  else if (op === "duplicate_block") {
    checkSlot(target,at+1);
    const copy = structuredClone(node);
    copy.attrs = { ...copy.attrs, id: newId() };
    siblings.splice(at + 1, 0, copy);
  } else if (op === "move_block") {
    moveWithin(nodes,target,str(args.beforeBlockId),str(args.afterBlockId));
  } else {
    check(["insert_before", "insert_after", "replace_block"].includes(op));
    const index=at+Number(op==="insert_after");
    checkSlot(target,index);
    const added = markdownBlocks(args.markdown);
    if (op === "replace_block") added[0].attrs = { ...added[0].attrs, id: node.attrs?.id || newId() };
    siblings.splice(index, Number(op==="replace_block"), ...added);
  }
  return documentOf(nodes);
}

/** Adapter for the existing MCP update_page, append_blocks and block_manage schemas. */
export function editBlocks(content: unknown, args: Args, tool: string) {
  const nodes = original(content);
  const op = str(args.action);
  if (tool === "format_blocks") {
    const where=locate(nodes,str(args.blockId));
    const last=sameLevel(nodes,where,args.lastBlockId);
    if(op!=="style"&&!(where.parent?.type==="indentGroup"&&where.at===0&&last===0&&
      ["heading","toggle_heading","paragraph"].includes(op))){
      checkSlot(where,where.at-Number(op==="indent"&&where.at>0));
    }
    arrange(where.nodes,where.at,last,args);
    return documentOf(nodes);
  }
  if (tool === "append_blocks") {
    check(Array.isArray(args.blocks) && args.blocks.length);
    const add = args.blocks.map(v => safeNode(v));
    return documentOf(isEmptyPageDocument(content) ? add : [...nodes, ...add]);
  }
  if (op === "replace" || tool === "update_page") {
    const doc = asObject(args.content);
    check(doc.type === "doc" && Array.isArray(doc.content) && doc.content.length);
    return documentOf(doc.content.map(v => safeNode(v)));
  }
  if (op === "insert") {
    const at = args.index ?? nodes.length;
    check(typeof at === "number" && Number.isInteger(at) && at >= 0 && at <= nodes.length);
    nodes.splice(at, 0, safeNode(args.block));
  } else {
    const target=locate(nodes,str(args.blockId));
    checkSlot(target,target.at);
    if (op === "delete"){
      target.nodes.splice(target.at,1);
      normalizeScope(target);
    } else {
      check(op === "update");
      const next = safeNode(args.block);
      next.attrs = { ...next.attrs, id: target.node.attrs?.id || newId() };
      target.nodes[target.at] = next;
    }
  }
  return documentOf(nodes);
}

/** Pagination handles a single long code block as well as many short
 * paragraphs. UTF-16 cursors are explicit and never split a surrogate pair. */
export function readBlocks(content: unknown, offset: number, charOffset = 0, parentBlockId?: string) {
  const roots = original(content);
  const {nodes,path} = parentBlockId===undefined ? {nodes:roots,path:[]} : childScope(locate(roots,parentBlockId));
  const keyAt=blockKeys(roots,path);
  check(Number.isSafeInteger(offset) && offset >= 0 && offset <= nodes.length, "Invalid block offset.");
  check(Number.isSafeInteger(charOffset) && charOffset >= 0 && (charOffset === 0 || offset < nodes.length),
    "Invalid character offset.");
  const blocks = [];
  let length = 0;
  let encoded = 0;
  for (let i = offset; i < nodes.length && blocks.length < 80 && length < 12_000; i++) {
    const node = nodes[i];
    const format=blockFormat(node);
    const render=["columns","toggle","callout","blockquote","bulletList","orderedList","taskList"].includes(str(node.type))
      ? docToMarkdownFidelity : docToMarkdown;
    // A meeting can hold 160k characters and a page can contain several.
    // Keep the neighboring blocks visible for checking existing follow-ups.
    const text = node.type==="meetingNotes"
      ? "[Meeting notes. Use read_meeting with this blockId to read notes, transcript or summary.]"
      : render({ type: "doc", content: [node] });
    const start = i === offset ? charOffset : 0;
    check(start <= text.length && !/[\uDC00-\uDFFF]/.test(text.charAt(start)), "Use the returned nextCharOffset.");
    if (length && text.length > 12_000 - length) break;
    let end = Math.min(start + 12_000, text.length);
    while (end < text.length && /[\uDC00-\uDFFF]/.test(text.charAt(end))) end--;
    const tasks = taskItems(node);
    const count=childCount(node);
    const children=count && path.length<31 ? {
      childCount:count,
      childTypes: node.content?.slice(0,8).map(c=>c.type),
      ...(bodyFrom(node)?{titleFirst:true}:{}),
    }:{};
    const make = () => ({
      ...children,
      ...(tasks.length ? {
        taskCount: tasks.length,
        tasks: tasks.slice(0, 30).map((item, taskIndex) => ({
          taskIndex, checked: item.attrs?.checked === true,
          text: Array.from(docToMarkdown({ type: "doc", content: item.content?.slice(0, 1) ?? [] })).slice(0, 90).join(""),
        })),
      } : {}),
      ...(Object.keys(format).length ? {format}:{}),
      ...(["image","animatedImage","pdfPreview","mediaSlot"].includes(str(node.type)) ? {
        media:{
          kind:node.type==="pdfPreview"?"pdf":node.attrs?.kind || node.attrs?.mediaType || "image",
          name:str(node.attrs?.title || node.attrs?.alt).slice(0,512),
          caption:str(node.attrs?.caption).slice(0,512),
          width:node.attrs?.width,align:node.attrs?.align,cropped:!!node.attrs?.crop,
          local:str(node.attrs?.src || node.attrs?.url).startsWith("/api/files/"),
          empty: node.type === "mediaSlot",
        },
      } : {}),
      blockId: keyAt(i), type: node.type, markdown: text.slice(start, end),
      ...(start ? { charOffset: start } : {}), truncated: end < text.length,
    });
    let block = make();
    // Escape-heavy code can exceed the transport budget despite being short.
    while (JSON.stringify(block).length > 24_000 && end > start + 1) {
      end = start + Math.floor((end - start) / 2);
      if (/[\uDC00-\uDFFF]/.test(text.charAt(end))) end--;
      block = make();
    }
    const size = JSON.stringify(block).length;
    if (blocks.length && encoded + size > 24_000) break;
    blocks.push(block);
    if (end < text.length) return { blocks, nextOffset: i, nextCharOffset: end };
    encoded += size;
    length += end - start;
  }
  const next = offset + blocks.length;
  return { blocks, nextOffset: next < nodes.length ? next : null, nextCharOffset: null };
}
