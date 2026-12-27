"use client";

import { useRef, useState } from "react";

/** Leave the intercepted route only after Radix has finished the exit.
 * Navigation from a link inside the window can also unmount its focus scope.
 * Only a deliberate dismissal should move the browser back. */
export function useRouteDialog(onDismiss: () => void) {
  const [open, setOpen] = useState(true);
  const closingAt = useRef<string | null>(null);
  function onOpenChange(next: boolean) {
    closingAt.current = next ? null : window.location.href;
    setOpen(next);
  }
  function onCloseAutoFocus() {
    const original = closingAt.current;
    closingAt.current = null;
    if (original === window.location.href) onDismiss();
  }
  return { open, onOpenChange, onCloseAutoFocus };
}
