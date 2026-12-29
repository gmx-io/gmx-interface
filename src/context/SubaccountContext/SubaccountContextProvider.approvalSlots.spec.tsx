import { act, cleanup, render } from "@testing-library/react";
import { zeroHash } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOURCE_BASE_MAINNET, SOURCE_BSC_MAINNET, type SourceChainId } from "config/chains";
import { getSubaccountApprovalKey, getSubaccountConfigKey } from "config/localStorage";
import { markSubaccountApprovalSent } from "domain/synthetics/subaccount/sentSubaccountApproval";
import {
  deserializeSubaccountApproval,
  serializeSubaccountApproval,
} from "domain/synthetics/subaccount/subaccountApprovalStorage";
import { helperToast } from "lib/helperToast";
import { getContract } from "sdk/configs/contracts";
import { SUBACCOUNT_ORDER_ACTION } from "sdk/configs/dataStore";
import { ZERO_DATA } from "sdk/utils/hash";
import type { SignedSubaccountApproval, SubaccountOnchainData } from "sdk/utils/subaccount";

import { SubaccountContextProvider, useSubaccountContext } from "./SubaccountContextProvider";
import type { SubaccountState } from "./SubaccountContextProvider";

const { mocks, chainState, walletState, onchainState, ACCOUNT, CHAIN_ID, SUBACCOUNT_ADDRESS, OLD_SUBACCOUNT_ADDRESS } =
  vi.hoisted(() => ({
    mocks: {
      getInitialSubaccountApproval: vi.fn(),
      signUpdatedSubaccountSettings: vi.fn(),
      getSubaccountOnchainData: vi.fn(),
      getSubaccountApprovalNonceForProvider: vi.fn(),
      refreshSubaccountData: vi.fn(),
    },
    chainState: { current: { chainId: 42161, srcChainId: undefined as number | undefined } },
    walletState: { account: "0x1234567890123456789012345678901234567890" },
    onchainState: { current: undefined as unknown },
    ACCOUNT: "0x1234567890123456789012345678901234567890",
    CHAIN_ID: 42161,
    SUBACCOUNT_ADDRESS: "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa",
    OLD_SUBACCOUNT_ADDRESS: "0xBbbBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbbBBbB",
  }));

vi.mock("context/SyntheticsStateContext/selectors/expressSelectors", () => ({
  selectExpressGlobalParams: () => undefined,
  selectGmxAccountGasPaymentToken: () => undefined,
}));

vi.mock("context/SyntheticsStateContext/selectors/tradeboxSelectors", () => ({
  selectTradeboxIsFromTokenGmxAccount: () => false,
}));

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useCalcSelector: () => () => false,
}));

vi.mock("context/TokenPermitsContext/TokenPermitsContextProvider", () => ({ useTokenPermitsContext: () => ({}) }));

vi.mock("domain/synthetics/subaccount", () => ({
  removeSubaccountExpressTxn: vi.fn(),
  removeSubaccountWalletTxn: vi.fn(),
}));

vi.mock("domain/synthetics/subaccount/useSubaccountOnchainData", () => ({
  useSubaccountOnchainData: () => ({
    subaccountData: onchainState.current,
    refreshSubaccountData: mocks.refreshSubaccountData,
  }),
}));

vi.mock("domain/synthetics/subaccount/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getInitialSubaccountApproval: mocks.getInitialSubaccountApproval,
  getSubaccountSigner: vi.fn(() => ({})),
  signUpdatedSubaccountSettings: mocks.signUpdatedSubaccountSettings,
  getSubaccountOnchainData: mocks.getSubaccountOnchainData,
  getSubaccountApprovalNonceForProvider: mocks.getSubaccountApprovalNonceForProvider,
}));

vi.mock("lib/chains", () => ({
  useChainId: () => chainState.current,
}));

