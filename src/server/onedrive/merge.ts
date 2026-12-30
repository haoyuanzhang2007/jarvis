import { mergeWithDigest, type Choices } from "@/lib/drive/merge";
import { digest, type Rows } from "./vault";
export type { Choices, Conflict } from "@/lib/drive/merge";
export function mergeRows(
  base: Rows,
  local: Rows,
  remote: Rows,
  choices: Choices,
) {
  return mergeWithDigest(digest, base, local, remote, choices);
}
