import { ClaimAction } from "domain/synthetics/claimHistory";

import { ClaimCollateralHistoryRow } from "./ClaimCollateralHistoryRow";
import { ClaimFundingFeesHistoryRow } from "./ClaimFundingFeesHistoryRow";

import "./ClaimHistoryRow.scss";

type ClaimHistoryRowProps = {
  claimAction: ClaimAction;
  isSolana?: boolean;
};

export function ClaimHistoryRow({ claimAction, isSolana }: ClaimHistoryRowProps) {
  return claimAction.type === "collateral" ? (
    <ClaimCollateralHistoryRow claimAction={claimAction} isSolana={isSolana} />
  ) : (
    <ClaimFundingFeesHistoryRow claimAction={claimAction} />
  );
}
