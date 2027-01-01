import { requestBookmarkPreview } from "./bookmark-preview";
import { separateEdit } from "./edit-history";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState } from "@tiptap/pm/state";
import { parseBlockDeepLink } from "@/lib/deep-links";
import { resolveEmbed } from "@/lib/embeds";
import { conversationLink } from "@/lib/chat-import/share-link";
import { textLinkAt } from "@/lib/text-links";
import { xPostLink } from "@/lib/x-post";
import { blankRange, lineBounds } from "./line-edit";
import { safeLink } from "./link-actions";
import { replacesBlocks } from "./block-target";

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

/** Use the same destinations for pasting at the caret and onto a selection. */
export function pastedHref(raw: string) {
  if (/\s/u.test(raw)) return null;
  if (/^(?:https?:|www\.)/i.test(raw) && textLinkAt(raw, 0)?.end !== raw.length) return null;
  if (/^(?:https?:\/\/|\/w\/|mailto:|tel:)/i.test(raw)) return safeLink(raw);
  if (/^www\./i.test(raw) || xPostLink(raw) || conversationLink(raw)) return safeLink("https://" + raw);
  return null;
}

/** A copied address line can include its final newline or a tab from a
 * spreadsheet. Only trim a single URL when it occupies a line of its own. */
export function clipboardAddress(state: EditorState, raw: string) {
  const trimmed = raw.trim();
  if (raw === trimmed || !trimmed || !pastedHref(trimmed)) return raw;
  if (replacesBlocks(state.selection)) return trimmed;
  if (!state.selection.empty) return raw;
  const { $from } = state.selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return raw;
  const { start, end } = lineBounds($from.parent, $from.parentOffset);
  return blankRange($from.parent, start, end) ? trimmed : raw;
}

/** Paste immediately. The menu changes only this exact link, as its own
 * undoable step. No request is sent to a pasted address while typing. */
export function pasteLink(state: EditorState, raw: string) {
  const blocks = replacesBlocks(state.selection);
  const { paragraph } = state.schema.nodes;
  const mark = state.schema.marks.link;
  if (blocks ? !mark || !paragraph?.allowsMarkType(mark) : !eligible(state)) return null;
  const href = pastedHref(raw);
  if (!href) return null;
  const { $from, $to } = state.selection;
  const marks = blocks ? [] : (state.storedMarks ?? $from.marks()).filter(
    (mark) => mark.type.name !== "link",
  );
  const link = mark.create({ href, target: "_blank" });
  const text = state.schema.text(raw, link.addToSet(marks));
  const tr = closeHistory(state.tr).replaceWith(
    $from.pos, $to.pos, blocks ? paragraph.create(null, text) : text,
  );
  const from = $from.pos + (blocks ? 1 : 0);
  const to = from + text.nodeSize;
  tr.setSelection(TextSelection.create(tr.doc, to)).setStoredMarks(marks);
  // This is already a resolved link. A second pass through Tiptap's
  // plain-text paste rules can downgrade www to http and stale the menu.
  tr.setMeta("paste", true).setMeta("preventAutolink", true);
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
  if (/^(mailto|tel):/i.test(target.href)) return ["link"];
  const options: PasteStyle[] = ["link", "mention"];
  const { $from } = state.selection;
  const { start, end } = lineBounds($from.parent, $from.parentOffset);
  if (
    !["paragraph", "heading"].includes($from.parent.type.name) ||
    !blankRange($from.parent, start, target.from - $from.start()) ||
    !blankRange($from.parent, $from.parentOffset, end)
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
  importPost: boolean,
): (PasteStyle | "xpost" | "chatShare")[] {
  const choices = pasteChoices(state, target);
  if (!choices.length) return [];
  if (importPost && conversationLink(target.href))
    return choices.includes("bookmark")
      ? ["chatShare", "mention", "bookmark", "link"]
      : ["chatShare", "mention", "link"];
  if (importPost && xPostLink(target.href))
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
  // A path is a useful label for an inline mention, but it is not the
  // site's title. A card shows the host until the real title arrives.
  const title =
    reference?.title ?? (style === "mention" && !href.startsWith("/") ? webTitle(url) : host);
  const { nodes, marks } = state.schema;
  const tr = separateEdit(state.tr).setMeta("preventAutolink", true);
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
  const row = $from.parent;
  const line = lineBounds(row, $from.parentOffset);
  // Replace just the URL line. Preserve the original block ID on the first
  // surviving block and leave the following text editable below the card.
  const before = line.start ? row.cut(0, line.start - 1) : null;
  const after = line.end < row.content.size ? row.content.cut(line.end + 1) : null;
  const attrs = { id: before ? null : row.attrs.id, url: href };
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
  const blocks = before ? [before, card] : [card];
  if (after || following?.type !== nodes.paragraph || following.content.size)
    blocks.push(nodes.paragraph.create(null, after));
  const inserted = Fragment.fromArray(blocks);
  if (!outer.canReplace(i, i + 1, inserted)) return null;
  tr.replaceWith(start, $from.after(), inserted);
  const at = start + (before?.nodeSize ?? 0);
  return requestBookmarkPreview(tr, at)
    .setSelection(TextSelection.create(tr.doc, at + card.nodeSize + 1))
    .setStoredMarks([])
    .scrollIntoView();
}
