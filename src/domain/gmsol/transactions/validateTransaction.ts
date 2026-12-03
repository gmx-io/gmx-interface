import {
  address,
  decompileTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
} from "@solana/kit";

import { GMSOL_LOOKUP_TABLE_ADDRESSES } from "config/gmsol/lookupTables";
import {
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import { copySolanaBytes } from "lib/solana/bytes";
import { SOLANA_MAX_COMPUTE_UNITS, SOLANA_TRANSACTION_SIZE_LIMIT_BYTES } from "lib/solana/constants";
import {
  SOLANA_ATA_CREATE_ACCOUNT_COUNT,
  SOLANA_ATA_CREATE_ACCOUNTS,
  SOLANA_ATA_CREATE_IDEMPOTENT_INSTRUCTION,
  SOLANA_COMPUTE_BUDGET_INSTRUCTION,
  SOLANA_SYSTEM_TRANSFER_INSTRUCTION,
  SOLANA_TOKEN_SYNC_NATIVE_INSTRUCTION,
} from "lib/solana/instructions";

import {
  getGmsolAta,
  getGmsolEventAuthorityAddress,
  getGmsolMarketAddress,
  getGmsolOrderAddress,
  getGmsolPda,
  getGmsolPositionAddress,
  getGmsolUserAddress,
} from "./addresses";
import {
  GMSOL_CREATE_ORDER_NONCE_BYTES,
  GMSOL_DECREASE_SWAP_TYPE_IDS,
  GMSOL_POSITION_ORDER_KIND_IDS,
  GmsolInstructionReader,
  decodeGmsolStoreInstruction,
  readCreateOrderParams,
} from "./decodeInstruction";
import { toGmsolOrderParams, toGmsolUpdateParams } from "./orderInputs";
import { isGmsolIncreaseKind } from "./orderKinds";
import {
  GMSOL_EXECUTION_LAMPORTS,
  GMSOL_MAX_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS,
  createEmptyGmsolCreatedAccounts,
  getGmsolPositionPreparationCost,
  type GmsolCreatedAccounts,
  type GmsolAccountPreparation,
} from "./solReserve";
import type { GmsolCreateOrder, GmsolOrderAccounts, GmsolTransactionLifetime, GmsolTransactionPlan } from "./types";

const GMSOL_MAX_TRANSACTIONS_PER_ACTION = 4;
const GMSOL_MAX_CLOSE_REASON_BYTES = 256;

export function requireGmsol(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function getGmsolGroupLifetime(plan: GmsolTransactionPlan, groupIndex: number): GmsolTransactionLifetime {
  return (
    plan.groupLifetimes?.[groupIndex] ?? {
      recentBlockhash: plan.recentBlockhash,
      lastValidBlockHeight: plan.lastValidBlockHeight,
      blockhashSlot: plan.blockhashSlot,
    }
  );
}

export function decodeGmsolTransaction(
  bytes: Uint8Array,
  plan: Pick<GmsolTransactionPlan, "owner" | "lookupTables" | "recentBlockhash" | "lastValidBlockHeight">
) {
  requireGmsol(bytes.length <= SOLANA_TRANSACTION_SIZE_LIMIT_BYTES, "Transaction exceeds the Solana packet size");
  const tx = getTransactionDecoder().decode(bytes);
  const canonical = copySolanaBytes(getTransactionEncoder().encode(tx));
  requireGmsol(
    canonical.length === bytes.length && canonical.every((value, index) => value === bytes[index]),
    "Noncanonical or truncated transaction bytes"
  );
  const compiled = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  requireGmsol(compiled.version === 0, "Expected a versioned transaction");
  requireGmsol(
    compiled.header.numSignerAccounts === 1 && compiled.header.numReadonlySignerAccounts === 0,
    "Unexpected transaction signers"
  );
  requireGmsol(compiled.staticAccounts[0] === plan.owner, "Wallet must be the fee payer");
  requireGmsol(compiled.lifetimeToken === plan.recentBlockhash, "Unexpected transaction blockhash");
  for (const lookup of compiled.addressTableLookups ?? []) {
    requireGmsol(GMSOL_LOOKUP_TABLE_ADDRESSES.includes(lookup.lookupTableAddress), "Unexpected lookup table");
    const addresses = plan.lookupTables[lookup.lookupTableAddress];
    requireGmsol(addresses, "Unresolved lookup table");
    for (const index of [...lookup.writableIndexes, ...lookup.readonlyIndexes]) {
      requireGmsol(index < addresses.length, "Unresolved lookup table account");
    }
  }
  const message = decompileTransactionMessage(compiled, {
    addressesByLookupTableAddress: Object.fromEntries(
      Object.entries(plan.lookupTables).map(([key, values]) => [key, values.map(address)])
    ),
    lastValidBlockHeight: plan.lastValidBlockHeight,
  });
  return { tx, compiled, message };
}

async function getExpectedCreateOrderAccounts(order: GmsolCreateOrder, owner: string, nonce: Uint8Array) {
  const program = GMSOL_STORE_PROGRAM_ID;
  const isIncrease = isGmsolIncreaseKind(order.kind);
  const orderAccount = await getGmsolOrderAddress({ owner, nonce });
  const pay = order.payToken ?? order.collateralToken;
  const receive = order.receiveToken ?? order.collateralToken;
  const { longTokenAddress: long, shortTokenAddress: short } = order.market;
  return {
    owner,
    receiver: owner,
    store: GMSOL_STORE_ADDRESS,
    market: await getGmsolMarketAddress(order.market.marketTokenAddress),
    user: await getGmsolUserAddress(owner),
    order: orderAccount,
    position: await getGmsolPositionAddress({
      owner,
      marketToken: order.market.marketTokenAddress,
      collateralToken: order.collateralToken,
      isLong: order.isLong,
    }),
    initial_collateral_token: isIncrease ? pay : program,
    final_output_token: isIncrease ? order.collateralToken : receive,
    long_token: long,
    short_token: short,
    initial_collateral_token_escrow: isIncrease ? await getGmsolAta(orderAccount, pay) : program,
    final_output_token_escrow: isIncrease ? program : await getGmsolAta(orderAccount, receive),
    long_token_escrow: await getGmsolAta(orderAccount, long),
    short_token_escrow: await getGmsolAta(orderAccount, short),
    initial_collateral_token_source: isIncrease ? await getGmsolAta(owner, pay) : program,
    system_program: SOLANA_SYSTEM_PROGRAM_ID,
    token_program: SOLANA_TOKEN_PROGRAM_ID,
    associated_token_program: SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
    callback_authority: program,
    callback_program: program,
    callback_shared_data_account: program,
    callback_partitioned_data_account: program,
    event_authority: await getGmsolEventAuthorityAddress(),
    program,
  };
}

function assertAccounts(actual: Record<string, string>, expected: Record<string, string>) {
  for (const [name, key] of Object.entries(actual)) requireGmsol(expected[name] === key, `Unexpected ${name} account`);
}

function assertCreateParams(
  actual: ReturnType<typeof readCreateOrderParams>,
  order: GmsolCreateOrder,
  preparing: boolean
) {
  const expected = toGmsolOrderParams(order);
  const fields: typeof actual = {
    kind: GMSOL_POSITION_ORDER_KIND_IDS[order.kind],
    decreaseSwapType:
      order.decreaseSwapType === undefined ? undefined : GMSOL_DECREASE_SWAP_TYPE_IDS[order.decreaseSwapType],
    executionLamports: preparing ? 0n : GMSOL_EXECUTION_LAMPORTS,
    swapPathLength: 0n,
    amount: expected.amount ?? 0n,
    size: expected.size,
    isLong: order.isLong,
    isCollateralLong: order.collateralToken === order.market.longTokenAddress,
    minOutput: expected.min_output ?? 0n,
    triggerPrice: expected.trigger_price,
    acceptablePrice: expected.acceptable_price,
    unwrapNative: preparing ? false : order.unwrapNative,
    validFromTs: expected.valid_from_ts === undefined ? undefined : BigInt(expected.valid_from_ts),
  };
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    // The pinned store normalizes an absent direct-order min_output to zero.
    const value = key === "minOutput" && !preparing ? actual[key] ?? 0n : actual[key];
    requireGmsol(value === fields[key], `Unexpected order ${key}`);
  }
}

export async function assertGmsolPositionPreparation(
  decoded: { name: string; reader: GmsolInstructionReader; accounts: Record<string, string> },
  order: GmsolCreateOrder,
  owner: string
) {
  requireGmsol(decoded.name === "prepare_position", "Expected position preparation");
  assertCreateParams(readCreateOrderParams(decoded.reader), order, true);
  decoded.reader.end();
  assertAccounts(decoded.accounts, {
    owner,
    store: GMSOL_STORE_ADDRESS,
    market: await getGmsolMarketAddress(order.market.marketTokenAddress),
    position: await getGmsolPositionAddress({
      owner,
      marketToken: order.market.marketTokenAddress,
      collateralToken: order.collateralToken,
      isLong: order.isLong,
    }),
    system_program: SOLANA_SYSTEM_PROGRAM_ID,
  });
}

export function assertGmsolOrderOwner(order: GmsolOrderAccounts, owner: string) {
  requireGmsol(
    order.owner === owner && order.receiver === owner && order.rentReceiver === owner,
    "Order owner and receivers must be the wallet"
  );
}

/** Decode and validate the entire plan, including resolved LUT accounts, before any signature. */
export async function validateGmsolTransactionPlan(plan: GmsolTransactionPlan) {
  requireGmsol(plan.groups.length > 0 && plan.groups.every((group) => group.length > 0), "Empty transaction plan");
  requireGmsol(plan.groups.flat().length <= GMSOL_MAX_TRANSACTIONS_PER_ACTION, "Too many transactions in one action");
  const action = plan.action;
  if (
    action.type === "create" &&
    action.orders.some((order) => order.kind === "MarketIncrease" && order.sizeDeltaUsd === 0n)
  ) {
    requireGmsol(
      action.orders.length === 1 && plan.groups.length === 1 && plan.groups[0].length === 1,
      "A collateral deposit must check the existing position in its only transaction"
    );
  }
  const owner = address(plan.owner);
  const program = GMSOL_STORE_PROGRAM_ID;
  const user = await getGmsolUserAddress(owner);
  const event = await getGmsolEventAuthorityAddress();
  const allowedAtaOwners = new Set<string>([owner]);
  const allowedMints = new Set<string>();
  const orders: string[] = [];
  let actionCount = 0;
  let keeperLamports = 0n;
  let wrapLamports = 0n;
  let nativePayment = 0n;
  const transactions = plan.groups.flatMap((group, groupIndex) =>
    group.map((bytes) => decodeGmsolTransaction(bytes, { ...plan, ...getGmsolGroupLifetime(plan, groupIndex) }))
  );

  // Resolve order PDAs first so ATA setup preceding create_order can be checked independently.
  for (const { message } of transactions)
    for (const ix of message.instructions) {
      const decoded = decodeGmsolStoreInstruction(ix);
      if (decoded?.name === "create_order_v2") {
        const nonce = decoded.reader.read(GMSOL_CREATE_ORDER_NONCE_BYTES);
        const key = await getGmsolOrderAddress({ owner, nonce });
        allowedAtaOwners.add(key);
      }
    }
  if (action.type === "create")
    for (const order of action.orders) {
      [
        order.collateralToken,
        order.payToken,
        order.receiveToken,
        order.market.longTokenAddress,
        order.market.shortTokenAddress,
      ].forEach((mint) => mint && allowedMints.add(mint));
      if (isGmsolIncreaseKind(order.kind) && order.payWithNativeSol) nativePayment += order.collateralDeltaAmount;
    }
  else {
    assertGmsolOrderOwner(action.order, owner);
    requireGmsol(
      action.order.callback === undefined,
      "Callbacks are not supported by the pinned transaction validator"
    );
    allowedAtaOwners.add(action.order.address);
    [
      action.order.initialCollateralToken,
      action.order.finalOutputToken,
      action.order.longToken,
      action.order.shortToken,
    ].forEach((mint) => mint && allowedMints.add(mint));
  }
  const wrapped = plan.wrappedSolBalance;
  requireGmsol(
    action.type === "create" && action.atomic && nativePayment > 0n
      ? typeof wrapped === "bigint" && wrapped >= 0n && wrapped < 2n ** 64n
      : wrapped === undefined,
    "Invalid wrapped SOL snapshot"
  );
  const expectedWrap = wrapped === undefined ? nativePayment : nativePayment > wrapped ? nativePayment - wrapped : 0n;

  const transactionCosts: {
    keeperLamports: bigint;
    wrapLamports: bigint;
    createdAccounts: GmsolCreatedAccounts;
    preparations: GmsolAccountPreparation[];
  }[] = [];
  for (const [transactionIndex, { message }] of transactions.entries()) {
    const preparingAtomicOrder =
      action.type === "create" && action.atomic && transactionIndex < transactions.length - 1;
    const startingKeeper = keeperLamports;
    const startingWrap = wrapLamports;
    const createdAccounts = createEmptyGmsolCreatedAccounts();
    const preparations: GmsolAccountPreparation[] = [];
    let computeLimitSeen = false;
    let computePriceSeen = false;
    for (const ix of message.instructions) {
      const data = ix.data ? copySolanaBytes(ix.data) : new Uint8Array();
      const accounts = (ix.accounts ?? []).map((item) => item.address);
      const reader = new GmsolInstructionReader(data);
      if (preparingAtomicOrder) {
        const name = decodeGmsolStoreInstruction(ix)?.name;
        // System and Token instructions are restricted below to wrapping into the wallet's own WSOL account.
        requireGmsol(
          ix.programAddress === SOLANA_COMPUTE_BUDGET_PROGRAM_ID ||
            ix.programAddress === SOLANA_SYSTEM_PROGRAM_ID ||
            ix.programAddress === SOLANA_TOKEN_PROGRAM_ID ||
            (ix.programAddress === SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID &&
              accounts[SOLANA_ATA_CREATE_ACCOUNTS.owner] === owner) ||
            name === "prepare_user" ||
            name === "prepare_position",
          "Atomic orders and escrow funding must stay in the final transaction"
        );
      }
      if (ix.programAddress === SOLANA_COMPUTE_BUDGET_PROGRAM_ID) {
        requireGmsol(accounts.length === 0, "Unexpected compute budget accounts");
        const kind = reader.uint(1);
        if (kind === BigInt(SOLANA_COMPUTE_BUDGET_INSTRUCTION.setComputeUnitLimit)) {
          const units = reader.uint(4);
          requireGmsol(!computeLimitSeen && units > 0n && units <= SOLANA_MAX_COMPUTE_UNITS, "Invalid compute limit");
          computeLimitSeen = true;
        } else {
          requireGmsol(
            kind === BigInt(SOLANA_COMPUTE_BUDGET_INSTRUCTION.setComputeUnitPrice) &&
              !computePriceSeen &&
              reader.uint(8) <= GMSOL_MAX_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS,
            "Invalid compute price"
          );
          computePriceSeen = true;
        }
      } else if (ix.programAddress === SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID) {
        requireGmsol(
          reader.uint(1) === BigInt(SOLANA_ATA_CREATE_IDEMPOTENT_INSTRUCTION) &&
            accounts.length === SOLANA_ATA_CREATE_ACCOUNT_COUNT,
          "Only idempotent ATA setup is allowed"
        );
        requireGmsol(
          accounts[SOLANA_ATA_CREATE_ACCOUNTS.payer] === owner &&
            allowedAtaOwners.has(accounts[SOLANA_ATA_CREATE_ACCOUNTS.owner]) &&
            allowedMints.has(accounts[SOLANA_ATA_CREATE_ACCOUNTS.mint]),
          "Unexpected ATA owner or mint"
        );
        requireGmsol(
          accounts[SOLANA_ATA_CREATE_ACCOUNTS.tokenAccount] ===
            (await getGmsolAta(
              accounts[SOLANA_ATA_CREATE_ACCOUNTS.owner],
              accounts[SOLANA_ATA_CREATE_ACCOUNTS.mint]
            )) &&
            accounts[SOLANA_ATA_CREATE_ACCOUNTS.systemProgram] === SOLANA_SYSTEM_PROGRAM_ID &&
            accounts[SOLANA_ATA_CREATE_ACCOUNTS.tokenProgram] === SOLANA_TOKEN_PROGRAM_ID,
          "Invalid ATA setup"
        );
        createdAccounts.tokenAccount++;
        preparations.push({ address: accounts[SOLANA_ATA_CREATE_ACCOUNTS.tokenAccount], kind: "tokenAccount" });
      } else if (ix.programAddress === SOLANA_SYSTEM_PROGRAM_ID) {
        requireGmsol(
          reader.uint(4) === BigInt(SOLANA_SYSTEM_TRANSFER_INSTRUCTION) &&
            accounts.length === 2 &&
            accounts[0] === owner,
          "Only wallet SOL wrapping transfers are allowed"
        );
        requireGmsol(
          accounts[1] === (await getGmsolAta(owner, GMSOL_NATIVE_TOKEN.wrappedAddress)),
          "Unexpected SOL receiver"
        );
        const lamports = reader.uint(8);
        wrapLamports += lamports;
        requireGmsol(wrapLamports <= expectedWrap, "Unexpected SOL transfer amount");
      } else if (ix.programAddress === SOLANA_TOKEN_PROGRAM_ID) {
        const kind = reader.uint(1);
        requireGmsol(
          kind === BigInt(SOLANA_TOKEN_SYNC_NATIVE_INSTRUCTION) &&
            accounts.length === 1 &&
            accounts[0] === (await getGmsolAta(owner, GMSOL_NATIVE_TOKEN.wrappedAddress)),
          "Only wallet SyncNative is allowed"
        );
      } else {
        requireGmsol(ix.programAddress === program, "Unexpected instruction program");
        const decoded = decodeGmsolStoreInstruction(ix)!;
        const r = decoded.reader;
        const a = decoded.accounts;
        if (decoded.name === "prepare_user") {
          requireGmsol(action.type === "create", "Unexpected user preparation");
          assertAccounts(a, { owner, store: GMSOL_STORE_ADDRESS, user, system_program: SOLANA_SYSTEM_PROGRAM_ID });
          createdAccounts.user++;
          preparations.push({ address: a.user, kind: "user" });
        } else if (decoded.name === "prepare_position") {
          requireGmsol(action.type === "create", "Unexpected position preparation");
          // An atomic batch starts with the only increase. Deposits must never recreate their target.
          const order = action.orders[0];
          requireGmsol(
            order && isGmsolIncreaseKind(order.kind) && order.sizeDeltaUsd > 0n,
            "Unexpected prepared position"
          );
          await assertGmsolPositionPreparation(decoded, order, owner);
          const preparation = getGmsolPositionPreparationCost(
            order.market.longTokenAddress === order.market.shortTokenAddress
          );
          preparations.push({
            address: a.position,
            kind: "position",
            isPureMarket: order.market.longTokenAddress === order.market.shortTokenAddress,
          });
          keeperLamports += preparation.keeperLamports;
          for (const account of Object.keys(createdAccounts) as (keyof GmsolCreatedAccounts)[]) {
            createdAccounts[account] += preparation.createdAccounts[account];
          }
        } else if (decoded.name === "create_order_v2") {
          requireGmsol(action.type === "create" && actionCount < action.orders.length, "Unexpected created order");
          const order = action.orders[actionCount++];
          const nonce = r.read(GMSOL_CREATE_ORDER_NONCE_BYTES);
          assertCreateParams(readCreateOrderParams(r), order, false);
          requireGmsol(r.option(() => r.uint(1)) === undefined, "Unexpected callback");
          assertAccounts(a, await getExpectedCreateOrderAccounts(order, owner, nonce));
          requireGmsol(!orders.includes(a.order), "Duplicate order account");
          orders.push(a.order);
          keeperLamports += GMSOL_EXECUTION_LAMPORTS;
          createdAccounts.order++;
        } else if (decoded.name === "update_order_v2") {
          requireGmsol(action.type === "update", "Unexpected order update");
          const expected = toGmsolUpdateParams(action.changes);
          for (const field of [
            "size_delta_value",
            "acceptable_price",
            "trigger_price",
            "min_output",
            "valid_from_ts",
          ] as const) {
            const value = r.option(() => r.uint(field === "valid_from_ts" ? 8 : 16));
            requireGmsol(
              value === (expected[field] === undefined ? undefined : BigInt(expected[field]!)),
              `Unexpected updated ${field}`
            );
          }
          assertAccounts(a, {
            owner,
            store: GMSOL_STORE_ADDRESS,
            market: await getGmsolMarketAddress(action.order.marketToken),
            order: action.order.address,
            callback_authority: program,
            callback_program: program,
            callback_shared_data_account: program,
            callback_partitioned_data_account: program,
            event_authority: event,
            program,
          });
          actionCount++;
        } else {
          requireGmsol(action.type === "cancel", "Unexpected order cancellation");
          const length = Number(r.uint(4));
          requireGmsol(length <= GMSOL_MAX_CLOSE_REASON_BYTES, "Unexpected close reason");
          r.read(length);
          const order = action.order;
          const expected: Record<string, string> = {
            executor: owner,
            owner,
            receiver: owner,
            rent_receiver: owner,
            store: GMSOL_STORE_ADDRESS,
            store_wallet: await getGmsolPda("store_wallet", [GMSOL_STORE_ADDRESS]),
            user,
            referrer_user: order.referrer ? await getGmsolUserAddress(order.referrer) : program,
            order: order.address,
            system_program: SOLANA_SYSTEM_PROGRAM_ID,
            token_program: SOLANA_TOKEN_PROGRAM_ID,
            associated_token_program: SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
            callback_authority: program,
            callback_program: program,
            callback_shared_data_account: program,
            callback_partitioned_data_account: program,
            event_authority: event,
            program,
          };
          for (const [name, mint] of [
            ["initial_collateral_token", order.initialCollateralToken],
            ["final_output_token", order.finalOutputToken],
            ["long_token", order.longToken],
            ["short_token", order.shortToken],
          ] as const) {
            expected[name] = mint ?? program;
            expected[`${name}_escrow`] = mint ? await getGmsolAta(order.address, mint) : program;
            expected[`${name}_ata`] = mint
              ? order.unwrapNative && mint === GMSOL_NATIVE_TOKEN.wrappedAddress
                ? owner
                : await getGmsolAta(owner, mint)
              : program;
          }
          assertAccounts(a, expected);
          actionCount++;
        }
        r.end();
        continue;
      }
      reader.end();
    }
    transactionCosts.push({
      keeperLamports: keeperLamports - startingKeeper,
      wrapLamports: wrapLamports - startingWrap,
      createdAccounts,
      preparations,
    });
  }
  requireGmsol(
    actionCount === (action.type === "create" ? action.orders.length : 1),
    "Missing or duplicate order instructions"
  );
  requireGmsol(wrapLamports === expectedWrap, "Missing SOL wrapping transfer");
  return { orderAddresses: orders, keeperLamports, wrapLamports, transactionCosts };
}
