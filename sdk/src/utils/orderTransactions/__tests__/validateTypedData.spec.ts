import { describe, expect, it } from "vitest";

import { ARBITRUM_SEPOLIA } from "configs/chainIds";
import { getContract } from "configs/contracts";

import { validateOrderTypedData } from "../validateTypedData";

const SIGNER = "0x0000000000000000000000000000000000000001";

function validate(verifyingContract: string) {
  validateOrderTypedData(
    { name: "GmxBaseGelatoRelayRouter", version: "1", chainId: ARBITRUM_SEPOLIA, verifyingContract },
    { Batch: [] },
    {},
    ARBITRUM_SEPOLIA,
    SIGNER
  );
}

describe("validateOrderTypedData", () => {
  it.each([
    "GelatoRelayOrderChangeRouter",
    "SubaccountGelatoRelayOrderChangeRouter",
    "MultichainOrderChangeRouter",
    "MultichainSubaccountOrderChangeRouter",
  ] as const)("accepts a delayed order change signed for %s", (name) => {
    expect(() => validate(getContract(ARBITRUM_SEPOLIA, name))).not.toThrow();
  });

  it("rejects a contract that isn't a relay router", () => {
    expect(() => validate(getContract(ARBITRUM_SEPOLIA, "OrderChangeHandler"))).toThrow(/not a known relay router/);
  });
});
