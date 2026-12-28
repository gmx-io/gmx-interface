import type { CreateOrderOptions, CreateOrdersBuilder } from "@gmsol-labs/gmsol-sdk";
import {
  AccountRole,
  address,
  blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  getCompiledTransactionMessageEncoder,
  getTransactionEncoder,
  type Instruction,
  type TransactionMessageBytes,
} from "@solana/kit";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import {
  GMSOL_MAX_ORDERS_PER_ACTION,
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { GMSOL_NATIVE_TOKEN, GMSOL_TOKENS } from "config/gmsol/tokens";
import { loadGmsolSdk, type GmsolSdk } from "domain/gmsol/loadGmsolSdk";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD } from "domain/tpsl/utils";
import { copySolanaBytes } from "lib/solana/bytes";
import { SOLANA_MAX_COMPUTE_UNITS, SOLANA_TRANSACTION_SIZE_LIMIT_BYTES } from "lib/solana/constants";
import {
  encodeComputeUnitLimit,
  encodeComputeUnitPrice,
  SOLANA_ATA_CREATE_ACCOUNTS,
  SOLANA_ATA_CREATE_IDEMPOTENT_INSTRUCTION,
  SOLANA_COMPUTE_BUDGET_INSTRUCTION,
  SOLANA_SYSTEM_TRANSFER_INSTRUCTION,
  SOLANA_SYSTEM_TRANSFER_LAMPORTS_OFFSET,
  SOLANA_TOKEN_CLOSE_ACCOUNT_INSTRUCTION,
  SOLANA_TOKEN_SYNC_NATIVE_INSTRUCTION,
} from "lib/solana/instructions";

import { getGmsolAta } from "./addresses";
import { compactCreateOrderData, decodeGmsolStoreInstruction, type GmsolInstructionName } from "./decodeInstruction";
import {
  assertGmsolSwapPath,
  assertGmsolTokenSwapPath,
  toGmsolOrderParams,
  toGmsolSwapParams,
  toGmsolUpdateParams,
} from "./orderInputs";
import { isGmsolIncreaseKind, isGmsolTriggerKind } from "./orderKinds";
import { GMSOL_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS, GMSOL_WRAP_COMPUTE_UNITS } from "./solReserve";
import type { GmsolCreateOrder, GmsolOrderAction, GmsolTransactionPlan } from "./types";
import {
  assertGmsolOrderOwner,
  assertGmsolPositionPreparation,
  decodeGmsolTransaction,
  requireGmsol,
  validateGmsolTransactionPlan,
} from "./validateTransaction";

type CreateAction = Extract<GmsolOrderAction, { type: "create" }>;
type SwapAction = Extract<GmsolOrderAction, { type: "swap" }>;
type GroupOptions = {
  wasm: GmsolSdk;
  common: Pick<CreateOrderOptions, "payer" | "recent_blockhash" | "program" | "transaction_group">;
};
type AtomicInstruction = Instruction & { storeInstructionName: GmsolInstructionName | undefined };

const WRAPPED_SOL_MINT = GMSOL_NATIVE_TOKEN.wrappedAddress;

function assertOwner(action: Extract<GmsolOrderAction, { type: "update" | "cancel" }>, owner: string) {
  assertGmsolOrderOwner(action.order, owner);
  requireGmsol(action.order.callback === undefined, "Callback orders are not supported by the pinned validator");
}

// The validator restricts these to the wallet's SOL transfer into, and SyncNative of, its own WSOL account.
const isWrapInstruction = (ix: Instruction) =>
  ix.programAddress === SOLANA_SYSTEM_PROGRAM_ID || ix.programAddress === SOLANA_TOKEN_PROGRAM_ID;

