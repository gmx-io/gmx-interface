import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import { PendingOrderChangeKind, PendingOrderChangeStatus } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";
import type { OrderInfo } from "sdk/utils/orders/types";
import { convertToContractPrice } from "sdk/utils/tokens";

import { getOrderChangeFillRiskMessage, getPendingOrderChangeDescription } from "../orderChangeTexts";

const DOGE_DECIMALS = 8;
// 0.025485 USD with 30 decimals
const SL_PRICE = 25485n * 10n ** 24n;

const DOGE_STOP_LOSS = {
  key: "0x01",
  orderType: OrderType.StopLossDecrease,
  isTwap: false,
  sizeDeltaUsd: 100n * 10n ** 30n,
  triggerPrice: SL_PRICE,
  triggerThresholdType: "<",
  indexToken: { decimals: DOGE_DECIMALS, visualMultiplier: 1, prices: { minPrice: 26n * 10n ** 27n } },
} as unknown as OrderInfo;

// formatUsd puts a narrow space after the currency sign
const plain = (text: string) => text.replace(/\$\s/g, "$");

describe("order change texts of a low-priced token", () => {
  beforeAll(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });

  it("shows trigger prices with the decimals of the order rows, not rounded to cents", () => {
    const description = getPendingOrderChangeDescription({
      order: DOGE_STOP_LOSS,
      change: {
        orderKey: "0x01",
        kind: PendingOrderChangeKind.Update,
        effectiveTime: 1_000_000n,
        sizeDeltaUsd: 100n * 10n ** 30n,
        triggerPrice: convertToContractPrice(249n * 10n ** 26n, DOGE_DECIMALS),
      },
      status: PendingOrderChangeStatus.Pending,
    });

    expect(plain(description)).toContain(
      "Then the trigger price is < $0.024900. Until then, the order can still fill at < $0.025485."
    );
    // the request takes effect seconds after it is sent, so the time shows seconds
    expect(description).toMatch(/^Edit takes effect at \d{1,2}:\d{2}:\d{2} [AP]M\./);
    expect(plain(getOrderChangeFillRiskMessage(DOGE_STOP_LOSS))).toBe(
      "Until then, the order can still fill at $0.025485."
    );
  });
});
