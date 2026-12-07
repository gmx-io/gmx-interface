import { t } from "@lingui/macro";
import values from "lodash/values";
import { ReactNode, useCallback } from "react";

import { selectChainId, selectGlvAndMarketsInfoData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { GlvInfo, GlvOrMarketInfo, MarketInfo, getGlvOrMarketAddress } from "domain/synthetics/markets";
import { TokensData } from "domain/synthetics/tokens";

import ExchangeInfoRow from "components/ExchangeInfoRow/ExchangeInfoRow";
import { ExchangeInfo } from "components/GmSwap/GmSwapBox/ExchangeInfo";
import { MarketClosedBadge } from "components/MarketClosedBadge/MarketClosedBadge";
import { GmPoolsSelectorForGlvMarket } from "components/MarketSelector/GmPoolsSelectorForGlvMarket";
import { PoolSelector } from "components/MarketSelector/PoolSelector";
import { useDepositableGlvGmMarketAddresses } from "components/MarketStats/hooks/useMarketGlvGmMarketsCompositions";

export function GmSwapBoxPoolRow({
  indexName,
  marketAddress,
  marketTokensData,
  isDeposit,
  isMarketClosed,
  glvInfo,
  selectedMarketForGlv,
  disablePoolSelector,
  onMarketChange,
}: {
  indexName: string | undefined;
  marketAddress: string | undefined;
  marketTokensData: TokensData | undefined;
  isDeposit: boolean;
  isMarketClosed: boolean;
  glvInfo: GlvInfo | undefined;
  selectedMarketForGlv?: string;
  disablePoolSelector?: boolean;
  onMarketChange: (marketAddress: string) => void;
}) {
  const chainId = useSelector(selectChainId);
  const markets = values(useSelector(selectGlvAndMarketsInfoData));
  const depositableMarketAddresses = useDepositableGlvGmMarketAddresses();

  const onSelectMarket = useCallback(
    (marketInfo: MarketInfo) => {
      onMarketChange(marketInfo.marketTokenAddress);
    },
    [onMarketChange]
  );

  const onSelectMarketOrGlv = useCallback(
    (glvOrMarketInfo: GlvOrMarketInfo) => {
      onMarketChange(getGlvOrMarketAddress(glvOrMarketInfo));
    },
    [onMarketChange]
  );

  return (
    <GmSwapBoxPoolRowContent
      label={
        <span className="inline-flex items-center gap-6">
          {t`Pool`}
          {!glvInfo && isMarketClosed && <MarketClosedBadge poolType="GM" />}
        </span>
      }
    >
      {glvInfo ? (
        <GmPoolsSelectorForGlvMarket
          chainId={chainId}
          label={t`Pool`}
          isDeposit={isDeposit}
          selectedIndexName={indexName}
          selectedMarketAddress={selectedMarketForGlv}
          markets={markets}
          glvInfo={glvInfo}
          marketTokensData={marketTokensData}
          depositableMarketAddresses={depositableMarketAddresses}
          isSideMenu
          showAllPools
          showBalances
          disablePoolSelector={disablePoolSelector}
          onSelectMarket={onSelectMarket}
          favoriteKey="gm-pool-selector"
        />
      ) : (
        <PoolSelector
          chainId={chainId}
          label={t`Pool`}
          selectedIndexName={indexName}
          selectedMarketAddress={marketAddress}
          markets={markets}
          marketTokensData={marketTokensData}
          isSideMenu
          showBalances
          withFilters={false}
          onSelectMarket={onSelectMarketOrGlv}
          favoriteKey="gm-pool-selector"
        />
      )}
    </GmSwapBoxPoolRowContent>
  );
}

export function GmSwapBoxPoolRowContent({ children, label = t`Pool` }: { children: ReactNode; label?: ReactNode }) {
  return (
    <ExchangeInfo.Group>
      <ExchangeInfoRow className="SwapBox-info-row" label={label} value={children} />
    </ExchangeInfo.Group>
  );
}
