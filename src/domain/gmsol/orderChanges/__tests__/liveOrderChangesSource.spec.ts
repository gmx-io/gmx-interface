import { address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { copySolanaBytes } from "lib/solana/bytes";
import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";

import { capturedMarketConfig } from "../../orderActions/__tests__/fixtures/solWsolUsdcMarket";
import { loadOrders, makeApiOrder, owner as OWNER, usd } from "../../orderActions/__tests__/orderBatchScenario";
import { GMSOL_LIVE_ORDER_CHANGES_SOURCE } from "../liveOrderChangesSource";

const accounts = vi.hoisted(() => ({ byAddress: new Map<string, Uint8Array>(), failing: false }));
const pushError = vi.hoisted(() => vi.fn());

vi.mock("lib/metrics", () => ({ metrics: { pushError } }));

vi.mock("lib/solana/rpc", () => ({
  getSolanaRpc: () => ({
    getMultipleAccounts: (addresses: string[]) => ({
      send: async () => {
        if (accounts.failing) throw new Error("rpc down");
        return {
          value: addresses.map((key) => {
            const data = accounts.byAddress.get(key);
            return data
              ? { owner: GMSOL_STORE_PROGRAM_ID, data: [Buffer.from(data).toString("base64"), "base64"] }
              : null;
          }),
        };
      },
    }),
  }),
}));

const CANCEL_ORDER = "GtWn5cSZ8j8Yo7uZbAny6o9FQbwtSFtoVGqukCpQ4V5t";
const UPDATE_ORDER = "X82hQ4NUd3LXRT54w57YJqXaj2Lm57jHhQ57MUZh2rE";
const PLAIN_ORDER = "57jciaGu1csgqvvt6Esbu5MgfCnaQUM5qF4U5U58HExu";
const OTHER_ORDER = "DcaYZ61sSVCUz7VCYtumdgMArrvVYSJEe5ubkeAqnXui";
const MARKET_TOKEN = capturedMarketConfig.marketTokenAddress;
const ORDER_ID = 7n;
const EFFECTIVE_AT = 1_765_800_000n;

// gmsol-labs/gmx-solana 54beec27 layouts: an 8-byte discriminator, then the struct offsets of the program's layout tests
function account(discriminator: string, size: number, write: (view: DataView, bytes: Uint8Array) => void) {
  const bytes = new Uint8Array(size);
  bytes.set(Buffer.from(discriminator, "hex"));
  write(new DataView(bytes.buffer), bytes);
  return bytes;
}

// Amounts start where Factors (order_fee_discount_for_referred_user at 6088 - 16) minus padding_2 (8) and Amounts (1064)
const AMOUNTS = 6088 - 16 - 8 - 1064;
const store = account("8230f7f4b6bf1e1a", 10232, (view) => {
  view.setBigUint64(AMOUNTS + 2 * 8, 1800n, true);
  view.setBigUint64(AMOUNTS + 3 * 8, 3600n, true);
  view.setBigUint64(AMOUNTS + 72, 30n, true);
});
const order = account("86addfb94d561c33", 2472, (view) => view.setBigUint64(16, ORDER_ID, true));
// a unit price (USD 10^20 per smallest unit)
const REQUESTED_TRIGGER_PRICE = 123n * 10n ** 15n;
const orderUpdate = ({ effectiveAt = EFFECTIVE_AT, owner = OWNER } = {}) =>
  account("30e44d092bd7e598", 8 + 288, (view, bytes) => {
    // SizeDeltaValue, AcceptablePrice and TriggerPrice are set, each a u128 after the size
    view.setUint8(8 + 1, 0b111);
    view.setBigUint64(8 + 176 + 16, 999n, true);
    view.setBigUint64(8 + 176 + 32, REQUESTED_TRIGGER_PRICE, true);
    bytes.set(copySolanaBytes(getAddressEncoder().encode(address(UPDATE_ORDER))), 8 + 72);
    bytes.set(copySolanaBytes(getAddressEncoder().encode(address(owner))), 8 + 104);
    view.setBigUint64(8 + 136, ORDER_ID, true);
    view.setBigUint64(8 + 168, effectiveAt, true);
    const size = 500n * 10n ** 20n; // a u128
    view.setBigUint64(8 + 176, size & (2n ** 64n - 1n), true);
    view.setBigUint64(8 + 176 + 8, size >> 64n, true);
  });

async function pda(seeds: (string | Uint8Array)[]) {
  const [key] = await getProgramDerivedAddress({
    programAddress: address(GMSOL_STORE_PROGRAM_ID),
    seeds: seeds.map((seed) => (typeof seed === "string" ? getAddressEncoder().encode(address(seed)) : seed)),
  });
  return key;
}

async function getOrderUpdateAddress() {
  const market = await pda([new TextEncoder().encode("market"), GMSOL_STORE_ADDRESS, MARKET_TOKEN]);
  const id = new Uint8Array(8);
  new DataView(id.buffer).setBigUint64(0, ORDER_ID, true);
  return pda([new TextEncoder().encode("order_update"), UPDATE_ORDER, market, id]);
}

// through composeGmsolOrdersInfo, as the app gets them from gmx-api
const ordersInfo = loadOrders(
  makeApiOrder(CANCEL_ORDER, { pendingChange: 1, pendingEffectiveAt: EFFECTIVE_AT }),
  makeApiOrder(UPDATE_ORDER, { pendingChange: 2, pendingEffectiveAt: EFFECTIVE_AT }),
  makeApiOrder(PLAIN_ORDER, { pendingChange: 0, pendingEffectiveAt: 0n }),
  // an API without PROT-341's fields
  makeApiOrder(OTHER_ORDER)
);
const orders = Object.values(ordersInfo);
const ACTIVE_SIZE = 200n * usd;
const ACTIVE_TRIGGER_PRICE = ordersInfo[UPDATE_ORDER].contractTriggerPrice;

const cancel = {
  orderKey: CANCEL_ORDER,
  kind: PendingOrderChangeKind.Cancel,
  effectiveTime: EFFECTIVE_AT,
  sizeDeltaUsd: 0n,
  triggerPrice: 0n,
};
const update = (sizeDeltaUsd: bigint, triggerPrice = ACTIVE_TRIGGER_PRICE) => ({
  orderKey: UPDATE_ORDER,
  kind: PendingOrderChangeKind.Update,
  effectiveTime: EFFECTIVE_AT,
  sizeDeltaUsd,
  triggerPrice,
});

describe("GMSOL_LIVE_ORDER_CHANGES_SOURCE", () => {
  beforeEach(() => {
    accounts.byAddress.clear();
    accounts.failing = false;
  });

  it("reads the store's delay, keeper window and market order expiry, and refuses another account", async () => {
    accounts.byAddress.set(GMSOL_STORE_ADDRESS, store);
    expect(await GMSOL_LIVE_ORDER_CHANGES_SOURCE.fetchSettings()).toEqual({
      requestChangeDelay: 30n,
      oracleMaxAge: 3600n,
      requestExpiration: 1800n,
    });

    accounts.byAddress.set(GMSOL_STORE_ADDRESS, order);
    await expect(GMSOL_LIVE_ORDER_CHANGES_SOURCE.fetchSettings()).rejects.toThrow("store");
  });

  it("takes the pending kind and time from the API and the requested values from the order's OrderUpdate", async () => {
    accounts.byAddress.set(UPDATE_ORDER, order);
    accounts.byAddress.set(await getOrderUpdateAddress(), orderUpdate());

    expect(await GMSOL_LIVE_ORDER_CHANGES_SOURCE.fetchPendingChanges({ owner: OWNER, orders })).toEqual({
      [CANCEL_ORDER]: cancel,
      [UPDATE_ORDER]: update(500n * 10n ** 30n, REQUESTED_TRIGGER_PRICE * 10n ** 10n),
    });
  });

  it.each([
    { name: "an OrderUpdate of another request", setup: async () => orderUpdate({ effectiveAt: EFFECTIVE_AT - 1n }) },
    { name: "an OrderUpdate of another owner", setup: async () => orderUpdate({ owner: OTHER_ORDER }) },
    { name: "a failed read", setup: async () => ((accounts.failing = true), orderUpdate()) },
  ])("keeps an update pending with the active values after $name", async ({ setup }) => {
    accounts.byAddress.set(UPDATE_ORDER, order);
    accounts.byAddress.set(await getOrderUpdateAddress(), await setup());

    expect(await GMSOL_LIVE_ORDER_CHANGES_SOURCE.fetchPendingChanges({ owner: OWNER, orders })).toEqual({
      [CANCEL_ORDER]: cancel,
      [UPDATE_ORDER]: update(ACTIVE_SIZE),
    });
  });

  it("keeps a change of a kind the app does not know pending and reports it once", async () => {
    const UNKNOWN_ORDER = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
    const [unknownOrder] = Object.values(
      loadOrders(makeApiOrder(UNKNOWN_ORDER, { pendingChange: 3, pendingEffectiveAt: EFFECTIVE_AT }))
    );

    for (let poll = 0; poll < 2; poll++) {
      expect(
        await GMSOL_LIVE_ORDER_CHANGES_SOURCE.fetchPendingChanges({ owner: OWNER, orders: [unknownOrder] })
      ).toEqual({ [UNKNOWN_ORDER]: { ...cancel, orderKey: UNKNOWN_ORDER, kind: PendingOrderChangeKind.Unknown } });
    }
    expect(pushError).toHaveBeenCalledTimes(1);
    expect(pushError).toHaveBeenCalledWith(expect.any(Error), "solana.orderChanges", { orderKey: UNKNOWN_ORDER });
  });
});
