import { GMSOL_MARKETS } from "config/gmsol/markets";
import { bigMath } from "sdk/utils/bigmath";
import { gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";

import { createGmsolPoolSimulator, type GmsolPoolSimulatorInput } from "./createPoolSimulator";
import { getGmsolPoolPrices, GMSOL_POOL_TOKEN_UNIT } from "./marketTokenPricing";

/** Use the pinned protocol's reserve AND max-after-withdrawal PnL constraints. */
export function getGmsolPoolSellable(sources: GmsolPoolSimulatorInput, poolAddress: string) {
  const glv = sources.glvs?.find((entry) => entry.address === poolAddress);
  let maxValue: bigint;
  let tokenPrice: bigint;
  let supply: bigint;
  if (glv) {
    const simulator = createGmsolPoolSimulator({ ...sources, glvs: [glv] });
    try {
      const status = simulator.get_glv_status({ glv_token: glv.address });
      maxValue = status.max_sellable_value;
      supply = glv.supply;
      tokenPrice = simulator.get_glv_token_value({
        glv_token: glv.address,
        amount: GMSOL_POOL_TOKEN_UNIT,
        maximize: false,
      });
    } finally {
      simulator.free();
    }
  } else {
    const market = GMSOL_MARKETS.find((entry) => entry.marketTokenAddress === poolAddress);
    const mint = sources.pools.mints[poolAddress];
    const data = sources.pools.marketAccounts[poolAddress];
    if (!market || !mint || !data) throw new Error("Solana pool capacity data is unavailable");
    const decoded = sources.sdk.Market.decode_from_base64(data);
    let model: ReturnType<typeof decoded.to_model> | undefined;
    try {
      model = decoded.to_model(mint.supply);
      const prices = getGmsolPoolPrices(market, sources.tokensData);
      maxValue = model.max_sellable_value({ prices });
      tokenPrice = model.market_token_price({ prices, pnl_factor: "max_after_withdrawal", maximize: false });
      supply = mint.supply;
    } finally {
      model?.free();
      decoded.free();
    }
  }
  if (tokenPrice <= 0n || maxValue < 0n) throw new Error("Invalid Solana pool sellable capacity");
  const amount = bigMath.mulDiv(maxValue, GMSOL_POOL_TOKEN_UNIT, tokenPrice);
  const totalAmount = amount < supply ? amount : supply;
  return {
    totalAmount,
    totalUsd: gmsolUsdToAppUsd(bigMath.mulDiv(totalAmount, tokenPrice, GMSOL_POOL_TOKEN_UNIT)),
  };
}
