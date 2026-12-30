import type { RichNode } from "@/lib/blocks";
import { combineSnapshots } from "./clipboard";
import { conversationsFromHTML } from "./html";
import { conversationLink, privateChatLink } from "./share-link";
import {
  ImportProblem,
  line,
  object,
  validConversation,
  type Conversation,
  type Turn,
} from "./transcript";

type Picture = { id: string; alt: string; kind: string; data?: string };
const marker = (id: string) => "JARVISMEDIA" + id;
const invalid = () => new ImportProblem("incomplete");

// Received over the dedicated native command. Nothing here can supply a file
// path, an active document, an upload destination or a remote download URL.
export function capturedChat(raw: unknown, source: string, withMedia: boolean, allowShare = false) {
  const url = allowShare ? conversationLink(source) : privateChatLink(source),
    input = object(raw);
  if (
    !url ||
    input.phase !== "finish" ||
    !Array.isArray(input.rows) ||
    !input.rows.length
  )
    throw invalid();
  const images = object(input.images);
  const pictures: Picture[] = [];
  const turns: Turn[] = [];
  let missing = 0;
  const rows = [...input.rows];
  if (rows.every((row) => Number.isSafeInteger(object(row).group))) {
    rows.sort(
      (a, b) =>
        a.group - b.group ||
        Number(a.role === "assistant") - Number(b.role === "assistant"),
    );
  }
  for (const row of rows) {
    const { role, html, slots } = object(row);
    if (
      (role !== "user" && role !== "assistant") ||
      typeof html !== "string" ||
      !Array.isArray(slots)
    )
      throw invalid();
    const parsed = conversationsFromHTML(
      '<article data-turn="' + role + '">' + html + "</article>",
      true,
    );
    if (
      parsed.length !== 1 ||
      parsed[0].turns.length !== 1 ||
      parsed[0].turns[0].role !== role
    )
      throw invalid();
    const turn = parsed[0].turns[0];
    // Keep example programs inert. Only Mermaid diagrams are converted into
    // native interactive diagrams, and only when the opening fence matches.
    let open = "";
    turn.body = turn.body
      .split("\n")
      .map((row) => {
        if (open) {
          if (row.trim() === open) open = "";
          return row;
        }
        const fence = /^\s*(`{3,}|~{3,})\s*([\w.+#-]*)/.exec(row);
        if (!fence) return row;
        open = fence[1];
        if (/^mermaid$/i.test(fence[2])) return open + "mermaid-live";
        return /^(?:.*-live|latent-visual|openui(?:-lang)?)$/i.test(fence[2])
          ? open + "text"
          : row;
      })
      .join("\n");
    for (const slot of slots) {
      const { id, alt, kind } = object(slot);
      if (
        typeof id !== "string" ||
        !/^([0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12})$/i.test(id) ||
        !turn.body.includes(marker(id))
      )
        throw invalid();
      const data = images[id];
      if (withMedia) {
        pictures.push({
          id,
          alt: line(alt).slice(0, 180),
          kind: line(kind),
          data: typeof data === "string" ? data : undefined,
        });
        // Force a block boundary even when a widget lived inside an inline span.
        turn.body = turn.body
          .replace(marker(id), "\n\n" + marker(id) + "\n\n")
          .trim();
      } else {
        turn.body = turn.body.replace(marker(id), "").trim();
        (turn.unavailable ??= []).push(
          kind === "image" ? "image" : kind === "file" ? "file" : "content",
        );
        missing++;
      }
    }
    // Recreate a switch only when both observed distributions and their
    // equations match the same widget. Never infer a missing state.
    const widgets = object(row).widgets;
    if (Array.isArray(widgets))
      for (const widget of widgets) {
        const { id, first, second, initial } = object(widget);
        if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) continue;
        const text = line(initial === 1 ? second : first);
        const merged = combineSnapshots(
          text,
          line(initial === 1 ? first : second),
        );
        turn.body = turn.body.replace(
          "JARVISCHOICE" + id,
          () => "\n\n" + (merged || text) + "\n\n",
        );
      }
    turns.push(turn);
  }
  const title = line(input.title).replace(
    /^ChatGPT\s*[-–—|]\s*|\s*[-–—|]\s*ChatGPT$|^ChatGPT$/gi,
    "",
  );
  const chat: Conversation = {
    ...validConversation({ title, turns, missing }),
    source: url,
  };
  if (chat.turns.length !== turns.length) throw invalid();
  return { chat, pictures };
}

async function saveImage(
  data: string,
  workspaceId: string,
  signal: AbortSignal,
) {
  if (!data.startsWith("/9j/") || data.length > 8 * 1024 * 1024)
    throw invalid();
  const bytes = Uint8Array.from(atob(data), (s) => s.charCodeAt(0));
  const form = new FormData();
  form.set("workspaceId", workspaceId);
  form.set("file", new Blob([bytes], { type: "image/jpeg" }), "ChatGPT.jpg");
  const response = await fetch("/api/upload", {
    method: "POST",
    body: form,
    signal,
  });
  if (!response.ok) throw invalid();
  const { url } = await response.json();
  if (typeof url !== "string" || !url.startsWith("/api/files/"))
    throw invalid();
  return url;
}

export async function attachPictures(
  card: RichNode,
  pictures: Picture[],
  workspaceId: string,
  zh: boolean,
  signal: AbortSignal,
  save: typeof saveImage = saveImage,
) {
  const slots = new Map(pictures.map((p) => [marker(p.id), p]));
  let missing = 0;
  async function replace(nodes: RichNode[]) {
    for (const [index, node] of nodes.entries()) {
      signal.throwIfAborted();
      const slot =
        node.type === "paragraph" &&
        node.content?.length === 1 &&
        slots.get(node.content[0].text || "");
      if (!slot) {
        if (node.content) await replace(node.content);
        continue;
      }
      slots.delete(marker(slot.id));
      if (slot.data) {
        try {
          const src = await save(slot.data, workspaceId, signal);
          nodes[index] = {
            type: "image",
            attrs: {
              src,
              alt: slot.alt || "ChatGPT",
              mediaType: "image",
              align: "center",
            },
          };
          continue;
        } catch {
          signal.throwIfAborted();
        }
      }
      missing++;
      nodes[index] = {
        type: "paragraph",
        content: [
          {
            type: "text",
            text:
              (slot.alt || (zh ? "附件" : "Attachment")) +
              (zh ? " · 查看原对话 ↗" : " · View original ↗"),
            marks: [{ type: "link", attrs: { href: card.attrs?.url } }],
          },
        ],
      };
    }
  }
  if (pictures.length) await replace(card.content ?? []);
  if (slots.size) throw invalid();
  if (card.attrs)
    card.attrs.missing = Number(card.attrs.missing || 0) + missing;
  return card;
}
