import { Trans } from "@lingui/macro";

import { usePoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import { formatBalanceAmount } from "lib/numbers";

// These holdings cannot use the regular rows, which require a valued market.
// Keep quantities visible without making an incomplete pool available for trading.
export function UnavailablePoolHoldings({ symbol }: { symbol: "GM" | "GLV" }) {
  const { unavailableHoldings } = usePoolsData();
  const holdings = unavailableHoldings?.filter((token) => token.symbol === symbol);
  if (!holdings?.length) return null;

  return (
    <div className="flex flex-col gap-12 border-t border-slate-600 p-16">
      <div className="text-body-medium text-typography-secondary">
        <Trans>Some holdings are unavailable for trading. Your wallet and staked balances are shown below.</Trans>
      </div>
      {holdings.map((token) => (
        <div key={token.address} className="flex flex-wrap justify-between gap-16">
          <div className="min-w-0">
            <div>{token.name}</div>
            <div className="text-body-small break-all text-typography-secondary">{token.address}</div>
          </div>
          <div className="text-body-small">
            <div>
              <Trans>Wallet</Trans>:{" "}
              {token.walletBalance === undefined ? (
                <Trans>Unavailable</Trans>
              ) : (
                formatBalanceAmount(token.walletBalance, token.decimals)
              )}{" "}
              {symbol}
            </div>
            <div>
              <Trans>Staked</Trans>:{" "}
              {token.stakedBalance === undefined ? (
                <Trans>Unavailable</Trans>
              ) : (
                formatBalanceAmount(token.stakedBalance, token.decimals)
              )}{" "}
              {symbol}
            </div>
            <div className="text-typography-secondary">
              {token.prices ? <Trans>Market unavailable for trading</Trans> : <Trans>Value unavailable</Trans>}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
