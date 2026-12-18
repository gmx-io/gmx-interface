import { Trans } from "@lingui/macro";
import { lazy, Suspense } from "react";
import { Route, Switch } from "react-router-dom";

import PageNotFound from "pages/PageNotFound/PageNotFound";
import { PoolsDetailsContent } from "pages/PoolsDetails/PoolsDetails";

import { SolanaLiquidityBox } from "components/GmSwap/GmSwapBox/SolanaLiquidityBox";
import { SolanaPoolGraphs } from "components/MarketStats/SolanaPoolGraphs";

import { PoolsContent } from "./Pools";

const Providers = lazy(() => import("domain/gmsol/pools/GmsolPoolsProviders"));

export default function SolanaPools() {
  return (
    <Suspense fallback={<Trans>Loading...</Trans>}>
      <Providers>
        {(isPoolAddress) => (
          <Switch>
            <Route exact path="/pools">
              <PoolsContent />
            </Route>
            <Route exact path="/pools/details">
              <PoolsDetailsContent
                isPoolAddress={isPoolAddress}
                swapBox={<SolanaLiquidityBox />}
                graphs={<SolanaPoolGraphs />}
              />
            </Route>
            <Route>
              <PageNotFound />
            </Route>
          </Switch>
        )}
      </Providers>
    </Suspense>
  );
}
