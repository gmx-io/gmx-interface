import { afterEach, describe, expect, it, vi } from "vitest";

import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import type { PositionInfo } from "sdk/utils/positions/types";

import { createGmsolChartTradesFetcher } from "./createGmsolChartTradesFetcher";

const OWNER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const BTC_MARKET = "7RNev94wKusSmFEqo3gvv1d1zMweP6sa2LtjJjroAvym";
const POSITION = "PositionAccount";
const FROM = Date.parse("2026-11-01T00:00:00Z") / 1000;
const TO = FROM + 3600;
const markets = { [BTC_MARKET]: { indexToken: { decimals: 8 } } };
const position = {
  key: POSITION,
  account: OWNER,
  contractKey: POSITION,
  marketAddress: BTC_MARKET,
  sizeInUsd: 1000n * 10n ** 30n,
  isLong: true,
  increasedAtTime: BigInt(FROM + 300),
  decreasedAtTime: 0n,
  tradeId: 91737n,
  updatedAtSlot: 470518820n,
} as PositionInfo;

afterEach(() => vi.restoreAllMocks());

function event(id = "002", overrides = {}) {
  return {
    id,
    timestamp: new Date((FROM + 120) * 1000).toISOString(),
    position: POSITION,
    marketToken: BTC_MARKET,
    flags: "5",
    executionPrice: "70000000000000000", // $70,000 ×10^20 / 10^8 satoshis
    beforeSizeInUsd: "0",
    afterSizeInUsd: "100000000000000000000000",
    afterTradeId: String(91_732 + Number(id)),
    afterUpdatedAtSlot: String(470_518_815 + Number(id)),
    ...overrides,
  };
}

function params(mode: "all" | "current" = "all") {
  return { account: OWNER, markets, positions: { [position.key]: position }, mode, from: FROM, to: TO };
}

