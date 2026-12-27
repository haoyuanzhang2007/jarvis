/** Project links belong to Jarvis. Original Noema authors retain their credits. */
export const PROJECT_NAME = "Jarvis";
export const ASSISTANT_HANDLE = "@" + PROJECT_NAME.toLowerCase();
export const PROJECT_REPOSITORY = "https://github.com/haoyuanzhang2007/jarvis";
export const PROJECT_DOCS_URL = `${PROJECT_REPOSITORY}/tree/main/docs`;
export const PROJECT_LICENCE = "MIT";

export const PROJECT_AUTHORS = ["Bilel Guembri", "Wissal Ben Othmen"] as const;

/** The authors as one readable phrase: `A`, `A and B`, `A, B and C`. */
export function projectAuthorLine(): string {
  const names = [...PROJECT_AUTHORS];
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
