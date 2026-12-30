"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DUR, EASE } from "@/lib/design-tokens";
import {
  createdBookmark, prepareBookmarkPreview, readBookmarkPreview, REPLACE_BOOKMARK, requestBookmarkPreview, takeBookmarkPreview,
  type BookmarkDestination, type BookmarkDetails,
} from "../bookmark-preview";
import { BookmarkLink } from "@/components/bookmark-link";
import { toast } from "sonner";
import { LinkBlockActions,LinkBlockForm,changeCard,EmptyLinkBlock,linkBlockAttrs,useLinkEditing } from "../link-block-actions";
import { cardAddress } from "../link-block";
import { continueAfterBlock } from "../line-edit";
import { PdfAttachment } from "../pdf-attachment";
import { requestMediaReplacement, type MediaRequest } from "../media-insert";
import { separateEdit } from "../edit-history";
import { isCompositionKey } from "../use-composed-input";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { ExternalLink, MapPin, Pencil, Trash2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { EMBED_PROVIDER_IDS, embedMeta, hostOf, isHttpUrl, isSafePdfUrl, normalizeUrl } from "@/lib/embeds";
import {
  DEFAULT_ZOOM,
  isValidZoom,
  mapEmbedUrl,
  mapLinkUrl,
  type MapProvider,
} from "@/lib/map-embed";
import type { GeoValue } from "@/lib/geo";
import { classifyLink, normalizeLink } from "@/lib/link-check";
import {
  OEMBED_ALLOWED_HOSTS,
  discoverEndpoint,
  parseOEmbed,
  resolveMetadata,
  sanitizeEmbedHtml,
  type OEmbedData,
  type OpenGraphData,
  type ResolvedMetadata,
} from "@/lib/oembed";
import {
  parseGithubRefs,
  parseSlackRefs,
  unfurlPayload,
  type GithubRef,
  type SlackRef,
} from "@/lib/integration-links";
import { t } from "@/lib/i18n";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    bookmark: {
      setBookmark: (attrs?: { url?: string }) => ReturnType;
      setEmbed: (attrs?: { url?: string; provider?: string }) => ReturnType;
    };
    pdfPreview: {
      setPdfPreview: (attrs?: { url?: string; title?: string }) => ReturnType;
    };
    mapBlock: {
      setMapBlock: (attrs?: {
        lat?: number;
        lng?: number;
        label?: string;
        provider?: MapProvider;
        zoom?: number;
      }) => ReturnType;
    };
  }
}

/* ---------------------------------------------------------------- bookmark */

type BookmarkOptions = { locale: string; destination?: BookmarkDestination };

export const Bookmark = Node.create<BookmarkOptions>({
  name: "bookmark",
  group: "block",
  atom: true,
  draggable: true,

  addOptions() {
    return { locale: "en" };
  },

  addAttributes() {
    return {
      url: { default: null },
      title: { default: null },
      description: { default: null },
      image: { default: null },
      icon: { default: null },
      host: { default: null },
      embed: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-bookmark]" }];
  },

  renderText({ node }) {
    return typeof node.attrs.url === "string" ? node.attrs.url : "";
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-bookmark": "" })];
  },

  onBeforeCreate() {
    this.editor.on("beforeTransaction", prepareBookmarkPreview);
  },

  addCommands() {
    return {
      setBookmark:
        (attrs) =>
        ({ commands, editor, tr }) => {
          const index = tr.steps.length;
          const inserted = commands.insertContent({ type: this.name, attrs: linkBlockAttrs(editor, attrs) });
          if (inserted && attrs?.url) {
            tr.mapping.maps[index]?.forEach((_a, _b, from, to) => {
              tr.doc.nodesBetween(from, to, (node, at) => {
                if (node.type.name === this.name && node.attrs.url === attrs.url)
                  requestBookmarkPreview(tr, at);
              });
            });
          }
          return inserted;
        },
    };
  },

  addNodeView() {
    const options = this.options;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <BookmarkView {...props} {...options} />
    ));
  },
});

/** A pasted GitHub/Slack reference that resolves to a canonical URL. */
type DetectedRef = GithubRef | SlackRef;

/** Resolve a pasted GitHub/Slack token (`owner/repo#1`, `#channel`, …) to a URL. */
function detectRef(raw: string): { ref: DetectedRef; url: string } | null {
  const text = raw.trim();
  if (text === "") return null;
  const github = parseGithubRefs(text).find((ref) => ref.raw === text);
  if (github && isHttpUrl(github.url)) return { ref: github, url: github.url };
  const slack = parseSlackRefs(text).find((ref) => ref.raw === text);
  if (slack && isHttpUrl(slack.url)) return { ref: slack, url: slack.url };
  return null;
}

