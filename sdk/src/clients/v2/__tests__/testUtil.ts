import { keccak256, toHex } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";

import { ARBITRUM, getViemChain } from "configs/chains";
import { sleep } from "utils/common";
import type { IHttp } from "utils/http/types";
import type {
  PrepareCancelOrderRequest,
  PrepareCollateralRequest,
  PrepareEditOrderRequest,
  OrderStatusResponse,
  PrepareOrderRequest,
  PrepareOrderResponse,
  SubmitOrderRequest,
  SubmitOrderResponse,
} from "utils/orderTransactions/api";
import { PrivateKeySigner } from "utils/signer";
import type { IAbstractSigner } from "utils/signer";
import type { SubaccountStatusRequest, SubaccountStatusResponse } from "utils/subaccount/api";

import { GmxApiSdk } from "../index";

export const TEST_CHAIN_ID = ARBITRUM;

export const TEST_SYMBOL = "ETH/USD [WETH-USDC]";
export const TEST_SIZE_USD = 10n * 10n ** 30n; // $10
// Must clear MIN_COLLATERAL_USD ($1 on Arbitrum) after fees, or the keeper cancels the order.
export const TEST_COLLATERAL = { amount: 3000000n, token: "USDC" }; // 3 USDC

const TERMINAL_STATUSES = new Set(["executed", "cancelled", "relay_failed", "relay_reverted"]);
// A limit or conditional order rests at "created" until its trigger is hit.
const PLACED_STATUSES = new Set([...TERMINAL_STATUSES, "created"]);
export const PLACED_OK_STATUSES = ["created", "executed"];
const ORDER_PREPARE_PATHS = new Set([
  "/v2/orders/txns/prepare",
  "/v2/orders/txns/edit/prepare",
  "/v2/orders/txns/cancel/prepare",
  "/v2/orders/txns/collateral/prepare",
]);

export type RecordedOrderPrepareRequest =
  | PrepareOrderRequest
  | PrepareEditOrderRequest
  | PrepareCancelOrderRequest
  | PrepareCollateralRequest;

export class RecordingApi implements IHttp {
  url: string;
  orderPrepareRequests: RecordedOrderPrepareRequest[] = [];
  orderSubmitRequests: SubmitOrderRequest[] = [];

  constructor(private delegate: IHttp) {
    this.url = delegate.url;
  }

  fetchJson<TResult>(
    path: string,
    opts?: { query?: Record<string, any>; transform?: (result: any) => TResult }
  ): Promise<TResult> {
    return this.delegate.fetchJson(path, opts);
  }

  postJson<TResult>(path: string, body: unknown, opts?: { transform?: (result: any) => TResult }): Promise<TResult> {
    if (ORDER_PREPARE_PATHS.has(path)) {
      this.orderPrepareRequests.push(body as RecordedOrderPrepareRequest);
    } else if (path === "/v2/orders/txns/submit") {
      this.orderSubmitRequests.push(body as SubmitOrderRequest);
    }

    return this.delegate.postJson(path, body, opts);
  }
}

export function buildPreparedOrderResponse(requestId: string): PrepareOrderResponse {
  return {
    requestId,
    mode: "express",
    payloadType: "typed-data",
    payload: {
      batchParams: {},
      relayParams: {},
    },
  };
}

export class ScriptedOrderApi implements IHttp {
  url = "http://test";
  prepareRequests: PrepareOrderRequest[] = [];
  submitRequests: SubmitOrderRequest[] = [];
  subaccountStatusRequests: SubaccountStatusRequest[] = [];

  constructor(
    private readonly prepareResponse: PrepareOrderResponse,
    private readonly submitResponses: SubmitOrderResponse[] = [],
    private readonly subaccountStatusResponses: SubaccountStatusResponse[] = []
  ) {}

  fetchJson<TResult>(
    path: string,
    _opts?: { query?: Record<string, any>; transform?: (result: any) => TResult }
  ): Promise<TResult> {
    return Promise.reject(new Error(`Unexpected fetchJson call ${path}`));
  }

