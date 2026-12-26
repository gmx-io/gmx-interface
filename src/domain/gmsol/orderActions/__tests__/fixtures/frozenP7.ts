import type { GmsolOrderStep } from "domain/gmsol/transactions/sendGmsolOrderTxn";
import type { GmsolCreateOrder, GmsolOrderAccounts, GmsolOrderUpdate } from "domain/gmsol/transactions/types";

import { marketInfo, sol, wsol } from "../orderBatchScenario";

type Title = GmsolOrderStep["titles"][number];
type Entry = GmsolOrderStep["entries"][number];
// Literal wire names, independent of the runtime enum values used by the mapper.
type ExpectedStep = Omit<GmsolOrderStep, "entries"> & {
  entries: (Omit<Entry, "list"> & { list: `${Entry["list"]}` })[];
};

// Addresses and financial values below are captured from the legacy builder; TRD-413 full-close expectations use MAX_UINT256.
// TRD-449 full-close creation expectations store zero withdrawal.
// Only display data (tokens and MarketInfo) refers back to the same pinned actor inputs as the old title.
const pool = {
  marketTokenAddress: "BwN2FWixP5JyKjJNyD1YcRKN1XhgvFtnzrPrkfyb4DkW",
  indexTokenAddress: "So1Zu7vPQQxrguzUehKAyVLpjcc769zxgBuDAsxTUMH",
  longTokenAddress: "So11111111111111111111111111111111111111112",
  shortTokenAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
} satisfies GmsolCreateOrder["market"];
const wallet = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const tpAccount = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const swapAccount = "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8";
const USD = 10n ** 30n;
const MAX_UINT256 = (1n << 256n) - 1n;

function order(
  kind: GmsolCreateOrder["kind"],
  sizeDeltaUsd: GmsolCreateOrder["sizeDeltaUsd"],
  acceptablePrice: GmsolCreateOrder["acceptablePrice"],
  fields: Partial<Omit<GmsolCreateOrder, "kind" | "sizeDeltaUsd" | "acceptablePrice">> = {}
): GmsolCreateOrder {
  return {
    market: pool,
    collateralToken: pool.longTokenAddress,
    indexTokenDecimals: 9,
    isLong: true,
    collateralDeltaAmount: 0n,
    minOutput: 0n,
    triggerPrice: undefined,
    payToken: undefined,
    payWithNativeSol: false,
    receiveToken: undefined,
    swapPath: [],
    unwrapNative: false,
    validFromTs: undefined,
    decreaseSwapType: undefined,
    kind,
    sizeDeltaUsd,
    acceptablePrice,
    ...fields,
  };
}

function title(
  txnType: Title["txnType"],
  orderType: Title["orderType"],
  sizeDeltaUsd: Title["sizeDeltaUsd"],
  fields: Partial<Omit<Title, "txnType" | "orderType" | "sizeDeltaUsd">> = {}
): Title {
  return {
    isLong: true,
    isTwap: false,
    initialCollateralDeltaAmount: 0n,
    minOutputAmount: 0n,
    shouldUnwrapNativeToken: false,
    marketInfo: undefined,
    initialCollateralToken: wsol,
    targetCollateralToken: wsol,
    txnType,
    orderType,
    sizeDeltaUsd,
    ...fields,
  };
}

function accounts(
  address: GmsolOrderAccounts["address"],
  fields: Partial<Omit<GmsolOrderAccounts, "address">> = {}
): GmsolOrderAccounts {
  return {
    isLong: true,
    marketToken: pool.marketTokenAddress,
    owner: wallet,
    receiver: wallet,
    rentReceiver: wallet,
    referrer: undefined,
    initialCollateralToken: undefined,
    finalOutputToken: pool.longTokenAddress,
    longToken: undefined,
    shortToken: undefined,
    unwrapNative: false,
    callback: undefined,
    address,
    ...fields,
  };
}

function updateFields(
  kind: GmsolOrderUpdate["kind"],
  isLong: GmsolOrderUpdate["isLong"],
  fields: Partial<Omit<GmsolOrderUpdate, "kind" | "isLong">> = {}
): GmsolOrderUpdate {
  return {
    indexTokenDecimals: 9,
    sizeDeltaUsd: undefined,
    triggerPrice: undefined,
    acceptablePrice: undefined,
    minOutput: undefined,
    validFromTs: undefined,
    kind,
    isLong,
    ...fields,
  };
}

