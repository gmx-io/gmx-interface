import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, AVALANCHE, type NetworkId } from "config/chains";

import { SwapSlippageField } from "../SwapSlippageField";

const { chainState, tradeboxState } = vi.hoisted(() => ({
  chainState: { networkId: 42161 as number },
  tradeboxState: {
    allowedSlippage: 0,
    setAllowedSlippage: vi.fn() as (value: number) => void,
  },
}));

vi.mock("lib/chains", () => ({
  useChainId: () => chainState,
}));

vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => ({ savedAllowedSlippage: 100 }),
}));

vi.mock("context/SyntheticsStateContext/selectors/tradeboxSelectors", () => ({
  selectTradeboxAllowedSlippage: "allowedSlippage",
  selectSetTradeboxAllowedSlippage: "setAllowedSlippage",
}));

vi.mock("context/SyntheticsStateContext/utils", () => ({
  useSelector: (selector: keyof typeof tradeboxState) => tradeboxState[selector],
}));

vi.mock("../hooks/useTradeboxChanges", () => ({
  useTradeboxChanges: () => ({ direction: false, toTokenAddress: false }),
}));

function Harness({ networkId, initialSlippage }: { networkId: NetworkId; initialSlippage: number }) {
  const [allowedSlippage, setAllowedSlippage] = useState(initialSlippage);
  chainState.networkId = networkId;
  tradeboxState.allowedSlippage = allowedSlippage;
  tradeboxState.setAllowedSlippage = setAllowedSlippage;

  return (
    <I18nProvider i18n={i18n}>
      <SwapSlippageField />
    </I18nProvider>
  );
}

describe("SwapSlippageField TRD-399", () => {
  beforeEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });

  afterEach(() => {
    cleanup();
  });

  it("drops a custom override when the network changes and the saved default stays the same TRD-399", () => {
    const view = render(<Harness networkId={ARBITRUM} initialSlippage={20} />);
    expect(view.container.querySelector("input")?.value).toBe("0.2");

    view.rerender(<Harness networkId={AVALANCHE} initialSlippage={20} />);

    expect(view.container.querySelector("input")).toBeNull();
    expect(tradeboxState.allowedSlippage).toBe(100);
  });
});