/** Why a typed bookmark target was refused, or the URLs worth using. */
type BookmarkTarget =
  | { ok: true; url: string; requestUrl: string; ref?: DetectedRef }
  | { ok: false; message: string };

const UNSAFE_LINK_MESSAGE = "That link uses a scheme that isn't allowed.";
const INVALID_LINK_MESSAGE = "Enter a valid web address.";

/** Narrow an unknown value to a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Hostname of a URL without a leading `www.`, falling back to `hostOf`. */
function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return hostOf(url);
  }
}

/** Decode the handful of entities `sanitizeEmbedHtml` can emit in an attribute. */
function decodeAttr(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"');
}

/** The sanitised iframe `src`, or `null` when the embed is not a frame. */
function embedSrc(html: string | null): string | null {
  if (html === null) return null;
  // The stored value is untrusted: it can arrive from an older write path or
  // from the MCP `append_blocks` tool, not only from the creation-time
  // resolver. Re-run the same allowlist at render time, so an arbitrary host
  // can never be framed in the app origin.
  const safe = sanitizeEmbedHtml(html, { allowedHosts: OEMBED_ALLOWED_HOSTS });
  if (safe === null) return null;
  const match = /<iframe\b[^>]*\bsrc="([^"]+)"/i.exec(safe);
  return match ? decodeAttr(match[1]) : null;
}

/** The preview fields a resolved bookmark persists onto its node attributes. */
type BookmarkCard = {
  title: string | null;
  description: string | null;
  image: string | null;
  icon: string | null;
  host: string;
  embed: string | null;
};

/**
 * Resolve preview metadata through the oEmbed engine: discovered provider
 * endpoints first, same-origin OpenGraph markup next, and the server
 * `/api/link-preview` card as the always-available fallback. The layers merge
 * through `resolveMetadata` and any embed markup passes through
 * `sanitizeEmbedHtml` before it can be rendered.
 */
async function fetchBookmarkCard(target: {
  requestUrl: string;
  url: string;
  ref?: DetectedRef;
},signal:AbortSignal): Promise<BookmarkCard> {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  let oembed: OEmbedData | null = null;
  let og: OpenGraphData | null = null;
  let rawMeta: unknown = null;

  for (const endpoint of discoverEndpoint(target.requestUrl)) {
    try {
      const response = await fetch(endpoint.endpoint, {signal,credentials:"omit",referrerPolicy:"no-referrer",
        headers: { accept: "application/json" },
      });
      if (!response.ok) continue;
      const parsed = parseOEmbed(await response.json());
      if (parsed) {
        oembed = parsed;
        break;
      }
    } catch {
      // CORS/network failures fall through to the server preview.
    }
  }

  const local = origin!=="" && new URL(target.requestUrl).origin===origin;
  if(local){
    const page=/^\/w\/([\w-]+)\/([\w-]{1,128})\/?$/.exec(new URL(target.requestUrl).pathname);
    if(page){
      try{
        const {getBookmarkPreviewAction}=await import("@/server/actions/pages");
        const preview=await getBookmarkPreviewAction(page[1],page[2]);
        if(preview&&!signal.aborted)return {...preview,icon:"/icon.svg",host:hostLabel(target.requestUrl),embed:null,image:null};
      }catch{
        // A deleted or inaccessible page keeps only its original link.
      }
    }
  }

  if (!local)try {
    const response = await fetch(
      `/api/link-preview?url=${encodeURIComponent(target.requestUrl)}`,{signal},
    );
    if (response.ok) {
      rawMeta = (await response.json()) as unknown;
      if (og === null && isRecord(rawMeta)) {
        const fallback: OpenGraphData = {};
        if (typeof rawMeta.title === "string") fallback.title = rawMeta.title;
        if (typeof rawMeta.description === "string") fallback.description = rawMeta.description;
        if (typeof rawMeta.image === "string") fallback.image = rawMeta.image;
        if (typeof rawMeta.icon === "string") fallback.favicon = rawMeta.icon;
        og = fallback;
      }
    }
  } catch {
    // Keep whatever the earlier layers produced.
  }

  const resolved: ResolvedMetadata = resolveMetadata({ oembed, og, url: target.url });
  const title =
    resolved.title ?? (target.ref ? unfurlPayload(target.ref, rawMeta).title : null);
  const embed = resolved.html
    ? sanitizeEmbedHtml(resolved.html, { allowedHosts: OEMBED_ALLOWED_HOSTS })
    : null;

  return {
    title,
    description: resolved.description ?? null,
    image: resolved.image ?? null,
    icon: resolved.favicon ?? null,
    host: hostLabel(target.requestUrl),
    embed: embed !== null && /^<iframe/i.test(embed) ? embed : null,
  };
}