function created(
  orders: GmsolCreateOrder[],
  titles: Title[],
  entries: ExpectedStep["entries"],
  existingPositionSizeUsd: bigint | undefined,
  atomic: boolean,
  trackExecution: boolean
): ExpectedStep {
  return { action: { type: "create", orders, atomic, existingPositionSizeUsd }, titles, entries, trackExecution };
}

function updated(order: GmsolOrderAccounts, changes: GmsolOrderUpdate, title: Title): ExpectedStep {
  return {
    action: { type: "update", order: { ...order, kind: changes.kind }, changes },
    titles: [title],
    entries: [{ list: "update", index: 0 }],
    trackExecution: false,
  };
}

function cancelled(order: GmsolOrderAccounts, title: Title, index: number): ExpectedStep {
  return {
    action: { type: "cancel", order },
    titles: [title],
    entries: [{ list: "cancel", index }],
    trackExecution: false,
  };
}

const createSlots = {
  first: [{ list: "create", index: 0 }],
  primaryAndChild: [
    { list: "create", index: 0 },
    { list: "create", index: 1 },
  ],
  primaryAndBothChildren: [
    { list: "create", index: 0 },
    { list: "create", index: 1 },
    { list: "create", index: 2 },
  ],
} satisfies Record<string, ExpectedStep["entries"]>;

