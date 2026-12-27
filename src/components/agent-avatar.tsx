import { JarvisMark, type JarvisMotion } from "./brand/jarvis-mark";
import type { Accessory } from "@/lib/agent-profile";

/** Small two-tone drawings, sized relative to the same mark in the composer,
 * the preferences panel and the workspace corner. */
export function Ornament({ item }: { item: Accessory }) {
  const red = "#ef6852",
    yellow = "#ffcd58",
    blue = "#92bde9",
    pink = "#f1aaba",
    ink = "#252421",
    cream = "#fffaf0";
  const drawing = () => {
    switch (item) {
      case "none":
        return (
          <g stroke="currentColor" opacity=".48">
            <circle cx="24" cy="24" r="12" />
            <path d="m15 33 18-18" />
          </g>
        );
      case "pencil":
        return (
          <g transform="rotate(-38 24 24)">
            <rect fill={red} x="17.5" y="10" width="13" height="30" rx="2" />
            <path d="m17.5 11 6.5-9 6.5 9-4 2-3-2.5-3 2.5z" fill={cream} />
            <path d="m22 5 2-3 2 3z" fill={ink} />
            <path d="M21 14v20m6-20v20" />
            <rect x="17.5" y="34" width="13" height="9" rx="4" fill="#dedbd5" />
            <circle cx="24" cy="38.5" r="1.2" fill={ink} />
          </g>
        );
      case "flower":
        return (
          <>
            <path d="M28 22q-7 8-9 23" strokeWidth="2.4" />
            <path d="M21 37q-10 0-8-8 8 2 8 8Z" fill="#a1c669" />
            <path
              d="M18 12C17 2 30 0 31 11c10-6 15 9 5 11 10 8-3 17-9 8-2 10-17 7-13-4C1 23 9 10 18 12Z"
              fill={pink}
            />
            <circle cx="24" cy="20" r="3" fill={yellow} />
          </>
        );
      case "hat":
        return (
          <g transform="rotate(9 24 24)">
            <path d="M6 31q2-21 17-20c10 0 16 6 18 21z" fill={red} />
            <path d="M9 27q15-5 30 0l2 5-35 1z" fill={yellow} />
            <path d="M2 33q5-4 21-4 17 0 22 5l-3 3-39-1z" fill={red} />
            <path d="M24 11q-4 4-3 12" />
            <circle cx="28" cy="20" r="3.5" fill={yellow} />
          </g>
        );
      case "scarf":
        return (
          <g transform="rotate(10 24 24)">
            <path d="M32 25l10 14-8 3-13-17" fill={blue} />
            <path d="m31 37 8-3" stroke="#fff" strokeWidth="4" />
            <path d="M3 14q21-2 40 2l-1 11Q23 24 4 26Z" fill={cream} />
            <path
              d="m11 15-1 9m13-9-1 9m13-8-1 9"
              stroke="#428fdc"
              strokeWidth="6"
            />
          </g>
        );
      case "glasses":
        return (
          <>
            <path
              d="M1 18q10-4 19-1l1 9c-4 10-17 6-18-1Zm24 0q9-5 21 0l-2 8c-2 8-16 9-18-1Z"
              fill="#292d36"
            />
            <path
              d="m20 20q2-2 6 0M6 22l4-3m20 3 4-3"
              stroke={cream}
              strokeWidth="2"
            />
          </>
        );
      case "duck":
        return (
          <>
            <path
              d="M8 23a9 9 0 1 1 15-4q3 3 9 1l8-3q6 13-3 20c-8 7-30 3-30-7l5-6Z"
              fill={yellow}
            />
            <path d="M8 16q-1 2-5 2-2 4 6 5l4-3Z" fill={red} />
            <circle cx="13.5" cy="15" r="1.4" fill={ink} />
            <path d="M22 29q8 4 13-1" stroke="#c98b26" />
          </>
        );
      case "cat":
        return (
          <>
            <path
              d="m8 24 3-16 10 8 7-.4 10-8 1 15c8 15-6 18-15 18C11 41 3 36 8 24Z"
              fill={cream}
            />
            <path d="M14 25q2-3 5 0m10 0q2-3 5 0m-12 3h4l-2 2zm2 2q-1 5-5 2m5-2q1 5 5 2M2 27l11 2M3 34l10-2m33-5-9 2m8 4-9-1" />
          </>
        );
      case "strawberry":
        return (
          <>
            <path
              d="M8 20C9 9 38 7 40 21 41 30 31 43 23 43 15 42 5 28 8 20Z"
              fill={red}
            />
            <path
              d="M17 14 9 7q9 0 11 2l5-6 3 6q3-3 11-1l-9 6 3 5-9-3-8 4Z"
              fill="#8bb96c"
            />
            <path
              d="M14 24v1m10-3v1m9 1v1m-14 5v1m10-1v1m-5 4v1"
              stroke={cream}
              strokeWidth="2.5"
            />
          </>
        );
      case "headphones":
        return (
          <>
            <path d="M5 27C4-4 44-4 43 27" strokeWidth="5" />
            <path d="M5 27C4-4 44-4 43 27" stroke={blue} strokeWidth="2" />
            <rect x="1" y="22" width="10" height="18" rx="4" fill={blue} />
            <rect x="37" y="22" width="10" height="18" rx="4" fill={blue} />
          </>
        );
      case "cap":
        return (
          <g transform="rotate(-10 24 24)">
            <path d="M5 31q2-18 16-18 16 0 16 18Z" fill={blue} />
            <path
              d="M21 13q8 3 8 17M5 31c15 0 28 7 41 3-7-6-18-6-41-3Z"
              fill="#5179bc"
            />
            <path d="M18 12h5" strokeWidth="3" />
            <path d="M16 20v6h5" stroke={cream} strokeWidth="3" />
          </g>
        );
      case "crown":
        return (
          <g transform="rotate(8 24 24)">
            <path d="M9 36 4 13l12 10 8-15 9 15 11-12-5 25Z" fill={yellow} />
            <path d="M9 32h30" />
            {[
              [4, 12],
              [24, 8],
              [44, 11],
            ].map(([x, y]) => (
              <circle key={x} cx={x} cy={y} r="2" fill={red} />
            ))}
          </g>
        );
      case "star":
        return (
          <path
            fill={yellow}
            d="m24 3 6 14 15 2-11 10 2 15-12-8-14 7 4-15L3 17l15-1Z"
          />
        );
      case "ribbon":
        return (
          <>
            <path
              d="M22 23 8 10C1 10 0 37 8 38L22 27l5 .5L40 38c7 1 8-25 1-27L27 22Z"
              fill={pink}
            />
            <path d="M12 21q7 3 11 3l14-3" />
            <rect x="19" y="18" width="10" height="12" rx="4" fill={red} />
          </>
        );
      case "mustache":
        return (
          <path
            fill="#916d54"
            d="M24 22c-6-12-15 5-22-1 0 12 15 16 22 6 11 14 21 2 22-6-7 6-16-11-22 1Z"
          />
        );
      case "sun":
        return (
          <>
            <path d="M24 2v6m0 32v6M2 24h6m32 0h6M8 8l5 5m22 22 5 5M8 40l5-5m22-22 5-5" />
            <circle cx="24" cy="24" r="12" fill={yellow} />
            <path d="M19 23v1m10-1v1m-9 4q4 4 8 0" />
          </>
        );
    }
  };
  return (
    <svg
      aria-hidden
      data-accessory={item}
      viewBox="0 0 48 48"
      stroke={ink}
      fill="none"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {drawing()}
    </svg>
  );
}

export function AgentAvatar({
  accessory = "none",
  compact = false,
  motion = "idle",
}: {
  accessory?: Accessory;
  compact?: boolean;
  motion?: JarvisMotion;
}) {
  return (
    <span className="agent-avatar" aria-hidden>
      <JarvisMark motion={motion} className={compact ? "size-6" : "agent-avatar-mark"} />
      {accessory !== "none" && <Ornament key={accessory} item={accessory} />}
    </span>
  );
}
