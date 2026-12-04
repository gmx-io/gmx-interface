import { render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ErrorData } from "lib/errors";

import { executeMulticall } from "./executeMulticall";
import type { MulticallRequestConfig } from "./types";
import { useMulticall } from "./useMulticall";

const { reported } = vi.hoisted(() => {
  const reported: ErrorData[] = [];
  return { reported };
});

vi.mock("lib/metrics/emitMetricEvent", () => ({
  emitMetricEvent: ({ data }: { data: ErrorData }) => reported.push(data),
}));
vi.mock("./executeMulticall", () => ({ executeMulticall: vi.fn() }));
vi.mock("config/solanaNetwork", () => ({ getIsSolanaNetworkSelected: () => false }));

const SWR_CONFIG = { provider: () => new Map(), dedupingInterval: 0 };
const REQUEST: MulticallRequestConfig<any> = {
  reader: { contractAddress: "0x0000000000000000000000000000000000000001", abiId: "SyntheticsReader", calls: {} },
};

function getReportedError(stage: "request" | "execute" | "parse", account: string) {
  const fail = (): never => {
    throw new Error(`Invalid account ${account}`);
  };
  vi.mocked(executeMulticall).mockImplementation(() =>
    stage === "execute"
      ? Promise.reject(new Error(`Invalid account ${account}`))
      : Promise.resolve({ success: true, errors: {}, data: {} })
  );

  function Probe() {
    useMulticall(42161, `useMulticall.spec.${stage}.${account}`, {
      key: [],
      request: () => (stage === "request" ? fail() : REQUEST),
      parseResponse: (response) => (stage === "parse" ? fail() : response),
    });
    return null;
  }
  render(
    <SWRConfig value={SWR_CONFIG}>
      <Probe />
    </SWRConfig>
  );

  return waitFor(() => {
    const data = reported.at(-1);
    if (!data?.errorMessage?.includes(account)) {
      throw new Error("Not reported yet");
    }
    return data;
  });
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  reported.length = 0;
});

describe("useMulticall error report", () => {
  it.each([
    ["request", "multicall.request"],
    ["execute", undefined],
    ["parse", "multicall.parse"],
  ] as const)("marks a failure in the %s stage with source %s", async (stage, errorSource) => {
    expect((await getReportedError(stage, "0x2222222222222222222222222222222222222222")).errorSource).toBe(errorSource);
  });

  it("hashes the stack without the wallet in it", async () => {
    const first = await getReportedError("parse", "0x9f3A2b6C4D5e6F708192A3b4C5d6E7f8091a2B3c");
    const second = await getReportedError("parse", "0x1111111111111111111111111111111111111abc");

    expect(first.errorStackHash).toBe(second.errorStackHash);
  });
});
