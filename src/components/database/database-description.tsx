"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";
import { t } from "@/lib/i18n";

export function DatabaseDescription({ locale, text, viewId, save }: {
  locale: string;
  text: string;
  viewId: string;
  save: (value: string) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [host, mount] = useState<Element | null>(null);
  const [visible, setVisible] = useState(!!text);
  const key = "latent:description:" + viewId;
  useLayoutEffect(() => {
    mount(input.current?.closest(".db-inline, .document-root")?.querySelector("[data-description-toggle]") ?? null);
    try {
      const pref = localStorage.getItem(key);
      if (pref !== null) setVisible(pref === "on");
    } catch { /* Keep the default. */ }
  }, [key]);
  useLayoutEffect(() => {
    const field = input.current;
    if (field && field !== document.activeElement) field.value = text;
  }, [text]);
  const label = visible ? (locale.startsWith("zh") ? "隐藏描述" : "Hide description")
    : (locale.startsWith("zh") ? "添加描述" : "Add description");
  return <>
    {host && createPortal(
      <button className="focus-ring u-colors flex items-center gap-1 rounded-control px-1 py-0.5 text-sm text-muted hover:bg-surface-2"
        type="button" aria-expanded={visible} onClick={() => {
          setVisible(!visible);
          try { localStorage.setItem(key, visible ? "off" : "on"); } catch { /* Session only. */ }
          if (!visible) requestAnimationFrame(() => input.current?.focus());
        }}>
        <Info className="size-4"/>{label}
      </button>, host
    )}
    <textarea ref={input} hidden={!visible} className="db-description focus-ring" rows={1} maxLength={500}
      aria-label={t(locale, "descriptionLabel")} placeholder={t(locale, "addDescription")} defaultValue={text}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") { event.preventDefault(); event.currentTarget.value = text; event.currentTarget.blur(); }
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.currentTarget.blur();
      }} onBlur={event => save(event.currentTarget.value)}/>
  </>;
}
