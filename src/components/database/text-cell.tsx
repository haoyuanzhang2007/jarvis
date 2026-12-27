"use client";

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ClipboardEvent } from "react";

type Control = HTMLInputElement | HTMLTextAreaElement;

export function replaceSelection(value: string, start: number, end: number, insert: string) {
  const text = insert.replace(/\r\n?/g, "\n");
  return { value: value.slice(0, start) + text + value.slice(end), caret: start + text.length };
}

/** Single-line inputs discard CR/LF even before the user touches them. Upgrade
 * to a growing textarea for existing paragraphs, multiline pastes and ⇧↩. */
export function TextCell({ text, editable, label, placeholder, invalid, commit, open, primary, wrap = false, multiline = true }: {
  text: string; editable: boolean; label: string; placeholder: string; invalid?: boolean;
  commit: (raw: string) => void; open?: () => void; primary?: boolean; multiline?: boolean; wrap?: boolean;
}) {
  const [multiLineText, setExpanded] = useState(/[\r\n]/.test(text));
  const expanded = wrap || multiLineText;
  const area = useRef<HTMLTextAreaElement>(null);
  const next = useRef<ReturnType<typeof replaceSelection> | null>(null);
  const fit = (field: HTMLTextAreaElement) => {
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  };
  useLayoutEffect(() => {
    if (!expanded || !area.current) return;
    if (next.current) {
      const { value, caret } = next.current;
      next.current = null;
      area.current.value = value;
      area.current.focus({ preventScroll: true });
      area.current.setSelectionRange(caret, caret);
    }
    const current = area.current;
    fit(current);
    // A saved column can be resized without changing the text. Ignore
    // block-size callbacks caused by our own height adjustment.
    if (typeof ResizeObserver === "undefined") return;
    let width = current.clientWidth;
    const observer = new ResizeObserver(() => {
      if (current.clientWidth !== width) {
        width = current.clientWidth;
        fit(current);
      }
    });
    observer.observe(current);
    return () => observer.disconnect();
  }, [expanded]);
  const insert = (input: HTMLInputElement, chunk: string) => {
    const position = input.selectionStart ?? input.value.length;
    next.current = replaceSelection(input.value, position, input.selectionEnd ?? position, chunk);
    setExpanded(true);
  };
  const attrs = {
    "data-db-name": primary ? "" : undefined,
    "aria-label": label,
    "aria-invalid": invalid || undefined,
    defaultValue: text,
    readOnly: !editable,
    placeholder,
    className: (primary ? "min-w-0 grow" : "focus-ring w-full min-w-0") +
      " bg-transparent outline-none placeholder:text-muted " + (expanded ? "db-text-area" : "truncate"),
    onPaste(event: ClipboardEvent<Control>) {
      if (!editable || !multiline || !(event.currentTarget instanceof HTMLInputElement)) return;
      const pasted = event.clipboardData.getData("text/plain");
      if (!/[\r\n]/.test(pasted)) return;
      event.preventDefault();
      insert(event.currentTarget, pasted);
    },
    onBlur(event: { currentTarget: Control }) {
      if (!editable || next.current) return;
      const value = event.currentTarget.value;
      if (value !== text.replace(/\r\n?/g, "\n")) commit(value);
    },
    onKeyDown(event: KeyboardEvent<Control>) {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      const control = event.currentTarget;
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        control.value = text;
        if (control instanceof HTMLTextAreaElement) fit(control);
        control.blur();
      } else if (event.key === "Enter") {
        if (event.shiftKey && multiline && !open && editable) {
          if (control instanceof HTMLInputElement) { event.preventDefault(); insert(control,"\n"); }
          return;
        }
        event.preventDefault();
        control.blur();
        if (event.shiftKey) open?.();
      }
    },
  };
  return expanded ? <textarea {...attrs} ref={area} rows={1} onInput={event => fit(event.currentTarget)} /> : <input {...attrs} />;
}

