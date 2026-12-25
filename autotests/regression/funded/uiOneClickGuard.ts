import assert from "node:assert/strict";
import {
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  hashTypedData,
  isAddressEqual,
  recoverTypedDataAddress,
  zeroAddress,
  zeroHash,
  maxUint256,
  type Address,
  type Hex,
} from "viem";
import { getAbi } from "../../../sdk/src/abis/getAbi";
import { getContract } from "../../../sdk/src/configs/contracts";
import { getSubaccountApprovalTypedData } from "../../../sdk/src/utils/subaccount/getSubaccountApprovalTypedData";
import { getEmptySubaccountApproval } from "../../../sdk/src/utils/subaccount/getEmptySubaccountApproval";
import { hashSubaccountApproval } from "../../../sdk/src/utils/subaccount/hashSubaccountApproval";
import { getBatchTypedData } from "../../../sdk/src/utils/express/utils/batchOrderUtils";
import { getGelatoRelayRouterDomain } from "../../../sdk/src/utils/express/utils/relayParamsUtils";
import type { RelayParamsPayload } from "../../../sdk/src/utils/express/types";
import type { WalletRequest } from "../fixtures/injectedWallet";
import { USD } from "./economy";
import type { FundedSession } from "./session";
import { inspectUiOrder, type UiOrderIntent } from "./uiOrderGuard";
import type { UiRelayPayload } from "./uiRelay";

export function walletTypedData(request: WalletRequest, address: string) {
  assert.equal(request.method, "eth_signTypedData_v4");
  assert.equal(request.params?.length, 2);
  assert.equal(getAddress(String(request.params[0])), getAddress(address));
  const data = typeof request.params[1] === "string" ? JSON.parse(request.params[1]) : request.params[1];
  assert.ok(data && typeof data === "object" && data.domain && data.types && data.message);
  return data as {
    domain: Record<string, unknown>;
    types: Record<string, { name: string; type: string }[]>;
    primaryType: string;
    message: Record<string, string>;
  };
}

export function minifiedUiTypedData(typed: {
  domain: unknown;
  types: unknown;
  message: unknown;
  primaryType?: string;
}) {
  return {
    domain: typed.domain,
    primaryType: "Minified",
    types: { Minified: [{ name: "digest", type: "bytes32" }] },
    message: { digest: hashTypedData(typed as never) },
  };
}

export function inspectUiRelayFees(relay: RelayParamsPayload, state: Awaited<ReturnType<FundedSession["snapshot"]>>) {
  const now = BigInt(Math.floor(Date.now() / 1000));
  assert.equal(BigInt(relay.desChainId), 42161n);
  assert.ok(BigInt(relay.deadline) > now && BigInt(relay.deadline) <= now + 3600n);
  assert.deepEqual(relay.tokenPermits, [], "Unexpected token permit");
  assert.equal(relay.eip6492SignatureWrapperHash, zeroHash, "Unexpected EIP-6492 signature wrapper");
  for (const value of Object.values(relay.externalCalls)) assert.deepEqual(value, [], "Unexpected external call");
  const token = [state.usdc, state.weth].find((t) => getAddress(t.address) === getAddress(relay.fee.feeToken));
  assert.ok(token);
  const feeUsd = (BigInt(relay.fee.feeAmount) * token.prices.maxPrice) / 10n ** BigInt(token.decimals);
  assert.ok(feeUsd > 0n && feeUsd <= USD, "Relay fee exceeds the action limit");
  assert.ok(relay.fee.feeSwapPath.length <= 1);
  for (const market of relay.fee.feeSwapPath)
    assert.equal(getAddress(market), getAddress(state.market.marketTokenAddress));
  return feeUsd + USD / 50n;
}

