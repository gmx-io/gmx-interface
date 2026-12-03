import { t } from "@lingui/macro";
import {
  decompileTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type Instruction,
} from "@solana/kit";

import { GMSOL_GLVS } from "config/gmsol/glvs";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import {
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { SOLANA_TRANSACTION_SIZE_LIMIT_BYTES, SOLANA_MAX_COMPUTE_UNITS } from "lib/solana/constants";
import {
  SOLANA_ATA_CREATE_ACCOUNT_COUNT,
  SOLANA_ATA_CREATE_IDEMPOTENT_INSTRUCTION,
  SOLANA_COMPUTE_BUDGET_INSTRUCTION,
  SOLANA_SYSTEM_TRANSFER_INSTRUCTION,
  SOLANA_TOKEN_SYNC_NATIVE_INSTRUCTION,
} from "lib/solana/instructions";

import { decodeGmsolLiquidityInstruction, LiquidityInstructionReader } from "./decodeLiquidityInstruction";
import {
  ASSOCIATED_TOKEN_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  WRAPPED_SOL_MINT,
  gmsolLiquidityAta,
  gmsolLiquidityPda,
} from "./liquidityAddresses";
import { getGmsolShiftTargets } from "./shiftMarkets";
import type { GmsolLiquidityQuote } from "./simulateLiquidity";

export type GmsolLiquidityPlan = {
  owner: string;
  recentBlockhash: string;
  quote: GmsolLiquidityQuote;
  groups: number[][][];
};
export function requireLiquidity(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const copy = (bytes: unknown) => Uint8Array.from(bytes as Uint8Array);
export function decodeLiquidityTransaction(
  bytes: Uint8Array,
  plan: Pick<GmsolLiquidityPlan, "owner" | "recentBlockhash">
) {
  requireLiquidity(
    bytes.length <= SOLANA_TRANSACTION_SIZE_LIMIT_BYTES,
    "Solana liquidity transaction exceeds packet size"
  );
  const transaction = getTransactionDecoder().decode(bytes);
  const canonical = copy(getTransactionEncoder().encode(transaction));
  requireLiquidity(
    canonical.length === bytes.length && canonical.every((value, index) => value === bytes[index]),
    "Noncanonical Solana liquidity transaction"
  );
  const compiled = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  requireLiquidity(
    compiled.version === 0 && !compiled.addressTableLookups?.length,
    "Unexpected Solana liquidity lookup tables or version"
  );
  requireLiquidity(
    compiled.header.numSignerAccounts === 1 &&
      compiled.header.numReadonlySignerAccounts === 0 &&
      compiled.staticAccounts[0] === plan.owner,
    "Unexpected Solana liquidity signer"
  );
  requireLiquidity(compiled.lifetimeToken === plan.recentBlockhash, "Unexpected Solana liquidity blockhash");
  const message = decompileTransactionMessage(compiled, { lastValidBlockHeight: 0n });
  return { transaction, message, compiled };
}

const names = {
  shift: "create_shift",
  deposit: "create_deposit",
  withdrawal: "create_withdrawal",
  glvDeposit: "create_glv_deposit",
  glvWithdrawal: "create_glv_withdrawal",
} as const;
// Pinned SDK builders default to 200,000 lamports (not the order fee).
const executionFees = {
  shift: 200_000n,
  deposit: 200_000n,
  withdrawal: 200_000n,
  glvDeposit: 200_000n,
  glvWithdrawal: 200_000n,
};

async function validateRequest(ix: Instruction, plan: GmsolLiquidityPlan) {
  const { quote, owner } = plan;
  const decoded = decodeGmsolLiquidityInstruction(copy(ix.data), ix.accounts?.map((account) => account.address) ?? []);
  requireLiquidity(decoded.name === names[quote.kind], "Unexpected Solana liquidity operation");
  if (quote.kind === "shift") return validateShiftRequest(decoded, plan.owner, quote);
  const { reader, accounts } = decoded;
  const nonce = reader.read(32);
  const seed = decoded.name.slice("create_".length);
  const request = await gmsolLiquidityPda(seed, [GMSOL_STORE_ADDRESS, owner], nonce);
  const market = GMSOL_MARKETS.find((entry) => entry.marketTokenAddress === quote.params.market_token);
  requireLiquidity(market, "Unsupported Solana liquidity market");
  const isDeposit = quote.kind === "deposit" || quote.kind === "glvDeposit";
  const glv = quote.kind === "glvDeposit" || quote.kind === "glvWithdrawal" ? quote.params.glv_token : undefined;
  requireLiquidity(!glv || GMSOL_GLVS.some((entry) => entry.address === glv), "Unsupported Solana liquidity GLV");
  const expected: Record<string, string> = {
    owner,
    receiver: owner,
    store: GMSOL_STORE_ADDRESS,
    market: await gmsolLiquidityPda("market", [GMSOL_STORE_ADDRESS, market.marketTokenAddress]),
    [seed]: request,
    market_token: market.marketTokenAddress,
    system_program: SOLANA_SYSTEM_PROGRAM_ID,
    token_program: SOLANA_TOKEN_PROGRAM_ID,
    associated_token_program: ASSOCIATED_TOKEN_PROGRAM,
    market_token_escrow: await gmsolLiquidityAta(request, market.marketTokenAddress),
  };
  const deposit = quote.kind === "deposit" || quote.kind === "glvDeposit" ? quote.params : undefined;
  const longAmount = deposit?.long_pay_amount ?? 0n;
  const shortAmount = deposit?.short_pay_amount ?? 0n;
  if (isDeposit) {
    for (const [side, mint, amount] of [
      ["long", market.longTokenAddress, longAmount],
      ["short", market.shortTokenAddress, shortAmount],
    ] as const) {
      expected[`initial_${side}_token`] = amount > 0n ? mint : GMSOL_STORE_PROGRAM_ID;
      expected[`initial_${side}_token_source`] =
        amount > 0n ? await gmsolLiquidityAta(owner, mint) : GMSOL_STORE_PROGRAM_ID;
      expected[`initial_${side}_token_escrow`] =
        amount > 0n ? await gmsolLiquidityAta(request, mint) : GMSOL_STORE_PROGRAM_ID;
    }
    if (quote.kind === "deposit") expected.market_token_ata = await gmsolLiquidityAta(owner, market.marketTokenAddress);
    if (quote.kind === "glvDeposit")
      expected.market_token_source =
        (quote.params.market_token_amount ?? 0n) > 0n
          ? await gmsolLiquidityAta(owner, market.marketTokenAddress)
          : GMSOL_STORE_PROGRAM_ID;
  } else {
    expected.final_long_token = market.longTokenAddress;
    expected.final_short_token = market.shortTokenAddress;
    expected.final_long_token_escrow = await gmsolLiquidityAta(request, market.longTokenAddress);
    expected.final_short_token_escrow = await gmsolLiquidityAta(request, market.shortTokenAddress);
    if (quote.kind === "withdrawal")
      expected.market_token_source = await gmsolLiquidityAta(owner, market.marketTokenAddress);
  }
  if (glv) {
    expected.glv_token = glv;
    expected.glv = await gmsolLiquidityPda("glv", [glv]);
    expected.glv_token_program = SOLANA_TOKEN_2022_PROGRAM_ID;
    expected.glv_token_escrow = await gmsolLiquidityAta(request, glv, SOLANA_TOKEN_2022_PROGRAM_ID);
    if (!isDeposit) expected.glv_token_source = await gmsolLiquidityAta(owner, glv, SOLANA_TOKEN_2022_PROGRAM_ID);
  }
  for (const [key, value] of Object.entries(accounts))
    requireLiquidity(value === expected[key], `Unexpected Solana liquidity account: ${key}`);
  requireLiquidity(reader.uint(8) === executionFees[quote.kind], "Unexpected Solana liquidity execution fee");
  requireLiquidity(reader.uint(1) === 0n && reader.uint(1) === 0n, "Unexpected Solana liquidity swap path");
  const amounts: bigint[] =
    quote.kind === "deposit"
      ? [longAmount, shortAmount, quote.params.min_receive_amount ?? 0n]
      : quote.kind === "glvDeposit"
        ? [
            longAmount,
            shortAmount,
            quote.params.market_token_amount ?? 0n,
            quote.params.min_market_token_amount ?? 0n,
            quote.params.min_receive_amount ?? 0n,
          ]
        : quote.kind === "withdrawal"
          ? [
              quote.params.market_token_amount ?? 0n,
              quote.params.min_long_receive_amount ?? 0n,
              quote.params.min_short_receive_amount ?? 0n,
            ]
          : [
              quote.params.glv_token_amount ?? 0n,
              quote.params.min_long_receive_amount ?? 0n,
              quote.params.min_short_receive_amount ?? 0n,
            ];
  for (const amount of amounts)
    requireLiquidity(reader.uint(8) === amount, "Unexpected Solana liquidity amount or slippage bound");
  requireLiquidity(
    reader.boolean() === !quote.params.skip_unwrap_native_on_receive,
    "Unexpected Solana liquidity native output"
  );
  reader.end();
  const spends = new Map<string, { amount: bigint; program: string }>();
  const addSpend = (mint: string, amount: bigint, program: string = SOLANA_TOKEN_PROGRAM_ID) => {
    if (amount === 0n || (quote.payWithNativeSol && mint === WRAPPED_SOL_MINT)) return;
    spends.set(mint, { amount: (spends.get(mint)?.amount ?? 0n) + amount, program });
  };
  if (isDeposit) {
    addSpend(market.longTokenAddress, longAmount);
    addSpend(market.shortTokenAddress, shortAmount);
    if (quote.kind === "glvDeposit") addSpend(market.marketTokenAddress, quote.params.market_token_amount ?? 0n);
  } else if (quote.kind === "withdrawal") addSpend(market.marketTokenAddress, quote.params.market_token_amount ?? 0n);
  else if (quote.kind === "glvWithdrawal")
    addSpend(quote.params.glv_token, quote.params.glv_token_amount ?? 0n, SOLANA_TOKEN_2022_PROGRAM_ID);
  const tokenSpends = await Promise.all(
    [...spends].map(async ([mint, details]) => ({
      mint,
      ...details,
      address: await gmsolLiquidityAta(owner, mint, details.program),
    }))
  );
  return {
    request,
    tokenSpends,
    market,
    target: undefined,
    glv,
    executionLamports: executionFees[quote.kind],
    wrapLamports: quote.payWithNativeSol
      ? (market.longTokenAddress === WRAPPED_SOL_MINT ? longAmount : 0n) +
        (market.shortTokenAddress === WRAPPED_SOL_MINT ? shortAmount : 0n)
      : 0n,
  };
}

async function validateShiftRequest(
  decoded: ReturnType<typeof decodeGmsolLiquidityInstruction>,
  owner: string,
  quote: Extract<GmsolLiquidityQuote, { kind: "shift" }>
) {
  const { reader, accounts } = decoded;
  const request = await gmsolLiquidityPda("shift", [GMSOL_STORE_ADDRESS, owner], reader.read(32));
  const market = GMSOL_MARKETS.find((entry) => entry.marketTokenAddress === quote.params.from_market_token);
  const target = getGmsolShiftTargets(quote.params.from_market_token).find(
    (entry) => entry.marketTokenAddress === quote.params.to_market_token
  );
  requireLiquidity(market && target, t`Unsupported Solana shift target`);
  const expected: Record<string, string> = {
    owner,
    receiver: owner,
    store: GMSOL_STORE_ADDRESS,
    from_market: await gmsolLiquidityPda("market", [GMSOL_STORE_ADDRESS, market.marketTokenAddress]),
    to_market: await gmsolLiquidityPda("market", [GMSOL_STORE_ADDRESS, target.marketTokenAddress]),
    shift: request,
    from_market_token: market.marketTokenAddress,
    to_market_token: target.marketTokenAddress,
    from_market_token_escrow: await gmsolLiquidityAta(request, market.marketTokenAddress),
    to_market_token_escrow: await gmsolLiquidityAta(request, target.marketTokenAddress),
    from_market_token_source: await gmsolLiquidityAta(owner, market.marketTokenAddress),
    to_market_token_ata: await gmsolLiquidityAta(owner, target.marketTokenAddress),
    system_program: SOLANA_SYSTEM_PROGRAM_ID,
    token_program: SOLANA_TOKEN_PROGRAM_ID,
    associated_token_program: ASSOCIATED_TOKEN_PROGRAM,
  };
  for (const [key, value] of Object.entries(accounts))
    requireLiquidity(value === expected[key], `Unexpected Solana liquidity account: ${key}`);
  requireLiquidity(reader.uint(8) === executionFees.shift, "Unexpected Solana liquidity execution fee");
  for (const amount of [quote.params.from_market_token_amount, quote.params.min_to_market_token_amount])
    requireLiquidity(
      amount !== undefined && amount > 0n && reader.uint(8) === amount,
      "Unexpected Solana liquidity amount or slippage bound"
    );
  reader.end();
  requireLiquidity(!quote.payWithNativeSol, "Unexpected Solana shift native funding");
  return {
    request,
    market,
    target,
    glv: undefined,
    tokenSpends: [
      {
        mint: market.marketTokenAddress,
        amount: quote.params.from_market_token_amount!,
        program: SOLANA_TOKEN_PROGRAM_ID,
        address: expected.from_market_token_source,
      },
    ],
    executionLamports: executionFees.shift,
    wrapLamports: 0n,
  };
}

export async function validateGmsolLiquidityPlan(plan: GmsolLiquidityPlan) {
  const quote = plan.quote;
  const minima =
    quote.kind === "deposit" || quote.kind === "glvDeposit"
      ? [quote.params.min_receive_amount ?? 0n]
      : quote.kind === "shift"
        ? [quote.params.min_to_market_token_amount ?? 0n]
        : [quote.params.min_long_receive_amount ?? 0n, quote.params.min_short_receive_amount ?? 0n];
  requireLiquidity(
    minima.some((amount) => amount > 0n),
    "Solana liquidity output is too small"
  );
  requireLiquidity(
    plan.groups.length > 0 && plan.groups.every((group) => group.length > 0),
    "Empty Solana liquidity transaction group"
  );
  const instructions = plan.groups.flatMap((group) =>
    group.flatMap((bytes) => decodeLiquidityTransaction(Uint8Array.from(bytes), plan).message.instructions)
  );
  const requests = instructions.filter((ix) => {
    if (ix.programAddress !== GMSOL_STORE_PROGRAM_ID) return false;
    return (
      decodeGmsolLiquidityInstruction(copy(ix.data), ix.accounts?.map((account) => account.address) ?? []).name !==
      "prepare_user"
    );
  });
  requireLiquidity(requests.length === 1, "Expected exactly one Solana liquidity request");
  const request = await validateRequest(requests[0], plan);
  const allowedMints = new Map([
    [request.market.marketTokenAddress, SOLANA_TOKEN_PROGRAM_ID],
    [request.market.longTokenAddress, SOLANA_TOKEN_PROGRAM_ID],
    [request.market.shortTokenAddress, SOLANA_TOKEN_PROGRAM_ID],
  ]);
  if (request.target) allowedMints.set(request.target.marketTokenAddress, SOLANA_TOKEN_PROGRAM_ID);
  if (request.glv) allowedMints.set(request.glv, SOLANA_TOKEN_2022_PROGRAM_ID);
  const tokenAccounts = new Map<string, { owner: string; mint: string; program: string }>();
  const user = await gmsolLiquidityPda("user", [GMSOL_STORE_ADDRESS, plan.owner]);
  const wrappedAta = await gmsolLiquidityAta(plan.owner, WRAPPED_SOL_MINT);
  let wrapLamports = 0n;
  let preparedUser = false;
  let syncNativeCount = 0;
  for (const ix of instructions) {
    const keys = ix.accounts?.map((account) => account.address) ?? [];
    const reader = new LiquidityInstructionReader(copy(ix.data));
    if (ix.programAddress === GMSOL_STORE_PROGRAM_ID) {
      if (ix === requests[0]) continue;
      const decoded = decodeGmsolLiquidityInstruction(copy(ix.data), keys);
      requireLiquidity(
        !preparedUser &&
          decoded.name === "prepare_user" &&
          decoded.accounts.owner === plan.owner &&
          decoded.accounts.store === GMSOL_STORE_ADDRESS &&
          decoded.accounts.user === user &&
          decoded.accounts.system_program === SOLANA_SYSTEM_PROGRAM_ID,
        "Unexpected Solana liquidity user preparation"
      );
      decoded.reader.end();
      preparedUser = true;
    } else if (ix.programAddress === ASSOCIATED_TOKEN_PROGRAM) {
      requireLiquidity(
        reader.uint(1) === BigInt(SOLANA_ATA_CREATE_IDEMPOTENT_INSTRUCTION) &&
          keys.length === SOLANA_ATA_CREATE_ACCOUNT_COUNT,
        "Unexpected Solana liquidity token preparation"
      );
      reader.end();
      const [payer, ata, owner, mint, system, tokenProgram] = keys;
      requireLiquidity(
        payer === plan.owner &&
          (owner === plan.owner || owner === request.request) &&
          allowedMints.get(mint) === tokenProgram &&
          system === SOLANA_SYSTEM_PROGRAM_ID &&
          ata === (await gmsolLiquidityAta(owner, mint, tokenProgram)),
        "Unexpected Solana liquidity token account"
      );
      tokenAccounts.set(ata, { owner, mint, program: tokenProgram });
    } else if (ix.programAddress === COMPUTE_BUDGET_PROGRAM) {
      const kind = reader.uint(1);
      requireLiquidity(keys.length === 0, "Unexpected Solana liquidity compute accounts");
      if (kind === BigInt(SOLANA_COMPUTE_BUDGET_INSTRUCTION.setComputeUnitLimit))
        requireLiquidity(reader.uint(4) <= SOLANA_MAX_COMPUTE_UNITS, "Solana liquidity compute limit is too high");
      else if (kind === BigInt(SOLANA_COMPUTE_BUDGET_INSTRUCTION.setComputeUnitPrice))
        requireLiquidity(reader.uint(8) <= 1_000_000n, "Solana liquidity priority fee is too high");
      else throw new Error("Unexpected Solana liquidity compute instruction");
      reader.end();
    } else if (ix.programAddress === SOLANA_SYSTEM_PROGRAM_ID) {
      requireLiquidity(
        reader.uint(4) === BigInt(SOLANA_SYSTEM_TRANSFER_INSTRUCTION) &&
          keys.length === 2 &&
          keys[0] === plan.owner &&
          keys[1] === wrappedAta,
        "Unexpected Solana liquidity SOL transfer"
      );
      wrapLamports += reader.uint(8);
      reader.end();
    } else if (ix.programAddress === SOLANA_TOKEN_PROGRAM_ID) {
      requireLiquidity(
        reader.uint(1) === BigInt(SOLANA_TOKEN_SYNC_NATIVE_INSTRUCTION) && keys.length === 1 && keys[0] === wrappedAta,
        "Unexpected Solana liquidity token instruction"
      );
      reader.end();
      syncNativeCount++;
    } else throw new Error("Unexpected Solana liquidity instruction program");
  }
  requireLiquidity(
    wrapLamports === request.wrapLamports && syncNativeCount === (wrapLamports > 0n ? 1 : 0),
    "Unexpected Solana liquidity native funding"
  );
  return {
    request: request.request,
    tokenSpends: request.tokenSpends,
    executionLamports: request.executionLamports,
    wrapLamports,
    preparedUser: preparedUser ? user : undefined,
    tokenAccounts: [...tokenAccounts].map(([address, details]) => ({ address, ...details })),
  };
}
