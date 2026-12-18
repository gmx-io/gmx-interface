import { Trans } from "@lingui/macro";
import { lazy, Suspense, useMemo } from "react";

import { usePoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import {
  selectPoolsDetailsGlvOrMarketAddress,
  selectPoolsDetailsHasPendingInput,
} from "context/PoolsDetailsContext/selectors";
import { selectMarketsInfoData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useBlockAutoReload } from "lib/pwa/blockAutoReload";
import { useBreakpoints } from "lib/useBreakpoints";

import { Curtain } from "components/TradeBox/Curtain";

import { getGmSwapBoxAvailableOperations } from "./getGmSwapBoxAvailableOperations";
import { getShiftAvailableMarkets } from "./GmShiftBox/getShiftAvailableMarkets";
import { GmSwapBoxHeader } from "./GmSwapBoxHeader";
import { PoolLiquidityForm } from "./PoolLiquidityForm";
import { useGmSwapBoxOperation } from "./useGmSwapBoxOperation";

const Controller = lazy(() => import("domain/gmsol/pools/GmsolLiquidityController"));

export function SolanaLiquidityBox() {
  useGmSwapBoxOperation();
  useBlockAutoReload(useSelector(selectPoolsDetailsHasPendingInput));
  const { isDesktop: isInCurtain } = useBreakpoints();
  const { syncingPoolAddresses } = usePoolsData();
  const markets = useSelector(selectMarketsInfoData);
  const selectedGlvOrMarketAddress = useSelector(selectPoolsDetailsGlvOrMarketAddress);
  const visibleOperations = useMemo(() => {
    if (!syncingPoolAddresses) return undefined;
    const shiftAvailableMarkets = getShiftAvailableMarkets({
      markets: Object.values(markets ?? {}).filter(
        (market) => !market.isDisabled && syncingPoolAddresses.has(market.marketTokenAddress)
      ),
    });
    return getGmSwapBoxAvailableOperations({ shiftAvailableMarkets, selectedGlvOrMarketAddress });
  }, [syncingPoolAddresses, markets, selectedGlvOrMarketAddress]);
  const header = <GmSwapBoxHeader isInCurtain={isInCurtain} visibleOperations={visibleOperations} />;
  const form = (
    <Suspense fallback={<Trans>Loading...</Trans>}>
      <Controller>{(state) => <PoolLiquidityForm state={state} />}</Controller>
    </Suspense>
  );
  return isInCurtain ? (
    <Curtain header={header}>{form}</Curtain>
  ) : (
    <div className="w-full max-w-[44rem]">
      {header}
      {form}
    </div>
  );
}
