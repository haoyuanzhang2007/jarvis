"use client";

import dynamic from "next/dynamic";
import { useRef, useState, type MouseEvent } from "react";
import { Loader2 } from "lucide-react";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { t } from "@/lib/i18n";
import { parsePageIcon } from "@/lib/page-icon";
import { coverCss, type StoredCover } from "@/lib/page-cover";

const PageDecorationPicker = dynamic(
  () => import("@/components/page-decoration-picker").then(mod => mod.PageDecorationPicker),
  {
    ssr: false,
    loading: () => <div role="status" className="flex h-32 items-center justify-center text-muted"><Loader2 className="size-5 animate-spin" /></div>,
  },
);

/** Both a full document and a database peek anchor to the clicked button. */
export function usePageDecorations(canEdit: boolean) {
  const [picker, setPicker] = useState<"icon" | "cover" | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerAnchor = useRef<HTMLButtonElement | null>(null);
  const showPickerAt = (kind: "icon" | "cover", button: HTMLButtonElement) => {
    if (!canEdit) return;
    const same = pickerAnchor.current === button;
    // Adding the first icon replaces the small Add button with a large icon.
    // Follow its live anchor so the picker stays below the icon as the title moves.
    const heading = button.closest(".document-heading");
    pickerAnchor.current = button;
    if (kind === "icon" && heading && !button.classList.contains("document-icon")) {
      requestAnimationFrame(() => {
        const icon = heading.querySelector<HTMLButtonElement>(".document-icon");
        if (icon && pickerAnchor.current === button) pickerAnchor.current = icon;
      });
    }
    setPicker(kind);
    setPickerOpen(current => !same || !current);
  };
  const showPicker = (kind: "icon" | "cover", event: MouseEvent<HTMLButtonElement>) =>
    showPickerAt(kind, event.currentTarget);
  return { picker, pickerOpen, pickerAnchor, showPicker, showPickerAt, setPickerOpen };
}

export function PageDecorationPopover({ callout, controls, workspaceId, locale, icon, storedCover, pickIcon, pickCover, localOnly }: {
  localOnly?: boolean;
  callout?:boolean;
  controls: ReturnType<typeof usePageDecorations>;
  workspaceId: string;
  locale: string;
  icon: string | null;
  storedCover: StoredCover | null;
  pickIcon: (value: string | null) => void;
  pickCover: (value: string | null) => void;
}) {
  const { picker, pickerOpen, pickerAnchor, setPickerOpen } = controls;
  const pickerEscape = useRef(false);
  if (!picker) return null;
  return (
    <Popover key={picker} open={pickerOpen} onOpenChange={setPickerOpen}>
      <PopoverAnchor virtualRef={pickerAnchor} />
      <PopoverContent className="page-decoration-picker" data-kind={picker}
        aria-label={t(locale, picker === "icon" ? "pickAnIcon" : "pickACover")}
        align={picker === "icon" ? "center" : storedCover ? "end" : "start"} sideOffset={6}
        alignOffset={picker === "cover" && storedCover ? -94 : 0} collisionPadding={12} sticky="always"
        onOpenAutoFocus={event => {
          if (picker === "icon" && parsePageIcon(icon).kind !== "image") event.preventDefault();
        }}
        onInteractOutside={event => {
          if (event.target instanceof Node && pickerAnchor.current?.contains(event.target)) event.preventDefault();
        }}
        onEscapeKeyDown={() => { pickerEscape.current = true; }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (pickerEscape.current) pickerAnchor.current?.focus({ preventScroll: true });
          pickerEscape.current = false;
        }}>
        <PageDecorationPicker callout={callout} localOnly={localOnly}
          kind={picker}
          value={picker === "icon" ? icon : storedCover ? coverCss(storedCover.value) : null}
          onSelect={picker === "icon" ? pickIcon : pickCover}
          workspaceId={workspaceId}
          locale={locale}
        />
      </PopoverContent>
    </Popover>
  );
}
