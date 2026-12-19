import { afterEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { accountOrderListKey, accountPositionListKey, hashedPositionKey } from "config/dataStore";
import { OrderType, type OrderInfo, type OrdersInfoData } from "sdk/utils/orders/types";

const dataStore = vi.hoisted(() => ({
  accountOrderKeys: [] as string[],
  accountPositionKeys: [] as string[],
  isDown: false,
}));

vi.mock("lib/wallets/walletConfig", () => ({
  getPublicClientWithRpc: () => ({
    multicall: async ({ contracts }: { contracts: { functionName: string; args: readonly unknown[] }[] }) => {
      if (dataStore.isDown) throw new Error("HTTP request failed");

      const sets = {
        [accountOrderListKey(ACCOUNT)]: dataStore.accountOrderKeys,
        [accountPositionListKey(ACCOUNT)]: dataStore.accountPositionKeys,
      };

      return contracts.map(({ functionName, args: [setKey] }) =>
        functionName === "getBytes32ValuesAt" ? sets[setKey as string] ?? [] : undefined
      );
    },
  }),
}));

import { fetchOrphanedTriggerOrdersToCancel } from "../orphanedTriggerOrders";

const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const ETH_USD_MARKET = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const WETH = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";
const NATIVE_ETH = "0x0000000000000000000000000000000000000000";

function order(
  key: string,
  orderType: OrderType,
  p: { collateral?: string; isLong?: boolean; isNative?: boolean; sizeDeltaUsd?: bigint; twapParts?: string[] } = {}
): OrderInfo {
  const collateral = p.collateral ?? USDC;

  return {
    key,
    account: ACCOUNT,
    marketAddress: ETH_USD_MARKET,
    isLong: p.isLong ?? true,
    orderType,
    isTwap: p.twapParts !== undefined,
    orders: p.twapParts?.map((partKey) => ({ key: partKey })),
    sizeDeltaUsd: p.sizeDeltaUsd ?? 1000n * 10n ** 30n,
    initialCollateralDeltaAmount: 100n * 10n ** 6n,
    initialCollateralTokenAddress: collateral,
    targetCollateralToken: p.isNative
      ? { address: NATIVE_ETH, isNative: true, wrappedAddress: collateral }
      : { address: collateral, isNative: false },
  } as unknown as OrderInfo;
}

const limit = order("limit", OrderType.LimitIncrease);
const limit2 = order("limit2", OrderType.LimitIncrease);
const tp = order("tp", OrderType.LimitDecrease);
const sl = order("sl", OrderType.StopLossDecrease);

type Case = {
  name: string;
  list: OrderInfo[];
  cancel: OrderInfo[];
  // the account's order list on chain, the orders list by default
  onChain?: string[];
  openPositions?: [collateral: string, isLong: boolean][];
  isListFailed?: boolean;
  isRpcDown?: boolean;
  sent: string[];
};

describe("orphanedTriggerOrders", () => {
  afterEach(() => {
    dataStore.isDown = false;
  });

  // TP/SL are separate orders matched to a position by account, market, collateral and direction: with no position
  // and no order that can open one they execute on the next position, so they go; cancelling an order missing on
  // chain reverts the whole batch
  it.each<Case>([
    {
      name: "a limit increase takes its TP and SL",
      list: [limit, tp, sl],
      cancel: [limit],
      sent: ["limit", "tp", "sl"],
    },
    {
      name: "a stop increase takes its TP and SL",
      list: [order("stop", OrderType.StopIncrease), tp, sl],
      cancel: [order("stop", OrderType.StopIncrease)],
      sent: ["stop", "tp", "sl"],
    },
    {
      name: "a short entry takes only the short TP/SL",
      list: [
        order("limit-short", OrderType.LimitIncrease, { isLong: false }),
        order("sl-short", OrderType.StopLossDecrease, { isLong: false }),
        tp,
        sl,
      ],
      cancel: [order("limit-short", OrderType.LimitIncrease, { isLong: false })],
      sent: ["limit-short", "sl-short"],
    },
    {
      name: "a native ETH entry takes the TP/SL stored with WETH",
      list: [
        order("limit-eth", OrderType.LimitIncrease, { collateral: WETH, isNative: true }),
        order("sl-weth", OrderType.StopLossDecrease, { collateral: WETH }),
      ],
      cancel: [order("limit-eth", OrderType.LimitIncrease, { collateral: WETH, isNative: true })],
      sent: ["limit-eth", "sl-weth"],
    },
    {
      name: "a position open on chain keeps them, also when the list misses it",
      list: [limit, tp, sl],
      cancel: [limit],
      openPositions: [[USDC, true]],
      sent: ["limit"],
    },
    {
      name: "another entry order of the position keeps them",
      list: [limit, limit2, tp, sl],
      cancel: [limit],
      sent: ["limit"],
    },
    {
      name: "another entry the list still shows after its cancel does not keep them",
      list: [limit, limit2, tp, sl],
      cancel: [limit2],
      onChain: ["limit2", "tp", "sl"],
      sent: ["limit2", "tp", "sl"],
    },
    {
      name: "a TWAP increase whose parts are all gone on chain does not keep them",
      list: [limit, order("twap", OrderType.LimitIncrease, { twapParts: ["part-1", "part-2"] }), tp, sl],
      cancel: [limit],
      onChain: ["limit", "tp", "sl"],
      sent: ["limit", "tp", "sl"],
    },
    {
      name: "a TWAP increase with one part left on chain keeps them",
      list: [limit, order("twap", OrderType.LimitIncrease, { twapParts: ["part-1", "part-2"] }), tp, sl],
      cancel: [limit],
      onChain: ["limit", "part-2", "tp", "sl"],
      sent: ["limit"],
    },
    {
      name: "a pending market increase keeps them",
      list: [limit, order("market", OrderType.MarketIncrease), tp, sl],
      cancel: [limit],
      sent: ["limit"],
    },
    {
      name: "a TWAP increase of the position keeps them",
      list: [limit, order("twap", OrderType.LimitIncrease, { twapParts: ["part-1", "part-2"] }), tp, sl],
      cancel: [limit],
      sent: ["limit"],
    },
    {
      name: "an order on chain that the list does not show yet keeps them",
      list: [limit, tp, sl],
      cancel: [limit],
      onChain: ["limit", "tp", "sl", "new-market-increase"],
      sent: ["limit"],
    },
    {
      name: "an entry with another collateral opens another position",
      list: [limit, order("limit-weth", OrderType.LimitIncrease, { collateral: WETH }), tp, sl],
      cancel: [limit],
      sent: ["limit", "tp", "sl"],
    },
    {
      name: "a market increase with another collateral opens another position",
      list: [limit, order("market-weth", OrderType.MarketIncrease, { collateral: WETH }), tp, sl],
      cancel: [limit],
      sent: ["limit", "tp", "sl"],
    },
    {
      name: "a margin deposit can't open the position",
      list: [limit, order("deposit", OrderType.LimitIncrease, { sizeDeltaUsd: 0n }), tp, sl],
      cancel: [limit],
      sent: ["limit", "tp", "sl"],
    },
    {
      name: "TP/SL of another collateral or direction stay",
      list: [
        limit,
        tp,
        order("tp-weth", OrderType.LimitDecrease, { collateral: WETH }),
        order("sl-short", OrderType.StopLossDecrease, { isLong: false }),
      ],
      cancel: [limit],
      sent: ["limit", "tp"],
    },
    {
      name: "TWAP close parts stay",
      list: [limit, sl, order("twap-close", OrderType.LimitDecrease, { twapParts: ["close-1"] })],
      cancel: [limit],
      sent: ["limit", "sl"],
    },
    {
      name: "a TP already gone on chain is left out",
      list: [limit, tp, sl],
      cancel: [limit],
      onChain: ["limit", "sl"],
      sent: ["limit", "sl"],
    },
    {
      name: "two entries of one position add each TP/SL once",
      list: [limit, limit2, tp, sl],
      cancel: [limit, limit2],
      sent: ["limit", "limit2", "tp", "sl"],
    },
    { name: "a TP cancelled alone leaves the SL, even with no entry left", list: [tp, sl], cancel: [tp], sent: ["tp"] },
    {
      name: "a failed orders list sends the chosen orders only",
      list: [limit, tp, sl],
      cancel: [limit],
      isListFailed: true,
      sent: ["limit"],
    },
    {
      name: "a failed chain read sends the chosen orders only",
      list: [limit, tp, sl],
      cancel: [limit],
      isRpcDown: true,
      sent: ["limit"],
    },
  ])("$name", async ({ list, cancel, onChain, openPositions = [], isListFailed, isRpcDown, sent }) => {
    dataStore.accountOrderKeys =
      onChain ?? list.flatMap((listed) => (listed.isTwap ? listed.orders.map(({ key }) => key) : [listed.key]));
    dataStore.accountPositionKeys = openPositions.map(([collateral, isLong]) =>
      hashedPositionKey(ACCOUNT, ETH_USD_MARKET, collateral, isLong)
    );
    dataStore.isDown = Boolean(isRpcDown);

    const ordersInfoData = Object.fromEntries(list.map((listed) => [listed.key, listed])) as OrdersInfoData;
    const added = await fetchOrphanedTriggerOrdersToCancel({
      chainId: ARBITRUM,
      cancelledOrders: cancel,
      ordersInfoData: isListFailed ? undefined : ordersInfoData,
    });

    expect([...cancel, ...added].map(({ key }) => key).sort()).toEqual([...sent].sort());
  });
});