/**
 * Classify and canonicalise a bookmarked URL through the shared `link-check`
 * kernel, or expand a bare GitHub/Slack reference (`owner/repo#123`, `#channel`,
 * `@user`, a commit SHA) through the linkifier's detectors. Unsafe targets
 * (`javascript:`, `data:`, protocol-relative, `%3A` smuggling) and unparseable
 * values are refused with an inline message; external links are canonicalised
 * through the URL parser and same-origin links collapse to their in-app path
 * (`/w/<slug>/<pageId>`). Only `http(s)` targets the preview API can fetch
 * survive, so `mailto:`/`tel:`/anchors are refused too.
 */
function resolveBookmarkTarget(raw: string, origin: string): BookmarkTarget {
  const ref = detectRef(raw);
  if (ref) return { ok: true, url: ref.url, requestUrl: ref.url, ref: ref.ref };

  const candidate = normalizeUrl(raw);
  const context = origin ? { origin } : {};
  const kind = classifyLink(candidate, context);
  if (kind === "unsafe") return { ok: false, message: UNSAFE_LINK_MESSAGE };
  if (kind === "invalid") return { ok: false, message: INVALID_LINK_MESSAGE };

  const url = normalizeLink(candidate, context);
  if (url === null || (!url.startsWith("/") && !isHttpUrl(url))) {
    return { ok: false, message: INVALID_LINK_MESSAGE };
  }

  // Same-origin pages normalise to a root-relative path; the preview request
  // still needs an absolute URL to fetch.
  let requestUrl = url;
  if (!isHttpUrl(requestUrl)) {
    try {
      requestUrl = new URL(url, origin).toString();
    } catch {
      return { ok: false, message: INVALID_LINK_MESSAGE };
    }
  }
  return { ok: true, url, requestUrl };
}

/* ---------------------------------------------------- bookmark card surface */

/** The three render states the bookmark card can be in (docs/DESIGN_SYSTEM.md §8). */
export type BookmarkCardState = "loading" | "ready" | "error";

export type BookmarkCardSurfaceProps = {
  /** Which state to render. Defaults to the loaded card. */
  state?: BookmarkCardState;
  /** The canonicalised link target. */
  url?: string | null;
  title?: string | null;
  description?: string | null;
  image?: string | null;
  icon?: string | null;
  host?: string | null;
  /** A sanitised provider `<iframe>` src, when the link resolved to one. */
  embedUrl?: string | null;
  /** Message for the `error` state, rendered as inline danger ink. */
  error?: string | null;
  /** Locale for the card's accessible labels (icon-only action buttons). */
  locale?: string;
  onEdit?: () => void;
  onRemove?: () => void;
  actions?:ReactNode;
  refreshing?:boolean;
};

/**
 * The bookmark link card, split out of the Tiptap node view so every state
 * (loading skeleton, error, loaded card) can be rendered with
 * `renderToStaticMarkup`. Chrome is token-only — `border-border` /
 * `bg-surface` / `rounded-md`; the hover settles through `.u-surface` +
 * `.u-interactive` (colour and shadow only, so there is no layout shift), and
 * the error copy is inline `text-danger` ink.
 */
export function BookmarkCardSurface({
  state = "ready",
  url = null,
  title = null,
  description = null,
  image = null,
  icon = null,
  host = null,
  embedUrl = null,
  error = null,
  locale = "en",
  onEdit,
  onRemove,
  actions,
  refreshing,
}: BookmarkCardSurfaceProps) {
  if (state === "loading") {
    return (
      <div className="latent-bookmark-loading" data-bookmark-state="loading" aria-busy="true">
        <Skeleton variant="card" />
      </div>
    );
  }

  if (state === "error") {
    return (
      <p
        role="alert"
        contentEditable={false}
        data-bookmark-state="error"
        className="latent-bookmark-error mt-1 text-sm text-danger"
      >
        {error ?? "Couldn't load this link."}
      </p>
    );
  }

  return (
    <div
      aria-busy={refreshing||undefined}
      className="latent-bookmark-card u-surface u-interactive rounded-card border border-border bg-surface hover:bg-surface-2"
      data-bookmark-state="ready"
      contentEditable={false}
    >
      <BookmarkLink url={url} title={title} description={description}
        host={host} image={image} icon={icon} refreshing={refreshing} />
      {embedUrl ? (
        <SandboxedFrame
          className="latent-bookmark-embed bg-overlay"
          src={embedUrl}
          title={`${host || t(locale, "link")} ${t(locale, "previewWord")}`}
          sandbox={SANDBOX_PREVIEW}
        />
      ) : null}
      <div className="latent-bookmark-actions">
        {actions===undefined?<>
        <button type="button" aria-label={t(locale, "editLink")} onClick={onEdit}>
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button type="button" aria-label={t(locale, "remove")} onClick={onRemove}>
          <Trash2 className="h-3.5 w-3.5" />
        </button>
        </>:actions}
      </div>
    </div>
  );
}

