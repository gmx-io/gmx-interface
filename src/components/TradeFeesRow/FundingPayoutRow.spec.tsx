import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { ETH_TOKEN } from "domain/testUtils/mockTokens";

import { FundingPayoutRow } from "./FundingPayoutRow";

afterEach(cleanup);

it("shows the tiny-payout threshold and preserves the exact boundary", () => {
  i18n.load("en", {});
  i18n.activate("en");
  const marketInfo = createMockMarketInfo({ ...ETH_TOKEN, symbol: "WSOL", decimals: 9 });
  const payout = (fundingPayout: { longTokenAmount: bigint; shortTokenAmount: bigint }) => (
    <I18nProvider i18n={i18n}>
      <FundingPayoutRow fundingPayout={fundingPayout} marketInfo={marketInfo} />
    </I18nProvider>
  );

  const view = render(payout({ longTokenAmount: 2n, shortTokenAmount: 0n }));
  expect(view.container.textContent).toMatch(/< 0\.000001\s+WSOL/);
  view.rerender(payout({ longTokenAmount: 1_000n, shortTokenAmount: 0n }));
  expect(view.container.textContent).toMatch(/0\.0000010*\s+WSOL/);
  expect(view.container.textContent).not.toContain("< 0.000001");
});
