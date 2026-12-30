"use client";

import { keepOpenDuringComposition } from "./use-composed-input";

import { useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  CircleArrowDown,
  Crop,
  Ellipsis,
  ExternalLink,
  Fullscreen,
  ImageDown,
  LetterText,
  Link,
  MessageSquarePlus,
  PanelBottom,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem as Item,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { t } from "@/lib/i18n";
import { toast } from "sonner";
import type { MediaAlign } from "@/lib/media";

const aligns = [
  { value: "left", labelKey: "imageAlignLeft", Icon: AlignLeft },
  { value: "center", labelKey: "imageAlignCenter", Icon: AlignCenter },
  { value: "right", labelKey: "imageAlignRight", Icon: AlignRight },
] as const;
type Props = {
  kind: string;
  locale: string;
  align: MediaAlign;
  wide: boolean;
  fileName: string;
  href: string | null;
  alt: string;
  setAlt: (value: string) => void;
  setAlign: (v: MediaAlign) => void;
  editCaption: () => void;
  comment?: () => void;
  show: (mode: "crop" | "preview") => void;
  remove: () => void;
  replace?: () => void;
};
export function MediaControls({
  kind,
  locale,
  align,
  wide,
  href,
  fileName,
  alt,
  setAlt,
  setAlign,
  editCaption,
  comment,
  show,
  remove,
  replace,
}: Props) {
  const [draft, setDraft] = useState<string>();
  const zh = locale.startsWith("zh");
  const caption = t(locale, "imageCaptionAria");
  const alignment = t(locale, "imageAlignmentAria");
  const Align = aligns.find((a) => a.value === align)!.Icon;
  const original = zh ? "查看原始文件" : "View original";
  const download = zh ? "下载" : "Download";
  const menu = zh ? "媒体操作" : "Media options";
  const altTitle =
    kind === "image" ? t(locale, "imageAltText") : t(locale, "rename");
  const copy = async () => {
    if (!href) return;
    try {
      await navigator.clipboard.writeText(new URL(href, location.href).href);
      toast.success(zh ? "链接已复制" : "Link copied");
    } catch {
      toast.error(zh ? "无法复制链接" : "Unable to copy link");
    }
  };
  // Radix restores focus to the dropdown trigger after the exit animation.
  // Opening the next surface earlier causes it to immediately lose focus.
  const pending = useRef<(() => void) | null>(null);
  const later = (action: () => void) => () => {
    pending.current = action;
  };
  return (
    <div
      className="media-buttons"
      data-active={draft !== undefined || undefined}
      contentEditable={false}
      role="group"
      aria-label={menu}
      onMouseDown={(event) => event.stopPropagation()}
    >
      {!wide && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="focus-ring"
              aria-label={alignment}
              title={alignment}
            >
              <Align />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="media-options" align="end">
            {aligns.map(({ value, labelKey, Icon }) => (
              <Item
                key={value}
                data-testid={"image-align-" + value}
                onSelect={() => setAlign(value)}
              >
                <Icon />
                {t(locale, labelKey)}
                {align === value && <Check className="ms-auto" />}
              </Item>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {comment && (
        <button
          type="button"
          className="focus-ring"
          title={zh ? "批注图片" : "Comment on image"}
          aria-label={zh ? "批注图片" : "Comment on image"}
          onClick={comment}
        >
          <MessageSquarePlus />
        </button>
      )}
      <button
        type="button"
        className="focus-ring"
        title={caption}
        aria-label={caption}
        onClick={editCaption}
      >
        <PanelBottom />
      </button>
      {href && (
        <a
          className="focus-ring"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          download={fileName}
          aria-label={download}
          title={download}
        >
          <CircleArrowDown />
        </a>
      )}
      <Popover
        open={draft !== undefined}
        onOpenChange={(open) => {
          if (!open) setDraft(undefined);
        }}
      >
        <PopoverAnchor asChild>
          <span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className="focus-ring"
                  type="button"
                  aria-label={menu}
                  title={menu}
                >
                  <Ellipsis />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                className="media-options"
                align="end"
                onCloseAutoFocus={(event) => {
                  const action = pending.current;
                  pending.current = null;
                  if (!action) return;
                  event.preventDefault();
                  action();
                }}
              >
                {kind === "image" && (
                  <>
                    <Item onSelect={later(() => show("preview"))}>
                      <Fullscreen />
                      {zh ? "全屏" : "Full screen"}
                      <kbd>{zh ? "空格" : "Space"}</kbd>
                    </Item>
                    <Item onSelect={later(() => show("crop"))}>
                      <Crop />
                      {zh ? "裁剪图片" : "Crop image"}
                    </Item>
                  </>
                )}
                <Item onSelect={later(() => setDraft(alt))}>
                  <LetterText />
                  {altTitle}
                </Item>
                {replace && (
                  <Item onSelect={later(replace)}>
                    <ImageDown />
                    {zh ? "替换" : "Replace"}
                  </Item>
                )}
                {href && (
                  <>
                    <DropdownMenuSeparator />
                    <Item asChild>
                      <a href={href} target="_blank" rel="noreferrer noopener">
                        <ExternalLink />
                        {original}
                      </a>
                    </Item>
                    <Item onSelect={() => void copy()}>
                      <Link />
                      {t(locale, "copyLink")}
                    </Item>
                  </>
                )}
                <DropdownMenuSeparator />
                <Item onSelect={later(remove)} className="text-danger">
                  <Trash2 />
                  {t(locale, "delete")}
                </Item>
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        </PopoverAnchor>
        <PopoverContent
          onEscapeKeyDown={keepOpenDuringComposition}
          className="media-alt-pop"
          align="end"
          aria-label={altTitle}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (draft !== undefined) setAlt(draft.trim());
              setDraft(undefined);
            }}
          >
            <label>
              {altTitle}
              <input
                className="latent-image-alt focus-ring"
                placeholder={
                  kind === "image" ? t(locale, "imageAltPlaceholder") : ""
                }
                value={draft ?? ""}
                maxLength={1024}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.nativeEvent.isComposing || event.keyCode === 229)
                  )
                    event.preventDefault();
                }}
              />
            </label>
            <button type="submit" className="focus-ring">
              {t(locale, "save")}
            </button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
