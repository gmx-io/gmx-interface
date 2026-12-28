import { Trans } from "@lingui/macro";
import { useCallback, useMemo, useState } from "react";

import {
  selectTradeboxMarketInfo,
  selectTradeboxSelectedPositionKey,
  selectTradeboxToTokenAddress,
  selectTradeboxTradeFlags,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { selectTradeboxMockPosition } from "context/SyntheticsStateContext/selectors/tradeboxSelectors/selectTradeboxSidecarOrders";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { getOrderPositionKey } from "domain/synthetics/orders";
import { SidecarSlTpOrderEntry, SidecarOrderEntryGroupBase } from "domain/synthetics/sidecarOrders/types";
import { buildTpSlInputPositionData } from "domain/tpsl/sidecar";
import { expandDecimals } from "lib/numbers";
import { bigMath } from "sdk/utils/bigmath";

import { TPSLInputRow } from "components/OrdersModal/TPSLInputRow";

export type TPSLDisplayMode = "percentage" | "usd";

type Props = {
  type: "takeProfit" | "stopLoss";
  entry: SidecarSlTpOrderEntry;
  entriesInfo: SidecarOrderEntryGroupBase<SidecarSlTpOrderEntry>;
};

export function SideOrderEntry({ type, entry, entriesInfo }: Props) {
  const mockPosition = useSelector(selectTradeboxMockPosition);
  const marketInfo = useSelector(selectTradeboxMarketInfo);
  const toTokenAddress = useSelector(selectTradeboxToTokenAddress);
  const { isLong } = useSelector(selectTradeboxTradeFlags);
  const positionKey = useSelector(selectTradeboxSelectedPositionKey);
  // gmsol can only create TP/SL here, so an existing order the row seeds is edited from the positions list.
  const isReadOnly = marketInfo?.tradeMath === "gmsol" && entry.order !== null;

  // The position's full close became partial, so the entry was cleared: a Gain/Loss typed over it must not refill the
  // price. Moving to another position clears the entry too, but there the typed Gain/Loss stays.
  const order = entry.order ?? entry.leftOrder?.order;
  const [prevOrder, setPrevOrder] = useState(order);
  const [clearedEntryId, setClearedEntryId] = useState<string>();
  if (order !== prevOrder) {
    setPrevOrder(order);
    if (prevOrder && !order && entry.txnType === null && getOrderPositionKey(prevOrder) === positionKey) {
      setClearedEntryId(entry.id);
    }
  }

  const priceError = entry.price?.error ?? undefined;
  const priceWarning = entry.price?.warning ?? undefined;

  const collateralUsd = useMemo(() => {
    const collateralAmount = mockPosition?.collateralAmount;
    const collateralToken = mockPosition?.collateralToken;
    if (collateralAmount === undefined) return 0n;
    if (collateralToken?.decimals === undefined || collateralToken?.prices?.minPrice === undefined) return 0n;

    return bigMath.mulDiv(
      collateralAmount,
      collateralToken.prices.minPrice,
      expandDecimals(1, collateralToken.decimals)
    );
  }, [mockPosition?.collateralAmount, mockPosition?.collateralToken]);

  const positionData = useMemo(
    () =>
      buildTpSlInputPositionData({
        position: mockPosition ?? {
          sizeInUsd: 0n,
          sizeInTokens: 0n,
          collateralUsd: 0n,
          collateralAmount: 0n,
          entryPrice: 0n,
          liquidationPrice: undefined,
          isLong,
        },
        collateralUsd,
        collateralToken: mockPosition?.collateralToken,
        indexToken: marketInfo?.indexToken,
        indexTokenDecimals: marketInfo?.indexToken?.decimals ?? 18,
        visualMultiplier: marketInfo?.indexToken?.visualMultiplier ?? 1,
      })!,
    [mockPosition, collateralUsd, isLong, marketInfo]
  );

  const handlePriceChange = useCallback(
    (value: string) => {
      if (isReadOnly) return;
      entriesInfo.updateEntry(entry.id, "price", value);
    },
    [entriesInfo, entry.id, isReadOnly]
  );

  const handleInput = useCallback(() => entriesInfo.forgetChangedLeftOrder(entry.id), [entriesInfo, entry.id]);

  const estimatedPnl = useMemo(() => {
    if (!entry.decreaseAmounts) return undefined;
    return {
      pnlUsd: entry.decreaseAmounts.realizedPnl,
      pnlPercentage: entry.decreaseAmounts.realizedPnlPercentage,
    };
  }, [entry.decreaseAmounts]);

  const row = (
    <TPSLInputRow
      type={type}
      priceValue={entry.price?.input ?? ""}
      onPriceChange={handlePriceChange}
      onInput={handleInput}
      positionData={positionData}
      priceError={priceError}
      priceWarning={priceWarning}
      variant="compact"
      estimatedPnl={estimatedPnl}
      carryOverKey={`${toTokenAddress}:${isLong}`}
      existingOrderKey={entry.txnType === null ? entry.order?.key : undefined}
      clearedEntryId={clearedEntryId}
      isDisabled={isReadOnly}
    />
  );

  if (!isReadOnly) return row;

  return (
    <div className="flex flex-col gap-4">
      {row}
      <span className="text-body-small text-typography-secondary">
        <Trans>Edit existing TP/SL orders in the positions list</Trans>
      </span>
    </div>
  );
}
