import { basename, extname } from "node:path";
import { z } from "zod";
import {
  MAX_SKILL_FILES,
  SKILL_FILE_LIMIT,
  SKILL_UPLOAD_BYTES,
  SKILL_DESCRIPTION_LIMIT,
  SKILL_INSTRUCTION_LIMIT,
} from "@/lib/agent-skills";
import { openArchive, sensitiveName } from "./archive";
import { check } from "./common";
import { validateText } from "./local-documents";

const unsupported =
  "Choose a Markdown or plain text reference under 16,000 characters.";
const name = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (n) =>
      !sensitiveName(n) &&
      !/[\p{Cc}\uFFFD\u202a-\u202e\u2066-\u2069\\:]/u.test(n) &&
      n.split("/").every((part) => part.trim() && !part.startsWith(".")) &&
      /\.(?:md|txt|csv|tsv|markdown)$/i.test(n),
  );
const file = z
  .object({ name, text: z.string().min(1).max(SKILL_FILE_LIMIT) })
  .strict();

export type SkillFile = z.infer<typeof file>;
export function checkedFiles(input: unknown): SkillFile[] {
  const result = z
    .array(file)
    .max(MAX_SKILL_FILES)
    .safeParse(input ?? []);
  check(result.success, "Choose up to 8 plain text reference files.");
  const keys = new Set<string>();
  for (const { name, text } of result.data) {
    const key = name.toLowerCase().normalize("NFC");
    check(!keys.has(key), "That file is already attached.");
    validateText(text);
    keys.add(key);
  }
  return result.data;
}

function text(bytes: Buffer) {
  const source = bytes.toString("utf8");
  check(Buffer.from(source, "utf8").equals(bytes), unsupported);
  validateText(source);
  return source.replace(/^\uFEFF/, "");
}

export function referenceFile(filename: string, bytes: Buffer): SkillFile {
  check(
    bytes.length <= 4 * SKILL_FILE_LIMIT && name.safeParse(filename).success,
    unsupported,
  );
  const body = text(bytes);
  check(body.trim() && body.length <= SKILL_FILE_LIMIT, unsupported);
  return { name: filename, text: body };
}

// Only the two scalar frontmatter fields are used. Neither YAML tags nor
// scripts in a skill folder are interpreted or made executable.
export function skillDocument(filename: string, bytes: Buffer) {
  check(
    bytes.length && bytes.length <= SKILL_UPLOAD_BYTES,
    "Upload a non-empty Markdown file or ZIP up to 768 KB.",
  );
  let source = "",
    skipped = 0;
  const files: SkillFile[] = [];
  if (/\.zip$/i.test(filename)) {
    const index = openArchive(bytes);
    check(index.kind === "index");
    const entries = index.text
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as { entryId: string; name: string; size: number },
      );
    const docs = entries.filter((entry) =>
      /(?:^|\/)SKILL\.md$/i.test(entry.name),
    );
    check(docs.length === 1, "The archive must contain exactly one SKILL.md.");
    const root = docs[0].name.slice(0, -8);
    skipped = index.skipped;
    for (const entry of entries) {
      const main = entry.entryId === docs[0].entryId;
      if (
        !main &&
        (!entry.name.startsWith(root) || !name.safeParse(entry.name).success)
      ) {
        skipped++;
        continue;
      }
      check(
        main || files.length < MAX_SKILL_FILES,
        "This folder has more than 8 text references.",
      );
      const part = openArchive(bytes, entry.entryId);
      check(part.kind === "member");
      if (main) source = text(part.bytes);
      else files.push(referenceFile(part.name.slice(root.length), part.bytes));
    }
  } else {
    check(
      name.safeParse(filename).success && /\.md$|\.markdown$/i.test(filename),
      "Select a .md or .zip skill.",
    );
    source = text(bytes);
  }
  const frontmatter = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(
    source,
  );
  const info = frontmatter?.[1] ?? "";
  const scalar = (key: string) => {
    const rows = info.split(/\r?\n/);
    const i = rows.findIndex((l) => l.toLowerCase().startsWith(key + ":"));
    if (i < 0) return "";
    const raw = rows[i].slice(key.length + 1).trim();
    if (/^[>|][-+]?$/.test(raw)) {
      const lines = [];
      for (const row of rows.slice(i + 1)) {
        if (!/^\s/.test(row)) break;
        lines.push(row.trim());
      }
      return lines.join(" ").trim();
    }
    return raw.replace(/^(['"])(.*)\1$/, "$2").trim();
  };
  const markdown = source.slice(frontmatter?.[0].length ?? 0).trim();
  const title = (
    scalar("name") ||
    markdown.match(/^#\s+(.+)$/m)?.[1] ||
    basename(filename, extname(filename))
  ).trim();
  const description = scalar("description");
  check(
    markdown.length && markdown.length <= SKILL_INSTRUCTION_LIMIT,
    "Supply 1 to 18,000 characters of skill instructions.",
  );
  check(
    description.length <= SKILL_DESCRIPTION_LIMIT,
    "Shorten the description to 500 characters.",
  );
  return { title, description, markdown, files: checkedFiles(files), skipped };
}
