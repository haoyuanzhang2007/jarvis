import { decodeSymbol, isUploadedPicture } from "@/lib/page-visuals";
import { PageGlyph } from "./page-glyph";

/** Initials and emoji from earlier workspaces keep their original size. */
export function WorkspaceIcon({ value }: { value: string }) {
  if (decodeSymbol(value) || isUploadedPicture(value))
    return <PageGlyph icon={value} />;
  return <>{value}</>;
}
