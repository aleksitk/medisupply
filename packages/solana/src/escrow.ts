import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
  type Connection,
} from "@solana/web3.js";
import {
  ACCOUNT_SIZE,
  TOKEN_PROGRAM_ID,
  createCloseAccountInstruction,
  createInitializeAccount3Instruction,
  createTransferCheckedInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
} from "@solana/spl-token";
import { createMemoInstruction } from "@solana/spl-memo";
import { TGEL_DECIMALS, baseUnitsToTetri, tetriToBaseUnits } from "./config.ts";
import { explorerTx } from "./explorer.ts";

/**
 * Escrow without a custom program (hackathon trade-off, documented in README):
 *
 *  - The clinic approved the policy service as SPL-token DELEGATE on its tGEL account,
 *    with an allowance = monthly budget. The token program itself enforces that cap:
 *    the policy service can never move more than the clinic approved.
 *  - Each order gets its own escrow token account, owned by the policy service.
 *  - lock:   clinic account → escrow account   (policy signs as delegate)
 *  - settle: escrow → supplier (release) and/or escrow → clinic (refund), then close.
 *  - Every transaction carries a Memo with the order id and the audit-log hash,
 *    so each step is verifiable on Solana Explorer.
 *
 * The agent never holds any of these keys.
 */

export type EscrowContext = {
  connection: Connection;
  /** Policy service keypair: delegate on the clinic account, owner of escrow accounts, fee payer */
  policy: Keypair;
  mint: PublicKey;
  clinic: PublicKey;
};

export type TxResult = { signature: string; explorer: string };

function memo(op: "lock" | "release" | "refund" | "settle", orderId: string, auditHash: string) {
  return JSON.stringify({ app: "medisupply", op, orderId, auditHash });
}

export async function lockEscrow(
  ctx: EscrowContext,
  args: { orderId: string; amountTetri: number; auditHash: string },
): Promise<TxResult & { escrowAccount: string }> {
  const { connection, policy, mint, clinic } = ctx;
  const amount = tetriToBaseUnits(args.amountTetri);
  if (amount === 0n) throw new Error("Escrow amount must be greater than zero");

  const escrow = Keypair.generate();
  const clinicAta = getAssociatedTokenAddressSync(mint, clinic);
  const rent = await connection.getMinimumBalanceForRentExemption(ACCOUNT_SIZE);

  const tx = new Transaction().add(
    SystemProgram.createAccount({
      fromPubkey: policy.publicKey,
      newAccountPubkey: escrow.publicKey,
      space: ACCOUNT_SIZE,
      lamports: rent,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeAccount3Instruction(escrow.publicKey, mint, policy.publicKey),
    // policy signs as the clinic's delegate; fails on-chain if allowance is exceeded
    createTransferCheckedInstruction(clinicAta, mint, escrow.publicKey, policy.publicKey, amount, TGEL_DECIMALS),
    createMemoInstruction(memo("lock", args.orderId, args.auditHash), [policy.publicKey]),
  );

  const signature = await sendAndConfirmTransaction(connection, tx, [policy, escrow]);
  return { signature, explorer: explorerTx(signature), escrowAccount: escrow.publicKey.toBase58() };
}

/**
 * Split the escrow between supplier (release) and clinic (refund), then close the escrow account.
 * releaseTetri + refundTetri must equal the escrow balance.
 */
export async function settleEscrow(
  ctx: EscrowContext,
  args: {
    orderId: string;
    escrowAccount: string;
    supplierWallet: string;
    releaseTetri: number;
    refundTetri: number;
    auditHash: string;
  },
): Promise<TxResult> {
  const { connection, policy, mint, clinic } = ctx;
  const escrowPk = new PublicKey(args.escrowAccount);
  const balance = (await getAccount(connection, escrowPk)).amount;
  const release = tetriToBaseUnits(args.releaseTetri);
  const refund = tetriToBaseUnits(args.refundTetri);
  if (release + refund !== balance) {
    throw new Error(
      `Settlement ${args.releaseTetri}+${args.refundTetri} tetri does not match escrow balance ${baseUnitsToTetri(balance)} tetri`,
    );
  }

  const op = refund === 0n ? "release" : release === 0n ? "refund" : "settle";
  const tx = new Transaction();

  if (release > 0n) {
    const supplierAta = await getOrCreateAssociatedTokenAccount(
      connection,
      policy,
      mint,
      new PublicKey(args.supplierWallet),
    );
    tx.add(createTransferCheckedInstruction(escrowPk, mint, supplierAta.address, policy.publicKey, release, TGEL_DECIMALS));
  }
  if (refund > 0n) {
    const clinicAta = getAssociatedTokenAddressSync(mint, clinic);
    tx.add(createTransferCheckedInstruction(escrowPk, mint, clinicAta, policy.publicKey, refund, TGEL_DECIMALS));
  }
  // return the escrow account's rent to the policy service
  tx.add(createCloseAccountInstruction(escrowPk, policy.publicKey, policy.publicKey));
  tx.add(createMemoInstruction(memo(op, args.orderId, args.auditHash), [policy.publicKey]));

  const signature = await sendAndConfirmTransaction(connection, tx, [policy]);
  return { signature, explorer: explorerTx(signature) };
}

export const releaseEscrow = (
  ctx: EscrowContext,
  args: { orderId: string; escrowAccount: string; supplierWallet: string; amountTetri: number; auditHash: string },
) => settleEscrow(ctx, { ...args, releaseTetri: args.amountTetri, refundTetri: 0 });

export const refundEscrow = (
  ctx: EscrowContext,
  args: { orderId: string; escrowAccount: string; supplierWallet: string; amountTetri: number; auditHash: string },
) => settleEscrow(ctx, { ...args, releaseTetri: 0, refundTetri: args.amountTetri });

/** Remaining on-chain allowance the clinic gave the policy service (the on-chain budget cap). */
export async function remainingAllowanceTetri(ctx: EscrowContext): Promise<number> {
  const acc = await getAccount(ctx.connection, getAssociatedTokenAddressSync(ctx.mint, ctx.clinic));
  if (!acc.delegate || !acc.delegate.equals(ctx.policy.publicKey)) return 0;
  return baseUnitsToTetri(acc.delegatedAmount);
}
