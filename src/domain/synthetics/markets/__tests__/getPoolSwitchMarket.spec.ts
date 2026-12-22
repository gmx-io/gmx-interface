import { expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import { getMarketByLabel } from "sdk/configs/markets";

import { getPoolSwitchMarketAddress } from "../getPoolSwitchMarket";

const selectedMarketAddress = getMarketByLabel(ARBITRUM, "BTC/USD [BTC-USDC]").marketTokenAddress;
const other = getMarketByLabel(ARBITRUM, "BTC/USD [BTC-BTC]").marketTokenAddress;
const tbtc = getMarketByLabel(ARBITRUM, "BTC/USD [TBTC-TBTC]").marketTokenAddress;

it.each([
  { saving: 40n, isOutOfLiquidity: false, expected: undefined },
  { saving: 49n, isOutOfLiquidity: false, expected: undefined },
  { saving: 50n, isOutOfLiquidity: false, expected: other },
  { saving: 0n, isOutOfLiquidity: true, expected: other },
  { saving: undefined, isOutOfLiquidity: true, expected: undefined },
])(
  "skips TBTC-TBTC and applies the 0.05% threshold only to price hints TRD-404 %#",
  ({ saving, isOutOfLiquidity, expected }) => {
    const unit = 10n ** 25n;
    const openFeeFactors = { [tbtc]: -unit };
    if (!isOutOfLiquidity) openFeeFactors[selectedMarketAddress] = 70n * unit;
    if (saving !== undefined) openFeeFactors[other] = (70n - saving) * unit;

    expect(
      getPoolSwitchMarketAddress({ chainId: ARBITRUM, selectedMarketAddress, openFeeFactors, isOutOfLiquidity })
    ).toBe(expected);
  }
);
