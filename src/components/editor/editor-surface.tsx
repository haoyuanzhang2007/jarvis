"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState, type ComponentProps } from "react";
import {
  collectDocument,
  type DocumentStream,
  type RouteSeed,
} from "@/lib/document-chunks";
import { readDocumentSeed } from "@/lib/document-wire";
import { loadedEditor, loadDesktopEditor } from "./preload-editor";
import { DocumentLead } from "./document-lead";

const LazyEditor = dynamic(() =>
  import("./page-editor").then((mod) => mod.PageEditor),
);

type Props = Omit<
  ComponentProps<typeof LazyEditor>,
  "initialContent" | "sourceJson"
>;
type Body = { content: unknown; editable?: boolean };

// Keep the original component mounted across title-only refreshes. Never
// replace a live document or reset its undo history with a fresh route seed.
export function PageEditor({ seed, ...props }: Props & { seed: RouteSeed }) {
  return <RouteDocument key={props.pageId} seed={seed} {...props} />;
}

function RouteDocument({ seed, ...props }: Props & { seed: RouteSeed }) {
  const [initial] = useState(seed);
  const [directory] = useState(props.directoryJson);
  if (
    props.desktopReadAt !== undefined &&
    "desktopJson" in initial &&
    initial.desktopJson
  )
    return (
      <DesktopDocument
        {...props}
        directoryJson={directory}
        head={initial.desktopJson}
      />
    );
  if ("tail" in initial) return <StreamedEditor seed={initial} {...props} />;
  return <SingleDocument {...props} {...("tail" in seed ? initial : seed)} />;
}

// Render the reading lead directly in the route. Loading the tool bundle
// through a server-side dynamic boundary would delay the first plain text
// and cause the editor and the shell to hydrate in two separate commits.
function DesktopDocument({ head, ...props }: Props & { head: string }) {
  const [content] = useState(() => JSON.parse(head));
  const [Surface, setSurface] = useState<typeof LazyEditor | undefined>(() =>
    loadedEditor(),
  );
  const [pending] = useState(() =>
    typeof window === "undefined" || Surface
      ? undefined
      : loadDesktopEditor().catch(() => LazyEditor),
  );
  useEffect(() => {
    let active = true;
    void pending?.then((component) => {
      if (active) setSurface(() => component);
    });
    return () => {
      active = false;
    };
  }, [pending]);
  if (!Surface)
    return <DocumentLead content={content} anchors={props.commentAnchors} />;
  return (
    <Surface
      {...props}
      initialContent={content}
      sourceJson={props.directoryJson ? undefined : head}
    />
  );
}

function SingleDocument({
  desktopJson,
  initialContent,
  ...props
}: Props & {
  desktopJson?: string;
  initialContent?: unknown;
}) {
  const content = useMemo(
    () =>
      readDocumentSeed(
        desktopJson === undefined ? { initialContent } : { desktopJson },
      ),
    [desktopJson, initialContent],
  );
  const [Surface] = useState(() => loadedEditor() ?? LazyEditor);
  return (
    <Surface {...props} initialContent={content} sourceJson={desktopJson} />
  );
}

function StreamedEditor({ seed, ...props }: Props & { seed: DocumentStream }) {
  const [first] = useState(seed);
  // Let the browser start fetching the editor during the first render of
  // this route. Do not wait for the rest of the shell's hydration effects.
  // A failed preload can retry at mount, and never consumes the body stream.
  const [preparing] = useState(() =>
    typeof window === "undefined"
      ? undefined
      : (loadedEditor() ??
        import("./page-editor").then(
          (m) => m.PageEditor,
          () => undefined,
        )),
  );
  const [prefix] = useState(() => JSON.parse(first.head));
  const [resolved, setResolved] = useState<{
    Surface: typeof LazyEditor;
    body: Body;
  }>();
  const [error, setError] = useState<Error>();
  const { workspaceId, pageId } = props;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const body = collectDocument(first)
      .then((content) => ({ content }))
      .catch(async () => {
        // A cancelled render can leave a cached stream incomplete. Reauthorize
        // the entire document. A partial model must never reach save or undo.
        const { readDesktopDocument } = await import("@/lib/desktop-document");
        const { waitForPageSave } = await import("@/lib/page-save");
        await waitForPageSave(pageId);
        const latest = await readDesktopDocument(workspaceId, pageId, signal);
        if (!latest) throw Error("Document unavailable");
        return latest;
      });
    const surfaceModule = Promise.resolve(preparing).then(
      (ready) => ready ?? import("./page-editor").then((m) => m.PageEditor),
    );
    void Promise.all([surfaceModule, body])
      .then(([Surface, body]) => {
        if (!signal.aborted) setResolved({ Surface, body });
      })
      .catch(() => {
        if (!signal.aborted) setError(Error("Document unavailable"));
      });
    return () => controller.abort();
  }, [first, pageId, workspaceId, preparing]);

  if (error) throw error;
  if (!resolved)
    return <DocumentLead content={prefix} anchors={props.commentAnchors} />;
  const { Surface, body } = resolved;
  return (
    <Surface
      {...props}
      initialContent={body.content}
      editable={props.editable !== false && body.editable !== false}
    />
  );
}
