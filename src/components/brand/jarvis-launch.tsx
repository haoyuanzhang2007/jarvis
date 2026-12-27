import * as React from "react";
import { JarvisMark } from "./jarvis-mark";

// Once the real workspace is interactive, the progress line becomes the
// title of a small paper note. No placeholder page or editor is mounted.
function ReadyNote() {
  return (
    <svg className="launch-note" viewBox="0 0 200 140" fill="none" aria-hidden="true" focusable="false">
      <g stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path className="launch-leaf" d="M27 6H159L184 31V116Q184 126 174 126H26Q16 126 16 116V16Q16 6 27 6Z" />
        <path className="launch-fold" d="M159 6V23Q159 31 167 31H184Z" />
        <g className="launch-writing" strokeWidth="4">
          <path d="M39 53H158" />
          <path d="M39 70H123" />
          <path d="M70 99H144" />
        </g>
        <rect className="launch-box" x="38" y="89" width="19" height="19" rx="4" />
        <path className="launch-check" d="M41 98L48 104Q55 92 65 84" strokeWidth="4.5" />
      </g>
    </svg>
  );
}

/**
 * The shell has no JS framework or web server at startup. desktop:icons
 * renders its initial frame from this same drawing and layout. The first
 * workspace document can then continue the progress at the same position.
 */
export function JarvisLaunch({ shell = false, zh = false }: { shell?: boolean; zh?: boolean }) {
  return (
    <section id="jarvis-launch" data-step={shell ? 0 : 4} aria-label="Jarvis">
      <div className="launch-content">
        <JarvisMark className="launch-face" size={176} />
        {!shell && <ReadyNote />}
        <div className="launch-name">Jarvis</div>
        <div className="launch-meter" role="progressbar" aria-labelledby="launch-label"
          aria-valuemin={0} aria-valuemax={6} aria-valuenow={shell ? 0 : 4}>
          <div />
        </div>
        <div id="launch-label" role="status" aria-atomic="true">
          {shell ? "Starting up" : zh ? "正在载入工作区" : "Opening workspace"}
        </div>
      </div>
    </section>
  );
}