vi.mock("lib/helperToast", () => ({
  helperToast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("lib/metrics", () => ({
  metrics: {
    pushError: vi.fn(),
    pushEvent: vi.fn(),
  },
}));

vi.mock("lib/rpc", () => ({
  useJsonRpcProvider: () => ({ provider: {} }),
}));

vi.mock("lib/wallets/useEthersSigner", () => ({
  useEthersSigner: () => ({ address: ACCOUNT, provider: {} }),
}));

vi.mock("lib/wallets/useWallet", () => ({
  default: () => ({ account: walletState.account }),
}));

vi.mock("components/StatusNotification/StatusNotification", () => ({
  StatusNotification: () => null,
}));

vi.mock("components/TransactionStatus/TransactionStatus", () => ({
  TransactionStatus: () => null,
}));

const gelatoRouterAddress = getContract(ARBITRUM, "SubaccountGelatoRelayRouter");
const multichainRouterAddress = getContract(ARBITRUM, "MultichainSubaccountRouter");

const MULTICHAIN_APPROVAL_NONCE = 7n;

const configKey = JSON.stringify(getSubaccountConfigKey(CHAIN_ID, ACCOUNT));

function approvalSlotKey(srcChainId: SourceChainId | undefined): string {
  return JSON.stringify(getSubaccountApprovalKey(CHAIN_ID, ACCOUNT, srcChainId));
}

function seedConfig() {
  localStorage.setItem(
    configKey,
    JSON.stringify({ version: 2, address: SUBACCOUNT_ADDRESS, privateKey: "encrypted-private-key", isNew: true })
  );
}

function createOnchainData(overrides: Partial<SubaccountOnchainData> = {}): SubaccountOnchainData {
  return {
    active: false,
    maxAllowedCount: 10n,
    currentActionsCount: 0n,
    expiresAt: 9999999999n,
    approvalNonce: 5n,
    multichainApprovalNonce: MULTICHAIN_APPROVAL_NONCE,
    integrationId: zeroHash,
    revocationCounter: 0n,
    ...overrides,
  };
}

function createApproval(overrides: Partial<SignedSubaccountApproval> = {}): SignedSubaccountApproval {
  return {
    subaccount: SUBACCOUNT_ADDRESS,
    shouldAdd: true,
    expiresAt: 9999999999n,
    maxAllowedCount: 10n,
    actionType: SUBACCOUNT_ORDER_ACTION,
    nonce: MULTICHAIN_APPROVAL_NONCE,
    deadline: 9999999999n,
    desChainId: BigInt(CHAIN_ID),
    signature: "0x01",
    signedAt: 1000,
    integrationId: zeroHash,
    revocationCounter: 0n,
    eip6492SignatureWrapperHash: zeroHash,
    subaccountRouterAddress: multichainRouterAddress,
    signatureChainId: SOURCE_BASE_MAINNET,
    ...overrides,
  };
}

function seedSlot(srcChainId: SourceChainId | undefined, approval: SignedSubaccountApproval) {
  localStorage.setItem(approvalSlotKey(srcChainId), serializeSubaccountApproval(approval));
}

function readSlot(srcChainId: SourceChainId | undefined): SignedSubaccountApproval | undefined {
  const stored = localStorage.getItem(approvalSlotKey(srcChainId));
  return stored === null ? undefined : deserializeSubaccountApproval(stored);
}

function setup() {
  const captured: { current: SubaccountState } = { current: undefined as unknown as SubaccountState };

  function TestComponent() {
    captured.current = useSubaccountContext();
    return null;
  }

  const view = render(
    <SubaccountContextProvider>
      <TestComponent />
    </SubaccountContextProvider>
  );

  const rerenderProvider = () => {
    view.rerender(
      <SubaccountContextProvider>
        <TestComponent />
      </SubaccountContextProvider>
    );
  };

  return { captured, rerenderProvider };
}

describe("SubaccountContextProvider approval slots", () => {
  beforeEach(() => {
    chainState.current = { chainId: CHAIN_ID, srcChainId: undefined };
    walletState.account = ACCOUNT;
    onchainState.current = createOnchainData();
    seedConfig();
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("reads the approval of the current signing context and re-resolves it on a context switch", () => {
    seedSlot(SOURCE_BASE_MAINNET, createApproval({ signatureChainId: SOURCE_BASE_MAINNET }));
    chainState.current = { chainId: CHAIN_ID, srcChainId: SOURCE_BASE_MAINNET };

    const { captured, rerenderProvider } = setup();

    expect(captured.current.subaccount?.signedApproval.signatureChainId).toBe(SOURCE_BASE_MAINNET);
    expect(captured.current.subaccount?.signerChainId).toBe(SOURCE_BASE_MAINNET);

    chainState.current = { chainId: CHAIN_ID, srcChainId: SOURCE_BSC_MAINNET };
    rerenderProvider();

    expect(captured.current.subaccount?.signerChainId).toBe(SOURCE_BSC_MAINNET);
    expect(captured.current.subaccount?.signedApproval.signatureChainId).toBe(SOURCE_BASE_MAINNET);
  });

  it("does not attach another context's approval once the subaccount is active on-chain", () => {
    seedSlot(SOURCE_BASE_MAINNET, createApproval({ signatureChainId: SOURCE_BASE_MAINNET }));
    onchainState.current = createOnchainData({ active: true });
    chainState.current = { chainId: CHAIN_ID, srcChainId: SOURCE_BSC_MAINNET };

    const { captured } = setup();

    expect(captured.current.subaccount).toBeDefined();
    expect(captured.current.subaccount?.signedApproval.signature).toBe(ZERO_DATA);
  });

  it("migrates a source-context approval out of the legacy single slot on mount", () => {
    seedSlot(undefined, createApproval({ signatureChainId: SOURCE_BASE_MAINNET }));
    chainState.current = { chainId: CHAIN_ID, srcChainId: SOURCE_BASE_MAINNET };

    const { captured } = setup();

    expect(readSlot(SOURCE_BASE_MAINNET)?.signatureChainId).toBe(SOURCE_BASE_MAINNET);
    expect(localStorage.getItem(approvalSlotKey(undefined))).toBeNull();
    expect(captured.current.subaccount?.signedApproval.signatureChainId).toBe(SOURCE_BASE_MAINNET);
  });

  it("keeps a settlement-context approval in the legacy slot on mount", () => {
    const settlementApproval = createApproval({
      signatureChainId: ARBITRUM,
      subaccountRouterAddress: gelatoRouterAddress,
      nonce: 5n,
    });
    seedSlot(undefined, settlementApproval);

    const { captured } = setup();

    expect(readSlot(undefined)?.signatureChainId).toBe(ARBITRUM);
    expect(captured.current.subaccount?.signedApproval.signatureChainId).toBe(ARBITRUM);
  });

  it("re-signing for the current context writes into its own slot and keeps the other context's approval", async () => {
    seedSlot(SOURCE_BASE_MAINNET, createApproval({ signatureChainId: SOURCE_BASE_MAINNET, signedAt: 1000 }));
    chainState.current = { chainId: CHAIN_ID, srcChainId: SOURCE_BSC_MAINNET };

    const bscApproval = createApproval({ signatureChainId: SOURCE_BSC_MAINNET, signedAt: 2000 });
    mocks.signUpdatedSubaccountSettings.mockResolvedValue(bscApproval);

    const { captured } = setup();

    expect(captured.current.subaccount?.signedApproval.signatureChainId).toBe(SOURCE_BASE_MAINNET);

    let result: boolean | undefined;
    await act(async () => {
      result = await captured.current.updateSubaccountSettings({});
    });

    expect(result).toBe(true);
    expect(readSlot(SOURCE_BSC_MAINNET)?.signatureChainId).toBe(SOURCE_BSC_MAINNET);
    expect(readSlot(SOURCE_BASE_MAINNET)?.signatureChainId).toBe(SOURCE_BASE_MAINNET);
    expect(captured.current.subaccount?.signedApproval.signatureChainId).toBe(SOURCE_BSC_MAINNET);
  });

  describe("limits saved while an approval is on its way TRD-354", () => {
    const sentApproval = createApproval({
      signatureChainId: ARBITRUM,
      subaccountRouterAddress: gelatoRouterAddress,
      nonce: 5n,
      maxAllowedCount: 400n,
    });
    const limitsApproval = { ...sentApproval, signature: "0x02", maxAllowedCount: 55n, isLimitsUpdate: true };

    async function saveLimits(
      { captured }: Pick<ReturnType<typeof setup>, "captured"> = setup(),
      nextIsGmxAccount = false
    ) {
      let result: boolean | undefined;
      await act(async () => {
        result = await captured.current.updateSubaccountSettings({ nextRemainigActions: 55n, nextIsGmxAccount });
      });

      return result;
    }

    beforeEach(() => {
      onchainState.current = createOnchainData({ maxAllowedCount: 0n, expiresAt: 0n });
      seedSlot(undefined, sentApproval);
    });

    it("signs them only after that approval has landed", async () => {
      const landedData = createOnchainData({ active: true, maxAllowedCount: 400n, approvalNonce: 6n });
      mocks.getSubaccountOnchainData.mockResolvedValueOnce(onchainState.current).mockResolvedValue(landedData);
      mocks.signUpdatedSubaccountSettings.mockResolvedValue({ ...limitsApproval, nonce: 6n });
      markSubaccountApprovalSent(sentApproval);

      expect(await saveLimits()).toBe(true);

      expect(mocks.signUpdatedSubaccountSettings).toHaveBeenCalledTimes(1);
      const { subaccount } = mocks.signUpdatedSubaccountSettings.mock.calls[0][0];
      expect(subaccount.onchainData).toBe(landedData);
      expect(subaccount.signedApproval.signature).toBe(ZERO_DATA);
      expect(readSlot(undefined)).toMatchObject({ nonce: 6n, maxAllowedCount: 55n, isLimitsUpdate: true });
    });

    it.each([
      {
        change: "One-Click is switched off in another tab",
        apply: () => localStorage.removeItem(configKey),
      },
      {
        change: "the account changes",
        apply: () => {
          walletState.account = OLD_SUBACCOUNT_ADDRESS;
        },
      },
      {
        change: "the network changes",
        apply: () => {
          chainState.current = { chainId: CHAIN_ID, srcChainId: SOURCE_BASE_MAINNET };
        },
      },
    ])("does not open the wallet when $change during the wait", async ({ apply }) => {
      const view = setup();
      mocks.getSubaccountOnchainData.mockImplementation(async () => {
        apply();
        view.rerenderProvider();
        return createOnchainData({ active: true, maxAllowedCount: 400n, approvalNonce: 6n });
      });
      markSubaccountApprovalSent(sentApproval);

      expect(await saveLimits(view)).toBe(false);
      expect(mocks.signUpdatedSubaccountSettings).not.toHaveBeenCalled();
      expect(readSlot(undefined)?.signature).toBe(sentApproval.signature);
    });

    it.each([
      { name: "wallet", isGmxAccount: false },
      { name: "GMX Account", isGmxAccount: true },
    ])("asks to sign the same limits again when it lands while the wallet is open: $name", async ({ isGmxAccount }) => {
      mocks.getSubaccountApprovalNonceForProvider.mockResolvedValue(6n);
      mocks.signUpdatedSubaccountSettings
        .mockResolvedValueOnce(limitsApproval)
        .mockResolvedValueOnce({ ...limitsApproval, signature: "0x03", nonce: 6n });

      expect(await saveLimits(setup(), isGmxAccount)).toBe(true);

      expect(mocks.getSubaccountApprovalNonceForProvider).toHaveBeenCalledWith(
        CHAIN_ID,
        expect.objectContaining({ address: ACCOUNT }),
        isGmxAccount
      );

      expect(mocks.signUpdatedSubaccountSettings).toHaveBeenCalledTimes(2);
      expect(mocks.signUpdatedSubaccountSettings.mock.calls[1][0]).toMatchObject({
        subaccount: { signedApproval: limitsApproval },
        nextRemainigActions: undefined,
        nextRemainingSeconds: undefined,
      });
      expect(readSlot(undefined)).toMatchObject({ signature: "0x03", nonce: 6n });
    });

    it("does not ask to sign them again when One-Click is switched off while the wallet is open", async () => {
      mocks.getSubaccountApprovalNonceForProvider.mockResolvedValue(6n);
      mocks.signUpdatedSubaccountSettings.mockImplementationOnce(async () => {
        localStorage.removeItem(configKey);
        return limitsApproval;
      });

      expect(await saveLimits()).toBe(false);
      expect(mocks.signUpdatedSubaccountSettings).toHaveBeenCalledTimes(1);
      expect(readSlot(undefined)?.signature).toBe(sentApproval.signature);
    });

    it("does not save them when the trader rejects the second signature", async () => {
      mocks.getSubaccountApprovalNonceForProvider.mockResolvedValue(6n);
      mocks.signUpdatedSubaccountSettings
        .mockResolvedValueOnce(limitsApproval)
        .mockRejectedValueOnce(new Error("User rejected the request."));

      expect(await saveLimits()).toBe(false);
      expect(readSlot(undefined)?.signature).toBe(sentApproval.signature);
    });

    it.each([
      { name: "the nonce is the same", readNonce: () => Promise.resolve(5n) },
      { name: "the nonce can't be read", readNonce: () => Promise.reject(new Error("rpc is down")) },
    ])("asks for one signature when $name", async ({ readNonce }) => {
      mocks.getSubaccountApprovalNonceForProvider.mockImplementation(readNonce);
      mocks.signUpdatedSubaccountSettings.mockResolvedValue(limitsApproval);

      expect(await saveLimits()).toBe(true);
      expect(mocks.signUpdatedSubaccountSettings).toHaveBeenCalledTimes(1);
      expect(readSlot(undefined)?.signature).toBe("0x02");
    });

    it("reports a failure and keeps the old limits when the storage is full", async () => {
      mocks.getSubaccountApprovalNonceForProvider.mockResolvedValue(5n);
      mocks.signUpdatedSubaccountSettings.mockResolvedValue(limitsApproval);
      const view = setup();
      const setItemSpy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
        throw new DOMException("Storage full", "QuotaExceededError");
      });

      const result = await saveLimits(view);
      setItemSpy.mockRestore();

      expect(result).toBe(false);
      expect(helperToast.success).not.toHaveBeenCalled();
      expect(helperToast.error).toHaveBeenCalledTimes(1);
      expect(readSlot(undefined)?.signature).toBe(sentApproval.signature);
      expect(view.captured.current.subaccount?.signedApproval.maxAllowedCount).toBe(400n);
    });

    it("keeps them when the contract refuses their approval", () => {
      seedSlot(undefined, limitsApproval);
      onchainState.current = createOnchainData({ active: true, maxAllowedCount: 400n, approvalNonce: 6n });

      const { captured } = setup();

      let result: boolean | undefined;
      act(() => {
        result = captured.current.invalidateSubaccountApproval(limitsApproval);
      });

      expect(result).toBe(true);
      expect(readSlot(undefined)?.signature).toBe("0x02");
      expect(captured.current.subaccount?.signedApproval.maxAllowedCount).toBe(55n);
    });

    it("puts them before an older approval of the network the trader switches to", () => {
      seedSlot(undefined, limitsApproval);
      seedSlot(SOURCE_BASE_MAINNET, createApproval({ signedAt: 500, maxAllowedCount: 400n }));
      chainState.current = { chainId: CHAIN_ID, srcChainId: SOURCE_BASE_MAINNET };

      const { captured } = setup();

      expect(captured.current.subaccount?.signedApproval.signature).toBe("0x02");
    });
  });

  it.each([
    { slot: undefined, signatureChainId: ARBITRUM, storedSignature: "0x01", isRemoved: true },
    { slot: SOURCE_BASE_MAINNET, signatureChainId: SOURCE_BASE_MAINNET, storedSignature: "0x01", isRemoved: true },
    { slot: undefined, signatureChainId: ARBITRUM, storedSignature: "0x02", isRemoved: false },
  ] as const)(
    "removes a stored approval only when it is the one rejected for an outdated nonce FEDEV-3297 (%o)",
    ({ slot, signatureChainId, storedSignature, isRemoved }) => {
      const approvalWith = (signature: string) =>
        createApproval({
          signatureChainId,
          signature,
          ...(slot === undefined ? { subaccountRouterAddress: gelatoRouterAddress, nonce: 5n } : {}),
        });
      seedSlot(slot, approvalWith(storedSignature));

      const { captured } = setup();

      let result: boolean | undefined;
      act(() => {
        result = captured.current.invalidateSubaccountApproval(approvalWith("0x01"));
      });

      expect(result).toBe(isRemoved);
      expect(readSlot(slot)?.signature).toBe(isRemoved ? undefined : storedSignature);
    }
  );

  it("ignores stored approvals of another subaccount address", () => {
    seedSlot(
      SOURCE_BASE_MAINNET,
      createApproval({ signatureChainId: SOURCE_BASE_MAINNET, subaccount: OLD_SUBACCOUNT_ADDRESS })
    );
    chainState.current = { chainId: CHAIN_ID, srcChainId: SOURCE_BASE_MAINNET };

    const { captured } = setup();

    expect(captured.current.subaccount).toBeUndefined();
  });
});
