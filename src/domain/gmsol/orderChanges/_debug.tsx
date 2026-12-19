import { t } from "@lingui/macro";

import { isDevelopment } from "config/env";
import { GMSOL_ORDER_CHANGES_DEBUG_STATE_KEY } from "config/localStorage";
import { helperToast } from "lib/helperToast";
import { Storage } from "lib/storage/Storage";
import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { PendingOrderChange, PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import { isDelayedOrderType } from "sdk/utils/orderChanges/utils";
import { isPositionOrder, isTwapOrder } from "sdk/utils/orders";
import { OrderType } from "sdk/utils/orders/types";
import type { OrderInfo, OrdersInfoData } from "sdk/utils/orders/types";
import { nowInSeconds } from "sdk/utils/time";
import { convertToContractPrice, parseContractPrice } from "sdk/utils/tokens/utils";

import { GmsolOrderChangeErrorCode, GmsolOrderChangeProgramError } from "./gmsolOrderChangeState";
import type {
  GmsolOrderChangeRequest,
  GmsolOrderChangeSettings,
  GmsolOrderChangesSource,
  GmsolOrderChangeTxns,
} from "./types";

/**
 * Mocks of the GMX-Solana delayed cancels and edits (PROT-341) while neither the gmsol SDK nor devnet has them.
 * Dev builds only, set with `?gmsolOrderChangesDebug=<mode>`, `off` clears it. Optional:
 * - `gmsolOrderChangesOutcome=<outcome>`: what a mocked keeper does with a request sent in the `enabled` mode;
 * - `gmsolOrderChangesSeconds=<n>`: the mocked delay and oracle max age, 300 by default;
 * - `gmsolDebugOwner=<address>`: read the positions and orders of this wallet without connecting it.
 * Mocked requests and finishes send nothing.
 */
export enum GmsolOrderChangesDebugMode {
  Off = "off",
  // delay above 0, no pending change: cancels and edits are sent to the mocked request transactions
  Enabled = "enabled",
  PendingCancel = "pendingCancel",
  PendingEdit = "pendingEdit",
  Canceling = "canceling",
  CancelReady = "cancelReady",
  EditReady = "editReady",
  // a market order created now, which can be canceled only after the request expiration
  MarketOrder = "marketOrder",
}

export enum GmsolOrderChangesDebugOutcome {
  // a keeper completes the change at the effective time
  Keeper = "keeper",
  // the order fills with its active values before the change takes effect
  FilledFirst = "filledFirst",
  // the request transaction fails
  Failed = "failed",
  // no keeper comes: the owner finishes the change
  NoKeeper = "noKeeper",
}

type StoredRequest = {
  kind: PendingOrderChange["kind"];
  requestedAt: number;
  effectiveTime: number;
  // contract units as decimal strings, the storage is JSON
  sizeDeltaUsd: string;
  triggerPrice: string;
};

type StoredOutcome = {
  result: "cancelled" | "filled" | "applied";
  sizeDeltaUsd?: string;
  triggerPrice?: string;
  updatedAt?: string;
};

type GmsolOrderChangesDebugState = {
  mode: GmsolOrderChangesDebugMode;
  outcome: GmsolOrderChangesDebugOutcome;
  seconds: number;
  startedAt: number;
  owner: string | undefined;
  requests: Record<string, StoredRequest>;
  outcomes: Record<string, StoredOutcome>;
};

const DEFAULT_SECONDS = 300;
const DEBUG_REQUEST_EXPIRATION = 3600n;
// the "4m 12s" of the mockup
const PENDING_SECONDS_LEFT = 4 * 60 + 12;
const MARKET_ORDER_KEY_SUFFIX = ":debugMarketOrder";
const EMPTY_OUTCOMES: Record<string, StoredOutcome> = {};

function isEnumValue<T extends string>(values: Record<string, T>, value: string | null): value is T {
  return value !== null && Object.values(values).includes(value as T);
}

export class GmsolOrderChangesDebug {
  storage = new Storage<GmsolOrderChangesDebugState>(GMSOL_ORDER_CHANGES_DEBUG_STATE_KEY);
  listeners = new Set<() => void>();

  constructor() {
    const params = new URLSearchParams(self.location.search);
    const mode = params.get("gmsolOrderChangesDebug");

    if (!isEnumValue(GmsolOrderChangesDebugMode, mode)) {
      return;
    }

    const outcome = params.get("gmsolOrderChangesOutcome");
    const seconds = Number(params.get("gmsolOrderChangesSeconds"));

    this.storage.set("mode", mode);
    this.storage.set(
      "outcome",
      isEnumValue(GmsolOrderChangesDebugOutcome, outcome) ? outcome : GmsolOrderChangesDebugOutcome.Keeper
    );
    this.storage.set("seconds", Number.isInteger(seconds) && seconds > 0 ? seconds : DEFAULT_SECONDS);
    this.storage.set("startedAt", nowInSeconds());
    this.storage.set(
      "owner",
      mode === GmsolOrderChangesDebugMode.Off ? undefined : params.get("gmsolDebugOwner") ?? undefined
    );
    this.storage.set("requests", {});
    this.storage.set("outcomes", {});
  }

  getMode(): GmsolOrderChangesDebugMode {
    return this.storage.get("mode") ?? GmsolOrderChangesDebugMode.Off;
  }

  getIsActive() {
    return this.getMode() !== GmsolOrderChangesDebugMode.Off;
  }

  getOwner() {
    return this.getIsActive() ? this.storage.get("owner") : undefined;
  }

  private getSeconds() {
    return BigInt(this.storage.get("seconds") ?? DEFAULT_SECONDS);
  }

  private notify() {
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getSettings(): GmsolOrderChangeSettings {
    const seconds = this.getSeconds();

    return { requestChangeDelay: seconds, oracleMaxAge: seconds, requestExpiration: DEBUG_REQUEST_EXPIRATION };
  }

  private getFixtureChange(order: OrderInfo): PendingOrderChange | undefined {
    const startedAt = BigInt(this.storage.get("startedAt") ?? nowInSeconds());
    const maxAge = this.getSeconds();
    const fixture = (kind: PendingOrderChange["kind"], effectiveTime: bigint): PendingOrderChange => {
      const isUpdate = kind === PendingOrderChangeKind.Update;

      return {
        orderKey: order.key,
        kind,
        effectiveTime,
        sizeDeltaUsd: isUpdate ? order.sizeDeltaUsd : 0n,
        // a requested trigger 2% lower, so that the tooltip shows a value different from the active one
        triggerPrice: isUpdate ? (order.contractTriggerPrice * 98n) / 100n : 0n,
      };
    };

    switch (this.getMode()) {
      case GmsolOrderChangesDebugMode.PendingCancel:
        return fixture(PendingOrderChangeKind.Cancel, startedAt + BigInt(PENDING_SECONDS_LEFT));
      case GmsolOrderChangesDebugMode.PendingEdit:
        return fixture(PendingOrderChangeKind.Update, startedAt + BigInt(PENDING_SECONDS_LEFT));
      case GmsolOrderChangesDebugMode.Canceling:
        return fixture(PendingOrderChangeKind.Cancel, startedAt - 1n);
      case GmsolOrderChangesDebugMode.CancelReady:
        return fixture(PendingOrderChangeKind.Cancel, startedAt - maxAge - 1n);
      case GmsolOrderChangesDebugMode.EditReady:
        return fixture(PendingOrderChangeKind.Update, startedAt - maxAge - 1n);
      default:
        return undefined;
    }
  }

  private setOutcome(orderKey: string, outcome: StoredOutcome) {
    const requests = { ...this.storage.get("requests") };
    delete requests[orderKey];
    this.storage.set("requests", requests);
    this.storage.set("outcomes", { ...this.storage.get("outcomes"), [orderKey]: outcome });

    // the confirmed outcome, as the order tracking reports it for a real order
    const toastOptions = { keepOtherToasts: true };
    if (outcome.result === "cancelled") helperToast.success(t`Order canceled`, toastOptions);
    else if (outcome.result === "filled") helperToast.success(t`Order executed`, toastOptions);
    else helperToast.success(t`Order updated`, toastOptions);

    this.notify();
  }

  private complete(orderKey: string, request: StoredRequest) {
    this.setOutcome(
      orderKey,
      request.kind === PendingOrderChangeKind.Cancel
        ? { result: "cancelled" }
        : {
            result: "applied",
            sizeDeltaUsd: request.sizeDeltaUsd,
            triggerPrice: request.triggerPrice,
            // apply_order_update sets updated_at to the apply time, at or after the effective time
            updatedAt: nowInSeconds().toString(),
          }
    );
  }

  // the mocked keeper acts when the pending state is read, as the real one acts between two reads
  private runKeeper() {
    const outcome = this.storage.get("outcome");
    const now = nowInSeconds();

    for (const [orderKey, request] of Object.entries(this.storage.get("requests") ?? {})) {
      if (outcome === GmsolOrderChangesDebugOutcome.Keeper && now >= request.effectiveTime) {
        this.complete(orderKey, request);
      } else if (
        outcome === GmsolOrderChangesDebugOutcome.FilledFirst &&
        now >= (request.requestedAt + request.effectiveTime) / 2
      ) {
        this.setOutcome(orderKey, { result: "filled" });
      }
    }
  }

  getPendingChanges(orders: OrderInfo[]): PendingOrderChangesData {
    this.runKeeper();

    const requests = this.storage.get("requests") ?? {};
    const outcomes = this.storage.get("outcomes") ?? {};
    const result: PendingOrderChangesData = {};

    for (const order of orders) {
      const request = requests[order.key];

      // a finished fixture is done, as the keeper or Finish closes the change on chain
      if (!request && outcomes[order.key]) continue;

      const change = request
        ? {
            orderKey: order.key,
            kind: request.kind,
            effectiveTime: BigInt(request.effectiveTime),
            sizeDeltaUsd: BigInt(request.sizeDeltaUsd),
            triggerPrice: BigInt(request.triggerPrice),
          }
        : this.getFixtureChange(order);

      if (change && isDelayedOrderType(order.orderType)) {
        result[order.key] = change;
      }
    }

    return result;
  }

  // the same object until an outcome changes, so that it can be a snapshot of useSyncExternalStore
  getOutcomes(): Record<string, StoredOutcome> | undefined {
    return this.getIsActive() ? this.storage.get("outcomes") ?? EMPTY_OUTCOMES : undefined;
  }

  /** Hides the canceled and filled orders and shows the applied values, as the API would after a keeper */
  applyToOrders(ordersInfoData: OrdersInfoData, outcomes: Record<string, StoredOutcome>): OrdersInfoData {
    const result: OrdersInfoData = {};

    for (const [key, order] of Object.entries(ordersInfoData)) {
      const outcome = outcomes[key];

      if (outcome?.result === "cancelled" || outcome?.result === "filled") {
        continue;
      }

      if (outcome?.result === "applied" && isPositionOrder(order)) {
        const contractTriggerPrice = BigInt(outcome.triggerPrice!);

        result[key] = {
          ...order,
          sizeDeltaUsd: BigInt(outcome.sizeDeltaUsd!),
          updatedAtTime: outcome.updatedAt ? BigInt(outcome.updatedAt) : order.updatedAtTime,
          contractTriggerPrice,
          triggerPrice: parseContractPrice(contractTriggerPrice, order.indexToken.decimals),
        };
        continue;
      }

      result[key] = order;
    }

    if (this.getMode() === GmsolOrderChangesDebugMode.MarketOrder) {
      const template = Object.values(result).find(
        (order): order is Extract<OrderInfo, { isSwap: false }> => !isTwapOrder(order) && isPositionOrder(order)
      );

      if (template) {
        const key = `${template.key}${MARKET_ORDER_KEY_SUFFIX}`;

        // without the account metadata no transaction can be built for this row
        result[key] = {
          ...template,
          key,
          solana: undefined,
          orderType: OrderType.MarketIncrease,
          updatedAtTime: BigInt(this.storage.get("startedAt") ?? nowInSeconds()),
        };
      }
    }

    return result;
  }

  readonly source: GmsolOrderChangesSource = {
    id: "debug",
    fetchSettings: async () => this.getSettings(),
    fetchPendingChanges: async ({ orders }) => this.getPendingChanges(orders),
    subscribe: this.subscribe,
  };

  readonly txns: GmsolOrderChangeTxns = {
    request: async ({ request }) => {
      if (this.storage.get("outcome") === GmsolOrderChangesDebugOutcome.Failed) {
        throw new GmsolOrderChangeProgramError(GmsolOrderChangeErrorCode.RequestChangePending);
      }

      const now = nowInSeconds();
      const effectiveTime = now + Number(this.getSeconds());

      this.storage.set("requests", {
        ...this.storage.get("requests"),
        [request.orderKey]: toStoredRequest(request, now, effectiveTime),
      });
      this.notify();

      return { effectiveTime: BigInt(effectiveTime) };
    },
    finish: async ({ change }) => {
      const request = this.storage.get("requests")?.[change.orderKey] ?? {
        kind: change.kind,
        requestedAt: 0,
        effectiveTime: Number(change.effectiveTime),
        sizeDeltaUsd: change.sizeDeltaUsd.toString(),
        triggerPrice: change.triggerPrice.toString(),
      };

      // the order tracking reports the outcome after the Finish transaction confirms
      setTimeout(() => this.complete(change.orderKey, request));
    },
  };
}

function toStoredRequest(request: GmsolOrderChangeRequest, requestedAt: number, effectiveTime: number): StoredRequest {
  if (request.kind === "cancel") {
    return { kind: PendingOrderChangeKind.Cancel, requestedAt, effectiveTime, sizeDeltaUsd: "0", triggerPrice: "0" };
  }

  const { changes, activeSizeDeltaUsd, activeContractTriggerPrice } = request;

  return {
    kind: PendingOrderChangeKind.Update,
    requestedAt,
    effectiveTime,
    sizeDeltaUsd: (changes.sizeDeltaUsd ?? activeSizeDeltaUsd).toString(),
    triggerPrice: (changes.triggerPrice === undefined
      ? activeContractTriggerPrice
      : convertToContractPrice(changes.triggerPrice, changes.indexTokenDecimals)
    ).toString(),
  };
}

export const _debugGmsolOrderChanges = isDevelopment() ? new GmsolOrderChangesDebug() : undefined;
