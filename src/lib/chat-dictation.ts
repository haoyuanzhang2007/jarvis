import { cleanSpeechText } from "./meeting-speech";

function separator(left: string, right: string) {
  if (!left || !right || /\s$/u.test(left) || /^\s/u.test(right)) return "";
  // Keep Chinese text and punctuation joined. A new Latin utterance needs a
  // word boundary even when Apple finalized the preceding period separately.
  return /[\p{Script=Latin}\p{N}.!?,;:]$/u.test(left) &&
    /^[\p{Script=Latin}\p{N}]/u.test(right)
    ? " "
    : "";
}

export function dictatedText(
  chunks: readonly { text: string }[],
  partial = "",
) {
  let text = "";
  for (const item of [...chunks, { text: partial }]) {
    const next = cleanSpeechText(item.text);
    text += separator(text, next) + next;
  }
  return text;
}

export function insertDictation(
  value: string,
  from: number,
  to: number,
  text: string,
) {
  const first = value.slice(0, from);
  const last = value.slice(to);
  if (!text) return { value, caret: to };
  const addition = separator(first, text) + text;
  return {
    value: first + addition + separator(text, last) + last,
    caret: first.length + addition.length,
  };
}
