"use client";

import type { Node as PMNode } from "@tiptap/pm/model";
import { Ban, Check } from "lucide-react";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { desktopLabel } from "@/lib/desktop-locale";
import { t } from "@/lib/i18n";
import { hueEdge, hueInk } from "@/lib/palette";
import {
  BLOCK_COLOR_CATALOGUE,
  type BlockColorEntry,
} from "./extensions/block-colors";
import { readPaint } from "./repeat-paint";

const names: Record<string, Parameters<typeof t>[1]> = {
  Default: "colorDefault",
  Gray: "colorGray",
  Brown: "colorBrown",
  Orange: "colorOrange",
  Yellow: "colorYellow",
  Green: "colorGreen",
  Blue: "colorBlue",
  Purple: "colorPurple",
  Pink: "colorPink",
  Red: "colorRed",
};

export function blockPaintOptions(node?: PMNode | null) {
  const mark = node?.type.schema.marks.textStyle;
  let text = !!(node?.isTextblock && mark && node.type.allowsMarkType(mark));
  if (node && !node.isLeaf && !node.isTextblock && mark) {
    node.descendants((child) => {
      if (text) return false;
      if (child.isTextblock && child.type.allowsMarkType(mark)) text = true;
      return !text;
    });
  }
  return { text, background: !!node && "blockColor" in node.attrs };
}

function commonInk(node: PMNode) {
  let ink: string | null | undefined;
  let mixed = false;
  node.descendants((child) => {
    if (mixed) return false;
    if (!child.isText) return;
    const next =
      child.marks.find((m) => m.type.name === "textStyle")?.attrs.color ?? null;
    if (ink === undefined) ink = next;
    else if (ink !== next) mixed = true;
  });
  return mixed ? undefined : (ink ?? null);
}

export function BlockColorMenu({
  node,
  options,
  isMac,
  locale,
  onPickText,
  onPickBackground,
  onClearHighlight,
}: {
  node?: PMNode;
  options?: ReturnType<typeof blockPaintOptions>;
  isMac?: boolean;
  locale: string;
  onPickText: (value: string | null) => void;
  onPickBackground: (value: string | null) => void;
  onClearHighlight: () => void;
}) {
  const { text, background } = options ?? (node
    ? blockPaintOptions(node)
    : { text: true, background: true });
  const ink = node && text ? commonInk(node) : undefined;
  const recent = readPaint();
  const last =
    recent.hue && BLOCK_COLOR_CATALOGUE.find((c) => c.hue === recent.hue);
  const useText = recent.kind === "text";
  function row(color: BlockColorEntry, foreground: boolean, shortcut = false) {
    const { hue, tint } = color;
    const value = hue ? hueInk(hue) : null;
    const name = t(locale, names[color.label]);
    const caption = foreground
      ? name
      : /^(en|zh)/.test(locale)
        ? desktopLabel(locale, color.label + " background")
        : name + " " + t(locale, "backgroundLabel");
    const active = foreground
      ? ink === value
      : node?.attrs.blockColor === color.value;
    return (
      <DropdownMenuItem
        className="focus-ring"
        key={color.label}
        textValue={caption}
        aria-label={caption}
        data-paint={foreground ? "text" : "background"}
        data-hue={hue ?? "default"}
        onSelect={() =>
          foreground ? onPickText(value) : onPickBackground(color.value)
        }
      >
        <span
          aria-hidden
          className="block-swatch"
          style={{
            background: foreground ? "transparent" : tint,
            color: foreground && value ? value : undefined,
            borderColor: hue ? hueEdge(hue) : undefined,
          }}
        >
          {foreground ? "A" : null}
        </span>
        {caption}
        {shortcut ? (
          <kbd>{isMac ? "⌘⇧H" : "Ctrl+Shift+H"}</kbd>
        ) : (
          active && <Check className="ms-auto" aria-hidden />
        )}
      </DropdownMenuItem>
    );
  }
  return (
    <>
      {last && (useText ? text : background) && (
        <>
          <p>{desktopLabel(locale, "Recently used")}</p>
          {row(last, useText, true)}
          <DropdownMenuSeparator />
        </>
      )}
      {text && (
        <>
          <p>{t(locale, "textColor")}</p>
          {BLOCK_COLOR_CATALOGUE.map((c) => row(c, true))}
        </>
      )}
      {text && background && <DropdownMenuSeparator />}
      {background && (
        <>
          <p>
            {locale.startsWith("zh")
              ? "背景颜色"
              : locale.startsWith("en")
                ? "Background color"
                : t(locale, "backgroundLabel")}
          </p>
          {BLOCK_COLOR_CATALOGUE.map((c) => row(c, false))}
        </>
      )}
      {text && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="focus-ring" onSelect={onClearHighlight}>
            <Ban aria-hidden />
            {t(locale, "clearHighlight")}
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}
