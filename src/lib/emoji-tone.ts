import { isEmoji } from "./page-icon";

export const emojiTones = ["", "🏻", "🏼", "🏽", "🏾", "🏿"] as const;
export type EmojiTone = typeof emojiTones[number];

/** Only modify bases advertised by the Unicode catalogue. Skin-tone support
 * on a joined glyph belongs on its first modifier base, ahead of the joiner. */
export function withEmojiTone(base: string, tone: EmojiTone, supported?: boolean) {
  if (!supported || !tone || /\p{Emoji_Modifier}/u.test(base)) return base;
  const next = base.replace(/(\p{Emoji_Modifier_Base})\uFE0F?/u, "$1" + tone);
  return isEmoji(next) ? next : base;
}
