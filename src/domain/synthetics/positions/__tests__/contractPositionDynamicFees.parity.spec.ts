import { loadParityContext, Scenario } from "domain/testUtils/parity/context";
import { parity, ParityInput } from "domain/testUtils/parity/parity";
import {
  bpsOfSize,
  getCollateralToken,
  loadPositions,
  loadStoredStateFees,
  ParityPosition,
} from "domain/testUtils/parity/positions";
import { marketConfigs } from "domain/testUtils/parity/scenarios";
import { hashData, hashString } from "sdk/utils/hash";
import { convertToTokenAmount } from "sdk/utils/tokens/utils";

const FUNDING_UPDATED_AT_KEY = hashString("FUNDING_UPDATED_AT");
const CUMULATIVE_BORROWING_FACTOR_UPDATED_AT_KEY = hashString("CUMULATIVE_BORROWING_FACTOR_UPDATED_AT");

const fundingUpdatedAtKey = (market: string) => hashData(["bytes32", "address"], [FUNDING_UPDATED_AT_KEY, market]);

const cumulativeBorrowingFactorUpdatedAtKey = (market: string, isLong: boolean) =>
  hashData(["bytes32", "address", "bool"], [CUMULATIVE_BORROWING_FACTOR_UPDATED_AT_KEY, market, isLong]);

// The Reader adds the fees accrued since the market's last update, getContractPositionDynamicFees takes the stored
// state. With every update at the block time the Reader accrues nothing
const FEES_UPDATED_AT_BLOCK_TIME_SCENARIO: Scenario = {
  name: "fees updated at the block time",
  overrides: async () => {
    const { blockTimestamp } = await loadParityContext();

    return {
      uint: marketConfigs.flatMap(({ marketTokenAddress }): [string, bigint][] => [
        [fundingUpdatedAtKey(marketTokenAddress), blockTimestamp],
        [cumulativeBorrowingFactorUpdatedAtKey(marketTokenAddress, true), blockTimestamp],
        [cumulativeBorrowingFactorUpdatedAtKey(marketTokenAddress, false), blockTimestamp],
      ]),
    };
  },
};

// Funding is in collateral token units, so it is measured against the position size in them
const getSizeInCollateralTokens = ({ market, testCase: { position } }: ParityInput<ParityPosition>) => {
  const collateral = getCollateralToken(market, position);

  return convertToTokenAmount(position.sizeInUsd, collateral.decimals, collateral.prices.minPrice)!;
};

async function readPositionInfoWithoutAccrual({ market, testCase }: ParityInput<ParityPosition>) {
  const ctx = await loadParityContext(FEES_UPDATED_AT_BLOCK_TIME_SCENARIO);
  const positions = await loadPositions(market, ctx);
  const position = positions.find((p) => p.key === testCase.key);

  if (!position) {
    throw new Error(`No position ${testCase.key} with the fees updated at the block time`);
  }

  return position.info;
}

parity("getContractPositionDynamicFees <-> Reader.getPositionInfo, pending fees from stored market state", {
  markets: (market) => !market.isSpotOnly,
  cases: loadPositions,
  app: async ({ ctx, market, testCase }) => {
    const { pendingBorrowingFeesUsd, fundingFeeAmount } = await loadStoredStateFees(ctx, market, testCase);

    return { pendingBorrowingFeesUsd, fundingFeeAmount };
  },
  contract: async (input) => {
    const { fees } = await readPositionInfoWithoutAccrual(input);

    return {
      pendingBorrowingFeesUsd: fees.borrowing.borrowingFeeUsd,
      fundingFeeAmount: fees.funding.fundingFeeAmount,
    };
  },
  fields: {
    pendingBorrowingFeesUsd: bpsOfSize,
    // getFundingAmount floors the funding fee amount, the contract rounds it up
    fundingFeeAmount: { bpsOf: getSizeInCollateralTokens, toleranceUnits: 1n },
  },
});
