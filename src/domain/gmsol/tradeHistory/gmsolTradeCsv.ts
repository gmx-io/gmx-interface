import { getExplorerUrl, SOLANA_NETWORK_ID } from "config/chains";
import {
  HISTORY_EXPORT_SCHEMA_VERSION,
  TRADE_CSV_HEADERS,
  type TradeCsvHeader,
} from "domain/synthetics/historyExport/csvSchemas";
import {
  formatDecimal,
  formatTimestampUtc,
  formatUsdDecimal,
  getExportUpperTimestamp,
  getTradeStatus,
  type HistoryExportProgress,
  throwIfExportAborted,
} from "domain/synthetics/historyExport/utils";
import { type CsvCell, serializeCsv } from "lib/csv";
import { getMarketIndexName } from "sdk/utils/markets";
import { MaxInt256, MaxUint256 } from "sdk/utils/numbers";
import { isDecreaseOrderType, OrderType } from "sdk/utils/orders";
import { convertToUsd } from "sdk/utils/tokens";
import { TradeActionType, type TradeAction } from "sdk/utils/tradeHistory/types";

import { fetchGmsolTradeActions } from "./fetchGmsolTradeActions";

const EXPORT_BATCH_SIZE = 100;

type ExportQuery = Pick<
  Parameters<typeof fetchGmsolTradeActions>[0],
  | "account"
  | "marketsInfoData"
  | "marketsDirectionsFilter"
  | "fromTxTimestamp"
  | "toTxTimestamp"
  | "api"
  | "positionLifecycle"
>;

export async function generateGmsolTradeCsv(
  query: ExportQuery,
  signal: AbortSignal,
  onProgress: (progress: HistoryExportProgress) => void
) {
  if (!query.account || !query.marketsInfoData) throw new Error("Missing Solana trade export data");

  const chunks = [serializeCsv(TRADE_CSV_HEADERS, [])];
  const toTxTimestamp = getExportUpperTimestamp(query.toTxTimestamp);
  let cursor: string | undefined;
  let loadedRecords = 0;
  let isPartial = false;

  do {
    throwIfExportAborted(signal);
    const page = await fetchGmsolTradeActions({
      ...query,
      toTxTimestamp,
      cursor,
      pageSize: EXPORT_BATCH_SIZE,
      throwOnEnrichmentError: true,
    });
    throwIfExportAborted(signal);
    if (page.tradeActions.length) {
      chunks.push(serializeCsv(TRADE_CSV_HEADERS, page.tradeActions.map(toCsvRow), false));
    }
    loadedRecords += page.tradeActions.length;
    isPartial = isPartial || Boolean(page.isPartial) || page.tradeActions.some((action) => !action.transactionHash);
    onProgress({ loadedRecords });
    cursor = page.nextCursor;
  } while (cursor);

  return { csv: new Blob(chunks, { type: "text/csv;charset=utf-8" }), isPartial };
}

type TradeCsvRow = Partial<Record<TradeCsvHeader, CsvCell>>;