  postJson<TResult>(path: string, body: unknown, opts?: { transform?: (result: any) => TResult }): Promise<TResult> {
    if (path === "/v2/orders/txns/prepare") {
      this.prepareRequests.push(body as PrepareOrderRequest);
      return Promise.resolve(
        opts?.transform ? opts.transform(this.prepareResponse) : (this.prepareResponse as TResult)
      );
    }

    if (path === "/v2/orders/txns/submit") {
      this.submitRequests.push(body as SubmitOrderRequest);
      const response = this.submitResponses.shift();
      if (!response) {
        return Promise.reject(new Error("Unexpected submit call"));
      }
      return Promise.resolve(response as TResult);
    }

    if (path === "/v2/subaccounts/status") {
      this.subaccountStatusRequests.push(body as SubaccountStatusRequest);
      const response = this.subaccountStatusResponses.shift();
      if (!response) {
        return Promise.reject(new Error("Unexpected subaccount status call"));
      }
      return Promise.resolve(response as TResult);
    }

    return Promise.reject(new Error(`Unexpected API path ${path}`));
  }
}

export function buildSubaccountStatusResponse(
  overrides: Partial<SubaccountStatusResponse> = {}
): SubaccountStatusResponse {
  return {
    active: true,
    maxAllowedCount: "10",
    currentActionsCount: "0",
    remainingActions: "10",
    expiresAt: String(Math.floor(Date.now() / 1000) + 86400),
    approvalNonce: "0",
    multichainApprovalNonce: "0",
    integrationId: null,
    ...overrides,
  };
}

export function getTestSdk() {
  // eslint-disable-next-line no-restricted-globals
  const apiUrl = process.env.GMX_TEST_API_URL;
  return new GmxApiSdk({ chainId: TEST_CHAIN_ID, ...(apiUrl && { apiUrl }) });
}

export function getTestSigner(): PrivateKeySigner | undefined {
  // eslint-disable-next-line no-restricted-globals
  const pk = process.env.GMX_TEST_PRIVATE_KEY;
  if (!pk) return undefined;
  // eslint-disable-next-line no-restricted-globals
  const rpcUrl = process.env.GMX_TEST_RPC_URL;
  return new PrivateKeySigner(pk as `0x${string}`, rpcUrl ? { rpcUrl, chain: getViemChain(TEST_CHAIN_ID) } : undefined);
}

export function requireSigner(): PrivateKeySigner {
  const signer = getTestSigner();
  if (!signer) {
    throw new Error("GMX_TEST_PRIVATE_KEY env var is required for this test");
  }
  return signer;
}

let ephemeralSigner: PrivateKeySigner | undefined;

export function getOrCreateTestSigner(): PrivateKeySigner {
  const signer = getTestSigner();
  if (signer) return signer;
  if (!ephemeralSigner) {
    ephemeralSigner = new PrivateKeySigner(generatePrivateKey() as `0x${string}`);
  }
  return ephemeralSigner;
}

// TWAP fans out into one paid sub-order per part, so the live flows are opt-in.
export function shouldRunTwap(): boolean {
  // eslint-disable-next-line no-restricted-globals
  return process.env.GMX_TEST_TWAP === "1";
}

// Concurrent prepares are priced moments apart, so oracle-derived values drift in the last digits.
export function withinOneBp(a: bigint, b: bigint): boolean {
  const diff = a > b ? a - b : b - a;
  return diff * 10_000n <= a;
}

export function hasRpcUrl(): boolean {
  // eslint-disable-next-line no-restricted-globals
  return !!process.env.GMX_TEST_RPC_URL;
}

/** For limit and conditional orders: resolves as soon as the order is on the book. */
export function waitForOrderPlaced(sdk: GmxApiSdk, requestId: string, timeoutMs = 60000): Promise<OrderStatusResponse> {
  return waitForOrderStatus(sdk, requestId, timeoutMs, PLACED_STATUSES);
}

export async function waitForOrderStatus(
  sdk: GmxApiSdk,
  requestId: string,
  timeoutMs = 60000,
  stopStatuses: ReadonlySet<string> = TERMINAL_STATUSES
): Promise<OrderStatusResponse> {
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const status = await sdk.fetchOrderStatus({ requestId });

    if (stopStatuses.has(status.status)) {
      if (!PLACED_OK_STATUSES.includes(status.status)) {
        logOrderFailure(status);
      }
      return status;
    }

    await sleep(2000);
  }

  return sdk.fetchOrderStatus({ requestId });
}

