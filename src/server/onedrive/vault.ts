import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import {
  ensure,
  json,
  keyPattern,
  maxObject,
  objectPattern,
  SyncProblem,
} from "@/lib/drive/format";
export * from "@/lib/drive/format";

export const recovery = () => "J1-" + randomBytes(32).toString("base64url");
export const digest = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
export interface Store {
  heads(): Promise<string[]>;
  get(name: string): Promise<Buffer>;
  put(name: string, body: Buffer): Promise<void | string>;
  revision?(name: string): Promise<string | undefined>;
}
export class Vault {
  readonly name: string;
  private readonly key: Buffer;
  constructor(key: string) {
    ensure(keyPattern.test(key), "key");
    this.key = Buffer.from(key.slice(3), "base64url");
    ensure(
      this.key.length === 32 && this.key.toString("base64url") === key.slice(3),
      "key",
    );
    this.name = "Jarvis-" + this.id("workspace", Buffer.alloc(0)).slice(0, 32);
  }
  id(kind: string, data: Buffer) {
    return createHmac("sha256", this.key)
      .update("jarvis/1/" + kind + "/")
      .update(data)
      .digest("hex");
  }
  seal(name: string, bytes: Buffer) {
    ensure(objectPattern.test(name));
    ensure(bytes.length < maxObject - 64, "large");
    const nonce = randomBytes(12);
    const enc = createCipheriv("aes-256-gcm", this.key, nonce);
    enc.setAAD(Buffer.from(this.name + "/" + name));
    return Buffer.concat([
      nonce,
      enc.update(bytes),
      enc.final(),
      enc.getAuthTag(),
    ]);
  }
  open(name: string, bytes: Buffer) {
    ensure(
      objectPattern.test(name) &&
        bytes.length >= 28 &&
        bytes.length <= maxObject,
    );
    try {
      const dec = createDecipheriv(
        "aes-256-gcm",
        this.key,
        bytes.subarray(0, 12),
      );
      dec.setAAD(Buffer.from(this.name + "/" + name));
      dec.setAuthTag(bytes.subarray(-16));
      const data = Buffer.concat([
        dec.update(bytes.subarray(12, -16)),
        dec.final(),
      ]);
      if (!name.startsWith("head-"))
        ensure(name === this.fileName(name.split("-")[0], data));
      return data;
    } catch {
      throw new SyncProblem("damaged");
    }
  }
  fileName(kind: string, bytes: Buffer) {
    return kind + "-" + this.id(kind, bytes) + ".jv";
  }
}
export function pack(data: unknown) {
  const bytes = Buffer.from(json(data));
  ensure(bytes.length <= maxObject, "large");
  return brotliCompressSync(bytes, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 3 },
  });
}
export function unpack(bytes: Buffer): unknown {
  try {
    return JSON.parse(
      brotliDecompressSync(bytes, { maxOutputLength: maxObject }).toString(
        "utf8",
      ),
    );
  } catch {
    throw new SyncProblem("damaged");
  }
}
