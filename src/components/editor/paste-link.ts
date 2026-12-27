import { requestBookmarkPreview } from "./bookmark-preview";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState } from "@tiptap/pm/state";
import { parseBlockDeepLink } from "@/lib/deep-links";
import { resolveEmbed } from "@/lib/embeds";
import { xPostLink } from "@/lib/x-post";
import { safeLink } from "./link-actions";

export type PasteTarget = {
  from: number;
  to: number;
  href: string;
  raw: string;
  doc: PMNode;
};
export type PasteStyle = "link" | "mention" | "bookmark" | "embed";
type Page = { title: string };
type Reference = { pageId: string; blockId?: string; title: string };

export function webTitle(url: URL) {
  const host = url.hostname.replace(/^www\./i, "");
  const piece = url.pathname.split("/").filter(Boolean).pop();
  if (!piece) return host;
  try {
    const last = decodeURIComponent(piece)
      .replace(/\.html?$/i, "")
      .replace(/[-_]+/gu, " ")
      .trim();
    // Don't surface opaque ids, bidi overrides or long encoded fragments.
    if (
      !last ||
      !/\p{L}/u.test(last) ||
      /^[a-f0-9 ]{14,}$/i.test(last) ||
      last.length > 85 ||
      /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(last)
    )
      return host;
    return last.slice(0, 1).toUpperCase() + last.slice(1);
  } catch {
    return host;
  }
}

export function localLink(
  href: string,
  origin: string,
  workspaceSlug: string,
  pages: ReadonlyMap<string, Page>,
): Reference | null {
  try {
    const parsed = new URL(href, origin);
    if (
      parsed.origin !== origin ||
      !parsed.pathname.startsWith(
        "/w/" + encodeURIComponent(workspaceSlug) + "/",
      ) ||
      parsed.pathname.split("/").filter(Boolean).length !== 3 ||
      parsed.search
    )
      return null;
    const target = parseBlockDeepLink(parsed.pathname + parsed.hash);
    if (!target.ok) return null;
    const page = pages.get(target.pageId);
    if (!page) return null;
    return {
      pageId: target.pageId,
      blockId: target.blockId,
      title: page.title || "Untitled",
    };
  } catch {
    return null;
  }
}

function eligible(state: EditorState) {
  const { $from, empty } = state.selection;
  const link = state.schema.marks.link;
  return (
    link &&
    empty &&
    state.selection instanceof TextSelection &&
    $from.parent.isTextblock &&
    !$from.parent.type.spec.code &&
    $from.parent.type.allowsMarkType(link) &&
    !(state.storedMarks ?? $from.marks()).some(
      (m) => m.type.spec.code || (m.type.excludes(link) && m.type !== link),
    )
  );
}

/** Paste immediately. The menu changes only this exact link, as its own
 * undoable step. No request is sent to a pasted address while typing. */
export function pasteLink(state: EditorState, raw: string) {
  if (
    !eligible(state) ||
    (!/^(?:https?:\/\/|www\.|\/w\/)/i.test(raw) && !xPostLink(raw)) ||
    /\s/u.test(raw)
  )
    return null;
  const href = safeLink(/^(?:https?:\/\/|\/w\/)/i.test(raw) ? raw : "https://" + raw);
  if (!href) return null;
  const { from, $from } = state.selection;
  const marks = (state.storedMarks ?? $from.marks()).filter(
    (mark) => mark.type.name !== "link",
  );
  const link = state.schema.marks.link.create({ href, target: "_blank" });
  const text = state.schema.text(raw, link.addToSet(marks));
  const tr = closeHistory(state.tr).replaceWith(from, from, text);
  const to = from + text.nodeSize;
  tr.setSelection(TextSelection.create(tr.doc, to)).setStoredMarks(marks);
  tr.setMeta("paste", true)
    .setMeta("uiEvent", "paste")
    .setMeta("preventAutolink", true);
  return { tr: tr.scrollIntoView(), match: { href, raw, from, to } };
}

export function matchesPaste(state: EditorState, target: PasteTarget) {
  const { doc, selection } = state;
  if (
    !selection.empty ||
    selection.from !== target.to ||
    target.from < 0 ||
    target.to < target.from ||
    target.to > target.doc.content.size ||
    target.to > doc.content.size ||
    // A preceding bookmark may finish loading while this menu is open.
    // Only accept the very same paragraph, caret and link at this offset.
    (doc !== target.doc && target.doc.resolve(target.to).parent !== selection.$from.parent)
  )
    return false;
  const range = doc.slice(target.from, target.to).content;
  return (
    range.childCount === 1 &&
    range.firstChild?.text === target.raw &&
    range.firstChild.marks.some(
      (m) => m.type.name === "link" && m.attrs.href === target.href,
    )
  );
}

