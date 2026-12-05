/**
 * One-time Devnet setup (safe to re-run):
 *  1. keypairs for clinic, policy, supplier-a/b/c → ./keys (gitignored)
 *  2. devnet SOL: clinic is funded by hand at faucet.solana.com, policy is topped up from clinic
 *  3. tGEL mint (6 decimals), 10,000 tGEL minted to the clinic
 *  4. clinic approves the policy service as delegate with the monthly budget (on-chain cap)
 *
 * Run: npm run devnet:setup
 */
import "dotenv/config";
import {
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
  type Keypair,
} from "@solana/web3.js";
import {
  approveChecked,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import {
  ROLES,
  TGEL_DECIMALS,
  explorerAddress,
  getConnection,
  loadDevnetConfig,
  loadOrCreateKeypair,
  saveDevnetConfig,
  tetriToBaseUnits,
  type DevnetConfig,
} from "../packages/solana/src/index.ts";

const INITIAL_CLINIC_TGEL_TETRI = 10_000 * 100; // 10,000 tGEL
const MONTHLY_BUDGET_TETRI = 8_000 * 100; //       8,000 tGEL delegated to policy
const MIN_SOL = 0.5;
const POLICY_TOP_UP_SOL = 0.5;

const connection = getConnection();

/** The devnet RPC faucet is closed, so the clinic wallet is funded once by hand. */
async function ensureClinicSol(pk: PublicKey): Promise<boolean> {
  const balance = (await connection.getBalance(pk)) / LAMPORTS_PER_SOL;
  if (balance >= MIN_SOL + POLICY_TOP_UP_SOL) {
    console.log(`  clinic: ${balance.toFixed(2)} SOL ✓`);
    return true;
  }
  console.log(
    `  clinic: ${balance.toFixed(2)} SOL — not enough.\n\n` +
      `  → Open https://faucet.solana.com\n` +
      `  → Network: Devnet, address: ${pk.toBase58()}\n` +
      `  → Request at least ${MIN_SOL + POLICY_TOP_UP_SOL} SOL, then re-run: npm run devnet:setup\n`,
  );
  return false;
}

/** The policy service pays fees and escrow rent; top it up from the clinic wallet. */
async function ensurePolicySol(clinic: Keypair, policy: PublicKey) {
  const balance = (await connection.getBalance(policy)) / LAMPORTS_PER_SOL;
  if (balance >= POLICY_TOP_UP_SOL / 2) {
    console.log(`  policy: ${balance.toFixed(2)} SOL ✓`);
    return;
  }
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: clinic.publicKey,
      toPubkey: policy,
      lamports: Math.round(POLICY_TOP_UP_SOL * LAMPORTS_PER_SOL),
    }),
  );
  await sendAndConfirmTransaction(connection, tx, [clinic]);
  console.log(`  policy: topped up ${POLICY_TOP_UP_SOL} SOL from clinic ✓`);
}

async function main() {
  console.log("1) Keypairs");
  const keys = {} as Record<(typeof ROLES)[number], Keypair>;
  for (const role of ROLES) {
    const { keypair, created } = loadOrCreateKeypair(role);
    keys[role] = keypair;
    console.log(`  ${role}: ${keypair.publicKey.toBase58()}${created ? " (new)" : ""}`);
  }
  const clinic = keys["clinic"];
  const policy = keys["policy"];

  console.log("2) Devnet SOL");
  if (!(await ensureClinicSol(clinic.publicKey))) process.exit(0);
  await ensurePolicySol(clinic, policy.publicKey);

  console.log("3) tGEL mint");
  let existing: DevnetConfig | null = null;
  try {
    existing = loadDevnetConfig();
  } catch {
    existing = null;
  }
  const mint = existing
    ? new PublicKey(existing.mint)
    : await createMint(connection, clinic, clinic.publicKey, null, TGEL_DECIMALS);
  console.log(`  mint: ${mint.toBase58()}${existing ? "" : " (new)"}`);

  const clinicAta = await getOrCreateAssociatedTokenAccount(connection, clinic, mint, clinic.publicKey);
  if (!existing) {
    await mintTo(connection, clinic, mint, clinicAta.address, clinic, tetriToBaseUnits(INITIAL_CLINIC_TGEL_TETRI));
    console.log(`  minted ${INITIAL_CLINIC_TGEL_TETRI / 100} tGEL to clinic ✓`);
  }

  console.log("4) Monthly budget → policy service as delegate (on-chain cap)");
  const approveSig = await approveChecked(
    connection,
    clinic,
    mint,
    clinicAta.address,
    policy.publicKey,
    clinic,
    tetriToBaseUnits(MONTHLY_BUDGET_TETRI),
    TGEL_DECIMALS,
  );
  console.log(`  approved ${MONTHLY_BUDGET_TETRI / 100} tGEL ✓  https://explorer.solana.com/tx/${approveSig}?cluster=devnet`);

  const config: DevnetConfig = {
    cluster: "devnet",
    mint: mint.toBase58(),
    clinic: clinic.publicKey.toBase58(),
    policy: policy.publicKey.toBase58(),
    suppliers: {
      "supplier-a": keys["supplier-a"].publicKey.toBase58(),
      "supplier-b": keys["supplier-b"].publicKey.toBase58(),
      "supplier-c": keys["supplier-c"].publicKey.toBase58(),
    },
    clinicTokenAccount: clinicAta.address.toBase58(),
    delegatedBudgetTetri: MONTHLY_BUDGET_TETRI,
  };
  saveDevnetConfig(config);

  console.log("\nDone. Saved keys/devnet.json");
  console.log(`Clinic tGEL account: ${explorerAddress(config.clinicTokenAccount)}`);
  console.log(`Add to .env → TGEL_MINT=${config.mint}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
