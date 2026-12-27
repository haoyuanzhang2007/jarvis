/** Safari requests a two-byte slice before loading a local media element.
 * Serve one inclusive interval. Ignore malformed and multipart ranges and
 * return the complete representation if the supplied ETag has gone stale. */
export function assetSlice(headers: Headers, length: number, etag: string) {
  const range = headers.get("range");
  const validator = headers.get("if-range");
  if (!range || (validator && validator !== etag)) return null;
  const parts = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  if (!parts || !(parts[1] || parts[2])) return null;
  const suffix = !parts[1];
  const start = suffix
    ? Math.max(0, length - Number(parts[2]))
    : Number(parts[1]);
  const end = suffix || !parts[2] ? length - 1 : Number(parts[2]);
  if (!suffix && parts[2] && end < start) return null;
  if (start >= length)
    return { status: 416 as const, contentRange: `bytes */${length}` };
  const stop = Math.min(end + 1, length);
  return {
    status: 206 as const,
    start,
    stop,
    contentRange: `bytes ${start}-${stop - 1}/${length}`,
  };
}
