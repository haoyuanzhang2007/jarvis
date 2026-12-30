import { readPasted } from "@/components/chat-import/reader";
import { combineSnapshots, copiedMarkdown } from "./clipboard";
import { chatShareLink } from "./share-link";
import {
  ImportProblem,
  validConversation,
  MAX_CHARS,
  type Conversation,
} from "./transcript";

export async function localTranscript(
  source: string,
  question: string,
  text: string,
  alternate = "",
): Promise<Conversation> {
  if (chatShareLink(text.trim())) throw new ImportProblem("private");
  const turns = question.trim()
    ? [
        { role: "user", body: question },
        { role: "assistant", body: text },
      ]
    : (await readPasted("", text, "")).turns.map((turn) =>
        turn.role === "text" ? { ...turn, role: "assistant" } : turn,
      );
  const chat = validConversation({ turns });
  const other = copiedMarkdown(alternate.trim());
  let paired = false;
  for (const turn of chat.turns) {
    if (turn.role !== "assistant") continue;
    turn.body = copiedMarkdown(turn.body);
    if (other && !paired) {
      const merged = combineSnapshots(turn.body, other);
      if (merged) {
        turn.body = merged;
        paired = true;
      }
    }
  }
  if (other && !paired) throw new ImportProblem("format");
  return { ...validConversation(chat), source };
}

// Only content explicitly pasted by the user enters the editor.
export function promptTranscript(
  source: string,
  zh: boolean,
  signal: AbortSignal,
) {
  return new Promise<Conversation>((resolve, reject) => {
    signal.throwIfAborted();
    const dialog = document.createElement("dialog");
    dialog.className = "chat-local-import";
    const form = document.createElement("form");
    dialog.append(form);
    const title = document.createElement("h2");
    title.textContent = zh
      ? "导入 ChatGPT 私人对话"
      : "Import a private ChatGPT conversation";
    dialog.setAttribute("aria-label", title.textContent);
    const help = document.createElement("p");
    help.textContent = zh
      ? "链接需要登录。请在 ChatGPT 复制回答，或粘贴带说话人标记的整段对话。内容会保存到当前页面。"
      : "This link requires sign-in. Copy the answer or a transcript with speaker labels from ChatGPT. It will be saved to this page.";
    form.append(title, help);
    function field(label: string, rows: number) {
      const wrap = document.createElement("label");
      wrap.textContent = label;
      const box = document.createElement("textarea");
      box.rows = rows;
      box.maxLength = MAX_CHARS;
      box.spellcheck = false;
      wrap.append(box);
      form.append(wrap);
      return box;
    }
    const question = field(zh ? "问题（可选）" : "Question (optional)", 2);
    const answer = field(zh ? "回答或完整对话" : "Answer or transcript", 9);
    answer.required = true;
    answer.placeholder = zh
      ? "粘贴 Markdown，保留公式、表格和代码"
      : "Paste Markdown with equations, tables and code";
    answer.autofocus = true;
    const more = document.createElement("details"),
      summary = document.createElement("summary");
    summary.textContent = zh
      ? "补入交互题的另一种状态"
      : "Add a second interactive state";
    form.append(more);
    const alt = field(
      zh
        ? "切换双选题后，再复制同一条回答（含权重和公式）"
        : "Copy the same answer after switching options",
      4,
    );
    more.append(summary, alt.parentElement!);
    const error = document.createElement("p");
    error.setAttribute("role", "alert");
    error.hidden = true;
    form.append(error);
    const actions = document.createElement("footer");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = zh ? "取消" : "Cancel";
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = zh ? "导入对话" : "Import";
    actions.append(cancel, submit);
    form.append(actions);
    function cleanup() {
      signal.removeEventListener("abort", abort);
      dialog.close();
      dialog.remove();
    }
    function abort() {
      cleanup();
      reject(new DOMException("Cancelled", "AbortError"));
    }
    dialog.oncancel = cancel.onclick = abort;
    signal.addEventListener("abort", abort, { once: true });
    form.onkeydown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        form.requestSubmit();
      }
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!answer.value.trim()) {
        answer.focus();
        return;
      }
      try {
        submit.disabled = true;
        const chat = await localTranscript(
          source,
          question.value,
          answer.value,
          alt.value,
        );
        if (signal.aborted) return;
        cleanup();
        resolve(chat);
      } catch (err) {
        submit.disabled = false;
        error.hidden = false;
        error.textContent =
          err instanceof ImportProblem && err.issue === "large"
            ? zh
              ? "对话过长，请分段导入。"
              : "Split this conversation into shorter parts."
            : alt.value.trim()
              ? zh
                ? "两次复制的选项、数值或公式无法配对。请检查内容，或清空第二份回答。"
                : "Could not match both states. Check or clear the second copy."
              : zh
                ? "请粘贴回答正文或带角色的对话。"
                : "Paste an answer or a labelled transcript.";
      }
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}