const orders = {
  closeLongSol: order("MarketDecrease", 200n * USD, 100_876_787_093_720_850_000_000_000_000_000n, {
    collateralDeltaAmount: 1_000_000_000n,
    unwrapNative: true,
    decreaseSwapType: "NoSwap",
  }),
  depositLongSol: order("MarketIncrease", 0n, 101_890_683_703_535_700_000_000_000_000_000n, {
    collateralDeltaAmount: 100_000_000n,
    payToken: pool.longTokenAddress,
    payWithNativeSol: true,
    unwrapNative: true, // Intentional change from legacy: cancelled native deposits refund SOL.
  }),
  withdrawLongSol: order("MarketDecrease", 0n, 100_876_846_054_744_300_000_000_000_000_000n, {
    collateralDeltaAmount: 100_000_000n,
    unwrapNative: true,
    decreaseSwapType: "NoSwap",
  }),
  closeLongWsol: order("MarketDecrease", 200n * USD, 100_876_787_093_720_850_000_000_000_000_000n, {
    collateralDeltaAmount: 1_000_000_000n,
    decreaseSwapType: "NoSwap",
  }),
  depositLongWsol: order("MarketIncrease", 0n, 101_890_683_703_535_700_000_000_000_000_000n, {
    collateralDeltaAmount: 100_000_000n,
    payToken: pool.longTokenAddress,
  }),
  withdrawLongWsol: order("MarketDecrease", 0n, 100_876_846_054_744_300_000_000_000_000_000n, {
    collateralDeltaAmount: 100_000_000n,
    decreaseSwapType: "NoSwap",
  }),
  closeShortSol: order("MarketDecrease", 200n * USD, 101_898_961_846_245_300_000_000_000_000_000n, {
    isLong: false,
    collateralDeltaAmount: 1_000_000_000n,
    unwrapNative: true,
    decreaseSwapType: "NoSwap",
  }),
  depositShortSol: order("MarketIncrease", 0n, 100_885_077_155_220_350_000_000_000_000_000n, {
    isLong: false,
    collateralDeltaAmount: 100_000_000n,
    payToken: pool.longTokenAddress,
    payWithNativeSol: true,
    unwrapNative: true,
  }),
  withdrawShortSol: order("MarketDecrease", 0n, 101_898_997_528_639_650_000_000_000_000_000n, {
    isLong: false,
    collateralDeltaAmount: 100_000_000n,
    unwrapNative: true,
    decreaseSwapType: "NoSwap",
  }),
  closeShortWsol: order("MarketDecrease", 200n * USD, 101_898_961_846_245_300_000_000_000_000_000n, {
    isLong: false,
    collateralDeltaAmount: 1_000_000_000n,
    decreaseSwapType: "NoSwap",
  }),
  depositShortWsol: order("MarketIncrease", 0n, 100_885_077_155_220_350_000_000_000_000_000n, {
    isLong: false,
    collateralDeltaAmount: 100_000_000n,
    payToken: pool.longTokenAddress,
  }),
  withdrawShortWsol: order("MarketDecrease", 0n, 101_898_997_528_639_650_000_000_000_000_000n, {
    isLong: false,
    collateralDeltaAmount: 100_000_000n,
    decreaseSwapType: "NoSwap",
  }),
  increaseMarketWsol: order(
    "MarketIncrease",
    101_392_037_341_930_000_000_000_000_000_000n,
    101_898_960_437_416_200_000_000_000_000_000n,
    { collateralDeltaAmount: 500_000_000n, payToken: pool.longTokenAddress }
  ),
  increaseLimitWsol: order("LimitIncrease", 95n * USD, MAX_UINT256, {
    collateralDeltaAmount: 500_000_000n,
    triggerPrice: 95n * USD,
    payToken: pool.longTokenAddress,
  }),
  increaseMarketSol: order(
    "MarketIncrease",
    101_392_037_341_930_000_000_000_000_000_000n,
    101_898_960_437_416_200_000_000_000_000_000n,
    {
      collateralDeltaAmount: 500_000_000n,
      payToken: pool.longTokenAddress,
      payWithNativeSol: true,
      unwrapNative: true,
    }
  ),
  increaseLimitSol: order("LimitIncrease", 95n * USD, MAX_UINT256, {
    collateralDeltaAmount: 500_000_000n,
    triggerPrice: 95n * USD,
    payToken: pool.longTokenAddress,
    payWithNativeSol: true,
    unwrapNative: true,
  }),
  attachedSl45: order("StopLossDecrease", 45n * USD, 0n, { triggerPrice: 85n * USD, decreaseSwapType: "NoSwap" }),
  attachedTp68: order("LimitDecrease", 68n * USD, 124_612_500_000_000_000_000_000_000_000_000n, {
    triggerPrice: 125n * USD,
    decreaseSwapType: "NoSwap",
  }),
  attachedSl30: order("StopLossDecrease", 30n * USD, 0n, { triggerPrice: 85n * USD, decreaseSwapType: "NoSwap" }),
  attachedTpAboveNewSize: order(
    "LimitDecrease",
    102_392_037_341_930_000_000_000_000_000_000n,
    124_612_500_000_000_000_000_000_000_000_000n,
    { triggerPrice: 125n * USD, decreaseSwapType: "NoSwap" }
  ),
  increaseLiquidated: order("LimitIncrease", 95n * USD, 95_285_000_000_000_000_000_000_000_000_000n, {
    collateralDeltaAmount: 500_000_000n,
    triggerPrice: 95n * USD,
    payToken: pool.longTokenAddress,
  }),
  triggerSingleTp: order("LimitDecrease", 40n * USD, 124_612_500_000_000_000_000_000_000_000_000n, {
    triggerPrice: 125n * USD,
    decreaseSwapType: "NoSwap",
  }),
  triggerSingleSl: order("StopLossDecrease", 40n * USD, 0n, { triggerPrice: 85n * USD, decreaseSwapType: "NoSwap" }),
  replacementCreate: order("LimitDecrease", MAX_UINT256, 124_612_500_000_000_000_000_000_000_000_000n, {
    collateralDeltaAmount: 0n,
    triggerPrice: 125n * USD,
    decreaseSwapType: "NoSwap",
  }),
};