export async function buildGmsolOrderTransactions({
  owner,
  action,
  recentBlockhash,
  lastValidBlockHeight,
  lookupTables,
  wrappedSolBalance,
  sdk = undefined,
}: Pick<GmsolTransactionPlan, "owner" | "action" | "recentBlockhash" | "lastValidBlockHeight" | "lookupTables"> & {
  wrappedSolBalance: bigint | undefined;
  sdk?: GmsolSdk;
}): Promise<GmsolTransactionPlan> {
  requireGmsol(getIsSolanaNetworkEnabled(), "Solana network is disabled");
  address(owner);
  // Snapshot the user's intent and LUT contents; later edits must not change a pending signature.
  const plan: GmsolTransactionPlan = structuredClone({
    owner,
    action,
    recentBlockhash,
    lastValidBlockHeight,
    lookupTables,
    wrappedSolBalance,
    groups: [],
  });
  action = plan.action;
  const wasm = sdk ?? (await loadGmsolSdk());
  const transaction_group = {
    luts: new Map(Object.entries(plan.lookupTables).map(([key, addresses]) => [key, [...addresses]])),
    max_transaction_size: SOLANA_TRANSACTION_SIZE_LIMIT_BYTES,
  };
  const common = {
    payer: owner,
    recent_blockhash: recentBlockhash,
    program: { id: GMSOL_STORE_PROGRAM_ID, store: GMSOL_STORE_ADDRESS },
    transaction_group,
  };
  if (action.type === "wrap" || action.type === "unwrapAll") {
    const instructions =
      action.type === "wrap"
        ? await buildWrapInstructions(owner, action.lamports)
        : await buildUnwrapInstructions(owner);
    plan.groups = [[compileGmsolInstructions({ plan, instructions, units: GMSOL_WRAP_COMPUTE_UNITS })]];
    // Wrapping is a wallet-only transaction: no order, no keeper, no order accounts to validate.
    await validateGmsolTransactionPlan(plan);
    return plan;
  }
  const group =
    action.type === "create"
      ? buildCreateOrdersGroup({ action, wasm, common })
      : action.type === "swap"
        ? buildSwapOrderGroup({ action, wasm, common })
        : action.type === "update"
          ? buildUpdateOrderGroup({ action, wasm, common })
          : buildCancelOrderGroup({ action, wasm, common });
  try {
    plan.groups = group.serialize().map((txs) => txs.map((bytes) => Uint8Array.from(bytes)));
  } finally {
    group.free();
  }
  const firstOrder = action.type === "create" ? action.orders[0] : undefined;
  if (firstOrder?.kind === "MarketIncrease" && firstOrder.sizeDeltaUsd === 0n) {
    await requireExistingDepositPosition(plan, firstOrder);
  } else if (
    action.type === "create" &&
    action.atomic &&
    (plan.groups.flat().length > 1 || plan.wrappedSolBalance !== undefined)
  ) {
    // A WASM TransactionGroup is not atomic; all orders must share one v0 message.
    const { instructions, units } = mergeAtomicOrderInstructions(plan, action);
    plan.groups = splitAtomicOrderInstructions({ plan, instructions, units });
  }
  await validateGmsolTransactionPlan(plan);
  return plan;
}

async function requireExistingDepositPosition(plan: GmsolTransactionPlan, order: GmsolCreateOrder) {
  requireGmsol(
    plan.groups.length === 1 && plan.groups[0].length === 1,
    "A collateral deposit requires one transaction; no accounts were prepared"
  );
  const { tx, compiled, message } = decodeGmsolTransaction(plan.groups[0][0], plan);
  // The pinned JS builder always emits the Rust builder's optional init_if_needed. On an existing
  // position it only checks the same PDA/owner/store/market/side that create_order_v2 requires.
  let index = -1;
  for (const [i, ix] of message.instructions.entries()) {
    const decoded = decodeGmsolStoreInstruction(ix);
    if (decoded?.name !== "prepare_position") continue;
    requireGmsol(index === -1, "Duplicate deposit position preparation");
    await assertGmsolPositionPreparation(decoded, order, plan.owner);
    index = i;
  }
  requireGmsol(index !== -1, "Pinned deposit builder did not emit its expected position preparation");
  // Preserve every other compiled instruction, account index/privilege and LUT descriptor verbatim.
  // create_order_v2 now fails atomically on a missing PDA, both at pre-prompt simulation and on-chain.
  const messageBytes = getCompiledTransactionMessageEncoder().encode({
    ...compiled,
    instructions: compiled.instructions.filter((_, i) => i !== index),
  }) as TransactionMessageBytes;
  plan.groups[0][0] = copySolanaBytes(getTransactionEncoder().encode({ ...tx, messageBytes }));
}

