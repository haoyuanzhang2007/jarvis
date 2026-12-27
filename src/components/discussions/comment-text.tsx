import { Paperclip } from "lucide-react";
import { splitCommentFiles } from "@/lib/comment-files";
import { CommentAttachments } from "./attachments";
import { PageGlyph } from "../page-glyph";
import { useWorkspacePages } from "../workspace-pages";
import { agentMention } from "@/lib/discussion-agent";
import { cn } from "@/lib/utils";
import { contentDirProps } from "@/lib/bidi";
import { sanitizeHref } from "@/lib/validation";
import {
  commentMentionHref,
  parseCommentBody,
  parseCommentMentionTarget,
  toPlainText,
  type CommentSegment,
} from "@/lib/comment-body";

function commentSegments(body: string, target?: string) {
  const mention = target && agentMention(body, target);
  const segments: CommentSegment[] =
    mention && !mention.skillPageId
      ? [
          ...parseCommentBody(body.slice(0, mention.from)),
          { type: "mention", value: mention.label, id: "agent:primary" },
          ...parseCommentBody(body.slice(mention.to)),
        ]
      : parseCommentBody(body);
  return segments;
}

function PageReference({ id, fallback }: { id: string; fallback: string }) {
  const page = useWorkspacePages().get(id);
  return (
    <span className="disc-ref">
      <PageGlyph icon={page?.icon} type={page?.type} />
      <bdi>{page?.title || fallback}</bdi>
    </span>
  );
}

/** The margin is already a button. Keep mentions recognisable there without
 * nesting a second interactive control or turning raw links into navigation. */
export function CommentExcerpt({
  body,
  target,
}: {
  body: string;
  target?: string;
}) {
  const { text, files } = splitCommentFiles(body);
  return (
    <>
      {commentSegments(text, target).map((segment, index) => {
        if (segment.type !== "mention") return segment.value;
        const parsed = parseCommentMentionTarget(segment.id);
        if (parsed.kind === "page")
          return (
            <PageReference
              key={index}
              id={parsed.id}
              fallback={segment.value}
            />
          );
        return (
          <bdi
            key={index}
            className={
              segment.id.startsWith("agent:") ? "disc-name" : undefined
            }
          >
            @{segment.value}
          </bdi>
        );
      })}
      {!!files.length && (
        <span className="disc-file-excerpt">
          <Paperclip aria-hidden />
          <bdi>{files[0].name}</bdi>
          {files.length > 1 && " +" + (files.length - 1)}
        </span>
      )}
    </>
  );
}

/**
 * Render a stored comment body: split it with {@link parseCommentBody} so
 * `@[Label](userId)` mentions become chips, bare URLs become links and
 * `:shortcode:` tokens become their glyph, while everything else stays literal
 * text. Bodies with no rich segments take the canonical {@link toPlainText}
 * path. Presentation only — the wire body is never rewritten.
 */
export function CommentBody({
  body,
  target,
  slug = "",
  workspaceId,
  locale = "en",
  className,
}: {
  body: string;
  target?: string;
  slug?: string;
  workspaceId?: string;
  locale?: string;
  className?: string;
}) {
  const { text, files } = workspaceId
    ? splitCommentFiles(body, workspaceId)
    : { text: body, files: [] };
  const segments = commentSegments(text, target);
  const rich = segments.some((segment) => segment.type !== "text");
  // A comment can be written in any script (or mix two). Give the paragraph
  // its own base direction so an Arabic body inside the English UI — and an
  // English body inside `ar` — keeps its punctuation on the authored side.
  const direction = contentDirProps(body);
  return (
    <p
      dir={direction.dir}
      className={cn("whitespace-pre-wrap", direction.className, className)}
    >
      {rich
        ? segments.map((segment, index) => (
            <CommentSegmentView key={index} segment={segment} slug={slug} />
          ))
        : toPlainText(segments)}
      <CommentAttachments locale={locale} files={files} />
    </p>
  );
}

/** One parsed segment: a mention chip, an external link, an emoji or raw text. */
function CommentSegmentView({
  segment,
  slug,
}: {
  segment: CommentSegment;
  slug: string;
}) {
  switch (segment.type) {
    case "mention": {
      if (segment.id.startsWith("agent:"))
        return <bdi className="disc-name">@{segment.value}</bdi>;
      const href = commentMentionHref(segment.id, slug);
      const target = parseCommentMentionTarget(segment.id);
      if (target.kind === "date")
        return <time dateTime={target.id} title={target.id.replace("T", " ")} className="disc-date">@{segment.value}</time>;
      const chip =
        target.kind === "page" ? (
          <PageReference id={target.id} fallback={segment.value} />
        ) : (
          <span className="rounded-chip bg-surface-2 px-1 font-medium text-fg">
            <bdi>@{segment.value}</bdi>
          </span>
        );
      return href ? (
        <a
          href={href}
          className="focus-ring rounded-chip underline-offset-2 hover:underline"
        >
          {chip}
        </a>
      ) : (
        chip
      );
    }
    case "link": {
      // `parseCommentBody` only yields http(s)/www links; `sanitizeHref` is the
      // same scheme gate the renderer/markdown use, and `www.` needs a scheme.
      const href = sanitizeHref(
        /^www\./i.test(segment.value)
          ? `https://${segment.value}`
          : segment.value,
      );
      return href ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer noopener"
          className="text-accent underline underline-offset-2"
        >
          <bdi>{segment.value}</bdi>
        </a>
      ) : (
        <span>{segment.value}</span>
      );
    }
    case "emoji":
      return (
        <span
          role="img"
          aria-label={`:${segment.id}:`}
          title={`:${segment.id}:`}
        >
          {segment.value}
        </span>
      );
    default:
      return <>{segment.value}</>;
  }
}