function toCsvRow(action: TradeAction): TradeCsvRow {
  const executed = action.eventName === TradeActionType.OrderExecuted;
  const input = action.initialCollateralToken;
  const output = action.targetCollateralToken;
  const signature = action.transactionHash;
  const reviewReasons = [];
  if (!signature) reviewReasons.push("Transaction signature unavailable");
  if (executed && action.type === "position") reviewReasons.push("Net settlement details unavailable");
  const row: TradeCsvRow = {
    timestamp_utc: formatTimestampUtc(action.timestamp),
    order_type: OrderType[action.orderType],
    event_name: action.eventName,
    status: getTradeStatus(action.eventName),
    chain: "solana",
    chain_id: SOLANA_NETWORK_ID,
    reason: action.reason,
    data_completeness: reviewReasons.length ? "partial" : "complete",
    manual_review_reason: reviewReasons.join("; "),
    swap_path: action.swapPath.join(">"),
    account: action.account,
    transaction_hash: signature,
    explorer_url: signature ? `${getExplorerUrl(SOLANA_NETWORK_ID)}tx/${signature}` : "",
    order_key: action.orderKey,
    schema_version: HISTORY_EXPORT_SCHEMA_VERSION,
    record_id: `${action.id}:action`,
    action_id: action.id,
    row_type: "action",
  };

  if (action.type === "swap") {
    const outputAmount = formatDecimal(action.executionAmountOut, output.decimals);
    return {
      ...row,
      market_name: `${input.symbol}/${output.symbol}`,
      input_amount: formatDecimal(action.initialCollateralDeltaAmount, input.decimals),
      input_token_symbol: input.symbol,
      input_token_address: input.address,
      output_amount: outputAmount,
      output_token_symbol: output.symbol,
      output_token_address: output.address,
      execution_amount_out: outputAmount,
      min_output_amount: executed ? "" : formatDecimal(action.minOutputAmount, output.decimals),
      swap_fee_usd: formatUsdDecimal(action.swapFeeUsd),
      swap_price_impact_usd: formatUsdDecimal(action.swapImpactUsd),
    };
  }

  const sizeSign = isDecreaseOrderType(action.orderType) || action.orderType === OrderType.Liquidation ? -1n : 1n;
  const collateralPrice = action.collateralTokenPriceMin;
  const collateralDelta = action.initialCollateralDeltaAmount;
  const sameCollateral = input.address === output.address;
  return {
    ...row,
    market_name: getMarketIndexName(action.marketInfo),
    market_address: action.marketAddress,
    is_long: action.isLong,
    position_key: action.positionKey,
    position_lifecycle_id: action.positionLifecycleId,
    size_delta_usd: action.sizeDeltaUsd === MaxUint256 ? "" : formatUsdDecimal(action.sizeDeltaUsd * sizeSign),
    size_delta_tokens:
      action.sizeDeltaInTokens === undefined
        ? ""
        : formatDecimal(action.sizeDeltaInTokens * sizeSign, action.indexToken.decimals),
    position_size_usd: formatUsdDecimal(action.positionSizeInUsd),
    position_size_tokens: formatDecimal(action.positionSizeInTokens, action.indexToken.decimals),
    collateral_token_symbol: output.symbol,
    collateral_token_address: output.address,
    collateral_delta_amount: sameCollateral ? formatDecimal(collateralDelta, output.decimals) : "",
    collateral_delta_usd: formatUsdDecimal(
      sameCollateral ? convertToUsd(collateralDelta, output.decimals, collateralPrice) : undefined
    ),
    input_amount: sameCollateral ? "" : formatDecimal(collateralDelta, input.decimals),
    input_token_symbol: sameCollateral ? "" : input.symbol,
    input_token_address: sameCollateral ? "" : input.address,
    index_token_symbol: action.indexToken.symbol,
    index_token_address: action.indexToken.address,
    trigger_price: formatUsdDecimal(action.triggerPrice),
    acceptable_price:
      action.acceptablePrice > 0n && action.acceptablePrice < MaxInt256 ? formatUsdDecimal(action.acceptablePrice) : "",
    execution_price: formatUsdDecimal(action.executionPrice),
    base_pnl_usd: formatUsdDecimal(action.basePnlUsd),
    position_price_impact_usd: formatUsdDecimal(action.priceImpactUsd),
    position_fee_amount: formatDecimal(action.positionFeeAmount, output.decimals),
    position_fee_usd: formatUsdDecimal(convertToUsd(action.positionFeeAmount, output.decimals, collateralPrice)),
    borrowing_fee_amount: formatDecimal(action.borrowingFeeAmount, output.decimals),
    borrowing_fee_usd: formatUsdDecimal(convertToUsd(action.borrowingFeeAmount, output.decimals, collateralPrice)),
    liquidation_fee_amount: formatDecimal(action.liquidationFeeAmount, output.decimals),
    liquidation_fee_usd: formatUsdDecimal(convertToUsd(action.liquidationFeeAmount, output.decimals, collateralPrice)),
  };
}
