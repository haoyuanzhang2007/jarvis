export const OPEN_CHAT_EVENT = "latent:open-chat";

/** Hand the text to React without sending it or probing for a localized textarea. */
export function sendChatPrompt(prompt: string, mode?: "suggest"): void {
  window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT, { detail: { prompt, ...(mode ? { mode } : {}) } }));
}
