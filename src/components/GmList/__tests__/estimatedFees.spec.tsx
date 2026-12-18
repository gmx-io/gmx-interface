import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { GmTokensBalanceInfo, GmTokensTotalBalanceInfo } from "../GmTokensTotalBalanceInfo";

// Open the tooltip without depending on pointer timing; retain the real values and availability UI.
vi.mock("components/Tooltip/StandardTooltip", () => ({
  default: ({ content, renderContent }: { content?: ReactNode; renderContent?: () => ReactNode }) => (
    <div>{content ?? renderContent?.()}</div>
  ),
}));
vi.mock("domain/synthetics/common/useIncentiveStats", () => ({ default: () => undefined }));
vi.mock("components/MultichainBalanceTooltip/MultichainBalanceTooltip", () => ({
  useHasMultichainBreakdown: () => false,
  MultichainBalanceTooltip: () => null,
}));

afterEach(cleanup);
const usd = 10n ** 30n;
const balances = { totalBalance: 5n, totalBalanceUsd: 10n * usd, balances: {} };
function wrap(child: ReactNode) {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  return <I18nProvider i18n={i18n}>{child}</I18nProvider>;
}

it("keeps a healthy pool projection visible when historical earnings and another pool's estimate are unavailable", () => {
  const view = render(
    wrap(
      <GmTokensBalanceInfo
        token={undefined}
        daysConsidered={7}
        multichainBalances={balances}
        earnedExpected365d={usd}
        isUserEarningsUnavailable
        isEstimated365dFeesUnavailable
      />
    )
  );
  expect(view.container.textContent).toContain("365d estimated fees+$\u200a1.00");
  expect(view.container.textContent).toContain("Total earned feesN/A");
  expect(view.container.textContent).toContain("7d earned feesN/A");
  view.rerender(
    wrap(
      <GmTokensBalanceInfo
        token={undefined}
        daysConsidered={7}
        multichainBalances={balances}
        isUserEarningsUnavailable
        isEstimated365dFeesUnavailable
      />
    )
  );
  expect(view.container.textContent).toContain("365d estimated feesN/A");
  expect(view.container.textContent).not.toContain("+$\u200a1.00");
});

it("shows the independent aggregate estimate while leaving historical earnings unavailable", () => {
  const view = render(
    wrap(
      <GmTokensTotalBalanceInfo
        balance={5n}
        balanceUsd={10n * usd}
        label="Balance"
        userEarnings={null}
        estimated365dFees={usd}
        isUserEarningsUnavailable
      />
    )
  );
  expect(view.container.textContent).toContain("365d estimated fees+$\u200a1.00");
  expect(view.container.textContent).toContain("Total earned feesN/A");
  expect(view.container.textContent).toContain("Projected from last 7 days' APY");
});