function assertCreateActionShape(action: CreateAction) {
  requireGmsol(
    action.orders.length > 0 && action.orders.length <= GMSOL_MAX_ORDERS_PER_ACTION,
    "One increase and at most two TP/SL orders are supported"
  );
  requireGmsol(action.atomic || action.orders.length === 1, "Multiple orders require an atomic increase with TP/SL");
  if (action.atomic) {
    const [increase, ...triggers] = action.orders;
    requireGmsol(new Set(triggers.map((order) => order.kind)).size === triggers.length, "Duplicate atomic TP/SL kind");
    requireGmsol(isGmsolIncreaseKind(increase.kind), "Atomic order must start with an increase");
    // A trigger that fires before the limit fills closes the shared empty position the limit order needs.
    requireGmsol(
      increase.kind === "MarketIncrease" || triggers.length === 0,
      "TP/SL on a limit increase is not supported"
    );
    requireGmsol(
      triggers.every(
        (order) =>
          isGmsolTriggerKind(order.kind) &&
          order.market.marketTokenAddress === increase.market.marketTokenAddress &&
          order.collateralToken === increase.collateralToken &&
          order.isLong === increase.isLong &&
          (order.sizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD ||
            order.sizeDeltaUsd <= (action.existingPositionSizeUsd ?? 0n) + increase.sizeDeltaUsd)
      ),
      "Invalid atomic TP/SL intent"
    );
  }
}

function getListedMarketsForOrder(order: GmsolCreateOrder) {
  const listed = GMSOL_MARKETS.find((market) => market.marketTokenAddress === order.market.marketTokenAddress);
  requireGmsol(
    listed && Object.entries(listed).every(([key, value]) => order.market[key as keyof typeof listed] === value),
    "Unknown or mismatched market metadata"
  );
  requireGmsol(
    order.collateralToken === listed.longTokenAddress || order.collateralToken === listed.shortTokenAddress,
    "Unsupported collateral token"
  );
  requireGmsol(
    GMSOL_TOKENS.find((token) => token.address === listed.indexTokenAddress)?.decimals === order.indexTokenDecimals,
    "Index token decimals do not match the market"
  );
  requireGmsol(
    [listed.longTokenAddress, listed.shortTokenAddress].every(
      (mint) => GMSOL_TOKENS.find((token) => token.address === mint)?.tokenProgram === SOLANA_TOKEN_PROGRAM_ID
    ),
    "Token-2022 orders require a reviewed token program adapter"
  );
  const payToken = order.payToken ?? order.collateralToken;
  requireGmsol(
    order.receiveToken === undefined || order.receiveToken === order.collateralToken,
    "Increase orders must receive the position collateral"
  );
  const routeMarkets = order.swapPath.length
    ? assertGmsolTokenSwapPath({ payToken, outToken: order.collateralToken, swapPath: order.swapPath })
    : [];
  if (routeMarkets.length === 0) {
    requireGmsol(payToken === order.collateralToken, "A different pay token requires a swap path");
  } else {
    requireGmsol(isGmsolIncreaseKind(order.kind), "Only increase orders may swap their pay token");
    requireGmsol(
      order.kind === "LimitIncrease" || order.minOutput > 0n,
      "A routed market increase requires a minimum collateral output"
    );
  }
  requireGmsol(
    !order.payWithNativeSol || (order.payToken ?? order.collateralToken) === GMSOL_NATIVE_TOKEN.wrappedAddress,
    "Native payment must use the WSOL mint"
  );
  requireGmsol(
    order.validFromTs === undefined || (Number.isSafeInteger(order.validFromTs) && order.validFromTs >= 0),
    "Invalid order timestamp"
  );
  return [listed, ...routeMarkets];
}

function buildCreateOrdersGroup({ action, wasm, common }: GroupOptions & { action: CreateAction }) {
  assertCreateActionShape(action);
  let builder: CreateOrdersBuilder | undefined;
  try {
    for (const order of action.orders) {
      const markets = getListedMarketsForOrder(order);
      const options: CreateOrderOptions = {
        ...common,
        collateral_or_swap_out_token: order.collateralToken,
        hints: new Map(
          markets.map((market) => [
            market.marketTokenAddress,
            { long_token: market.longTokenAddress, short_token: market.shortTokenAddress },
          ])
        ),
        pay_token: order.payToken,
        receive_token: order.receiveToken,
        swap_path: order.swapPath.length > 0 ? order.swapPath : undefined,
        skip_wrap_native_on_pay: !order.payWithNativeSol,
        skip_unwrap_native_on_receive: !order.unwrapNative,
        // Request a separate, identifiable preparation instruction for increases; decreases never initialize a PDA.
        force_create_positions: isGmsolIncreaseKind(order.kind),
      };
      const next = wasm.create_orders_builder(order.kind, [toGmsolOrderParams(order)], options);
      if (builder) {
        try {
          builder.merge(next);
        } finally {
          next.free();
        }
      } else builder = next;
    }
    requireGmsol(builder, "Missing order builder");
    const consumed = builder;
    builder = undefined;
    return consumed.build_with_options();
  } finally {
    builder?.free();
  }
}

