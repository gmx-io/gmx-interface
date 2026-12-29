// @vitest-shared-worker
import { describe, expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import { IS_EXPRESS_AVAILABLE_UI_FLAG } from "domain/synthetics/uiFlags/useUiFlagsRequest";

import { SyntheticsState } from "../../SyntheticsStateContextProvider";
import { selectIsExpressTransactionAvailable, selectIsOrdersActionExpressEnabled } from "../expressSelectors";

function makeState({
  isExpressAvailable,
  expressOrdersEnabled = true,
}: {
  isExpressAvailable: boolean;
  expressOrdersEnabled?: boolean;
}): SyntheticsState {
  return {
    globals: { chainId: ARBITRUM },
    settings: { expressOrdersEnabled },
    features: { relayRouterEnabled: true },
    uiFlags: {
      [IS_EXPRESS_AVAILABLE_UI_FLAG]: { enabled: isExpressAvailable, createdAt: "", updatedAt: "" },
    },
  } as unknown as SyntheticsState;
}

describe("selectIsExpressTransactionAvailable", () => {
  it("is available while the keeper flag stands", () => {
    expect(selectIsExpressTransactionAvailable(makeState({ isExpressAvailable: true }))).toBe(true);
  });

  it("is taken away by the kill switch", () => {
    expect(selectIsExpressTransactionAvailable(makeState({ isExpressAvailable: false }))).toBe(false);
  });
});

describe("selectIsOrdersActionExpressEnabled", () => {
  it("sends edits and cancels from the wallet while GMX Account trading is paused TRD-256", () => {
    expect(selectIsOrdersActionExpressEnabled(makeState({ isExpressAvailable: true }))).toBe(true);
    expect(selectIsOrdersActionExpressEnabled(makeState({ isExpressAvailable: false }))).toBe(false);
    expect(
      selectIsOrdersActionExpressEnabled(makeState({ isExpressAvailable: true, expressOrdersEnabled: false }))
    ).toBe(false);
  });
});