export async function inspectUiOneClickRelay(
  session: FundedSession,
  payload: UiRelayPayload,
  intent: UiOrderIntent,
  state: Awaited<ReturnType<FundedSession["snapshot"]>>
) {
  const inventory = session.active.inventory!;
  assert.ok(inventory.subaccount && inventory.uiSubaccountApprovalHash);
  const isDelayedCancel =
    intent.kind === "cancel" &&
    getAddress(payload.to) === getAddress(getContract(42161, "SubaccountGelatoRelayOrderChangeRouter"));
  if (!isDelayedCancel)
    assert.equal(getAddress(payload.to), getAddress(getContract(42161, "SubaccountGelatoRelayRouter")));
  const call = decodeFunctionData({ abi: getAbi(42161, "SubaccountGelatoRelayRouter"), data: payload.data });
  assert.equal(call.functionName, "batch");
  if (call.functionName !== "batch") throw new Error("Expected 1CT batch");
  const [relay, approval, account, subaccount, batch] = call.args;
  assert.equal(getAddress(account), getAddress(session.address));
  assert.equal(getAddress(subaccount), getAddress(inventory.subaccount));
  if (approval.signature === "0x") {
    assert.deepEqual(approval, {
      ...getEmptySubaccountApproval(42161, subaccount),
      shouldAdd: false,
      deadline: maxUint256,
    });
    assert.ok(await session.subaccountActive(subaccount));
  } else {
    assert.ok(!isDelayedCancel, "The order change router refuses an approval signed for the relay router");
    assert.ok("revocationCounter" in approval, "1CT approval lacks the revocation counter");
    const td = getSubaccountApprovalTypedData({
      chainId: 42161,
      subaccountAddress: approval.subaccount,
      shouldAdd: approval.shouldAdd,
      expiresAt: approval.expiresAt,
      maxAllowedCount: approval.maxAllowedCount,
      nonce: approval.nonce,
      account: session.address,
      revocationCounter: approval.revocationCounter,
    });
    assert.equal(hashTypedData(td as never), inventory.uiSubaccountApprovalHash);
    const { signature, ...unsigned } = approval;
    assert.equal(
      hashTypedData({ ...td, message: { ...unsigned, account: session.address } } as never),
      inventory.uiSubaccountApprovalHash
    );
    assert.equal(
      getAddress(await recoverTypedDataAddress({ ...minifiedUiTypedData(td), signature } as never)),
      session.address
    );
  }
  const extraFeeUsd = inspectUiRelayFees(relay as unknown as RelayParamsPayload, state);
  assert.equal(batch.updateOrderParamsList.length, 0);
  const td = getBatchTypedData({
    chainId: 42161,
    relayRouterAddress: payload.to,
    account,
    relayParams: relay as unknown as RelayParamsPayload,
    subaccountApprovalHash: hashSubaccountApproval(42161, approval),
    batchParams: {
      createOrderParams: batch.createOrderParamsList.map((orderPayload) => ({ orderPayload })),
      updateOrderParams: [],
      cancelOrderParams: batch.cancelOrderKeys.map((orderKey) => ({ orderKey })),
    } as never,
  });
  assert.equal(
    getAddress(
      await recoverTypedDataAddress({
        ...minifiedUiTypedData({ ...td, primaryType: "Batch" }),
        signature: relay.signature,
      } as never)
    ),
    getAddress(subaccount)
  );
  // Normalize only for the common guard. The original UI relay payload is what gets sent.
  const exchangeRouter = getAbi(42161, "ExchangeRouter");
  const calls: Hex[] = [];
  let value = 0n;
  for (const order of batch.createOrderParamsList) {
    assert.ok(order.addresses.receiver === zeroAddress || getAddress(order.addresses.receiver) === session.address);
    value += order.numbers.executionFee;
    calls.push(
      encodeFunctionData({
        abi: exchangeRouter,
        functionName: "sendTokens",
        args: [
          order.addresses.initialCollateralToken,
          getContract(42161, "OrderVault"),
          order.numbers.initialCollateralDeltaAmount,
        ],
      })
    );
    calls.push(
      encodeFunctionData({
        abi: exchangeRouter,
        functionName: "createOrder",
        args: [{ ...order, addresses: { ...order.addresses, receiver: session.address } }],
      })
    );
  }
  if (value)
    calls.unshift(
      encodeFunctionData({
        abi: exchangeRouter,
        functionName: "sendWnt",
        args: [getContract(42161, "OrderVault"), value],
      })
    );
  for (const key of batch.cancelOrderKeys)
    calls.push(encodeFunctionData({ abi: exchangeRouter, functionName: "cancelOrder", args: [key] }));
  const checked = inspectUiOrder(
    {
      to: getContract(42161, isDelayedCancel ? "OrderChangeRouter" : "ExchangeRouter"),
      data: encodeFunctionData({ abi: exchangeRouter, functionName: "multicall", args: [calls] }),
      value,
    },
    intent,
    {
      address: session.address,
      marketAddress: state.market.marketTokenAddress,
      usdc: state.usdc,
      weth: state.weth,
      ownedOrderKeys: session.active.ownedOrderKeys,
      express: true,
    }
  );
  return {
    extraFeeUsd,
    uiOrder: {
      createdCount: checked.createdCount,
      marketAddress: state.market.marketTokenAddress,
      sizeDeltaUsd: checked.sizeDeltaUsd.toString(),
      ...(intent.kind === "cancel" ? { cancelledKeys: intent.keys } : {}),
    },
  };
}

export const uiOneClickRemovalRefused = "Relayed 1CT removal refused; the app must retry with a wallet transaction";

// The app's signed removal is a minified digest whose relay fee comes from a live gas estimate, so the harness
// cannot bind it before signing. Every request is refused without signing and without a user rejection, which makes
// the app retry with a wallet transaction; an unexpected request is reported after that removal, not before it.
export function refuseUiOneClickRemoval(address: string) {
  let refused = false;
  let problem: string | undefined;
  const check = (request: WalletRequest) => {
    try {
      const typed = walletTypedData(request, address);
      const { domain } = typed;
      const expected = getGelatoRelayRouterDomain(42161, getContract(42161, "SubaccountGelatoRelayRouter"));
      assert.equal(domain.name, expected.name);
      assert.equal(domain.version, expected.version);
      assert.equal(Number(domain.chainId), 42161);
      assert.ok(isAddressEqual(String(domain.verifyingContract) as Address, expected.verifyingContract as Address));
      assert.equal(typed.primaryType, "Minified");
      const { EIP712Domain: _, ...types } = typed.types;
      assert.deepEqual(types, { Minified: [{ name: "digest", type: "bytes32" }] });
      assert.deepEqual(Object.keys(typed.message), ["digest"]);
      assert.match(typed.message.digest, /^0x[\da-fA-F]{64}$/);
    } catch {
      return "The app requested an unexpected signature while turning 1CT off";
    }
  };
  return {
    get refused() {
      return refused;
    },
    get problem() {
      return problem;
    },
    sign: async (request: WalletRequest): Promise<Hex> => {
      problem ??= refused ? "The app requested a second 1CT removal signature" : check(request);
      refused = true;
      throw new Error(uiOneClickRemovalRefused);
    },
  };
}