/**
 * The node view of the bookmark block. Exported so the rendered markup (the
 * card link in particular) can be asserted without a DOM.
 */
export function BookmarkView(props:NodeViewProps & BookmarkOptions){
  const {node,editor,locale,deleteNode,getPos,destination}=props;
  const url=typeof node.attrs.url==="string"?node.attrs.url:"";
  const [editing,setEditing,creating]=useLinkEditing(props);
  const [value,setValue]=useState(url);
  const wrapper = useRef<HTMLDivElement>(null);
  const description = useRef(node.attrs.description);
  useLayoutEffect(() => {
    const previous = description.current;
    description.current = node.attrs.description;
    if (previous || !node.attrs.description || !wrapper.current) return;
    const summary = wrapper.current.querySelector<HTMLElement>(".latent-bookmark-desc");
    const win = summary?.ownerDocument.defaultView;
    if (!summary?.animate || !win || win.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        editor.view.composing || !summary.offsetHeight) return;
    // An asynchronous description adds one or two lines plus the flex gap.
    // Expand both together, without replaying the card on document load.
    const gap = win.getComputedStyle(summary.parentElement!).rowGap;
    const animation = summary.animate([
      { maxHeight: "0px", marginBlockStart: "-" + gap, opacity: 0 },
      { maxHeight: summary.offsetHeight + "px", marginBlockStart: "0px", opacity: 1 },
    ], { id: "latent-block-summary", duration: DUR.fast, easing: EASE.smooth });
    return () => animation.cancel();
  }, [editor, node.attrs.description]);
  const [replacing, setReplacing] = useState(false);
  useEffect(() => {
    const root = wrapper.current;
    if (!root) return;
    const replace = () => {
      if (editor.isDestroyed || !editor.isEditable) return;
      setReplacing(true);
      setValue("");
      setError(null);
      setEditing(true);
    };
    root.addEventListener(REPLACE_BOOKMARK, replace);
    return () => root.removeEventListener(REPLACE_BOOKMARK, replace);
  }, [editor, setEditing]);
  const [error,setError]=useState<string|null>(null);
  const [loading,setLoading]=useState(false);
  const running=useRef<AbortController|null>(null);
  const zh=locale.startsWith("zh");
  const host=hostOf(url)||(typeof node.attrs.host==="string"?node.attrs.host:"");
  const embedUrl=typeof node.attrs.embed==="string"?embedSrc(node.attrs.embed):null;
  useEffect(() => () => {
    running.current?.abort();
    running.current = null;
  }, []);

  const dismiss = () => {
    setReplacing(false);
    setEditing(false);
    setValue(url);
    setError(null);
  };

  const save = useCallback((mode: "insert" | "edit" | "refresh") => {
    if (editor.isDestroyed || !editor.isEditable) return;
    const refresh = mode === "refresh";
    const raw = mode === "edit" ? value : url;
    const origin = location.origin;
    const target = resolveBookmarkTarget(raw, origin);
    const card = target.ok && cardAddress(target.url, origin);
    if (!target.ok || !card) {
      const message = zh ? "请输入有效的网页链接。" : target.ok ? INVALID_LINK_MESSAGE : target.message;
      if (refresh) toast.error(message);
      else if (mode === "edit") setError(message);
      return;
    }
    const pos = getPos();
    if (pos === undefined || !editor.state.doc.nodeAt(pos)?.eq(node)) return;
    running.current?.abort();
    if (mode === "edit") {
      if (url !== target.url) {
        const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
          ...node.attrs, url: target.url, title: card.title, host: card.host,
          description: null, image: null, icon: null, embed: null,
        });
        if (!url) continueAfterBlock(tr, pos).setMeta(createdBookmark, pos);
        editor.view.dispatch(separateEdit(tr));
      }
      setError(null);
      setEditing(false);
      setReplacing(false);
      setValue(target.url);
      editor.view.focus();
    }

    // Keep the pasted address, including fragments, even when the server
    // normalises or redirects it. Only enrich the exact node we inserted.
    const original = editor.state.doc.nodeAt(pos);
    if (!original || original.attrs.url !== (mode === "edit" ? target.url : url)) return;
    let expected = original;
    const controller = new AbortController();
    const { signal } = controller;
    running.current = controller;
    const timer = setTimeout(() => controller.abort(), 14_000);
    setLoading(true);

    const patch = (details: BookmarkDetails & { embed?: string | null }) => {
      if (signal.aborted || editor.isDestroyed || !editor.isEditable) return;
      const at = getPos();
      if (at === undefined || editor.state.doc.nodeAt(at) !== expected) return;
      // Preserve anything already present on refresh if that particular
      // field (e.g. a CDN thumbnail) failed this time.
      const tr = editor.state.tr;
      for (const [field, next] of Object.entries(details)) {
        if (next && next !== expected.attrs[field]) tr.setNodeAttribute(at, field, next);
      }
      if (!tr.docChanged) return;
      editor.view.dispatch(refresh ? separateEdit(tr) : tr.setMeta("addToHistory", false));
      expected = tr.doc.nodeAt(at)!;
    };

    const load = async () => {
      const local = new URL(target.requestUrl).origin === origin;
      if (destination && !local) {
        const details = await readBookmarkPreview(target.requestUrl, destination, signal, (text) => {
          if (!refresh) patch(text);
        });
        if (target.ref && !details.title) details.title = unfurlPayload(target.ref, details).title;
        return details;
      }
      const meta = await fetchBookmarkCard(target, signal);
      return {
        title: meta.title ?? undefined, description: meta.description ?? undefined,
        image: meta.image ?? undefined, icon: meta.icon ?? undefined, embed: meta.embed,
      };
    };
    void load().then((details) => {
      if (!Object.values(details).some(Boolean)) {
        if (refresh && !signal.aborted) toast.info(zh ? "没有可用的新预览。" : "No updated preview was available.");
        return;
      }
      patch(details);
    }).catch(() => {
      if (refresh && !signal.aborted) toast.error(zh ? "无法更新预览。" : "Could not update preview.");
    }).finally(() => {
      clearTimeout(timer);
      if (running.current === controller) {
        running.current = null;
        setLoading(false);
        if (refresh && signal.aborted) toast.info(zh ? "预览更新超时。" : "Preview timed out.");
      }
    });
  }, [editor, getPos, node, url, value, zh, destination, setEditing]);

  useEffect(() => {
    if (!editor.isEditable || !url) return;
    let active = true;
    // Consume once, after any development-mode effect replay.
    queueMicrotask(() => {
      if (active && takeBookmarkPreview(node)) save("insert");
    });
    return () => { active = false; };
  }, [editor, node, save, url]);

  return <NodeViewWrapper ref={wrapper} className="latent-bookmark" data-bookmark="">
    {editor.isEditable&&!url&&<EmptyLinkBlock kind="bookmark" locale={locale} open={()=>setEditing(true)}/>}
    {editor.isEditable&&editing&&(
      <LinkBlockForm block={props} creating={creating} locale={locale} value={value} error={error} onChange={next=>{setValue(next);setError(null)}}
        placeholder={zh?"粘贴 https://…":"Paste in https://…"} editing={!!url&&!replacing} onSubmit={()=>save("edit")} onDismiss={dismiss}/>
    )}
    {url?<BookmarkCardSurface state="ready" refreshing={loading} url={url}
      title={typeof node.attrs.title==="string"?node.attrs.title:null}
      description={typeof node.attrs.description==="string"?node.attrs.description:null}
      image={node.attrs.image} icon={node.attrs.icon} host={host} embedUrl={embedUrl} locale={locale}
      actions={editor.isEditable?<LinkBlockActions block={props} locale={locale} href={url}
        title={typeof node.attrs.title==="string"?node.attrs.title:undefined}
        onEdit={()=>{setValue(url);setEditing(true)}} onRemove={deleteNode}
        refresh={()=>save("refresh")} refreshing={loading}/>:null}/> : null}
  </NodeViewWrapper>;
}
/* ------------------------------------------------------------- sandboxed frame */