const titles = {
  closeLongSol: title("create", 4, 200n * USD, {
    initialCollateralDeltaAmount: 1_000_000_000n,
    shouldUnwrapNativeToken: true,
    marketInfo: marketInfo,
  }),
  depositLongSol: title("create", 2, 0n, {
    initialCollateralDeltaAmount: 100_000_000n,
    marketInfo: marketInfo,
    initialCollateralToken: sol,
    shouldUnwrapNativeToken: true,
  }),
  withdrawLongSol: title("create", 4, 0n, {
    initialCollateralDeltaAmount: 100_000_000n,
    shouldUnwrapNativeToken: true,
    marketInfo: marketInfo,
  }),
  closeLongWsol: title("create", 4, 200n * USD, {
    initialCollateralDeltaAmount: 1_000_000_000n,
    marketInfo: marketInfo,
  }),
  depositLongWsol: title("create", 2, 0n, { initialCollateralDeltaAmount: 100_000_000n, marketInfo: marketInfo }),
  withdrawLongWsol: title("create", 4, 0n, { initialCollateralDeltaAmount: 100_000_000n, marketInfo: marketInfo }),
  closeShortSol: title("create", 4, 200n * USD, {
    isLong: false,
    initialCollateralDeltaAmount: 1_000_000_000n,
    shouldUnwrapNativeToken: true,
    marketInfo: marketInfo,
  }),
  depositShortSol: title("create", 2, 0n, {
    isLong: false,
    initialCollateralDeltaAmount: 100_000_000n,
    marketInfo: marketInfo,
    initialCollateralToken: sol,
    shouldUnwrapNativeToken: true,
  }),
  withdrawShortSol: title("create", 4, 0n, {
    isLong: false,
    initialCollateralDeltaAmount: 100_000_000n,
    shouldUnwrapNativeToken: true,
    marketInfo: marketInfo,
  }),
  closeShortWsol: title("create", 4, 200n * USD, {
    isLong: false,
    initialCollateralDeltaAmount: 1_000_000_000n,
    marketInfo: marketInfo,
  }),
  depositShortWsol: title("create", 2, 0n, {
    isLong: false,
    initialCollateralDeltaAmount: 100_000_000n,
    marketInfo: marketInfo,
  }),
  withdrawShortWsol: title("create", 4, 0n, {
    isLong: false,
    initialCollateralDeltaAmount: 100_000_000n,
    marketInfo: marketInfo,
  }),
  increaseMarketWsol: title("create", 2, 101_392_037_341_930_000_000_000_000_000_000n, {
    initialCollateralDeltaAmount: 500_000_000n,
    marketInfo: marketInfo,
  }),
  increaseLimitWsol: title("create", 3, 95n * USD, {
    initialCollateralDeltaAmount: 500_000_000n,
    marketInfo: marketInfo,
  }),
  increaseMarketSol: title("create", 2, 101_392_037_341_930_000_000_000_000_000_000n, {
    initialCollateralDeltaAmount: 500_000_000n,
    shouldUnwrapNativeToken: true,
    marketInfo: marketInfo,
    initialCollateralToken: sol,
  }),
  increaseLimitSol: title("create", 3, 95n * USD, {
    initialCollateralDeltaAmount: 500_000_000n,
    shouldUnwrapNativeToken: true,
    marketInfo: marketInfo,
    initialCollateralToken: sol,
  }),
  attachedSl45: title("create", 6, 45n * USD, { marketInfo: marketInfo }),
  attachedTp68: title("create", 5, 68n * USD, { marketInfo: marketInfo }),
  attachedSl30: title("create", 6, 30n * USD, { marketInfo: marketInfo }),
  attachedTpAboveNewSize: title("create", 5, 102_392_037_341_930_000_000_000_000_000_000n, { marketInfo: marketInfo }),
  triggerSingleTp: title("create", 5, 40n * USD, { marketInfo: marketInfo }),
  triggerSingleSl: title("create", 6, 40n * USD, { marketInfo: marketInfo }),
  replacementCreate: title("create", 5, MAX_UINT256, {
    initialCollateralDeltaAmount: 0n,
    marketInfo: marketInfo,
  }),
  replacementCancel: title("cancel", 5, 200n * USD, { marketInfo: marketInfo }),
  replacementUpdate: title("update", 6, 200n * USD, { marketInfo: marketInfo }),
  mixedUpdate: title("update", 5, 200n * USD, { marketInfo: marketInfo }),
  cancelThird: title("cancel", 1, 0n, { initialCollateralDeltaAmount: 100_000_000n }),
  updateKindIncrease: title("update", 3, 200n * USD, { marketInfo: marketInfo }),
  updateKindSl: title("update", 6, 200n * USD, { isLong: false, marketInfo: marketInfo }),
  updateFullMax: title("update", 5, MAX_UINT256, { marketInfo: marketInfo }),
  updateFullOldSize: title("update", 5, 350n * USD, { marketInfo: marketInfo }),
};

const escrow = {
  replacementCancel: accounts(tpAccount),
  replacementUpdate: accounts(swapAccount),
  cancelFirst: accounts(tpAccount, { referrer: swapAccount }),
  cancelUnlisted: accounts(swapAccount, { marketToken: "0x0000000000000000000000000000000000000000" }),
  updateKindSl: accounts(tpAccount, { isLong: false }),
};

