// These schemas, byte limits, and canonical JSON are shared by all Jarvis clients.
import { z } from "zod";

export class SyncProblem extends Error {
  constructor(public code: string) {
    super(code);
  }
}
export function ensure(ok: unknown, code = "damaged"): asserts ok {
  if (!ok) throw new SyncProblem(code);
}
export const keyPattern = /^J1-[\w-]{43}$/;
export const idPattern = /^[a-f0-9]{64}$/;
export const devicePattern = /^[a-f0-9]{32}$/;
export const objectPattern =
  /^(?:head-[a-f0-9]{32}|(?:version|pack|blob)-[a-f0-9]{64})\.jv$/;
const hash = z.string().regex(idPattern);
export const indexSchema = z.object({
  format: z.literal(1),
  parents: z.array(hash).max(128),
  depth: z.number().int().nonnegative(),
  rows: z.record(
    z
      .string()
      .regex(
        /^(page|asset|property|value|view|comment|favorite|source):[\w-]{1,256}$/,
      ),
    z.tuple([hash, hash]),
  ),
  files: z.record(
    z.string().regex(/^[a-zA-Z0-9_.-]{1,255}$/),
    z.array(hash).min(1).max(8192),
  ),
});
export type Version = z.infer<typeof indexSchema>;
export const headSchema = z.object({
  id: hash,
  at: z.string().datetime(),
  label: z.string().max(240).optional(),
});
export type Row = Record<string, unknown>;
export type Rows = Map<string, Row>;
export function json(data: unknown): string {
  return JSON.stringify(data, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
export const maxObject = 32 * 1024 * 1024;
export const chunkSize = 4 * 1024 * 1024;