/**
 * Sandbox tokens for a passive preview iframe (the browser's PDF viewer and the
 * OpenStreetMap widget both need scripts, and each needs its own origin to
 * run). The untrusted document still keeps its own origin, so it can never
 * reach this app's DOM; top-frame navigation and popups are never granted.
 */
const SANDBOX_PREVIEW = "allow-scripts allow-same-origin";

type SandboxedFrameProps = {
  className: string;
  src: string;
  title: string;
  sandbox: string;
  /** Registry-provided feature policy (`allow`); omitted when not applicable. */
  allow?: string;
  /** Provider id mirrored onto `data-provider` (absent for non-registry frames). */
  provider?: string;
  /** CSS `aspect-ratio` (e.g. `"16 / 9"`); omitted for free-height frames. */
  aspectRatio?: string;
  children?: ReactNode;
};

/**
 * The single iframe renderer for every rich block in this file. Callers must
 * hand it an `src` that already came from an allowlisted/pure builder
 * (`resolveEmbed`, `mapEmbedUrl`, or a scheme-gated PDF URL) plus the matching
 * `sandbox`, so no block can ever drop an unsandboxed or arbitrary-host frame.
 */
function SandboxedFrame({
  className,
  src,
  title,
  sandbox,
  allow,
  provider,
  aspectRatio,
  children,
}: SandboxedFrameProps) {
  return (
    <div
      className={className}
      data-provider={provider}
      contentEditable={false}
      style={aspectRatio ? { aspectRatio } : undefined}
    >
      <iframe
        src={src}
        title={title}
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox={sandbox}
        allow={allow}
        allowFullScreen
      />
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------- embed */

type EmbedOptions={locale:string;upload?:(slot:MediaRequest,files:File[])=>void};
export const Embed = Node.create<EmbedOptions>({
  name: "embed",
  group: "block",
  atom: true,
  draggable: true,

  addOptions() {
    return { locale: "en" };
  },

  addAttributes() {
    return {
      url: { default: null },
      provider: { default: "none" },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-embed]" }];
  },

  renderText({ node }) {
    return typeof node.attrs.url === "string" ? node.attrs.url : "";
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-embed": "" })];
  },

  addCommands() {
    return {
      setEmbed:
        (attrs) =>
        ({ commands,editor }) =>
          commands.insertContent({type:this.name,attrs:linkBlockAttrs(editor,attrs)}),
    };
  },

  addNodeView() {
    const locale = this.options.locale;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <EmbedView {...props} locale={locale} upload={this.options.upload}/>
    ));
  },
});

