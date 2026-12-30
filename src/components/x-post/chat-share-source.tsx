import { ArrowUpRight, ChevronUp } from "lucide-react";
import type { ReactNode } from "react";
import type { chatAttribution } from "@/lib/chat-import/share-link";

/** Keep the source outside the editable transcript, as for an X post.
 * The caller decides whether a private link is allowed in this view. */
export function ChatShareSource({
  source,
  messages,
  zh,
  info,
  collapse,
}: {
  source: ReturnType<typeof chatAttribution>;
  messages: unknown;
  zh: boolean;
  info?: ReactNode;
  collapse?: { label: string; controls: string; onClick: () => void };
}) {
  const title = source?.label.replace(/ · ChatGPT$/, "") || "ChatGPT";
  const count =
    typeof messages === "number" &&
    Number.isSafeInteger(messages) &&
    messages > 0
      ? messages + (zh ? " 条消息" : messages === 1 ? " message" : " messages")
      : "";
  const original = zh ? "查看原对话" : "View original";
  return (
    <div className="x-post-source chat-share-header" contentEditable={false}>
      <div className="x-post-byline">
        <span className="x-post-avatar chat-share-avatar" aria-hidden />
        <div className="chat-share-name">
          <strong title={title} dir="auto">
            {title}
          </strong>
          <div className="chat-share-meta">
            {title !== "ChatGPT" && <span>ChatGPT</span>}
            {count && <span>{count}</span>}
            {info}
          </div>
        </div>
        {collapse && (
          <button
            type="button"
            className="x-post-collapse focus-ring"
            onClick={collapse.onClick}
            aria-label={collapse.label}
            title={collapse.label}
            aria-controls={collapse.controls}
          >
            <ChevronUp size={17} aria-hidden />
          </button>
        )}
        {source && (
          <a
            className="x-post-link chat-share-link focus-ring"
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            aria-label={original}
            title={original}
          >
            <span>{original}</span>
            <ArrowUpRight size={14} aria-hidden />
          </a>
        )}
      </div>
    </div>
  );
}
