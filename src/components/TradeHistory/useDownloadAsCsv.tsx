import { useCallback, useEffect } from "react";

import { isSolanaNetwork } from "config/chains";
import { useMarketsInfoData, useTokensData } from "context/SyntheticsStateContext/hooks/globalsHooks";
import { selectChainId } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import type { GmsolPositionLifecycle } from "domain/gmsol/tradeHistory/gmsolPositionLifecycle";
import { HISTORY_EXPORT_SCHEMA_VERSION } from "domain/synthetics/historyExport/csvSchemas";
import {
  buildCoinLedgerTradeExport,
  buildCoinTrackerTradeExport,
  buildKoinlyTradeExport,
} from "domain/synthetics/historyExport/providerExport";
import { generateTradeCsv } from "domain/synthetics/historyExport/tradeExport";
import {
  HistoryExportFormat,
  HistoryExportProgress,
  getHistoryExportFilename,
  throwIfExportAborted,
} from "domain/synthetics/historyExport/utils";
import { createZipBlob } from "domain/synthetics/historyExport/zip";
import { OrderType } from "domain/synthetics/orders/types";
import { TradeActionType } from "domain/synthetics/tradeHistory";
import { useChainId } from "lib/chains";
import { downloadFile } from "lib/csv";
import { sleep } from "lib/sleep";

import { useHistoryExport } from "components/HistoryExport/useHistoryExport";

import type { MarketFilterLongShortItemData } from "../TableMarketFilter/MarketFilterLongShort";

export function useDownloadAsCsv({
  marketsDirectionsFilter,
  forAllAccounts,
  account,
  startDate,
  endDate,
  fromTxTimestamp,
  toTxTimestamp,
  orderEventCombinations,
  positionLifecycleId,
  gmsolPositionLifecycle,
  isSolanaLifecyclePending,
}: {
  marketsDirectionsFilter: MarketFilterLongShortItemData[] | undefined;
  forAllAccounts: boolean | undefined;
  account: string | null | undefined;
  startDate?: Date;
  endDate?: Date;
  fromTxTimestamp: number | undefined;
  toTxTimestamp: number | undefined;
  orderEventCombinations:
    | {
        eventName?: TradeActionType | undefined;
        orderType?: OrderType[] | undefined;
        isDepositOrWithdraw?: boolean | undefined;
        isTwap?: boolean | undefined;
      }[]
    | undefined;
  positionLifecycleId?: string;
  gmsolPositionLifecycle?: GmsolPositionLifecycle;
  isSolanaLifecyclePending?: boolean;
}) {
  const chainId = useSelector(selectChainId);
  const { networkId } = useChainId();
  const isSolana = isSolanaNetwork(networkId);
  const marketsInfoData = useMarketsInfoData();
  const tokensData = useTokensData();

  const generate = useCallback(
    async (format: HistoryExportFormat, signal: AbortSignal, onProgress: (progress: HistoryExportProgress) => void) => {
      const filenameParams = {
        surface: "trade-history" as const,
        account,
        forAllAccounts: isSolana ? false : forAllAccounts,
        chainId: isSolana ? networkId : chainId,
        fromDate: startDate,
        toDate: endDate,
        fromTimestamp: fromTxTimestamp,
        toTimestamp: toTxTimestamp,
        schemaVersion: HISTORY_EXPORT_SCHEMA_VERSION,
      };

      if (isSolana) {
        if (format !== "gmx-detailed" || !account || !marketsInfoData || isSolanaLifecyclePending) {
          throw new Error("Missing Solana trade export data or unsupported format");
        }
        const { generateGmsolTradeCsv } = await import("domain/gmsol/tradeHistory/gmsolTradeCsv");
        const { csv, isPartial } = await generateGmsolTradeCsv(
          {
            account,
            marketsInfoData,
            marketsDirectionsFilter,
            fromTxTimestamp,
            toTxTimestamp,
            positionLifecycle: gmsolPositionLifecycle,
          },
          signal,
          onProgress
        );
        await sleep(0);
        throwIfExportAborted(signal);
        const filename = getHistoryExportFilename({ ...filenameParams, format, extension: "csv" });
        downloadFile(isPartial ? filename.replace(/\.csv$/, "-partial.csv") : filename, csv, csv.type);
        return;
      }

      if ((!account && !forAllAccounts) || !marketsInfoData || !tokensData) {
        throw new Error("Required market/token data not loaded yet");
      }

      const canonical = await generateTradeCsv({
        chainId,
        account,
        forAllAccounts,
        fromTxTimestamp,
        toTxTimestamp,
        marketsDirectionsFilter,
        orderEventCombinations,
        positionLifecycleId,
        marketsInfoData,
        tokensData,
        signal,
        onProgress,
      });
      // Yield so a pending cancel click is handled before the synchronous provider projection
      await sleep(0);
      throwIfExportAborted(signal);

      if (format === "gmx-detailed") {
        const filename = getHistoryExportFilename({
          ...filenameParams,
          format,
          extension: "csv",
        });
        downloadFile(filename, canonical.csv, "text/csv;charset=utf-8");
        return;
      }

      if (format === "koinly") {
        const provider = buildKoinlyTradeExport(canonical.rows);
        const filename = getHistoryExportFilename({ ...filenameParams, format, extension: "csv" });
        downloadFile(filename, provider.csv, "text/csv;charset=utf-8");
        return;
      }

      if (format === "cointracker") {
        const provider = buildCoinTrackerTradeExport(canonical.rows);
        const filename = getHistoryExportFilename({ ...filenameParams, format, extension: "csv" });
        downloadFile(filename, provider.csv, "text/csv;charset=utf-8");
        return;
      }

      if (format === "coinledger") {
        const provider = buildCoinLedgerTradeExport(canonical.rows);
        const universalFilename = getHistoryExportFilename({
          ...filenameParams,
          format: "coinledger-universal",
          extension: "csv",
        });
        const marginFilename = getHistoryExportFilename({
          ...filenameParams,
          format: "coinledger-margin-gain-manual",
          extension: "csv",
        });
        const zip = createZipBlob([
          { name: universalFilename, contents: provider.universal.csv },
          { name: marginFilename, contents: provider.margin.csv },
        ]);
        const filename = getHistoryExportFilename({ ...filenameParams, format, extension: "zip" });
        downloadFile(filename, zip, "application/zip");
      }
    },
    [
      account,
      chainId,
      endDate,
      forAllAccounts,
      fromTxTimestamp,
      gmsolPositionLifecycle,
      isSolana,
      isSolanaLifecyclePending,
      marketsDirectionsFilter,
      marketsInfoData,
      networkId,
      orderEventCombinations,
      positionLifecycleId,
      startDate,
      toTxTimestamp,
      tokensData,
    ]
  );

  const historyExport = useHistoryExport({ generate });
  const { setIsModalVisible } = historyExport;
  useEffect(
    () => () => setIsModalVisible(false),
    [account, gmsolPositionLifecycle, isSolanaLifecyclePending, networkId, setIsModalVisible]
  );

  return historyExport;
}
