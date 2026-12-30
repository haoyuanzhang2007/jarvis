"use client";

import { useRef, useState, type ChangeEvent, type ComponentProps, type CompositionEvent } from "react";

/** Safari can clear isComposing on the keydown which commits a candidate. */
export function isCompositionKey(event: Pick<KeyboardEvent, "keyCode" | "isComposing">) {
  return event.isComposing || event.keyCode === 229;
}

// Radix handles Escape on document capture, before an input's onKeyDown.
// Let the first Escape dismiss the candidate window, leaving this panel open.
export function keepOpenDuringComposition(event: Pick<KeyboardEvent, "keyCode" | "isComposing" | "preventDefault">) {
  if (!isCompositionKey(event)) return false;
  event.preventDefault();
  return true;
}

// compositionend and the final input can run before React installs the
// next render's handlers. Compare with the last emission from this render,
// including a change back to the original value. No debounce or timer.
export function distinctInputChanges(value: string, commit: (text: string) => void) {
  let previous = value;
  return (next: string) => {
    if (next === previous) return;
    previous = next;
    commit(next);
  };
}

// Native controls in a non-editable NodeView bypass ProseMirror's composition
// handlers. Let the IME edit a local value without writing each syllable to
// the document, undo history or the autosave queue.
export function useComposedInput(value: string, commit: (text: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const composing = useRef(false);
  const publish = distinctInputChanges(value, commit);
  return {
    value: draft ?? value,
    onCompositionStart(event: CompositionEvent<HTMLInputElement>) {
      composing.current = true;
      setDraft(event.currentTarget.value);
    },
    onChange(event: ChangeEvent<HTMLInputElement>) {
      const next = event.currentTarget.value;
      if (composing.current || (event.nativeEvent as InputEvent).isComposing) {
        setDraft(next);
      } else {
        publish(next);
      }
    },
    onCompositionEnd(event: CompositionEvent<HTMLInputElement>) {
      composing.current = false;
      setDraft(null);
      publish(event.currentTarget.value);
    },
  };
}

type ComposedInputProps = Omit<ComponentProps<"input">, "onChange" | "value" | "onCompositionStart" | "onCompositionEnd"> & {
  value: string;
  onCommit: (value: string) => void;
};

export function ComposedInput({ value, onCommit, ...props }: ComposedInputProps) {
  const input = useComposedInput(value, onCommit);
  return <input {...props} {...input} />;
}
