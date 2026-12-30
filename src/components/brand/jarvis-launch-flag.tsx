"use client";

import * as React from "react";

// WebKit can paint the streamed page before CSS :target resolves. This
// script must run before the first visible element, not in an effect.
const launchFlag = `if(location.hash==='#jarvis-launch'){
  const root=document.documentElement;
  root.dataset.jarvisLaunch='1';
  root.style.setProperty('--launch-phase',-(Date.now()%2900)+'ms');
}`;

export function JarvisLaunchFlag({ nonce }: { nonce: string }) {
  // The parser retains script.nonce but hides the attribute from getAttribute.
  // Match that DOM on hydration while keeping the request nonce in the HTML.
  return <script nonce={typeof window === "undefined" ? nonce : ""}>{launchFlag}</script>;
}
