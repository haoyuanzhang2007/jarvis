import { DOMSerializer, type Node as PMNode } from "@tiptap/pm/model";
import type { BlockPage } from "./block-pages";
import { renderLayout } from "@/components/equation-surface";

// A few recent layouts only. Keys are immutable server version + geometry.
// Values are numbers, never a copy of a document or a retained DOM subtree.
const recent = new Map<string, number[]>();
export function cacheHeights(key: string, pages: BlockPage[]) {
  if (!key || pages.some((p) => !p.measured)) return;
  recent.delete(key);
  if (recent.size >= 12) recent.delete(recent.keys().next().value!);
  recent.set(
    key,
    pages.map((p) => p.height),
  );
}

export function reuseHeights(key: string, pages: BlockPage[]) {
  const prior = key && recent.get(key);
  if (!prior || prior.length !== pages.length) return false;
  pages.forEach((p, i) => {
    p.height = prior[i];
    p.measured = true;
  });
  return true;
}

export function measureLive(page: BlockPage) {
  const { first, last } = page;
  if (!page.live || !first || !last || !first.isConnected) return;
  const height =
    last.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
  if (height > 0) {
    page.height = height;
    page.measured = true;
  }
}

// Reproduce the paragraph formatting context in a bounded, invisible sibling.
// Only one batch exists at a time. Nothing is inserted into the editable DOM.
// Use the editor schema for marks and the exact same escaped KaTeX output.
export function paragraphProbe(body: HTMLElement, doc: PMNode) {
  const owner = body.ownerDocument;
  const el = owner.createElement("div");
  el.className = "document-lead";
  el.inert = true;
  el.setAttribute("aria-hidden", "true");
  el.style.cssText =
    "position:absolute;visibility:hidden;pointer-events:none;contain:strict;overflow:hidden;height:1px;top:0;left:0;padding:0";
  el.style.width = body.getBoundingClientRect().width + "px";
  const base = DOMSerializer.fromSchema(doc.type.schema);
  const cached = new Map<string, HTMLElement>();
  const renderer = new DOMSerializer(
    {
      ...base.nodes,
      inlineMath(node: PMNode) {
        const source = node.attrs.latex as string;
        const hit = cached.get(source);
        if (hit) return hit.cloneNode(true) as HTMLElement;
        const math = renderLayout(source, "inline");
        const view = owner.createElement("span");
        view.className = "latent-math-node-view latent-math-inline-view";
        view.style.whiteSpace = "normal";
        const ctrl = view.appendChild(owner.createElement("span"));
        ctrl.className = "latent-math-node latent-math-inline";
        const render = ctrl.appendChild(owner.createElement("span"));
        render.className = "latent-math-render";
        if (math.html && !math.error && !math.native)
          render.innerHTML = math.html;
        if (!math.html || math.error || math.native) {
          // Keep non-KaTeX equations in the regular interactive node view.
          throw new RangeError("Requires rich equation view");
        }
        if (cached.size < 48) cached.set(source, view);
        return view.cloneNode(true) as HTMLElement;
      },
    },
    base.marks,
  );

  // Only the read-only text lines can be recycled. Rich content, Tiptap
  // nodes and event handlers are never moved between paragraphs.
  const free: HTMLParagraphElement[] = [];
  function recycle(host: HTMLElement) {
    for (const child of host.children) {
      if (free.length >= 96) break;
      if (
        child.tagName === "P" &&
        child.childNodes.length === 1 &&
        child.firstChild?.nodeType === Node.TEXT_NODE
      )
        free.push(child as HTMLParagraphElement);
    }
    host.replaceChildren();
  }
  function paint(page: BlockPage) {
    const group = owner.createDocumentFragment();
    for (const { node } of page.rows) {
      const plain =
        node.childCount === 1 &&
        node.firstChild?.isText &&
        !node.firstChild.marks.length;
      const line = (plain && free.pop()) || owner.createElement("p");
      if (plain) {
        if (line.firstChild) line.firstChild.nodeValue = node.firstChild!.text!;
        else line.textContent = node.firstChild!.text!;
      } else
        renderer.serializeFragment(node.content, { document: owner }, line);
      if (node.lastChild?.type.name === "hardBreak")
        line.appendChild(owner.createElement("br"));
      if (node.attrs.id) line.dataset.blockId = node.attrs.id;
      else delete line.dataset.blockId;
      group.appendChild(line);
    }
    return group;
  }
  function measure(batch: BlockPage[]) {
    const records = batch.map((page) => {
      const group = paint(page);
      const first = group.firstElementChild!;
      const last = group.lastElementChild!;
      el.appendChild(group);
      return { page, first, last };
    });
    body.parentElement!.appendChild(el);
    for (const { page, first, last } of records) {
      page.height =
        last.getBoundingClientRect().bottom - first.getBoundingClientRect().top;
      page.measured = page.height > 0;
    }
    el.remove();
    recycle(el);
  }
  return { paint, measure, recycle };
}
