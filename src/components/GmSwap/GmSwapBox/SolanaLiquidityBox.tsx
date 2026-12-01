import { Trans } from "@lingui/macro";
import { lazy, Suspense } from "react";

import { useBreakpoints } from "lib/useBreakpoints";

import { Curtain } from "components/TradeBox/Curtain";

import { GmSwapBoxHeader } from "./GmSwapBoxHeader";
import { PoolLiquidityForm } from "./PoolLiquidityForm";

const Controller = lazy(() => import("domain/gmsol/pools/GmsolLiquidityController"));

export function SolanaLiquidityBox() {
  const { isDesktop: isInCurtain } = useBreakpoints();
  const header = <GmSwapBoxHeader isInCurtain={isInCurtain} />;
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