function buildUpdateOrderGroup({
  action,
  wasm,
  common,
}: GroupOptions & {
  action: Extract<GmsolOrderAction, { type: "update" }>;
}) {
  assertOwner(action, common.payer);
  const market = GMSOL_MARKETS.find((item) => item.marketTokenAddress === action.order.marketToken);
  requireGmsol(
    market &&
      GMSOL_TOKENS.find((token) => token.address === market.indexTokenAddress)?.decimals ===
        action.changes.indexTokenDecimals &&
      action.order.kind === action.changes.kind &&
      action.order.isLong === action.changes.isLong,
    "Order update direction or market metadata does not match the original order"
  );
  const params = toGmsolUpdateParams(action.changes);
  requireGmsol(
    Object.values(params).some((value) => value !== undefined),
    "Empty order update"
  );
  return wasm.update_orders({
    ...common,
    orders: new Map([
      [
        action.order.address,
        {
          params,
          hint: { market_token: action.order.marketToken, callback: undefined },
        },
      ],
    ]),
  });
}

function buildCancelOrderGroup({
  action,
  wasm,
  common,
}: GroupOptions & {
  action: Extract<GmsolOrderAction, { type: "cancel" }>;
}) {
  const owner = common.payer;
  assertOwner(action, owner);
  const order = action.order;
  return wasm.close_orders({
    ...common,
    orders: new Map([
      [
        order.address,
        {
          owner,
          receiver: owner,
          rent_receiver: owner,
          referrer: order.referrer,
          initial_collateral_token: order.initialCollateralToken,
          final_output_token: order.finalOutputToken,
          long_token: order.longToken,
          short_token: order.shortToken,
          should_unwrap_native_token: order.unwrapNative,
          callback: undefined,
        },
      ],
    ]),
  });
}

function mergeAtomicOrderInstructions(plan: GmsolTransactionPlan, action: CreateAction) {
  const decoded = plan.groups.flat().map((bytes) => decodeGmsolTransaction(bytes, plan));
  const [increase] = action.orders;
  const required = increase.payWithNativeSol ? increase.collateralDeltaAmount : 0n;
  const available = plan.wrappedSolBalance ?? 0n;
  // Existing wallet WSOL funds the collateral first, so a rebuild after confirmed wrapping wraps nothing again.
  const shortfall = required > available ? required - available : 0n;
  const instructions: AtomicInstruction[] = [];
  let units = 0;
  const prepared = new Set<string>();
  for (const { message } of decoded)
    for (const ix of message.instructions) {
      if (ix.programAddress !== SOLANA_COMPUTE_BUDGET_PROGRAM_ID) {
        const storeInstruction = decodeGmsolStoreInstruction(ix, { allowExtraAccounts: true });
        const data = storeInstruction?.reader.bytes ?? (ix.data ? copySolanaBytes(ix.data) : new Uint8Array());
        if (isWrapInstruction(ix)) {
          if (shortfall === 0n) continue;
          if (ix.programAddress === SOLANA_SYSTEM_PROGRAM_ID)
            new DataView(data.buffer).setBigUint64(SOLANA_SYSTEM_TRANSFER_LAMPORTS_OFFSET, shortfall, true);
        }
        // Per-transaction WASM lookups are dropped so every account is compressed against the same tables.
        const accounts = (ix.accounts ?? []).map((account) => ({ address: account.address, role: account.role }));
        const name = storeInstruction?.name;
        const idempotent =
          ix.programAddress === SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID ||
          name === "prepare_user" ||
          name === "prepare_position";
        const key = JSON.stringify([ix.programAddress, accounts, [...data]]);
        if (!idempotent || !prepared.has(key)) {
          instructions.push({
            programAddress: ix.programAddress,
            accounts,
            data:
              name === "create_order_v2"
                ? compactCreateOrderData(
                    data,
                    accounts.map((account) => account.address),
                    true
                  )
                : data,
            storeInstructionName: name,
          });
        }
        if (idempotent) prepared.add(key);
      } else {
        const bytes = ix.data ? copySolanaBytes(ix.data) : new Uint8Array();
        if (bytes[0] === SOLANA_COMPUTE_BUDGET_INSTRUCTION.setComputeUnitLimit)
          units += new DataView(bytes.buffer).getUint32(1, true);
      }
    }
  requireGmsol(BigInt(units) <= SOLANA_MAX_COMPUTE_UNITS, "Atomic order exceeds the compute budget");
  return { instructions, units };
}