function EmbedView(props:NodeViewProps & EmbedOptions){
  const {node,locale,editor,deleteNode}=props;
  const url=typeof node.attrs.url==="string"?node.attrs.url:"";
  const [value,setValue]=useState(url);
  const [editing,setEditing,creating]=useLinkEditing(props);
  const [error,setError]=useState<string|null>(null);
  const zh=locale.startsWith("zh");
  const card=url?cardAddress(url,typeof location!=="undefined"?location.origin:"https://latent.invalid"):null;
  const resolved=card?.embed;
  const meta=resolved?embedMeta(resolved.provider):null;
  const provider=EMBED_PROVIDER_IDS.find(id=>id===node.attrs.provider);
  const providerName=provider && embedMeta(provider)?.label;
  const submit=()=>{
    const target=cardAddress(value,location.origin);
    if(!target){setError(zh?"请输入有效的网页链接。":INVALID_LINK_MESSAGE);return;}
    if(!changeCard(props,"embed",target.url)){setError(zh?"无法在这里插入链接。":"Cannot insert a link here.");return}
    setValue(target.url);setEditing(false);setError(null);
    if(!target.embed)toast.info(zh?"此网站不支持嵌入，已保存为书签。":"This site can’t be embedded. Saved as a bookmark.");
  };
  const actions=editor.isEditable?<LinkBlockActions block={props} locale={locale} href={url}
      onEdit={()=>{setValue(url);setError(null);setEditing(true)}} onRemove={deleteNode}/>:null;
  return <NodeViewWrapper className="latent-embed" data-embed="">
    {editor.isEditable&&!url&&<EmptyLinkBlock kind="embed" locale={locale} provider={providerName||undefined} open={()=>setEditing(true)}/>}
    {editor.isEditable&&editing&&(
      <LinkBlockForm block={props} creating={creating} embed locale={locale} value={value} error={error} editing={!!url}
        placeholder={providerName ? zh ? "粘贴 "+providerName+" 链接" : "Paste a "+providerName+" link" : zh?"粘贴 https://…":"Paste in https://…"} onSubmit={submit}
        upload={!providerName&&props.upload?file=>requestMediaReplacement(editor,props.getPos,node,"File",slot=>props.upload?.(slot,[file])):undefined}
        onChange={next=>{setValue(next);setError(null)}}
        onDismiss={()=>{setValue(url);setError(null);setEditing(false)}}/>
    )}
    {resolved?(
      <SandboxedFrame className="latent-embed-frame bg-overlay" src={resolved.embedUrl}
        title={meta?.title??t(locale,"embeddedContent")} sandbox={resolved.sandbox} allow={resolved.allow}
        provider={resolved.provider} aspectRatio={meta?.aspectRatio}>
        {meta&&<span className="latent-embed-provider bg-surface-2 text-muted">{meta.label}</span>}
        <div className="latent-embed-actions">{actions}</div>
      </SandboxedFrame>
    ):url?<BookmarkCardSurface locale={locale} host={card?.host} url={card?.url}
      title={card?.title??(zh?"链接不可用":"Link unavailable")} actions={actions}/>:null}
  </NodeViewWrapper>;
}
/* ------------------------------------------------------------ PDF preview */

