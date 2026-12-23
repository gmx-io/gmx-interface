import { t } from "@lingui/macro";
import { useEffect, useState } from "react";

import { isMarketOrderType } from ".";
import { OrderInfo } from ".";
import { OracleSettingsData } from "../common/useOracleSettingsData";

export const useDisabledCancelMarketOrderMessage = (
  order: OrderInfo,
  oracleSettings: OracleSettingsData | undefined
) => {
  const cancelableAt = oracleSettings
    ? Number(order.updatedAtTime) + Number(oracleSettings.requestExpirationTime)
    : undefined;
  const [diff, setDiff] = useState(cancelableAt === undefined ? null : cancelableAt - Date.now() / 1000);

  // the settings can arrive after the row mounts, so the countdown starts from them, not from the first render
  useEffect(() => {
    if (cancelableAt === undefined) {
      setDiff(null);
      return;
    }

    const update = () => {
      const next = cancelableAt - Date.now() / 1000;
      setDiff(next);
      return next > 0;
    };

    if (!update()) return;

    const interval = setInterval(() => {
      if (!update()) clearInterval(interval);
    }, 1000);
    return () => clearInterval(interval);
  }, [cancelableAt]);

  if (!oracleSettings || !isMarketOrderType(order.orderType)) return undefined;

  if (diff && diff > 0) {
    const minutes = Math.floor(diff / 60);
    const seconds = Math.floor(diff % 60);

    const minutesText = minutes > 0 ? `${minutes}m ` : "";
    return t`Cancellable in ${minutesText}${seconds}s`;
  }

  if (diff === null) return t`Cancellable in ...`;

  return undefined;
};