const steps = {
  closeLongSol: created([orders.closeLongSol], [titles.closeLongSol], createSlots.first, undefined, false, true),
  depositLongSol: created([orders.depositLongSol], [titles.depositLongSol], createSlots.first, undefined, false, true),
  withdrawLongSol: created(
    [orders.withdrawLongSol],
    [titles.withdrawLongSol],
    createSlots.first,
    undefined,
    false,
    true
  ),
  closeLongWsol: created([orders.closeLongWsol], [titles.closeLongWsol], createSlots.first, undefined, false, true),
  depositLongWsol: created(
    [orders.depositLongWsol],
    [titles.depositLongWsol],
    createSlots.first,
    undefined,
    false,
    true
  ),
  withdrawLongWsol: created(
    [orders.withdrawLongWsol],
    [titles.withdrawLongWsol],
    createSlots.first,
    undefined,
    false,
    true
  ),
  closeShortSol: created([orders.closeShortSol], [titles.closeShortSol], createSlots.first, undefined, false, true),
  depositShortSol: created(
    [orders.depositShortSol],
    [titles.depositShortSol],
    createSlots.first,
    undefined,
    false,
    true
  ),
  withdrawShortSol: created(
    [orders.withdrawShortSol],
    [titles.withdrawShortSol],
    createSlots.first,
    undefined,
    false,
    true
  ),
  closeShortWsol: created([orders.closeShortWsol], [titles.closeShortWsol], createSlots.first, undefined, false, true),
  depositShortWsol: created(
    [orders.depositShortWsol],
    [titles.depositShortWsol],
    createSlots.first,
    undefined,
    false,
    true
  ),
  withdrawShortWsol: created(
    [orders.withdrawShortWsol],
    [titles.withdrawShortWsol],
    createSlots.first,
    undefined,
    false,
    true
  ),
  increaseMarketWsol: created(
    [orders.increaseMarketWsol],
    [titles.increaseMarketWsol],
    createSlots.first,
    200n * USD,
    false,
    true
  ),
  increaseLimitWsol: created(
    [orders.increaseLimitWsol],
    [titles.increaseLimitWsol],
    createSlots.first,
    200n * USD,
    false,
    false
  ),
  increaseMarketSol: created(
    [orders.increaseMarketSol],
    [titles.increaseMarketSol],
    createSlots.first,
    200n * USD,
    false,
    true
  ),
  increaseLimitSol: created(
    [orders.increaseLimitSol],
    [titles.increaseLimitSol],
    createSlots.first,
    200n * USD,
    false,
    false
  ),
  groupAtomic: created(
    [orders.increaseMarketWsol, orders.attachedSl45, orders.attachedTp68],
    [titles.increaseMarketWsol, titles.attachedSl45, titles.attachedTp68],
    createSlots.primaryAndBothChildren,
    200n * USD,
    true,
    true
  ),
  groupOpen: created(
    [orders.increaseMarketWsol, orders.attachedSl30],
    [titles.increaseMarketWsol, titles.attachedSl30],
    createSlots.primaryAndChild,
    undefined,
    true,
    true
  ),
  groupCurrentOversizedForOpening: created(
    [orders.increaseMarketWsol, orders.attachedTpAboveNewSize],
    [titles.increaseMarketWsol, titles.attachedTpAboveNewSize],
    createSlots.primaryAndChild,
    200n * USD,
    true,
    true
  ),
  increaseLiquidated: created(
    [orders.increaseLiquidated],
    [titles.increaseLimitWsol],
    createSlots.first,
    undefined,
    false,
    false
  ),
  increaseClosedLimit: created(
    [orders.increaseLiquidated],
    [titles.increaseLimitWsol],
    createSlots.first,
    200n * USD,
    false,
    false
  ),
  triggerSingleTp: created(
    [orders.triggerSingleTp],
    [titles.triggerSingleTp],
    createSlots.first,
    undefined,
    false,
    false
  ),
  triggerSingleSl: created(
    [orders.triggerSingleSl],
    [titles.triggerSingleSl],
    createSlots.first,
    undefined,
    false,
    false
  ),
  replacementCreate: created(
    [orders.replacementCreate],
    [titles.replacementCreate],
    createSlots.first,
    undefined,
    false,
    false
  ),
  replacementCancel: cancelled(escrow.replacementCancel, titles.replacementCancel, 0),
  replacementUpdate: updated(
    escrow.replacementUpdate,
    updateFields("StopLossDecrease", true, { sizeDeltaUsd: MAX_UINT256, triggerPrice: 85n * USD }),
    titles.replacementUpdate
  ),
  mixedUpdate: updated(
    escrow.replacementCancel,
    updateFields("LimitDecrease", true, {
      sizeDeltaUsd: MAX_UINT256,
      triggerPrice: 125n * USD,
      acceptablePrice: 124_612_500_000_000_000_000_000_000_000_000n,
    }),
    titles.mixedUpdate
  ),
  mixedCreate: created([orders.attachedSl30], [titles.attachedSl30], createSlots.first, undefined, false, false),
  cancelFirst: cancelled(escrow.cancelFirst, titles.replacementCancel, 0),
  cancelThird: cancelled(escrow.replacementUpdate, titles.cancelThird, 2),
  cancelSwap: cancelled(escrow.replacementUpdate, titles.cancelThird, 0),
  cancelUnlisted: cancelled(escrow.cancelUnlisted, titles.cancelThird, 0),
  updateKindIncrease: updated(
    escrow.replacementCancel,
    updateFields("LimitIncrease", true, { triggerPrice: 127n * USD }),
    titles.updateKindIncrease
  ),
  updateKindTp: updated(
    escrow.replacementCancel,
    updateFields("LimitDecrease", true, { triggerPrice: 127n * USD }),
    titles.mixedUpdate
  ),
  updateKindSl: updated(
    escrow.updateKindSl,
    updateFields("StopLossDecrease", false, { triggerPrice: 127n * USD }),
    titles.updateKindSl
  ),
  updateFullMax: updated(
    escrow.replacementCancel,
    updateFields("LimitDecrease", true, { triggerPrice: 130n * USD }),
    titles.updateFullMax
  ),
  updateFullOldSize: updated(
    escrow.replacementCancel,
    updateFields("LimitDecrease", true, { triggerPrice: 130n * USD }),
    titles.updateFullOldSize
  ),
  updateSize: updated(
    escrow.replacementCancel,
    updateFields("LimitDecrease", true, { sizeDeltaUsd: 99n * USD }),
    titles.mixedUpdate
  ),
  updateUnlimitedZero: updated(
    escrow.replacementCancel,
    updateFields("LimitDecrease", true, { triggerPrice: 125n * USD }),
    titles.mixedUpdate
  ),
  updateFinite: updated(
    escrow.replacementCancel,
    updateFields("LimitDecrease", true, { acceptablePrice: 124n * USD }),
    titles.mixedUpdate
  ),
};

