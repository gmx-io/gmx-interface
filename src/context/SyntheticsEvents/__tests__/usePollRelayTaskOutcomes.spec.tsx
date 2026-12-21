import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { useLatest } from "react-use";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RelayTaskOutcome } from "lib/transactions/relayTaskStatus";
import { StatusCode } from "sdk/utils/express";

import type { PendingExpressTxnParams, RelayTaskStatus } from "../types";
import { usePollRelayTaskOutcomes } from "../usePollRelayTaskOutcomes";

const mocks = vi.hoisted(() => ({
  waitForRelayTaskOutcome: vi.fn(),
  sendTxnErrorMetric: vi.fn(),
  setPendingExpressTxns: vi.fn(),
}));

vi.mock("lib/transactions/relayTaskStatus", () => ({ waitForRelayTaskOutcome: mocks.waitForRelayTaskOutcome }));
vi.mock("lib/metrics/utils", () => ({ sendTxnErrorMetric: mocks.sendTxnErrorMetric }));

const ARBITRUM = 42161;

let statuses: { [taskId: string]: RelayTaskStatus } = {};

function TestComponent({
  pendingExpressTxns,
}: {
  pendingExpressTxns: { [key: string]: Partial<PendingExpressTxnParams> };
}) {
  const [relayTaskStatuses, setRelayTaskStatuses] = useState<{ [taskId: string]: RelayTaskStatus }>({});
  const latestRelayTaskStatuses = useLatest(relayTaskStatuses);
  statuses = relayTaskStatuses;
  usePollRelayTaskOutcomes({
    chainId: ARBITRUM,
    pendingExpressTxns,
    latestRelayTaskStatuses,
    setRelayTaskStatuses,
    setPendingExpressTxns: mocks.setPendingExpressTxns,
  });
  return null;
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const sentTxn: Partial<PendingExpressTxnParams> = { key: "txn", taskId: "task", metricId: "position:metric" };
const pendingSentTxn = { txn: sentTxn };
const pendingViewedTxn = { txn: { ...sentTxn, isViewed: true } };

describe("usePollRelayTaskOutcomes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    statuses = {};
  });
  afterEach(cleanup);

  it("leaves an operation pending when the relay reports no outcome TRD-256", async () => {
    mocks.waitForRelayTaskOutcome.mockResolvedValue(undefined);

    const view = render(<TestComponent pendingExpressTxns={pendingSentTxn} />);
    await settle();

    expect(statuses).toEqual({});
    expect(mocks.sendTxnErrorMetric).toHaveBeenCalledTimes(1);
    expect(mocks.sendTxnErrorMetric.mock.calls[0][0]).toBe("position:metric");
    expect(mocks.sendTxnErrorMetric.mock.calls[0][2]).toBe("relayer");
    expect(mocks.setPendingExpressTxns).toHaveBeenCalledTimes(1);
    const markUnknown = mocks.setPendingExpressTxns.mock.calls[0][0];
    expect(markUnknown(pendingSentTxn)).toEqual({ txn: { ...sentTxn, isRelayOutcomeUnknown: true } });
    // a txn that settled and was removed meanwhile is not brought back
    expect(markUnknown({})).toEqual({});

    // a later state write must not open a second wait window for the same task
    view.rerender(<TestComponent pendingExpressTxns={pendingViewedTxn} />);
    await settle();

    expect(mocks.waitForRelayTaskOutcome).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual({});
  });

  it("records the relay's verdict when it reports one", async () => {
    const rejected: RelayTaskOutcome = { statusCode: StatusCode.Rejected, message: "Error(InvalidSignature)" };
    mocks.waitForRelayTaskOutcome.mockResolvedValue(rejected);

    render(<TestComponent pendingExpressTxns={pendingSentTxn} />);
    await settle();

    expect(statuses).toEqual({ task: { taskId: "task", ...rejected } });
    expect(mocks.sendTxnErrorMetric).not.toHaveBeenCalled();
    expect(mocks.setPendingExpressTxns).not.toHaveBeenCalled();
  });
});