type PdfOptions = { locale: string; request?: (slot: MediaRequest) => void };

/** Local documents are rendered as pixels, never opened in an active frame. */
export const PdfPreview = Node.create<PdfOptions>({
  name: "pdfPreview",
  group: "block",
  atom: true,
  draggable: false,

  addOptions() {
    return { locale: "en" };
  },

  addAttributes() {
    return {
      url: { default: null },
      title: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-pdf-preview]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-pdf-preview": "" })];
  },

  addCommands() {
    return {
      setPdfPreview:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: attrs ?? {} }),
    };
  },

  addNodeView() {
    const locale = this.options.locale;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <PdfPreviewView {...props} locale={locale} request={this.options.request} />
    ), {
      // Selecting PDF text belongs to the reader. Its block handle still
      // participates in editor drag and drop.
      stopEvent:({event})=>{
        if(event.type==="dragstart"){event.preventDefault();return true;}
        return !event.type.startsWith("drag")&&event.type!=="drop";
      },
    });
  },
});

function PdfPreviewView({
  node, editor, getPos, updateAttributes, deleteNode, locale, request,
}: NodeViewProps & PdfOptions) {
  const url = node.attrs.url as string | null;
  const safeUrl = url && isSafePdfUrl(url) ? url : null;
  const host = safeUrl ? hostOf(safeUrl) : "";
  const [editing, setEditing] = useState(!safeUrl);
  const [value, setValue] = useState(url ?? "");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const normalized = normalizeUrl(value);
    if (!normalized || !isSafePdfUrl(normalized)) {
      setError("Enter a valid PDF address or upload path.");
      return;
    }
    setError(null);
    const name = normalized.startsWith("/api/files/") ? normalized.split("/").pop() : "";
    updateAttributes({ url: normalized, title: hostOf(normalized) || name || null });
    setEditing(false);
  };

  return (
    <NodeViewWrapper className="latent-pdf" data-pdf-preview="">
      {editing || !safeUrl ? (
        <div className="latent-embed-input" contentEditable={false}>
          <input
            autoFocus
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (isCompositionKey(e.nativeEvent)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
              if (e.key === "Escape") setEditing(false);
            }}
            placeholder={t(locale, "pdfUrlPlaceholder")}
            aria-invalid={error ? true : undefined}
            className="latent-embed-field"
          />
          <button type="button" className="latent-bookmark-btn focus-ring u-interactive" onClick={submit}>
            Add
          </button>
          {safeUrl && (
            <button type="button" className="latent-bookmark-btn focus-ring u-interactive" onClick={() => setEditing(false)}>
              Cancel
            </button>
          )}
          {error && (
            <p role="alert" className="latent-embed-hint text-danger">
              {error}
            </p>
          )}
        </div>
      ) : (
        <PdfAttachment
          url={safeUrl}
          title={String(node.attrs.title || host || t(locale, "pdfPreview"))}
          locale={locale}
          actions={editor.isEditable && <>
            <button type="button" className="focus-ring" aria-label={t(locale, "changePdf")}
              title={t(locale, "changePdf")}
              onClick={() => request
                ? requestMediaReplacement(editor, getPos, node, "PDF", request)
                : setEditing(true)}>
              <Pencil />
            </button>
            <button type="button" className="focus-ring" aria-label={t(locale, "remove")}
              title={t(locale, "remove")} onClick={() => deleteNode()}>
              <Trash2 />
            </button>
          </>}
        />
      )}
    </NodeViewWrapper>
  );
}

/* --------------------------------------------------------------------- map */

/**
 * Embedded map for a coordinate. The `lat`/`lng`/`zoom`/`provider` attributes
 * are re-validated through the pure `map-embed` engine on every render, so a
 * malformed or imported value can never reach the frame; the iframe `src` only
 * ever comes from `mapEmbedUrl` (never `mapLinkUrl`, which is link-only) and is
 * sandboxed by {@link SandboxedFrame}. An external link uses `mapLinkUrl`.
 */
export const MapBlock = Node.create<{ locale: string }>({
  name: "mapBlock",
  group: "block",
  atom: true,
  draggable: true,

  addOptions() {
    return { locale: "en" };
  },

  addAttributes() {
    return {
      lat: { default: null },
      lng: { default: null },
      label: { default: null },
      provider: { default: "osm" },
      zoom: { default: DEFAULT_ZOOM },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-map-block]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-map-block": "" })];
  },

  addCommands() {
    return {
      setMapBlock:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: attrs ?? {} }),
    };
  },

  addNodeView() {
    const locale = this.options.locale;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <MapBlockView {...props} locale={locale} />
    ));
  },
});