describe("Solana chart trades", () => {
  it.each([
    ["5", true, true],
    ["4", false, true],
    ["1", true, false],
    ["0", false, false],
  ])("decodes flags %s and converts BTC execution prices to chart units", async (flags, isLong, isIncrease) => {
    const postJson = vi.fn().mockResolvedValue({ data: { tradeEvents: [event("002", { flags })] } });
    const trades = await createGmsolChartTradesFetcher({ postJson })(params());
    expect(trades).toEqual([
      {
        id: "002",
        ts: FROM + 120,
        marketAddress: BTC_MARKET,
        isLong,
        isIncrease,
        executionPrice: 70_000n * 10n ** 30n,
      },
    ]);
    expect(postJson.mock.calls[0][1].variables).toEqual({
      owner: OWNER,
      store: GMSOL_STORE_ADDRESS,
      markets: [BTC_MARKET],
      from: new Date(FROM * 1000).toISOString(),
      to: new Date(TO * 1000).toISOString(),
      cursor: undefined,
      after: undefined,
    });
  });

  it("omits collateral-only actions, other markets and events outside the visible range", async () => {
    const postJson = vi.fn().mockResolvedValue({
      data: {
        tradeEvents: [
          event("001", { beforeSizeInUsd: "1", afterSizeInUsd: "1" }),
          event("002", { marketToken: BTC_MARKET.toLowerCase() }),
          event("003", { timestamp: new Date((FROM - 1) * 1000).toISOString() }),
          event("004", { timestamp: new Date((TO + 1) * 1000).toISOString() }),
          event("005"),
          event("006", { executionPrice: "-1" }),
          event("007", { executionPrice: "invalid" }),
        ],
      },
    });
    expect((await createGmsolChartTradesFetcher({ postJson })(params())).map((trade) => trade.id)).toEqual(["005"]);
  });

  it("keeps earlier fills in the current lifecycle and excludes a previous lifecycle of the same account", async () => {
    const opening = event("003");
    const postJson = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          latest: [event("005", { timestamp: new Date((FROM + 300) * 1000).toISOString() })],
        },
      })
      .mockResolvedValueOnce({ data: { opening: [opening] } })
      .mockResolvedValueOnce({
        data: {
          tradeEvents: [
            event("005", { timestamp: new Date((FROM + 300) * 1000).toISOString() }),
            event("004", { beforeSizeInUsd: "100", afterSizeInUsd: "50", flags: "1" }),
            opening,
            event("002", { afterSizeInUsd: "0", beforeSizeInUsd: "100", flags: "1" }),
            event("001"),
            event("006", { position: "OtherPosition" }),
            event("007", { flags: "4" }),
            event("008"),
          ],
        },
      });
    const trades = await createGmsolChartTradesFetcher({ postJson })(params("current"));
    expect(trades.map((trade) => trade.id)).toEqual(["003", "004", "005"]);
    expect(postJson.mock.calls[0][1].variables).toEqual({
      owner: OWNER,
      store: GMSOL_STORE_ADDRESS,
      position: POSITION,
    });
  });

  it("does not reuse a closed indexed lifecycle while a reopened position is still being indexed", async () => {
    const postJson = vi.fn().mockResolvedValue({
      data: { opening: [event()], latest: [event("003", { afterSizeInUsd: "0" })] },
    });
    expect(await createGmsolChartTradesFetcher({ postJson })(params("current"))).toEqual([]);
    expect(postJson).toHaveBeenCalledTimes(1);
  });

  it("does not request current-position history without an active position for the connected wallet", async () => {
    const postJson = vi.fn();
    const fetcher = createGmsolChartTradesFetcher({ postJson });
    expect(await fetcher({ ...params("current"), positions: undefined })).toEqual([]);
    expect(await fetcher({ ...params("current"), account: OWNER.toLowerCase() })).toEqual([]);
    expect(postJson).not.toHaveBeenCalled();
  });

  it("waits for the indexer to reach the current RPC position update before showing its lifecycle", async () => {
    const postJson = vi.fn().mockResolvedValue({ data: { opening: [event()], latest: [event("003")] } });
    expect(await createGmsolChartTradesFetcher({ postJson })(params("current"))).toEqual([]);
    expect(postJson).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["before the close is indexed", "002", {}, []],
    ["without the API position revision", "004", { tradeId: undefined, updatedAtSlot: undefined }, []],
    ["after the indexer catches up", "004", {}, ["004"]],
  ])(
    "shows a same-size reopen in the closing second only at its exact revision %s TRD-85",
    async (_, latestId, revision, expected) => {
      const at = new Date((FROM + 300) * 1000).toISOString();
      const lifecycles = [
        event("004", { timestamp: at }),
        event("003", { timestamp: at, flags: "1", beforeSizeInUsd: "100000000000000000000000", afterSizeInUsd: "0" }),
        event("002", { timestamp: at }),
      ];
      const indexed = lifecycles.filter((e) => e.id <= latestId);
      const postJson = vi
        .fn()
        .mockResolvedValueOnce({ data: { latest: [indexed[0]] } })
        .mockImplementationOnce(async (_, { query, variables }) => {
          expect(query).toContain("id_lte: $latestId");
          expect(variables.latestId).toBe(latestId);
          const advanced = [event("006", { timestamp: at }), ...indexed];
          return { data: { opening: [advanced.find((e) => e.beforeSizeInUsd === "0" && e.id <= variables.latestId)] } };
        })
        .mockResolvedValueOnce({ data: { tradeEvents: [event("006", { timestamp: at }), ...indexed] } });
      const reopened = {
        ...position,
        increasedAtTime: BigInt(FROM + 300),
        decreasedAtTime: BigInt(FROM + 300),
        tradeId: BigInt(lifecycles[0].afterTradeId),
        updatedAtSlot: BigInt(lifecycles[0].afterUpdatedAtSlot),
        ...revision,
      };
      const trades = await createGmsolChartTradesFetcher({ postJson })({
        ...params("current"),
        positions: { [position.key]: reopened },
      });
      expect(trades.map((trade) => trade.id)).toEqual(expected);
    }
  );

  it("paginates beyond 100 fills with a stable cursor and returns chronological trades", async () => {
    const page = Array.from({ length: 100 }, (_, i) => event(String(200 - i).padStart(3, "0")));
    const postJson = vi
      .fn()
      .mockResolvedValueOnce({ data: { tradeEvents: page } })
      .mockResolvedValueOnce({ data: { tradeEvents: [event("100")] } });
    const trades = await createGmsolChartTradesFetcher({ postJson })(params());
    expect(trades).toHaveLength(101);
    expect(trades[0].id).toBe("100");
    expect(postJson.mock.calls[1][1].variables.cursor).toBe("101");
  });

  it("shares pending requests, invalidates changed positions, and polls again after the cache expires", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    const postJson = vi.fn().mockResolvedValue({ data: { tradeEvents: [event()] } });
    const fetcher = createGmsolChartTradesFetcher({ postJson });
    const first = fetcher(params());
    expect(fetcher(params())).toBe(first);
    await first;
    await fetcher({ ...params(), positions: { [position.key]: { ...position, sizeInUsd: position.sizeInUsd + 1n } } });
    expect(postJson).toHaveBeenCalledTimes(2);
    const changedParams = {
      ...params(),
      positions: { [position.key]: { ...position, sizeInUsd: position.sizeInUsd + 1n } },
    };
    now.mockReturnValue(114_999);
    await fetcher(changedParams);
    expect(postJson).toHaveBeenCalledTimes(2);
    now.mockReturnValue(115_000);
    await fetcher(changedParams);
    expect(postJson).toHaveBeenCalledTimes(3);
    await fetcher({ ...params(), account: OWNER.toLowerCase() });
    expect(postJson).toHaveBeenCalledTimes(4);
  });

  it("retries GraphQL errors instead of caching an empty result", async () => {
    const postJson = vi
      .fn()
      .mockResolvedValueOnce({ data: { tradeEvents: [] }, errors: [{ message: "Indexer unavailable" }] })
      .mockResolvedValueOnce({ data: { tradeEvents: [event()] } });
    const fetcher = createGmsolChartTradesFetcher({ postJson });
    await expect(fetcher(params())).rejects.toThrow("Indexer unavailable");
    expect(await fetcher(params())).toHaveLength(1);
    expect(postJson).toHaveBeenCalledTimes(2);
  });

  it("retains 201 historical fills while polling new events and changing the visible range", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    const history = Array.from({ length: 201 }, (_, i) => event(String(201 - i).padStart(3, "0")));
    const postJson = vi
      .fn()
      .mockResolvedValueOnce({ data: { tradeEvents: history.slice(0, 100) } })
      .mockResolvedValueOnce({ data: { tradeEvents: history.slice(100, 200) } })
      .mockResolvedValueOnce({ data: { tradeEvents: history.slice(200) } })
      .mockResolvedValue({ data: { tradeEvents: [] } });
    const fetcher = createGmsolChartTradesFetcher({ postJson });
    const initial = await fetcher(params());
    expect(initial).toHaveLength(201);
    expect(postJson).toHaveBeenCalledTimes(3);

    now.mockReturnValue(115_000);
    expect(await fetcher({ ...params(), to: TO + 15 })).toEqual(initial);
    expect(postJson).toHaveBeenCalledTimes(4);
    expect(postJson.mock.calls[3][1].variables.after).toBe("201");

    // The indexer can publish a fill later, even within an already fetched second.
    postJson.mockResolvedValueOnce({ data: { tradeEvents: [event("202")] } });
    now.mockReturnValue(130_000);
    const updated = await fetcher({ ...params(), to: TO + 30 });
    expect(updated.map((trade) => trade.id)).toEqual([...initial.map((trade) => trade.id), "202"]);
    expect(postJson).toHaveBeenCalledTimes(5);

    expect(await fetcher({ ...params(), from: FROM + 200, to: TO + 30 })).toEqual([]);
    expect(await fetcher({ ...params(), to: TO + 30 })).toEqual(updated);
    expect(postJson).toHaveBeenCalledTimes(5);

    postJson.mockResolvedValueOnce({
      data: { tradeEvents: [event("000", { timestamp: new Date((FROM - 60) * 1000).toISOString() })] },
    });
    const expanded = await fetcher({ ...params(), from: FROM - 120, to: TO + 30 });
    expect(expanded.map((trade) => trade.id)).toEqual(["000", ...updated.map((trade) => trade.id)]);
    expect(postJson).toHaveBeenCalledTimes(6);
    expect(postJson.mock.calls[5][1].variables).toMatchObject({
      from: new Date((FROM - 120) * 1000).toISOString(),
      to: new Date(FROM * 1000).toISOString(),
      after: undefined,
    });
    expect(await fetcher({ ...params(), to: TO + 30 })).toEqual(updated);
    expect(await fetcher({ ...params(), from: FROM - 120, to: TO + 30 })).toEqual(expanded);
    expect(postJson).toHaveBeenCalledTimes(6);
  });

  it("retains history and retries the same incremental cursor after a failed poll", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    const postJson = vi.fn().mockResolvedValueOnce({ data: { tradeEvents: [event()] } });
    const fetcher = createGmsolChartTradesFetcher({ postJson });
    await fetcher(params());

    now.mockReturnValue(115_000);
    const page = Array.from({ length: 100 }, (_, i) => event(String(200 - i).padStart(3, "0")));
    postJson
      .mockResolvedValueOnce({ data: { tradeEvents: page } })
      .mockRejectedValueOnce(new Error("Indexer unavailable"));
    await expect(fetcher(params())).rejects.toThrow("Indexer unavailable");
    postJson.mockResolvedValueOnce({ data: { tradeEvents: [event("003")] } });
    expect((await fetcher(params())).map((trade) => trade.id)).toEqual(["002", "003"]);
    expect(postJson.mock.calls[3][1].variables.after).toBe("002");
  });

  it("paginates a burst of new fills without fetching the historical pages again", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100_000);
    const postJson = vi.fn().mockResolvedValueOnce({ data: { tradeEvents: [event()] } });
    const fetcher = createGmsolChartTradesFetcher({ postJson });
    const initial = await fetcher(params());
    const page = Array.from({ length: 100 }, (_, i) => event(String(103 - i).padStart(3, "0")));
    postJson
      .mockResolvedValueOnce({ data: { tradeEvents: page } })
      .mockResolvedValueOnce({ data: { tradeEvents: [event("003")] } });

    now.mockReturnValue(115_000);
    const pending = fetcher(params());
    now.mockReturnValue(130_000);
    expect(fetcher(params())).toBe(pending);
    const trades = await pending;
    expect(trades).toHaveLength(102);
    expect(trades[0]).toEqual(initial[0]);
    expect(trades[1].id).toBe("003");
    expect(trades[101].id).toBe("103");
    expect(postJson).toHaveBeenCalledTimes(3);
    expect(postJson.mock.calls[1][1].variables).toMatchObject({ after: "002", cursor: undefined });
    expect(postJson.mock.calls[2][1].variables).toMatchObject({ after: "002", cursor: "004" });
  });
});
