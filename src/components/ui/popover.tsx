"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { cn } from "@/lib/utils";
import { useFloatingHost } from "@/components/ui/floating-layer";
import { Z } from "@/lib/design-tokens";
import {
  OVERLAY_COLLISION_PADDING,
  OVERLAY_SIDE_OFFSET,
  overlayMotionClasses,
} from "@/components/ui/dropdown-menu";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverClose = PopoverPrimitive.Close;
export const PopoverAnchor = PopoverPrimitive.Anchor;

export function PopoverContentImpl({
  className,
  style,
  align = "start",
  sideOffset = OVERLAY_SIDE_OFFSET,
  collisionPadding = OVERLAY_COLLISION_PADDING,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Content
      align={align}
      sideOffset={sideOffset}
      avoidCollisions
      collisionPadding={collisionPadding}
      className={cn(
        "surface-raised w-72 p-3 text-sm text-fg outline-none",
        overlayMotionClasses("menu"),
        className,
      )}
      style={{ zIndex: Z.popover, ...style }}
      // Radix restores the trigger on a timer after the exit animation. A
      // newer editor can already have the caret by then. Keep explicit
      // caller policies (below) and the normal Escape return to the trigger.
      onCloseAutoFocus={(event) => {
        if (document.activeElement?.matches("input, textarea, select, [contenteditable=true]")) {
          event.preventDefault();
        }
      }}
      {...props}
    />
  );
}

export function PopoverContent({
  className,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  const host = useFloatingHost();
  return (
    <PopoverPrimitive.Portal container={host ?? undefined}>
      <PopoverContentImpl className={className} {...props} />
    </PopoverPrimitive.Portal>
  );
}
