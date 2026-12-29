import { Amount } from "components/Amount/Amount";
import { UsdValue } from "components/NumericValue/UsdValue";
import TokenIcon from "components/TokenIcon/TokenIcon";

type Props = {
  symbol: string;
  /** Line under the symbol: the token name, or where the balance sits when the list mixes networks */
  subtitle: string;
  chainIdBadge?: number;
  balance: bigint | undefined;
  balanceUsd: bigint | undefined;
  decimals: number;
  isStable: boolean | undefined;
};

/**
 * Content of a row in a token list: the balance has its USD value under it, an empty balance is a single dash.
 * The list owns the padding, hover and click.
 */
export function TokenBalanceRow({ symbol, subtitle, chainIdBadge, balance, balanceUsd, decimals, isStable }: Props) {
  const hasBalance = balance !== undefined && balance > 0n;

  return (
    // wraps only when the longest word of the name and the balance don't fit on one line (tiny phones, huge balances)
    <div className="text-body-large flex flex-wrap items-center justify-between gap-x-8 font-normal">
      <div className="flex w-min grow items-center gap-16">
        <div className="flex size-40 shrink-0">
          <TokenIcon symbol={symbol} displaySize={40} chainIdBadge={chainIdBadge} />
        </div>
        <div>
          <div>{symbol}</div>
          <div className="text-body-small text-typography-secondary">{subtitle}</div>
        </div>
      </div>
      <div className="ml-auto shrink-0 text-right">
        <div>{hasBalance ? <Amount amount={balance} decimals={decimals} isStable={isStable} /> : "-"}</div>
        {hasBalance && (
          <div className="text-body-small text-typography-secondary">
            {balanceUsd !== undefined && balanceUsd > 0n ? <UsdValue usd={balanceUsd} /> : "-"}
          </div>
        )}
      </div>
    </div>
  );
}