function splitAtomicOrderInstructions({
  plan,
  instructions,
  units,
}: {
  plan: GmsolTransactionPlan;
  instructions: AtomicInstruction[];
  units: number;
}) {
  const combined = compileGmsolInstructions({ plan, instructions, units });
  if (combined.length <= SOLANA_TRANSACTION_SIZE_LIMIT_BYTES) return [[combined]];
  const preparation: Instruction[] = [];
  const execution: Instruction[] = [];
  for (const ix of instructions) {
    const preparesWalletAccount =
      ix.storeInstructionName === "prepare_user" ||
      ix.storeInstructionName === "prepare_position" ||
      (ix.programAddress === SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID &&
        ix.accounts?.[SOLANA_ATA_CREATE_ACCOUNTS.owner].address === plan.owner);
    (preparesWalletAccount ? preparation : execution).push(ix);
  }
  // Keep order escrow setup and collateral transfers atomic with all orders.
  let setup = compileGmsolInstructions({ plan, instructions: preparation, units });
  let orders = compileGmsolInstructions({ plan, instructions: execution, units });
  if (orders.length > SOLANA_TRANSACTION_SIZE_LIMIT_BYTES && execution.some(isWrapInstruction)) {
    // Only the wallet's own WSOL shortfall may precede the orders; a later rebuild reuses it.
    preparation.push(...execution.filter(isWrapInstruction));
    setup = compileGmsolInstructions({ plan, instructions: preparation, units });
    orders = compileGmsolInstructions({ plan, instructions: execution.filter((ix) => !isWrapInstruction(ix)), units });
  }
  requireGmsol(
    preparation.length > 0 &&
      setup.length <= SOLANA_TRANSACTION_SIZE_LIMIT_BYTES &&
      orders.length <= SOLANA_TRANSACTION_SIZE_LIMIT_BYTES,
    `Atomic increase with TP/SL requires ${orders.length} bytes ` +
      `(maximum ${SOLANA_TRANSACTION_SIZE_LIMIT_BYTES}); no orders were submitted`
  );
  return [[setup], [orders]];
}

function buildSwapOrderGroup({ action, wasm, common }: GroupOptions & { action: SwapAction }) {
  const order = action.order;
  requireGmsol(order.kind === "MarketSwap" || order.kind === "LimitSwap", "Unsupported swap kind");
  assertGmsolSwapPath(order);
  requireGmsol(!order.payWithNativeSol || order.payToken === WRAPPED_SOL_MINT, "Native payment must use the WSOL mint");
  requireGmsol(!order.unwrapNative || order.outToken === WRAPPED_SOL_MINT, "Native receipt must use the WSOL mint");
  requireGmsol(order.payToken !== order.outToken, "Swap tokens must differ");
  const hints = new Map<string, { long_token: string; short_token: string }>();
  // Walk the path: each market must hold the current token and swaps it for its other collateral.
  let current = order.payToken;
  for (const marketToken of order.swapPath) {
    const listed = GMSOL_MARKETS.find((item) => item.marketTokenAddress === marketToken);
    requireGmsol(listed, "Unknown swap market");
    requireGmsol(listed.longTokenAddress !== listed.shortTokenAddress, "Single-token pools cannot swap");
    requireGmsol(
      [listed.longTokenAddress, listed.shortTokenAddress].every(
        (mint) => GMSOL_TOKENS.find((token) => token.address === mint)?.tokenProgram === SOLANA_TOKEN_PROGRAM_ID
      ),
      "Token-2022 swaps require a reviewed token program adapter"
    );
    requireGmsol(
      current === listed.longTokenAddress || current === listed.shortTokenAddress,
      "Swap path is not connected"
    );
    current = current === listed.longTokenAddress ? listed.shortTokenAddress : listed.longTokenAddress;
    hints.set(marketToken, { long_token: listed.longTokenAddress, short_token: listed.shortTokenAddress });
  }
  requireGmsol(current === order.outToken, "Swap path does not end at the output token");
  const last = GMSOL_MARKETS.find((item) => item.marketTokenAddress === order.market.marketTokenAddress);
  requireGmsol(
    last && Object.entries(last).every(([key, value]) => order.market[key as keyof typeof last] === value),
    "Unknown or mismatched market metadata"
  );
  return wasm.create_orders(order.kind, [toGmsolSwapParams(order)], {
    ...common,
    collateral_or_swap_out_token: order.outToken,
    hints,
    pay_token: order.payToken,
    swap_path: order.swapPath,
    skip_wrap_native_on_pay: !order.payWithNativeSol,
    skip_unwrap_native_on_receive: !order.unwrapNative,
  });
}

