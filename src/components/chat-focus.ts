/** An exiting popup may remain mounted for its closing animation. By the
 * time Radix restores focus the user may already be typing somewhere else
 * or navigating the next menu. Never dismiss that newer surface. */
export function restoreChatFocus(field: HTMLTextAreaElement | null) {
  if (!field?.isConnected || field.closest("[inert]")) return;
  const { activeElement, body } = field.ownerDocument;
  if (!activeElement || activeElement === body) {
    field.focus({ preventScroll: true });
  }
}