function MapBlockView({ node, updateAttributes, deleteNode, locale }: NodeViewProps & { locale: string }) {
  const provider: MapProvider = node.attrs.provider === "google" ? "google" : "osm";
  const storedZoom = typeof node.attrs.zoom === "number" ? node.attrs.zoom : DEFAULT_ZOOM;
  const label =
    typeof node.attrs.label === "string" && node.attrs.label ? node.attrs.label : undefined;
  const value: GeoValue | null =
    typeof node.attrs.lat === "number" && typeof node.attrs.lng === "number"
      ? label
        ? { lat: node.attrs.lat, lng: node.attrs.lng, label }
        : { lat: node.attrs.lat, lng: node.attrs.lng }
      : null;
  const embedUrl = value ? mapEmbedUrl(value, { provider, zoom: storedZoom }) : null;
  const linkUrl = value ? mapLinkUrl(value) : null;

  const [editing, setEditing] = useState(!embedUrl);
  const [lat, setLat] = useState(value ? String(value.lat) : "");
  const [lng, setLng] = useState(value ? String(value.lng) : "");
  const [zoom, setZoom] = useState(String(storedZoom));
  const [providerInput, setProviderInput] = useState<MapProvider>(provider);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    if (lat.trim() === "" || lng.trim() === "") {
      setError("Enter a latitude and longitude.");
      return;
    }
    const nextLat = Number(lat);
    const nextLng = Number(lng);
    const nextZoom = Number(zoom);
    const candidate: GeoValue = { lat: nextLat, lng: nextLng };
    if (
      !isValidZoom(nextZoom) ||
      mapEmbedUrl(candidate, { provider: providerInput, zoom: nextZoom }) === null
    ) {
      setError("Coordinates must be lat −90…90 / lng −180…180 and zoom a whole number 0…20.");
      return;
    }
    setError(null);
    updateAttributes({
      lat: nextLat,
      lng: nextLng,
      provider: providerInput,
      zoom: nextZoom,
    });
    setEditing(false);
  };

  return (
    <NodeViewWrapper className="latent-map" data-map-block="">
      {editing || !embedUrl ? (
        <div className="latent-embed-input" contentEditable={false}>
          <input
            autoFocus
            value={lat}
            onChange={(e) => {
              setLat(e.target.value);
              if (error) setError(null);
            }}
            placeholder={t(locale, "latitude")}
            inputMode="decimal"
            className="latent-embed-field"
          />
          <input
            value={lng}
            onChange={(e) => {
              setLng(e.target.value);
              if (error) setError(null);
            }}
            placeholder={t(locale, "longitude")}
            inputMode="decimal"
            className="latent-embed-field"
          />
          <input
            value={zoom}
            onChange={(e) => {
              setZoom(e.target.value);
              if (error) setError(null);
            }}
            placeholder={t(locale, "zoom")}
            inputMode="numeric"
            className="latent-embed-field"
          />
          <select
            value={providerInput}
            onChange={(e) =>
              setProviderInput(e.target.value === "google" ? "google" : "osm")
            }
            className="latent-embed-field"
          >
            <option value="osm">OpenStreetMap</option>
            <option value="google">Google Maps</option>
          </select>
          <button type="button" className="latent-bookmark-btn focus-ring u-interactive" onClick={submit}>
            Save
          </button>
          {embedUrl && (
            <button type="button" className="latent-bookmark-btn focus-ring u-interactive" onClick={() => setEditing(false)}>
              Cancel
            </button>
          )}
          {error && (
            <p role="alert" className="latent-embed-hint text-danger">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className="latent-map-shell" contentEditable={false}>
          <div className="latent-map-bar">
            <MapPin className="h-3.5 w-3.5" />
            {label ? <span className="latent-map-title">{label}</span> : null}
            {linkUrl && (
              <a href={linkUrl} target="_blank" rel="noreferrer noopener" aria-label={t(locale, "openMap")}>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <button type="button" aria-label={t(locale, "changeLocation")} onClick={() => setEditing(true)}>
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button type="button" aria-label={t(locale, "remove")} onClick={() => deleteNode()}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          <SandboxedFrame
            className="latent-map-frame"
            src={embedUrl}
            title={label ? `${t(locale, "mapWord")}: ${label}` : t(locale, "embeddedMap")}
            sandbox={SANDBOX_PREVIEW}
          />
        </div>
      )}
    </NodeViewWrapper>
  );
}
