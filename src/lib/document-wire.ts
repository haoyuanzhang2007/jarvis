// An authorized page is already JSON. Send the desktop body through Flight
// as a single string so React doesn't encode and revive every mark, attribute
// and text node individually. Never infer the encoding from user content.
export type DocumentSeed =
  | { initialContent: unknown; desktopJson?: never }
  | { initialContent?: never; desktopJson: string };

export function documentSeed(content: unknown, localOwner: boolean): DocumentSeed {
  return localOwner && content !== null && typeof content === "object"
    ? { desktopJson: JSON.stringify(content) }
    : { initialContent: content };
}

export function readDocumentSeed({ desktopJson, initialContent }: DocumentSeed): unknown {
  return desktopJson === undefined ? initialContent : JSON.parse(desktopJson);
}
