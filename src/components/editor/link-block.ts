import { requestBookmarkPreview } from "./bookmark-preview";
import { closeHistory } from "@tiptap/pm/history";
import {
  NodeSelection,
  TextSelection,
  type EditorState,
} from "@tiptap/pm/state";
import { normalizeUrl, resolveEmbed } from "@/lib/embeds";
import { safeLink } from "./link-actions";
import { webTitle, type PasteStyle } from "./paste-link";

export function cardAddress(value: string, origin: string) {
  const href = safeLink(normalizeUrl(value));
  if (!href || (!/^https?:\/\//i.test(href) && !/^\/[^/]/.test(href)))
    return null;
  try {
    const parsed = new URL(href, origin);
    if (!parsed.host || parsed.username || parsed.password) return null;
    const host = parsed.hostname.replace(/^www\./i, "");
    return {
      url: href,
      title: webTitle(parsed),
      host,
      embed: resolveEmbed(href),
    };
  } catch {
    return null;
  }
}

/** Replacing the atom in one history event keeps its block link, even inside
 * a toggle or column. An unrecognized provider can only become a bookmark. */
export function changeLinkStyle(
  state: EditorState,
  at: number,
  address: string,
  origin: string,
  style: PasteStyle | "empty",
  title?: string | null,
) {
  if (!Number.isInteger(at) || at < 0 || at >= state.doc.content.size)
    return null;
  const old = state.doc.nodeAt(at);
  if (!old || !["embed", "bookmark"].includes(old.type.name)) return null;
  const $pos = state.doc.resolve(at);
  const card = cardAddress(address, origin);
  if (!card && style !== "empty") return null;
  const { nodes, marks } = state.schema;
  const attrs = { id: old.attrs.id };
  const label = title?.trim() || card?.title;
  const bookmark = style === "bookmark" || (style === "embed" && !card?.embed);
  const text = style === "link" || style === "mention";
  const type =
    text || style === "empty"
      ? nodes.paragraph
      : bookmark
        ? nodes.bookmark
        : nodes.embed;
  if (
    !type ||
    !$pos.parent.canReplaceWith($pos.index(), $pos.index() + 1, type)
  )
    return null;
  if (text && (!marks.link || !type.allowsMarkType(marks.link))) return null;
  const next =
    style === "empty" || !card
      ? type.create(attrs)
      : text
        ? type.create(
            attrs,
            state.schema.text(style === "mention" && label ? label : card.url, [
              marks.link.create({
                href: card.url,
                target: "_blank",
                ...(style === "mention"
                  ? { class: "latent-link-mention", title: card.url }
                  : {}),
              }),
            ]),
          )
        : bookmark
          ? type.create({
              ...attrs,
              url: card.url,
              title: label,
              host: card.host,
            })
          : type.create({
              ...attrs,
              url: card.url,
              provider: card.embed?.provider,
            });
  // TrailingNode supplies a writable paragraph after a terminal atom.
  // Reuse that exact paragraph when canceling, including its persistent id.
  const following=$pos.parent.maybeChild($pos.index()+1);
  if (style==="empty" && following?.type===nodes.paragraph && !following.content.size &&
      $pos.parent.canReplace($pos.index(),$pos.index()+1)) {
    const tr=closeHistory(state.tr).delete(at,at+old.nodeSize);
    return tr.setSelection(TextSelection.create(tr.doc,at+1)).setStoredMarks([]).scrollIntoView();
  }
  const tr = closeHistory(state.tr).replaceWith(at, at + old.nodeSize, next);
  if (next.isTextblock) {
    tr.setSelection(
      TextSelection.create(tr.doc, at + next.nodeSize - 1),
    ).setStoredMarks([]);
  } else {
    const after = tr.doc.nodeAt(at + next.nodeSize);
    tr.setSelection(
      after?.isTextblock
        ? TextSelection.create(tr.doc, at + next.nodeSize + 1)
        : NodeSelection.create(tr.doc, at),
    );
  }
  return requestBookmarkPreview(tr, at).scrollIntoView();
}
