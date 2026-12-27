import Image from "next/image";
import { ArrowUpRight, ChevronUp, Quote } from "lucide-react";
import type { xPostLink } from "@/lib/x-post";
import { XPostMark } from "./mark";

export function XPostSource({
  link,
  attrs,
  locale,
  onCollapse,
}: {
  link: NonNullable<ReturnType<typeof xPostLink>>;
  attrs: Record<string, unknown>;
  locale: string;
  onCollapse?: () => void;
}) {
  const zh = locale.startsWith("zh");
  const name =
    typeof attrs.author === "string" && attrs.author.trim()
      ? attrs.author
      : link.handle;
  const avatar =
    typeof attrs.avatar === "string" &&
    /^\/api\/files\/[\w-]+\/[\w-]+\.(?:png|jpe?g|webp)$/i.test(attrs.avatar) &&
    attrs.avatar;
  const quoted = attrs.quoted === true;
  const stamp = new Date(
    typeof attrs.publishedAt === "string" ? attrs.publishedAt : "",
  );
  const date = Number.isNaN(stamp.getTime())
    ? ""
    : stamp.toLocaleString(zh ? "zh-CN" : "en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
  return (
    <div className="x-post-source" contentEditable={false}>
      {quoted && (
        <div className="x-post-quote">
          <Quote aria-hidden size={13} />
          {zh ? "引用的帖子" : "Quoted post"}
        </div>
      )}
      <div className="x-post-byline">
        <span className="x-post-avatar" aria-hidden>
          {avatar ? (
            <Image unoptimized src={avatar} alt="" width={40} height={40} />
          ) : (
            Array.from(name)[0]
          )}
        </span>
        <div className="x-post-author">
          <div>
            <strong dir="auto">{name}</strong>
            <span dir="ltr">@{link.handle}</span>
          </div>
          {date && <time dateTime={stamp.toISOString()}>{date}</time>}
        </div>
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            className="x-post-collapse focus-ring"
            aria-label={zh ? "收起长文" : "Collapse post"}
            title={zh ? "收起长文" : "Collapse post"}
          >
            <ChevronUp size={17} aria-hidden />
          </button>
        )}
        <a
          className="x-post-link focus-ring"
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
          aria-label={zh ? "在 X 查看原帖" : "View original post on X"}
        >
          <XPostMark width={13} height={13} />
          <span>{zh ? "查看原帖" : "View original"}</span>
          <ArrowUpRight aria-hidden size={14} />
        </a>
      </div>
    </div>
  );
}
