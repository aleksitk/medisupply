import { Connection, Keypair, PublicKey, clusterApiUrl } from "@solana/web3.js";
import fs from "node:fs";
import path from "node:path";

/** tGEL: devnet stand-in for GELT. 6 decimals → 1 GEL = 1_000_000 base units. */
export const TGEL_DECIMALS = 6;
const BASE_UNITS_PER_TETRI = 10n ** BigInt(TGEL_DECIMALS - 2); // 1 tetri = 10_000 base units

export const tetriToBaseUnits = (tetri: number): bigint => {
  if (!Number.isInteger(tetri) || tetri < 0) throw new Error(`Invalid tetri amount: ${tetri}`);
  return BigInt(tetri) * BASE_UNITS_PER_TETRI;
};

export const baseUnitsToTetri = (units: bigint): number => Number(units / BASE_UNITS_PER_TETRI);

export function getConnection(): Connection {
  return new Connection(process.env.SOLANA_RPC_URL ?? clusterApiUrl("devnet"), "confirmed");
}

/** Keypairs live in ./keys (gitignored). Never commit them. */
export const KEYS_DIR = path.resolve(process.cwd(), "keys");

/** "sensor" is the cold-chain sensor's ed25519 signing key (no SOL needed, not in ROLES). */
export type Role = "clinic" | "policy" | "supplier-a" | "supplier-b" | "supplier-c" | "sensor";
export const ROLES = ["clinic", "policy", "supplier-a", "supplier-b", "supplier-c"] as const;

const keyPath = (role: Role) => path.join(KEYS_DIR, `${role}.keypair.json`);

export function loadKeypair(role: Role): Keypair {
  const file = keyPath(role);
  if (!fs.existsSync(file)) {
    throw new Error(`Missing keypair for "${role}" at ${file}. Run: npm run devnet:setup`);
  }
  const secret = Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8")) as number[]);
  return Keypair.fromSecretKey(secret);
}

export function loadOrCreateKeypair(role: Role): { keypair: Keypair; created: boolean } {
  const file = keyPath(role);
  if (fs.existsSync(file)) return { keypair: loadKeypair(role), created: false };
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const keypair = Keypair.generate();
  fs.writeFileSync(file, JSON.stringify(Array.from(keypair.secretKey)));
  return { keypair, created: true };
}

/** Public addresses produced by setup (safe to share, written to keys/devnet.json). */
export type DevnetConfig = {
  cluster: "devnet";
  mint: string;
  clinic: string;
  policy: string;
  suppliers: Record<"supplier-a" | "supplier-b" | "supplier-c", string>;
  clinicTokenAccount: string;
  delegatedBudgetTetri: number;
};

const configPath = () => path.join(KEYS_DIR, "devnet.json");

export function saveDevnetConfig(config: DevnetConfig): void {
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

export function loadDevnetConfig(): DevnetConfig {
  const file = configPath();
  if (!fs.existsSync(file)) throw new Error(`Missing ${file}. Run: npm run devnet:setup`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as DevnetConfig;
}

export const mintFromConfig = (c: DevnetConfig) => new PublicKey(c.mint);
