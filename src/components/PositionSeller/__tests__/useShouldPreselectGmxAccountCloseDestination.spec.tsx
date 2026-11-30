import { cleanup, render } from "@testing-library/react";
import { zeroAddress } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ExpressTxnParams } from "domain/synthetics/express/types";
import type { TokensData } from "domain/tokens";
import type { BatchOrderTxnParams } from "sdk/utils/orderTransactions";

import { useShouldPreselectGmxAccountCloseDestination } from "../useShouldPreselectGmxAccountCloseDestination";

const ONE_ETH = 10n ** 18n;
const RELAYER_FEE = ONE_ETH / 10_000n;
const ORDER_PARAMS = {
  createOrderParams: [{}],
  updateOrderParams: [],
  cancelOrderParams: [],
} as unknown as BatchOrderTxnParams;

type Estimate = "canPay" | "needsApproval" | "cannotPay" | "balanceLoading" | "estimating";

const mocks = vi.hoisted(() => ({
  walletEth: undefined as bigint | undefined,
  gmxAccountEstimate: "canPay" as Estimate,
  gmxAccountOrderParams: [] as unknown[],
}));

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/utils")>()),
  useSelector: () =>
    (mocks.walletEth === undefined ? {} : { [zeroAddress]: { walletBalance: mocks.walletEth } }) as TokensData,
}));

vi.mock("domain/synthetics/express/useRelayerFeeHandler", () => ({
  useExpressOrdersParams: ({ orderParams }: { orderParams: BatchOrderTxnParams | undefined }) => {
    mocks.gmxAccountOrderParams.push(orderParams);
    return toResult(orderParams ? mocks.gmxAccountEstimate : undefined, true);
  },
}));

function toResult(estimate: Estimate | undefined, isGmxAccount: boolean) {
  if (estimate === undefined || estimate === "estimating") {
    return { expressParams: undefined, isLoading: estimate === "estimating" };
  }

  return {
    isLoading: false,
    expressParams: {
      isGmxAccount,
      gasPaymentParams: { totalRelayerFeeTokenAmount: RELAYER_FEE },
      gasPaymentValidations: {
        isValid: estimate === "canPay",
        isOutGasTokenBalance: estimate !== "canPay" && estimate !== "needsApproval",
        needGasPaymentTokenApproval: estimate === "needsApproval",
        isGasPaymentTokenBalanceLoaded: estimate !== "balanceLoading",
      },
    } as unknown as ExpressTxnParams,
  };
}

function renderPreselect(params: Parameters<typeof useShouldPreselectGmxAccountCloseDestination>[0]) {
  const result: { current?: ReturnType<typeof useShouldPreselectGmxAccountCloseDestination> } = {};

  function Probe() {
    result.current = useShouldPreselectGmxAccountCloseDestination(params);
    return null;
  }

  render(<Probe />);
  return result.current;
}

describe("useShouldPreselectGmxAccountCloseDestination TRD-216", () => {
  afterEach(cleanup);

  it.each([
    // the report: no USDC and no ETH in the wallet, the GMX Account can pay
    { wallet: "cannotPay", walletEth: 0n, gmxAccount: "canPay", preselect: true, pending: true, checksGmx: true },
    { wallet: "canPay", walletEth: 0n, gmxAccount: "canPay", preselect: false, pending: false, checksGmx: false },
    {
      wallet: "needsApproval",
      walletEth: 0n,
      gmxAccount: "canPay",
      preselect: false,
      pending: false,
      checksGmx: false,
    },
    // a wallet close falls back to Classic and pays in ETH
    {
      wallet: "cannotPay",
      walletEth: ONE_ETH,
      gmxAccount: "canPay",
      preselect: false,
      pending: false,
      checksGmx: false,
    },
    { wallet: "cannotPay", walletEth: 0n, gmxAccount: "cannotPay", preselect: false, pending: false, checksGmx: true },
    {
      wallet: "balanceLoading",
      walletEth: 0n,
      gmxAccount: "canPay",
      preselect: false,
      pending: false,
      checksGmx: false,
    },
    {
      wallet: "cannotPay",
      walletEth: undefined,
      gmxAccount: "canPay",
      preselect: false,
      pending: false,
      checksGmx: false,
    },
    {
      wallet: "cannotPay",
      walletEth: 0n,
      gmxAccount: "balanceLoading",
      preselect: false,
      pending: true,
      checksGmx: true,
    },
    { wallet: "cannotPay", walletEth: 0n, gmxAccount: "estimating", preselect: false, pending: true, checksGmx: true },
  ] as const)(
    "wallet $wallet (ETH $walletEth), GMX Account $gmxAccount: preselect $preselect, pending $pending",
    ({ wallet, walletEth, gmxAccount, preselect, pending, checksGmx }) => {
      mocks.walletEth = walletEth;
      mocks.gmxAccountEstimate = gmxAccount;
      mocks.gmxAccountOrderParams = [];

      const result = renderPreselect({
        isEnabled: true,
        orderParams: ORDER_PARAMS,
        walletExpressOrdersParams: toResult(wallet, false),
      });

      expect(result).toEqual({ shouldPreselect: preselect, isPending: pending });
      expect(mocks.gmxAccountOrderParams.at(-1)).toBe(checksGmx ? ORDER_PARAMS : undefined);
    }
  );
});
