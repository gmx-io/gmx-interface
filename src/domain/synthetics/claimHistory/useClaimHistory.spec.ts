import { describe, expect, it } from "vitest";

import { ClaimType } from "./types";
import { buildClaimActionsWhere, parseIsLongOrders } from "./useClaimHistory";

describe("parseIsLongOrders", () => {
  it("reads Envio's string flags as booleans", () => {
    expect(parseIsLongOrders(["true", "false"])).toEqual([true, false]);
  });

  it("keeps the squid's booleans", () => {
    expect(parseIsLongOrders([true, false])).toEqual([true, false]);
  });

  it("leaves an unselected field undefined", () => {
    expect(parseIsLongOrders(undefined)).toBeUndefined();
  });
});

describe("buildClaimActionsWhere", () => {
  const base = { chainId: 42161, account: "0x196A0D1A9A2F3B6B5F3E3A1d2b3c4D5e6F70Aa00" };

  it("filters by chain and account and hides SettleFundingFeeCreated by default", () => {
    expect(buildClaimActionsWhere(base)).toEqual({
      _and: [
        { chainId: { _eq: 42161 } },
        { account: { _eq: base.account } },
        { eventName: { _neq: ClaimType.SettleFundingFeeCreated } },
      ],
    });
  });

  it("drops undefined bounds and empty lists, as the squid filter builder does", () => {
    expect(buildClaimActionsWhere({ ...base, eventName: [], marketAddresses: [], showDebugValues: true })).toEqual({
      _and: [{ chainId: { _eq: 42161 } }, { account: { _eq: base.account } }],
    });
  });

  it("keeps a zero timestamp and ORs the markets", () => {
    expect(
      buildClaimActionsWhere({
        ...base,
        fromTxTimestamp: 0,
        toTxTimestamp: 1_700_000_000,
        eventName: [ClaimType.ClaimFunding],
        marketAddresses: ["0xA", "0xB"],
        showDebugValues: true,
      })
    ).toEqual({
      _and: [
        { chainId: { _eq: 42161 } },
        { account: { _eq: base.account } },
        { timestamp: { _gte: 0 } },
        { timestamp: { _lte: 1_700_000_000 } },
        { eventName: { _in: [ClaimType.ClaimFunding] } },
        { _or: [{ marketAddresses: { _contains: ["0xA"] } }, { marketAddresses: { _contains: ["0xB"] } }] },
      ],
    });
  });
});
