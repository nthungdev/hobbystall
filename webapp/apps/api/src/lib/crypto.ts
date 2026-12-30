import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { z } from "zod";

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

/** 256-bit URL-safe random token. */
export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

export const encryptedValueSchema = z.object({
  iv: z.string(),
  tag: z.string(),
  ciphertext: z.string(),
});
export type EncryptedValue = z.infer<typeof encryptedValueSchema>;

function keyBytes(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) throw new Error("Encryption key must be 32 bytes.");
  return key;
}

/** AES-256-GCM with a random 96-bit IV; every field is base64. */
export function encryptString(
  plaintext: string,
  base64Key: string,
): EncryptedValue {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(base64Key), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

/** Throws when the key is wrong or the value was tampered with. */
export function decryptString(
  value: EncryptedValue,
  base64Key: string,
): string {
  const iv = Buffer.from(value.iv, "base64");
  const tag = Buffer.from(value.tag, "base64");
  if (iv.length !== 12)
    throw new Error("Initialization vector must be 12 bytes.");
  if (tag.length !== 16)
    throw new Error("Authentication tag must be 16 bytes.");
  const decipher = createDecipheriv("aes-256-gcm", keyBytes(base64Key), iv, {
    authTagLength: 16,
  });
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(Buffer.from(value.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
