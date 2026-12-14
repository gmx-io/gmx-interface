import { describe, expect, it, vi } from "vitest";

import { Multicall } from "./Multicall";

vi.mock("./Multicall", () => ({ Multicall: { getInstance: vi.fn() } }));

const sendToWorker = (data: object) => self.dispatchEvent(new MessageEvent("message", { data }));

describe("multicall worker TRD-254", () => {
  it("stops a request the main thread escaped and posts nothing for it", async () => {
    const signals: Record<string, AbortSignal> = {};
    const call = vi.fn(
      (providerUrls: unknown, request: { id: string }, isLargeAccount: boolean, debugState: unknown, signal) => {
        signals[request.id] = signal;

        return request.id === "kept"
          ? Promise.resolve({ success: true })
          : new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      }
    );
    vi.mocked(Multicall.getInstance).mockResolvedValue({ call } as unknown as Multicall);
    const postMessage = vi.spyOn(globalThis, "postMessage").mockImplementation(() => undefined);

    await import("./multicall.worker");

    sendToWorker({ id: "multicall-1", request: { id: "escaped" } });
    sendToWorker({ id: "multicall-2", request: { id: "kept" } });
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2));

    sendToWorker({ id: "multicall-1", isCancel: true });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(signals.escaped.aborted).toBe(true);
    expect(signals.kept.aborted).toBe(false);
    expect(postMessage.mock.calls).toEqual([[{ id: "multicall-2", result: { success: true } }]]);
  });
});
