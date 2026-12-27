"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useMenuPresence } from "./menu-presence";
import { createPortal } from "react-dom";
import { Check, ChevronRight, type LucideIcon } from "lucide-react";
import { Z } from "@/lib/design-tokens";

export type ActionChoice = {
  key: string;
  label: string;
  detail?: string | null;
  checked?: boolean;
  disabled?: boolean;
  href?: string;
  font?: string;
  toggle?: boolean;
  icon?: LucideIcon;
  branch?: ActionBranch | null;
  onSelect?: () => void;
};
export type ActionBranch = {
  label: string;
  width?: number;
  sections: { label?: string; entries: ActionChoice[] }[];
};

type Props = {
  id: string;
  spec: ActionBranch;
  anchor?: HTMLElement | null;
  takeFocus: boolean;
  depth?: number;
  closing?: boolean;
  back: () => void;
  onEnter: () => void;
};

/** The trigger may be inside a scrolling menu. Keep its child anchored
 * to the visible row, including after a window resize or locale change. */
export function ActionFlyout({
  id,
  spec,
  anchor,
  takeFocus,
  back,
  onEnter,
  depth = 1,
  closing = false,
}: Props) {
  const surface = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLButtonElement>());
  const [active, setActive] = useState<string>();
  const [child, reveal] = useState<{ key: string; focus: boolean }>();
  const delay = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = useCallback(() => clearTimeout(delay.current), []);
  useEffect(() => cancel, [cancel]);
  const entries = spec.sections.flatMap((group) => group.entries);
  const enabled = entries.filter((entry) => !entry.disabled);
  const shown = useMenuPresence(closing ? undefined : child);
  const branch = entries.find((entry) => entry.key === shown?.key);
  const first = enabled[0]?.key;
  const width = spec.width ?? 240;
  useLayoutEffect(() => {
    const panel = surface.current;
    if (!panel || !anchor) return;
    const place = () => {
      const trigger = anchor.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const canFitLeft = trigger.left >= panel.offsetWidth + 8;
      const parentSide = anchor
        .closest(".action-flyout")
        ?.getAttribute("data-side");
      const left =
        canFitLeft &&
        (parentSide === "left" ||
          trigger.right + panel.offsetWidth > vw - 8 ||
          document.dir === "rtl");
      // Use layout dimensions, independent of the entrance transition.
      const x = left ? trigger.left - panel.offsetWidth : trigger.right;
      const center = trigger.y + trigger.height / 2;
      const y = Math.max(
        8,
        Math.min(center - panel.offsetHeight / 2, vh - 8 - panel.offsetHeight),
      );
      panel.style.left =
        Math.round(Math.max(8, Math.min(x, vw - 8 - panel.offsetWidth))) + "px";
      panel.style.top = Math.round(y) + "px";
      panel.style.transformOrigin =
        (left ? "right " : "left ") + Math.max(0, center - y) + "px";
      panel.dataset.side = left ? "left" : "right";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    observer.observe(anchor);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, width]);

  useLayoutEffect(() => {
    if (!takeFocus || !first) return;
    nodes.current.get(first)?.focus({ preventScroll: true });
  }, [takeFocus, first]);
  const choose = (entry: ActionChoice, focus: boolean) => {
    cancel();
    if (entry.disabled) return;
    setActive(entry.key);
    if (entry.branch) reveal({ key: entry.key, focus });
    else {
      reveal(undefined);
      entry.onSelect?.();
    }
  };
  const onKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    // A nested portal's event also bubbles through its parent in React.
    if (
      !(event.target instanceof Element) ||
      event.target.closest('[role="menu"]') !== event.currentTarget
    )
      return;
    const key = event.key;
    const index = enabled.findIndex((item) => item.key === active);
    const selected = enabled[index];
    const enter = key === (document.dir === "rtl" ? "ArrowLeft" : "ArrowRight");
    const leave = key === (document.dir === "rtl" ? "ArrowRight" : "ArrowLeft");
    if (key === "Escape" || (leave && !selected?.font)) {
      event.preventDefault();
      event.stopPropagation();
      back();
      anchor?.focus({ preventScroll: true });
      return;
    }
    if (enter && selected?.branch) {
      event.preventDefault();
      event.stopPropagation();
      choose(selected, true);
      return;
    }
    let next = index;
    if (key === "Home") next = 0;
    else if (key === "End") next = enabled.length - 1;
    else if (key === "ArrowDown" || (key === "Tab" && !event.shiftKey)) next++;
    else if (key === "ArrowUp" || key === "Tab") next--;
    else if (selected?.font && (enter || leave)) {
      if (leave && !enabled[index - 1]?.font) {
        event.preventDefault();
        event.stopPropagation();
        back();
        anchor?.focus({ preventScroll: true });
        return;
      }
      next += enter ? 1 : -1;
    } else return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
    reveal(undefined);
    const move = enabled[(next + enabled.length) % enabled.length];
    if (move) nodes.current.get(move.key)?.focus();
  };

  if (!anchor) return null;
  return createPortal(
    <div
      ref={surface}
      id={id}
      role="menu"
      data-actions-surface=""
      data-closing={closing || undefined}
      inert={closing}
      aria-hidden={closing || undefined}
      aria-label={spec.label}
      tabIndex={-1}
      className="action-flyout surface-raised scrollbar-thin"
      style={{ position: "fixed", width, zIndex: Z.popover + depth }}
      onKeyDown={onKeys}
      onPointerEnter={onEnter}
    >
      {spec.sections.map((section, i) => (
        <div
          key={i}
          role="group"
          aria-label={section.label}
          data-fonts={section.entries.at(0)?.font ? true : undefined}
        >
          {section.label && <p>{section.label}</p>}
          {section.entries.map((entry) => {
            const Icon = entry.icon;
            const opened = !closing && child?.key === entry.key;
            return (
              <button
                key={entry.key}
                type="button"
                ref={(el) => {
                  if (el) nodes.current.set(entry.key, el);
                  else nodes.current.delete(entry.key);
                }}
                data-action={entry.key}
                data-font={entry.font}
                className="focus-ring"
                role={
                  entry.toggle
                    ? "menuitemcheckbox"
                    : entry.checked !== undefined
                      ? "menuitemradio"
                      : "menuitem"
                }
                aria-checked={entry.checked}
                aria-label={entry.label}
                aria-haspopup={entry.branch ? "menu" : undefined}
                aria-expanded={entry.branch ? opened : undefined}
                aria-controls={opened ? id + "-nested" : undefined}
                data-active={active === entry.key || undefined}
                disabled={entry.disabled}
                tabIndex={-1}
                onFocus={() => setActive(entry.key)}
                onPointerEnter={(event) => {
                  if (event.pointerType !== "mouse") return;
                  cancel();
                  setActive(entry.key);
                  if (opened) return;
                  delay.current = setTimeout(
                    () => {
                      reveal(
                        entry.branch
                          ? { key: entry.key, focus: false }
                          : undefined,
                      );
                    },
                    child ? 134 : 84,
                  );
                }}
                onClick={() => choose(entry, true)}
              >
                {Icon && <Icon aria-hidden />}
                {entry.font && <b aria-hidden>Ag</b>}
                <span>{entry.label}</span>
                {!!entry.detail && <small>{entry.detail}</small>}
                {entry.toggle ? (
                  <i className="action-switch" aria-hidden />
                ) : entry.branch ? (
                  <ChevronRight className="action-more" aria-hidden />
                ) : entry.checked && !entry.font ? (
                  <Check aria-hidden />
                ) : null}
              </button>
            );
          })}
        </div>
      ))}
      {branch?.branch && (
        <ActionFlyout
          key={branch.key}
          id={id + "-nested"}
          anchor={nodes.current.get(branch.key)}
          spec={branch.branch}
          takeFocus={!closing && !!child?.focus}
          closing={closing || !child}
          depth={depth + 1}
          back={() => reveal(undefined)}
          onEnter={() => {
            cancel();
            onEnter();
            setActive(branch.key);
          }}
        />
      )}
    </div>,
    document.body,
  );
}