export function pasteChoices(
  state: EditorState,
  target: PasteTarget,
): PasteStyle[] {
  if (!matchesPaste(state, target)) return [];
  const options: PasteStyle[] = ["link", "mention"];
  const { $from } = state.selection;
  if (
    $from.parent.type.name !== "paragraph" ||
    $from.start() !== target.from ||
    $from.end() !== target.to
  )
    return options;
  const parent = $from.node(-1),
    index = $from.index(-1);
  if (
    index === 0 &&
    (["indentGroup", "listItem", "taskItem"].includes(parent.type.name) ||
      (parent.type.name === "toggle" && parent.attrs.titleFirst))
  )
    return options;
  const { bookmark, embed } = state.schema.nodes;
  if (bookmark && parent.canReplaceWith(index, index + 1, bookmark))
    options.push("bookmark");
  if (
    embed &&
    resolveEmbed(target.href) &&
    parent.canReplaceWith(index, index + 1, embed)
  )
    options.push("embed");
  return options;
}

/** Keep the provider action in the same position as the native desktop
 * paste menu. Never offer a remote iframe in place of an X snapshot. */
export function pasteMenuChoices(
  state: EditorState,
  target: PasteTarget,
  importX: boolean,
): (PasteStyle | "xpost")[] {
  const choices = pasteChoices(state, target);
  if (!choices.length) return [];
  if (importX && xPostLink(target.href))
    return choices.includes("bookmark")
      ? ["mention", "xpost", "bookmark", "link"]
      : ["mention", "xpost", "link"];
  return (["mention", "link", "bookmark", "embed"] as const).filter(
    (choice) => choices.includes(choice),
  );
}

export function choosePaste(
  state: EditorState,
  target: PasteTarget,
  style: PasteStyle,
  reference: Reference | null = null,
) {
  if (style === "link" || !pasteChoices(state, target).includes(style))
    return null;
  const { from, to, href } = target;
  const url = new URL(href, "https://latent.invalid");
  const host = href.startsWith("/")
    ? "Jarvis"
    : url.hostname.replace(/^www\./i, "");
  const title =
    reference?.title ?? (href.startsWith("/") ? host : webTitle(url));
  const { nodes, marks } = state.schema;
  const tr = closeHistory(state.tr).setMeta("preventAutolink", true);
  if (style === "mention") {
    let next: PMNode;
    if (reference && nodes.mention) {
      next = nodes.mention.create(
        reference.blockId
          ? {
              type: "block",
              id: reference.blockId,
              pageId: reference.pageId,
              label: title,
            }
          : { type: "page", id: reference.pageId, label: title },
      );
    } else {
      const old = state.doc.slice(from, to).content.firstChild!;
      const mark = marks.link.create({
        href,
        class: "latent-link-mention",
        target: "_blank",
        title: href,
      });
      next = state.schema.text(title, mark.addToSet(old.marks));
    }
    tr.replaceWith(from, to, next);
    return tr
      .setSelection(TextSelection.create(tr.doc, from + next.nodeSize))
      .setStoredMarks(state.storedMarks ?? [])
      .scrollIntoView();
  }
  const { $from } = state.selection;
  const start = $from.before();
  const attrs = { id: $from.parent.attrs.id, url: href };
  const card =
    style === "bookmark"
      ? nodes.bookmark.create({ ...attrs, title, host })
      : nodes.embed.create({
          ...attrs,
          provider: resolveEmbed(href)?.provider,
        });
  const outer = $from.node(-1),
    i = $from.index(-1);
  const following = outer.maybeChild(i + 1);
  const inserted = Fragment.fromArray(
    following?.type === nodes.paragraph && !following.content.size
      ? [card]
      : [card, nodes.paragraph.create()],
  );
  if (!outer.canReplace(i, i + 1, inserted)) return null;
  tr.replaceWith(start, $from.after(), inserted);
  return requestBookmarkPreview(tr, start)
    .setSelection(TextSelection.create(tr.doc, start + card.nodeSize + 1))
    .setStoredMarks([])
    .scrollIntoView();
}
