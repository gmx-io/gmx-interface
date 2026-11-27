import type { CreateOrderOptions, CreateOrdersBuilder } from "@gmsol-labs/gmsol-sdk";
import {
  address,
  blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  getTransactionEncoder,
  type Instruction,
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
import { copySolanaBytes } from "lib/solana/bytes";
import { SOLANA_MAX_COMPUTE_UNITS, SOLANA_TRANSACTION_SIZE_LIMIT_BYTES } from "lib/solana/constants";

import { loadGmsolSdk } from "../loadGmsolSdk";
import { compactCreateOrderData, decodeGmsolInstruction } from "./decodeInstruction";
import { toGmsolOrderParams, toGmsolUpdateParams } from "./orderInputs";
import type { GmsolOrderAction, GmsolTransactionPlan } from "./types";
import { decodeGmsolTransaction, requireGmsol, validateGmsolTransactionPlan } from "./validateTransaction";

function assertOwner(action: Exclude<GmsolOrderAction, { type: "create" }>, owner: string) {
  requireGmsol(
    action.order.owner === owner && action.order.receiver === owner && action.order.rentReceiver === owner,
    "Order owner and receivers must be the wallet"
  );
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
  wrappedSolBalance = undefined,
  sdk = undefined,
}: Pick<GmsolTransactionPlan, "owner" | "action" | "recentBlockhash" | "lastValidBlockHeight" | "lookupTables"> & {
  wrappedSolBalance?: bigint;
  sdk?: Awaited<ReturnType<typeof loadGmsolSdk>>;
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
  let group: ReturnType<typeof wasm.create_orders>;
  if (action.type === "create") {
    requireGmsol(
      action.orders.length > 0 && action.orders.length <= GMSOL_MAX_ORDERS_PER_ACTION,
      "One increase and at most two TP/SL orders are supported"
    );
    requireGmsol(action.atomic || action.orders.length === 1, "Multiple orders require an atomic increase with TP/SL");
    if (action.atomic) {
      const [increase, ...triggers] = action.orders;
      requireGmsol(
        new Set(triggers.map((order) => order.kind)).size === triggers.length,
        "Duplicate atomic TP/SL kind"
      );
      requireGmsol(
        increase.kind === "MarketIncrease" || increase.kind === "LimitIncrease",
        "Atomic order must start with an increase"
      );
      // A trigger that fires before the limit fills closes the shared empty position the limit order needs.
      requireGmsol(
        increase.kind === "MarketIncrease" || triggers.length === 0,
        "TP/SL on a limit increase is not supported"
      );
      requireGmsol(
        triggers.every(
          (order) =>
            (order.kind === "LimitDecrease" || order.kind === "StopLossDecrease") &&
            order.market.marketTokenAddress === increase.market.marketTokenAddress &&
            order.collateralToken === increase.collateralToken &&
            order.isLong === increase.isLong &&
            order.sizeDeltaUsd <= (action.existingPositionSizeUsd ?? 0n) + increase.sizeDeltaUsd
        ),
        "Invalid atomic TP/SL intent"
      );
    }
    let builder: CreateOrdersBuilder | undefined;
    try {
      for (const order of action.orders) {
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
          GMSOL_TOKENS.find((token) => token.address === listed.indexTokenAddress)?.decimals ===
            order.indexTokenDecimals,
          "Index token decimals do not match the market"
        );
        requireGmsol(
          [listed.longTokenAddress, listed.shortTokenAddress].every(
            (mint) => GMSOL_TOKENS.find((token) => token.address === mint)?.tokenProgram === SOLANA_TOKEN_PROGRAM_ID
          ),
          "Token-2022 orders require a reviewed token program adapter"
        );
        // TODO(FESOL-56): extend the validator with swap remaining accounts and Token-2022 only after pinning their ABI.
        requireGmsol(
          order.swapPath.length === 0 &&
            (order.payToken === undefined || order.payToken === order.collateralToken) &&
            (order.receiveToken === undefined || order.receiveToken === order.collateralToken),
          "Swap routes are not supported by this pinned order builder"
        );
        requireGmsol(
          !order.payWithNativeSol || (order.payToken ?? order.collateralToken) === GMSOL_NATIVE_TOKEN.wrappedAddress,
          "Native payment must use the WSOL mint"
        );
        requireGmsol(
          order.validFromTs === undefined || (Number.isSafeInteger(order.validFromTs) && order.validFromTs >= 0),
          "Invalid order timestamp"
        );
        const options: CreateOrderOptions = {
          ...common,
          collateral_or_swap_out_token: order.collateralToken,
          hints: new Map([
            [listed.marketTokenAddress, { long_token: listed.longTokenAddress, short_token: listed.shortTokenAddress }],
          ]),
          pay_token: order.payToken,
          receive_token: order.receiveToken,
          skip_wrap_native_on_pay: !order.payWithNativeSol,
          skip_unwrap_native_on_receive: !order.unwrapNative,
          // A decrease must fail simulation when its position is gone, so only an increase prepares one.
          force_create_positions: order.kind === "MarketIncrease" || order.kind === "LimitIncrease",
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
      group = consumed.build_with_options();
    } finally {
      builder?.free();
    }
  } else if (action.type === "update") {
    assertOwner(action, owner);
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
    group = wasm.update_orders({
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
  } else {
    assertOwner(action, owner);
    const order = action.order;
    group = wasm.close_orders({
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
  try {
    plan.groups = group.serialize().map((txs) => txs.map((bytes) => Uint8Array.from(bytes)));
  } finally {
    group.free();
  }

  if (
    action.type === "create" &&
    action.atomic &&
    (plan.groups.flat().length > 1 || plan.wrappedSolBalance !== undefined)
  ) {
    // A WASM TransactionGroup is not atomic; all orders must share one v0 message.
    const decoded = plan.groups.flat().map((bytes) => decodeGmsolTransaction(bytes, plan));
    const [increase] = action.orders;
    const required = increase.payWithNativeSol ? increase.collateralDeltaAmount : 0n;
    const available = plan.wrappedSolBalance ?? 0n;
    // Existing wallet WSOL funds the collateral first, so a rebuild after confirmed wrapping wraps nothing again.
    const shortfall = required > available ? required - available : 0n;
    const instructions: Instruction[] = [];
    let units = 0;
    const prepared = new Set<string>();
    for (const { message } of decoded)
      for (const ix of message.instructions) {
        if (ix.programAddress !== SOLANA_COMPUTE_BUDGET_PROGRAM_ID) {
          const data = ix.data ? copySolanaBytes(ix.data) : new Uint8Array();
          if (isWrapInstruction(ix)) {
            if (shortfall === 0n) continue;
            if (ix.programAddress === SOLANA_SYSTEM_PROGRAM_ID)
              new DataView(data.buffer).setBigUint64(4, shortfall, true);
          }
          // Per-transaction WASM lookups are dropped so every account is compressed against the same tables.
          const accounts = (ix.accounts ?? []).map((account) => ({ address: account.address, role: account.role }));
          const addresses = accounts.map((account) => account.address);
          const name =
            ix.programAddress === GMSOL_STORE_PROGRAM_ID ? decodeGmsolInstruction(data, addresses).name : undefined;
          const idempotent =
            ix.programAddress === SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID ||
            name === "prepare_user" ||
            name === "prepare_position";
          const key = JSON.stringify([ix.programAddress, accounts, [...data]]);
          if (!idempotent || !prepared.has(key)) {
            instructions.push({
              programAddress: ix.programAddress,
              accounts,
              data: name === "create_order_v2" ? compactCreateOrderData(data, addresses) : data,
            });
          }
          if (idempotent) prepared.add(key);
        } else {
          const bytes = ix.data ? copySolanaBytes(ix.data) : new Uint8Array();
          if (bytes[0] === 2) units += new DataView(bytes.buffer).getUint32(1, true);
        }
      }
    requireGmsol(BigInt(units) <= SOLANA_MAX_COMPUTE_UNITS, "Atomic order exceeds the compute budget");
    const combined = compileGmsolInstructions(plan, instructions, units);
    if (combined.length <= SOLANA_TRANSACTION_SIZE_LIMIT_BYTES) {
      plan.groups = [[combined]];
    } else {
      const preparation: Instruction[] = [];
      const execution: Instruction[] = [];
      for (const ix of instructions) {
        const name =
          ix.programAddress === GMSOL_STORE_PROGRAM_ID
            ? decodeGmsolInstruction(
                copySolanaBytes(ix.data!),
                (ix.accounts ?? []).map((account) => account.address)
              ).name
            : undefined;
        const preparesWalletAccount =
          name === "prepare_user" ||
          name === "prepare_position" ||
          (ix.programAddress === SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID && ix.accounts?.[2].address === owner);
        (preparesWalletAccount ? preparation : execution).push(ix);
      }
      // Keep order escrow setup and collateral transfers atomic with all orders.
      let setup = compileGmsolInstructions(plan, preparation, units);
      let orders = compileGmsolInstructions(plan, execution, units);
      if (orders.length > SOLANA_TRANSACTION_SIZE_LIMIT_BYTES && execution.some(isWrapInstruction)) {
        // Only the wallet's own WSOL shortfall may precede the orders; a later rebuild reuses it.
        preparation.push(...execution.filter(isWrapInstruction));
        setup = compileGmsolInstructions(plan, preparation, units);
        orders = compileGmsolInstructions(
          plan,
          execution.filter((ix) => !isWrapInstruction(ix)),
          units
        );
      }
      requireGmsol(
        preparation.length > 0 &&
          setup.length <= SOLANA_TRANSACTION_SIZE_LIMIT_BYTES &&
          orders.length <= SOLANA_TRANSACTION_SIZE_LIMIT_BYTES,
        `Atomic increase with TP/SL requires ${orders.length} bytes ` +
          `(maximum ${SOLANA_TRANSACTION_SIZE_LIMIT_BYTES}); no orders were submitted`
      );
      plan.groups = [[setup], [orders]];
    }
  }
  await validateGmsolTransactionPlan(plan);
  return plan;
}

function compileGmsolInstructions(plan: GmsolTransactionPlan, instructions: Instruction[], units: number) {
  const limit = new Uint8Array(5);
  limit[0] = 2;
  new DataView(limit.buffer).setUint32(1, units, true);
  const price = Uint8Array.of(3, 80, 195, 0, 0, 0, 0, 0, 0); // Pinned WASM default: 50,000 micro-lamports/CU.
  const message = compressTransactionMessageUsingAddressLookupTables(
    {
      version: 0,
      feePayer: { address: address(plan.owner) },
      lifetimeConstraint: {
        blockhash: blockhash(plan.recentBlockhash),
        lastValidBlockHeight: plan.lastValidBlockHeight,
      },
      instructions: [
        { programAddress: address(SOLANA_COMPUTE_BUDGET_PROGRAM_ID), data: limit },
        { programAddress: address(SOLANA_COMPUTE_BUDGET_PROGRAM_ID), data: price },
        ...instructions,
      ],
    },
    Object.fromEntries(Object.entries(plan.lookupTables).map(([key, values]) => [key, values.map(address)]))
  );
  return copySolanaBytes(getTransactionEncoder().encode(compileTransaction(message)));
}