async function buildWrapInstructions(owner: string, lamports: bigint): Promise<Instruction[]> {
  requireGmsol(lamports > 0n && lamports < 2n ** 64n, "Invalid wrap amount");
  const ata = await getGmsolAta(owner, WRAPPED_SOL_MINT);
  const transfer = new Uint8Array(12);
  new DataView(transfer.buffer).setUint32(0, SOLANA_SYSTEM_TRANSFER_INSTRUCTION, true);
  new DataView(transfer.buffer).setBigUint64(SOLANA_SYSTEM_TRANSFER_LAMPORTS_OFFSET, lamports, true);
  return [
    {
      programAddress: address(SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID),
      accounts: [
        { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
        { address: address(ata), role: AccountRole.WRITABLE },
        { address: address(owner), role: AccountRole.READONLY },
        { address: address(WRAPPED_SOL_MINT), role: AccountRole.READONLY },
        { address: address(SOLANA_SYSTEM_PROGRAM_ID), role: AccountRole.READONLY },
        { address: address(SOLANA_TOKEN_PROGRAM_ID), role: AccountRole.READONLY },
      ],
      data: Uint8Array.of(SOLANA_ATA_CREATE_IDEMPOTENT_INSTRUCTION),
    },
    {
      programAddress: address(SOLANA_SYSTEM_PROGRAM_ID),
      accounts: [
        { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
        { address: address(ata), role: AccountRole.WRITABLE },
      ],
      data: transfer,
    },
    {
      programAddress: address(SOLANA_TOKEN_PROGRAM_ID),
      accounts: [{ address: address(ata), role: AccountRole.WRITABLE }],
      data: Uint8Array.of(SOLANA_TOKEN_SYNC_NATIVE_INSTRUCTION),
    },
  ];
}

async function buildUnwrapInstructions(owner: string): Promise<Instruction[]> {
  // Closing the wallet's WSOL account returns all lamports in it, so unwrapping is all-or-nothing.
  const ata = await getGmsolAta(owner, WRAPPED_SOL_MINT);
  return [
    {
      programAddress: address(SOLANA_TOKEN_PROGRAM_ID),
      accounts: [
        { address: address(ata), role: AccountRole.WRITABLE },
        { address: address(owner), role: AccountRole.WRITABLE },
        { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
      ],
      data: Uint8Array.of(SOLANA_TOKEN_CLOSE_ACCOUNT_INSTRUCTION),
    },
  ];
}

function compileGmsolInstructions({
  plan,
  instructions,
  units,
}: {
  plan: GmsolTransactionPlan;
  instructions: Instruction[];
  units: number;
}) {
  const message = compressTransactionMessageUsingAddressLookupTables(
    {
      version: 0,
      feePayer: { address: address(plan.owner) },
      lifetimeConstraint: {
        blockhash: blockhash(plan.recentBlockhash),
        lastValidBlockHeight: plan.lastValidBlockHeight,
      },
      instructions: [
        { programAddress: address(SOLANA_COMPUTE_BUDGET_PROGRAM_ID), data: encodeComputeUnitLimit(units) },
        {
          programAddress: address(SOLANA_COMPUTE_BUDGET_PROGRAM_ID),
          data: encodeComputeUnitPrice(GMSOL_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS),
        },
        ...instructions,
      ],
    },
    Object.fromEntries(Object.entries(plan.lookupTables).map(([key, values]) => [key, values.map(address)]))
  );
  return copySolanaBytes(getTransactionEncoder().encode(compileTransaction(message)));
}
