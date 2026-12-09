import { toHex } from "./api-keys";
import { HDKey } from "viem/accounts";

export const IV_BYTES = 12;
export const TAG_BYTES = 16;

type EncryptionPurpose = "xpub" | "webhook_secret";

export type Cipher = ReturnType<typeof createCipher>;
export type Fingerprinter = ReturnType<typeof createFingerprinter>;

export class DecryptionError extends Error {
  override name = "DecryptionError";

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

export const hmacSign = async (secret: string, message: string) => {
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(message),
  );

  return toHex(new Uint8Array(signature));
};

export const importDataKey = async (base64: string) => {
  const decoded = Buffer.from(base64, "base64");

  if (decoded.byteLength !== 32)
    throw new Error(
      `encryption key byte length should be 32, got ${decoded.byteLength}`,
    );

  return crypto.subtle.importKey("raw", decoded, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
};

export const importHmacKey = async (base64: string) => {
  const decoded = Buffer.from(base64, "base64");

  if (decoded.byteLength !== 32)
    throw new Error(
      `hmac key byte length should be 32, got ${decoded.byteLength}`,
    );

  return await crypto.subtle.importKey(
    "raw",
    decoded,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
};

export const aadFor = (merchantId: string, purpose: EncryptionPurpose) =>
  new TextEncoder().encode(`${merchantId}:${purpose}`);

export const createFingerprinter = (key: CryptoKey) => ({
  fingerprintXpub: async (hd: HDKey) => {
    const bytes = new Uint8Array(65);
    bytes.set(hd.publicKey!, 0);
    bytes.set(hd.chainCode!, 33);

    return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, bytes)));
  },
});

export const createCipher = (key: CryptoKey, version: number) => ({
  encrypt: async (plaintext: string, aad: Uint8Array<ArrayBuffer>) => {
    const bytes = new TextEncoder().encode(plaintext);

    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: aad },
        key,
        bytes,
      ),
    );

    return Buffer.concat([iv, ct]);
  },
  decrypt: async (data: Uint8Array, aad: Uint8Array<ArrayBuffer>) => {
    const minBytes = IV_BYTES + TAG_BYTES;
    if (data.byteLength < minBytes)
      throw new Error(`byte length should be at least ${minBytes}`);

    const bytes = new Uint8Array(data);
    const iv = bytes.subarray(0, IV_BYTES);
    const ct = bytes.subarray(IV_BYTES);

    try {
      const decrypted = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: aad },
        key,
        ct,
      );

      return new TextDecoder().decode(decrypted);
    } catch (err) {
      throw new DecryptionError(
        "decryption failed: wrong key, AAD or corrupted data",
        { cause: err },
      );
    }
  },
  version,
});