function logOrderFailure(status: OrderStatusResponse): void {
  const parts = [`[order:${status.status}]`, `id=${status.requestId}`];

  if (status.error) {
    parts.push(`error=${status.error.code}: ${status.error.message}`);
  }
  if (status.cancellationReason) {
    parts.push(`reason=${status.cancellationReason}`);
  }
  if (status.traceId) {
    parts.push(`trace=${status.traceId}`);
  }
  if (status.taskId) {
    parts.push(`task=${status.taskId}`);
  }
  if (status.createdTxnHash) {
    parts.push(`createTx=${status.createdTxnHash}`);
  }
  if (status.executionTxnHash) {
    parts.push(`execTx=${status.executionTxnHash}`);
  }

  // eslint-disable-next-line no-console
  console.warn(parts.join(" "));
}

export async function expressFlow(
  sdk: GmxApiSdk,
  signer: IAbstractSigner,
  request: PrepareOrderRequest
): Promise<{ prepared: PrepareOrderResponse; signature: string; submitted: SubmitOrderResponse }> {
  const prepared = await sdk.prepareOrder(request);
  const signature = await sdk.signOrder(prepared, signer);
  const submitted = await sdk.submitOrder({
    mode: prepared.mode,
    requestId: prepared.requestId,
    signature,
    from: signer.address,
    eip712Data: {
      batchParams: prepared.payload.batchParams,
      relayParams: prepared.payload.relayParams,
      subaccountApproval: request.subaccountApproval,
    },
  });

  return { prepared, signature, submitted };
}

export async function waitForOrdersUpdate(
  sdk: GmxApiSdk,
  account: string,
  predicate: (orders: any[]) => boolean,
  timeoutMs = 15000
): Promise<any[]> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await sleep(2000);
    const orders = await sdk.fetchOrders({ address: account });
    if (predicate(orders)) return orders;
  }
  return sdk.fetchOrders({ address: account });
}

export async function waitForPositionUpdate(
  sdk: GmxApiSdk,
  account: string,
  predicate: (positions: any[]) => boolean,
  timeoutMs = 15000
): Promise<any[]> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await sleep(2000);
    const positions = await sdk.fetchPositionsInfo({ address: account });
    if (predicate(positions)) return positions;
  }
  // Final attempt
  return sdk.fetchPositionsInfo({ address: account });
}

// One subaccount per test wallet: a random key per activation would add an entry to the wallet's
// on-chain subaccount list on every run, and nothing removes them.
export function importTestSubaccount(sdkSub: GmxApiSdk, account: string): string {
  // eslint-disable-next-line no-restricted-globals
  const pk = process.env.GMX_TEST_PRIVATE_KEY;
  if (!pk) return sdkSub.generateSubaccount();

  const privateKey = keccak256(toHex(`${pk}:sdk-e2e-subaccount`)) as `0x${string}`;
  return sdkSub.importSubaccount({ address: privateKeyToAddress(privateKey), privateKey, account });
}

export async function activateTestSubaccount(
  sdkSub: GmxApiSdk,
  signer: IAbstractSigner,
  account: string
): Promise<void> {
  const subAddr = sdkSub.exportSubaccount()?.address ?? importTestSubaccount(sdkSub, account);
  const status = await sdkSub.fetchSubaccountStatus({ account, subaccountAddress: subAddr });
  const maxAllowedCount = Number(status.currentActionsCount) + 50;

  await sdkSub.activateSubaccount(signer, {
    expiresInSeconds: 86400,
    maxAllowedCount,
  });
}

export async function waitForSubaccountNoopApproval(sdk: GmxApiSdk, account: string): Promise<void> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < 30000) {
    await sdk.refreshSubaccountState(account);

    if (sdk.subaccountApprovalMessage?.signature === "0x") {
      return;
    }

    await sleep(2000);
  }

  throw new Error("Timed out waiting for subaccount approval to sync on-chain");
}
