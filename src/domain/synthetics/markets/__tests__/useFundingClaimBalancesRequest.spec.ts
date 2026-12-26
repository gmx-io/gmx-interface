import { encodeAbiParameters, keccak256 } from "viem";
import { describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";

import { useFundingClaimBalancesRequest } from "../useFundingClaimBalancesRequest";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const LONG = "0x0000000000000000000000000000000000000001";
const SHORT = "0x0000000000000000000000000000000000000002";

const market = createMockMarketInfo(undefined, {
  longTokenAddress: LONG,
  shortTokenAddress: SHORT,
  claimableFundingAmountLong: 3n,
  claimableFundingAmountShort: 0n,
});
const MARKET = market.marketTokenAddress;

const hash = (types: string[], values: unknown[]) =>
  keccak256(
    encodeAbiParameters(
      types.map((type) => ({ type })),
      values
    )
  );
const getKey = (name: string, token: string, extra: { type?: string; value?: unknown } = {}) =>
  hash(
    ["bytes32", "address", "address", ...(extra.type ? [extra.type] : [])],
    [hash(["string"], [name]), MARKET, token, ...(extra.type ? [extra.value] : [])]
  );

type RequestConfig = {
  [id: string]: { contractAddress: string; calls: { [name: string]: { methodName: string; params: string[] } } };
};

const mocks = vi.hoisted(() => ({
  uints: {} as Record<string, bigint>,
  balances: {} as Record<string, bigint>,
  error: undefined as Error | undefined,
  key: undefined as unknown,
}));

vi.mock("lib/wallets/useWallet", () => ({ default: () => ({ account: ACCOUNT }) }));
vi.mock("lib/multicall", () => ({
  useMulticall: (
    _chainId: number,
    _name: string,
    config: { key: unknown; request: () => RequestConfig; parseResponse: (result: unknown) => unknown }
  ) => {
    mocks.key = config.key;
    const data = Object.fromEntries(
      Object.entries(config.request()).map(([id, { contractAddress, calls }]) => [
        id,
        Object.fromEntries(
          Object.entries(calls).map(([name, call]) => [
            name,
            {
              returnValues: [
                call.methodName === "balanceOf"
                  ? mocks.balances[`${contractAddress}:${call.params[0]}`]
                  : mocks.uints[call.params[0]] ?? 0n,
              ],
            },
          ])
        ),
      ])
    );

    return { data: config.parseResponse({ data }), error: mocks.error };
  },
}));

describe("useFundingClaimBalancesRequest", () => {
  it("reads what the contract compares with the market balance, unless the last read failed TRD-458", () => {
    mocks.balances = { [`${LONG}:${MARKET}`]: 500n, [`${SHORT}:${MARKET}`]: 600n };
    mocks.uints = {
      [getKey("POOL_AMOUNT", LONG)]: 1n,
      [getKey("SWAP_IMPACT_POOL_AMOUNT", LONG)]: 10n,
      [getKey("CLAIMABLE_COLLATERAL_AMOUNT", LONG)]: 100n,
      [getKey("CLAIMABLE_FEE_AMOUNT", LONG)]: 1_000n,
      [getKey("CLAIMABLE_UI_FEE_AMOUNT", LONG)]: 10_000n,
      [getKey("AFFILIATE_REWARD", LONG)]: 100_000n,
      [getKey("COLLATERAL_SUM", LONG, { type: "bool", value: true })]: 2n,
      [getKey("COLLATERAL_SUM", LONG, { type: "bool", value: false })]: 40n,
      [getKey("CLAIMABLE_FUNDING_AMOUNT", LONG)]: 7n,
      [getKey("CLAIMABLE_FUNDING_AMOUNT", LONG, { type: "address", value: ACCOUNT })]: 3n,
      [getKey("POOL_AMOUNT", SHORT)]: 5n,
    };

    expect(useFundingClaimBalancesRequest(ARBITRUM, { [MARKET]: market })).toEqual({
      [MARKET]: {
        [LONG]: {
          claimableAmount: 3n,
          marketBalance: 500n,
          expectedMinBalance: 111_111n,
          collateralSum: 42n,
          totalClaimableFunding: 7n,
        },
        [SHORT]: {
          claimableAmount: 0n,
          marketBalance: 600n,
          expectedMinBalance: 5n,
          collateralSum: 0n,
          totalClaimableFunding: 0n,
        },
      },
    });
    expect(mocks.key).toEqual([ACCOUNT, MARKET]);

    mocks.error = new Error("rpc failed");
    expect(useFundingClaimBalancesRequest(ARBITRUM, { [MARKET]: market })).toBeUndefined();
  });
});
