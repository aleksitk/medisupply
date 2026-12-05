import nacl from "tweetnacl";
import bs58 from "bs58";
import { canonicalJson } from "./canonical.ts";

/**
 * ed25519 signatures over canonical JSON.
 * Used for Cart Mandates (supplier), Intent Mandates (clinic) and sensor readings.
 * Solana keypairs are ed25519, so a Solana secretKey (64 bytes) can sign directly.
 */

const encode = (value: unknown) => new TextEncoder().encode(canonicalJson(value));

export function signBody(body: unknown, secretKey: Uint8Array): { publicKey: string; signature: string } {
  const keyPair = nacl.sign.keyPair.fromSecretKey(secretKey);
  const signature = nacl.sign.detached(encode(body), keyPair.secretKey);
  return { publicKey: bs58.encode(keyPair.publicKey), signature: bs58.encode(signature) };
}

export function verifyBody(body: unknown, publicKey: string, signature: string): boolean {
  try {
    return nacl.sign.detached.verify(encode(body), bs58.decode(signature), bs58.decode(publicKey));
  } catch {
    return false;
  }
}
