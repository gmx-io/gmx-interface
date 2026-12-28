import { createWalletClient, custom } from "viem";
import { describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { parseError } from "lib/errors";
import { METRIC_EVENT_DISPATCH_NAME } from "lib/metrics/emitMetricEvent";
import { getViemChain } from "sdk/configs/chains";

import { clientToSigner } from "./useEthersSigner";

describe("clientToSigner", () => {
  it("PRO-4596 cancels a stale queued signature without affecting another signer", async () => {
    const account = "0x1111111111111111111111111111111111111111";
    const signature = "0x" + "11".repeat(65);
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return "0xa4b1";
      if (method === "eth_signTypedData_v4") return signature;
      throw new Error(`Unexpected request: ${method}`);
    });
    const client = createWalletClient({
      account,
      chain: getViemChain(ARBITRUM),
      transport: custom({ request }, { retryCount: 0 }),
    });
    let current = true;
    const signer = clientToSigner(client, account, () => {
      if (!current) throw new Error("Withdrawal changed");
    });
    const otherSigner = clientToSigner(client, account);
    const params = [account, JSON.stringify({ message: { amount: "200000" } })];

    try {
      const pending = signer.provider.send("eth_signTypedData_v4", params);
      current = false;

      await expect(pending).rejects.toThrow("Withdrawal changed");
      expect(request.mock.calls.filter(([args]) => args.method === "eth_signTypedData_v4")).toHaveLength(0);

      await expect(otherSigner.provider.send("eth_signTypedData_v4", params)).resolves.toBe(signature);
      current = true;
      await expect(signer.provider.send("eth_signTypedData_v4", params)).resolves.toBe(signature);
      expect(request.mock.calls.filter(([args]) => args.method === "eth_signTypedData_v4")).toHaveLength(2);
    } finally {
      signer.provider.destroy();
      otherSigner.provider.destroy();
    }
  });

  it.each([
    ["null", null, { errorMessage: "Unknown error" }],
    ["undefined", undefined, { errorMessage: "Unknown error" }],
    ["an empty object", {}, { errorMessage: "Unknown error" }],
    ["a code without text", { code: -32603 }, { errorMessage: "Unknown error" }],
    ["a user rejection without text", { code: 4001 }, { isUserRejectedError: true }],
    ["text", { code: -32000, message: "wallet text" }, { errorMessage: expect.stringContaining("wallet text") }],
    ["a string", "wallet text", { errorMessage: expect.stringContaining("wallet text") }],
    [
      "text only in data",
      { code: -32603, data: { message: "wallet text" } },
      { errorMessage: expect.stringContaining("wallet text") },
    ],
    // WalletConnect SignClient reads `error.message` in its catch, so an empty rejection reaches the app as a TypeError
    [
      "a WebKit crash on an empty error",
      new TypeError("null is not an object (evaluating 'r.message')"),
      { errorMessage: "Unknown error" },
    ],
    [
      "a V8 crash on an empty error",
      new TypeError("Cannot read properties of null (reading 'message')"),
      { errorMessage: "Unknown error" },
    ],
    [
      "a SpiderMonkey crash on an empty error",
      new TypeError(`can't access property "message", r is null`),
      { errorMessage: "Unknown error" },
    ],
  ])("TRD-33 TRD-360 parses the error when the wallet rejects with %s", async (_, rejection, expected) => {
    const account = "0x1111111111111111111111111111111111111111";
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return "0xa4b1";
      throw rejection;
    });
    const client = createWalletClient({
      account,
      chain: getViemChain(ARBITRUM),
      transport: custom({ request }, { retryCount: 0 }),
    });
    const signer = clientToSigner(client, account);
    const metricEvents: unknown[] = [];
    const onMetricEvent = (event: Event) => metricEvents.push((event as CustomEvent).detail);
    globalThis.addEventListener(METRIC_EVENT_DISPATCH_NAME, onMetricEvent);

    try {
      const error = await signer.provider.send("eth_sendTransaction", [{ from: account, to: account }]).catch((e) => e);

      expect(parseError(error)).toMatchObject(expected);
      expect(metricEvents).toEqual(
        rejection instanceof TypeError
          ? [{ event: "wallet.emptyErrorCrash", isError: false, data: { method: "eth_sendTransaction" } }]
          : []
      );
    } finally {
      globalThis.removeEventListener(METRIC_EVENT_DISPATCH_NAME, onMetricEvent);
      signer.provider.destroy();
    }
  });
});
