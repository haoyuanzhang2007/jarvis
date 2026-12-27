import { highlightSnippet } from "./fuzzy";
import { extractDescription, summarizeBlocks, truncateAtWord, type SummaryBlock } from "./page-summary";

/**
 * Plain-text teaser for one result (MISSING_FEATURES §1). Prefers the page's
 * real content via `summarizeBlocks` (fed by the search query as `blocks`).
 * The match-centred `snippet` stays a fallback: when the page carries no usable
 * content, or the derived teaser would not show the query (it matched deeper in
 * the page than the teaser reaches), the snippet is read as a paragraph with
 * `extractDescription` and truncated at a word boundary. Pure and total.
 */
export function pageTeaser(
  content: { snippet?: string; blocks?: readonly SummaryBlock[] },
  maxLength: number,
  query: string,
): string {
  const fromSnippet = (): string => {
    const snippet = content.snippet ?? "";
    if (!snippet) return "";
    const described = extractDescription([{ type: "paragraph", text: snippet }]);
    return truncateAtWord(described ?? snippet, maxLength);
  };

  if (content.blocks && content.blocks.length > 0) {
    const summary = summarizeBlocks(content.blocks, { maxLength });
    if (summary) {
      const term = query.trim();
      if (!term || highlightSnippet(summary, query, summary.length)) return summary;
      // Prefer the real content, but never hide why the page matched: fall back
      // to the centred snippet when it can surface the highlight instead.
      return fromSnippet() || summary;
    }
  }
  return fromSnippet();
}

