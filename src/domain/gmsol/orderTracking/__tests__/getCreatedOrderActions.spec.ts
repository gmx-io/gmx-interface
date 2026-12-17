import { describe, expect, it } from "vitest";

import { getCreatedOrderActions } from "domain/gmsol/orderTracking/getCreatedOrderActions";

import { readFixtureOrderCreation } from "./orderEventFixtures";

describe("getCreatedOrderActions", () => {
  const rejections: [string, { owner?: string; orderAddresses?: string[] }][] = [
    ["Order creation evidence does not match the transaction", { owner: "other-owner" }],
    ["Order creation events are incomplete", { orderAddresses: ["other-order"] }],
    ["Invalid expected order addresses", { orderAddresses: [] }],
  ];

  it.each(rejections)("rejects invalid creation evidence: %s", (message, patch) => {
    expect(() => getCreatedOrderActions({ ...readFixtureOrderCreation(0), ...patch })).toThrow(message);
  });
});
