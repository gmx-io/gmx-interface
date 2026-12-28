import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { StateCtx } from "context/SyntheticsStateContext/utils";
import { createMockSyntheticsState } from "domain/testUtils/mockSyntheticsState";
import { ETH_TOKEN, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { ARBITRUM } from "sdk/configs/chainIds";
import type { GasPaymentParams } from "sdk/utils/express";

import { NetworkFeeRow } from "../NetworkFeeRow";

vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: ARBITRUM }) }));

it("shows the same estimated network fee when the Express maximum increases TRD-319", () => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  const state = createMockSyntheticsState();
  state.settings.executionFeeBufferBps = 3000;
  const plain = { gasPaymentTokenAmount: 1_300_000n, totalRelayerFeeTokenAmount: 400_000_000_000_000n };
  const params = {
    gasPaymentToken: USDC_TOKEN,
    gasPaymentTokenAddress: USDC_TOKEN.address,
    relayFeeToken: ETH_TOKEN,
    relayerFeeTokenAddress: ETH_TOKEN.address,
    relayerFeeAmount: 100_000_000_000_000n,
    gasPaymentTokenAsCollateralAmount: 0n,
    ...plain,
  };
  const row = (gasPaymentParams: GasPaymentParams) => (
    <I18nProvider i18n={i18n}>
      <StateCtx.Provider value={state}>
        <NetworkFeeRow feeSource={undefined} gasPaymentParams={gasPaymentParams} />
      </StateCtx.Provider>
    </I18nProvider>
  );
  const { container, rerender } = render(row(params));
  const shown = container.textContent;
  expect(shown).toContain("0.90");
  rerender(
    row({
      ...params,
      gasPaymentTokenAmount: 2_600_000n,
      totalRelayerFeeTokenAmount: 800_000_000_000_000n,
      feesWithoutSpikeBuffer: plain,
    })
  );
  expect(container.textContent).toBe(shown);
});