export const frozenP7 = {
  close: {
    long: { sol: steps.closeLongSol, wsol: steps.closeLongWsol },
    short: { sol: steps.closeShortSol, wsol: steps.closeShortWsol },
  },
  deposit: {
    long: { sol: steps.depositLongSol, wsol: steps.depositLongWsol },
    short: { sol: steps.depositShortSol, wsol: steps.depositShortWsol },
  },
  withdraw: {
    long: { sol: steps.withdrawLongSol, wsol: steps.withdrawLongWsol },
    short: { sol: steps.withdrawShortSol, wsol: steps.withdrawShortWsol },
  },
  increase: {
    market: { wsol: steps.increaseMarketWsol, sol: steps.increaseMarketSol },
    limit: { wsol: steps.increaseLimitWsol, sol: steps.increaseLimitSol },
    liquidated: steps.increaseLiquidated,
    closedLimit: steps.increaseClosedLimit,
  },
  group: {
    atomic: steps.groupAtomic,
    open: steps.groupOpen,
    currentOversizedForOpening: steps.groupCurrentOversizedForOpening,
  },
  trigger: { tp: steps.triggerSingleTp, sl: steps.triggerSingleSl },
  replacement: { create: steps.replacementCreate, cancel: steps.replacementCancel, update: steps.replacementUpdate },
  mixed: { update: steps.mixedUpdate, create: steps.mixedCreate },
  cancel: {
    first: steps.cancelFirst,
    third: steps.cancelThird,
    swap: steps.cancelSwap,
    unlisted: steps.cancelUnlisted,
  },
  update: {
    kind: { increase: steps.updateKindIncrease, tp: steps.updateKindTp, sl: steps.updateKindSl },
    full: { max: steps.updateFullMax, oldSize: steps.updateFullOldSize },
    size: steps.updateSize,
    keptBound: { zero: steps.updateSize, max: steps.updateSize },
    unlimited: {
      zero: steps.updateUnlimitedZero,
      max: steps.updateUnlimitedZero,
      scaledMinusOne: steps.updateUnlimitedZero,
    },
    finite: steps.updateFinite,
  },
};
