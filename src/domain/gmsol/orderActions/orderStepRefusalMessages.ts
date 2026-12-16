import { t } from "@lingui/macro";

import { getGmsolTradeboxErrorMessage } from "domain/gmsol/tradebox/tradeboxErrorMessages";
import { getOrderChangePendingMessage } from "domain/synthetics/orderChanges/orderChangeTexts";

import type { GmsolOrderStepRefusalReason } from "./buildGmsolOrderSteps";

export function getGmsolOrderStepRefusalMessage(reason: GmsolOrderStepRefusalReason): string {
  switch (reason) {
    case "session":
      return t`Connect Wallet`;
    case "receiver":
      return t`Order owner and receivers must be the wallet`;
    case "marketClosed":
      return t`Market closed`;
    case "staleOrder":
      return t`This order is no longer open`;
    case "orderDataUnavailable":
      return t`Unable to load trading data`;
    case "orderChanged":
      return t`The order changed. Review it again before submitting.`;
    case "callback":
      return t`Orders with a callback cannot be changed on Solana yet`;
    case "unsupportedKind":
    case "order":
      return t`This order cannot be changed on Solana`;
    case "fields":
      return t`This order type is not supported on Solana`;
    case "position":
      return t`Select a position`;
    case "loading":
      return t`Loading...`;
    case "prepare":
      return t`Unable to prepare order`;
    case "orderChangeSettings":
      return t`Unable to load trading data`;
    case "orderChangePending":
      return getOrderChangePendingMessage();
    case "requestNotExpired":
      return t`Request cannot be canceled yet. Try again after the cancellation delay.`;
    case "orderChangeReplace":
      return t`Change these orders one at a time`;
    default:
      return getGmsolTradeboxErrorMessage(reason);
  }
}
