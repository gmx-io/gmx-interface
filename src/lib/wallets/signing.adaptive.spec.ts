import { serializeErc6492Signature, zeroAddress, zeroHash } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The wallet is connected to Base, but the order is verified on Arbitrum.
 * Some EIP-7702 wallets return a signature that is only valid on the chain they were connected to,
 * so the app has to notice that and ask the user to sign a second time on Arbitrum.
 */

// `vi.hoisted` runs before the imports, so chain ids are wired into these mocks in `beforeEach` instead.
const {
  chainState,
  clientToSignerMock,
  getAccountMock,
  getAccountTypeMock,
  getPublicClientWithRpcMock,
  getWalletClientMock,
  helperToastInfoMock,
  metricsPushErrorMock,
  metricsPushEventMock,
  switchNetworkMock,
  verificationClient,
} = vi.hoisted(() => {
  const chainState = { chainId: 0 };

  return {
    chainState,
    clientToSignerMock: vi.fn(),
    getAccountMock: vi.fn(),
    getAccountTypeMock: vi.fn(),
    getPublicClientWithRpcMock: vi.fn(),
    getWalletClientMock: vi.fn(),
    helperToastInfoMock: vi.fn(),
    metricsPushErrorMock: vi.fn(),
    metricsPushEventMock: vi.fn(),
    switchNetworkMock: vi.fn(),
    verificationClient: { chain: { id: 0 }, verifyHash: vi.fn() },
  };
});

vi.mock("@wagmi/core", () => ({
  getAccount: getAccountMock,
  getChainId: () => chainState.chainId,
  getWalletClient: getWalletClientMock,
}));

vi.mock("config/chains", () => ({
  getChainName: (chainId: number) => String(chainId),
}));

vi.mock("lib/helperToast", () => ({
  helperToast: { info: helperToastInfoMock },
}));

vi.mock("lib/metrics", () => ({
  metrics: { pushError: metricsPushErrorMock, pushEvent: metricsPushEventMock },
}));

vi.mock(".", () => ({
  switchNetwork: switchNetworkMock,
}));

vi.mock("./useAccountType", () => ({
  AccountType: {
    PostEip7702EOA: 0,
    SmartAccount: 1,
    EOA: 2,
  },
  ACCOUNT_TYPE_LABELS: { 0: "postEip7702Eoa", 1: "smartAccount", 2: "eoa" },
  getAccountType: getAccountTypeMock,
}));

vi.mock("./useEthersSigner", () => ({
  clientToSigner: clientToSignerMock,
}));

vi.mock("./useWalletSessionChains", () => ({
  getConnectedWalletName: vi.fn().mockResolvedValue("Base"),
  isAccountMissingOnChain: vi.fn().mockResolvedValue(false),
}));

vi.mock("./walletConfig", () => ({
  getPublicClientWithRpc: getPublicClientWithRpcMock,
  getWagmiConfig: () => ({}),
}));

import { DAY_MS } from "lib/dates";
import { SMART_WALLET_NOT_DEPLOYED_ERROR } from "lib/errors/customErrors";
import { sleep } from "lib/sleep";
import { ARBITRUM, ARBITRUM_SEPOLIA, AVALANCHE_FUJI, SOURCE_BASE_MAINNET as BASE } from "sdk/configs/chainIds";
import { getEip6492SignatureWrapperHash, hashRelayParams, type RelayParamsPayload } from "sdk/utils/express";

import { signTypedData } from "./signing";
import { AccountType } from "./useAccountType";
import { getChainBindingState } from "./verificationChainSigning";

const ACCOUNT = "0xF5B94d808d97AEB44dE46d8997Fdc6D215fC6d60";
const SIGNATURE_FROM_BASE = `0x${"11".repeat(200)}`;
const SIGNATURE_FROM_ARBITRUM = `0x${"22".repeat(200)}`;
const SIGNATURE_OF_NOT_DEPLOYED_WALLET = serializeErc6492Signature({
  address: "0xba5ed110efdba3d005bfc882d75358acbbb85842",
  data: `0x3ffba36f${"00".repeat(32)}`,
  signature: `0x${"33".repeat(65)}`,
});

function makeRelayParams(chainId: number): RelayParamsPayload {
  return {
    oracleParams: { tokens: [], providers: [], data: [] },
    tokenPermits: [],
    externalCalls: {
      sendTokens: [],
      sendAmounts: [],
      externalCallTargets: [],
      externalCallDataList: [],
      refundTokens: [],
      refundReceivers: [],
    },
    fee: { feeToken: zeroAddress, feeAmount: 0n, feeSwapPath: [] },
    deadline: 0n,
    desChainId: BigInt(chainId),
    userNonce: 0n,
    eip6492SignatureWrapperHash: zeroHash,
  };
}

const domain = {
  name: "GmxBaseGelatoRelayRouter",
  version: "1",
  chainId: BASE,
  verifyingContract: "0xABFC734f7CFc9352AED7a97b1F6a236eae831e8A",
};

const types = {
  Test: [{ name: "value", type: "uint256" }],
};

function makeWallet(signature: string) {
  return {
    getAddress: vi.fn().mockResolvedValue(ACCOUNT),
    signMessage: vi.fn().mockResolvedValue(signature),
    provider: {
      send: vi.fn().mockResolvedValue(signature),
    },
  } as any;
}

type TestWallet = ReturnType<typeof makeWallet>;

/** How many times the app asked this wallet for a typed data signature. */
function typedDataRequestCount(wallet: TestWallet) {
  return wallet.provider.send.mock.calls.length;
}

/** Every chain the app switched to, in order. Signing on Arbitrum gives [ARBITRUM, BASE]: it switches back. */
function switchedChainIds() {
  return switchNetworkMock.mock.calls.map(([chainId]) => chainId);
}

function signOrderVerifiedOnArbitrum(wallet: TestWallet, sign = signTypedData) {
  return sign({ signer: wallet, domain, types, typedData: { value: 1n }, verificationChainId: ARBITRUM });
}

async function reloadThePage() {
  vi.resetModules();
  const { signTypedData: signTypedDataAfterReload } = await import("./signing");

  return (wallet: TestWallet) => signOrderVerifiedOnArbitrum(wallet, signTypedDataAfterReload);
}

function verificationAlwaysSucceeds() {
  verificationClient.verifyHash.mockResolvedValue(true);
}

function verificationAlwaysFails() {
  verificationClient.verifyHash.mockResolvedValue(false);
}

function verificationFailsThenSucceeds() {
  verificationClient.verifyHash.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
}

function verificationIsUnavailable() {
  verificationClient.verifyHash.mockRejectedValue(new Error("RPC unavailable"));
}

function walletRefusesToSwitchTo(refusedChainId: number) {
  switchNetworkMock.mockImplementation(async (chainId: number) => {
    if (chainId === refusedChainId) {
      throw new Error("User rejected the request");
    }

    chainState.chainId = chainId;
  });
}

function aMonthPasses() {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * DAY_MS });
}

describe("adaptive EIP-7702 signing", () => {
  let walletOnBase: TestWallet;
  let walletOnArbitrum: TestWallet;

  /** Goes through one failed signature, so the app stores that this wallet must sign on Arbitrum. */
  async function learnThatWalletNeedsArbitrum() {
    verificationFailsThenSucceeds();
    await signOrderVerifiedOnArbitrum(walletOnBase);

    verificationClient.verifyHash.mockReset();
    switchNetworkMock.mockClear();
    helperToastInfoMock.mockClear();
  }

  beforeEach(() => {
    localStorage.clear();
    chainState.chainId = BASE;
    walletOnBase = makeWallet(SIGNATURE_FROM_BASE);
    walletOnArbitrum = makeWallet(SIGNATURE_FROM_ARBITRUM);

    verificationClient.chain.id = ARBITRUM;
    getPublicClientWithRpcMock
      .mockReset()
      .mockImplementation((chainId: number) =>
        chainId === ARBITRUM ? verificationClient : { chain: { id: chainId } }
      );

    getAccountMock.mockReset().mockReturnValue({
      address: ACCOUNT,
      connector: { id: "coinbaseWalletSDK" },
    });
    getAccountTypeMock.mockReset().mockResolvedValue(AccountType.PostEip7702EOA);
    getWalletClientMock.mockReset().mockResolvedValue({});
    clientToSignerMock.mockReset().mockReturnValue(walletOnArbitrum);
    verificationClient.verifyHash.mockReset();
    switchNetworkMock.mockReset().mockImplementation(async (chainId: number) => {
      chainState.chainId = chainId;
    });
    helperToastInfoMock.mockClear();
    metricsPushErrorMock.mockClear();
    metricsPushEventMock.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not verify and does not switch chains when the wallet is already on the verification chain", async () => {
    await expect(
      signTypedData({ signer: walletOnBase, domain, types, typedData: { value: 1n }, verificationChainId: BASE })
    ).resolves.toBe(SIGNATURE_FROM_BASE);

    expect(verificationClient.verifyHash).not.toHaveBeenCalled();
    expect(switchNetworkMock).not.toHaveBeenCalled();
    expect(helperToastInfoMock).not.toHaveBeenCalled();
  });

  it("admits a guarded smart-wallet signature on its verification chain and restores the original chain", async () => {
    getAccountTypeMock.mockResolvedValue(AccountType.SmartAccount);
    const validate = (internalChainId?: number) => {
      if (chainState.chainId !== (internalChainId ?? BASE)) throw new Error("unexpected wallet chain");
    };
    await expect(
      signTypedData({
        signer: walletOnBase,
        domain,
        types,
        typedData: { value: 1n },
        verificationChainId: ARBITRUM,
        validateBeforeSign: validate,
        validateOnSwitchedChain: validate,
      })
    ).resolves.toBe(SIGNATURE_FROM_ARBITRUM);
    expect(typedDataRequestCount(walletOnBase)).toBe(0);
    expect(typedDataRequestCount(walletOnArbitrum)).toBe(1);
    expect(switchedChainIds()).toEqual([ARBITRUM, BASE]);
  });

  it("asks a not deployed smart wallet to sign again with its deployment in the relay params on 2.2.1 contracts", async () => {
    const wallet = makeWallet(SIGNATURE_OF_NOT_DEPLOYED_WALLET);
    const relayParams = makeRelayParams(ARBITRUM_SEPOLIA);
    const typedData = { relayParams: hashRelayParams(relayParams) };
    chainState.chainId = ARBITRUM_SEPOLIA;

    await expect(
      signTypedData({
        signer: wallet,
        domain,
        types: { Test: [{ name: "relayParams", type: "bytes32" }] },
        typedData,
        verificationChainId: ARBITRUM_SEPOLIA,
        relayParams,
      })
    ).resolves.toBe(SIGNATURE_OF_NOT_DEPLOYED_WALLET);

    expect(typedDataRequestCount(wallet)).toBe(2);
    expect(helperToastInfoMock).toHaveBeenCalledTimes(1);
    expect(relayParams.eip6492SignatureWrapperHash).toBe(
      getEip6492SignatureWrapperHash(SIGNATURE_OF_NOT_DEPLOYED_WALLET)
    );
    expect(typedData.relayParams).toBe(hashRelayParams(relayParams));
  });

  it("rejects a signature of a not deployed smart wallet on 2.2.1 contracts when there are no relay params", async () => {
    const wallet = makeWallet(SIGNATURE_OF_NOT_DEPLOYED_WALLET);
    chainState.chainId = ARBITRUM_SEPOLIA;

    await expect(
      signTypedData({ signer: wallet, domain, types, typedData: { value: 1n }, verificationChainId: ARBITRUM_SEPOLIA })
    ).rejects.toThrow(SMART_WALLET_NOT_DEPLOYED_ERROR);

    chainState.chainId = AVALANCHE_FUJI;

    await expect(
      signTypedData({ signer: wallet, domain, types, typedData: { value: 1n }, verificationChainId: AVALANCHE_FUJI })
    ).resolves.toBe(SIGNATURE_OF_NOT_DEPLOYED_WALLET);
  });

  it("keeps the first signature when it is valid on the verification chain", async () => {
    verificationAlwaysSucceeds();

    await expect(signOrderVerifiedOnArbitrum(walletOnBase)).resolves.toBe(SIGNATURE_FROM_BASE);

    expect(typedDataRequestCount(walletOnBase)).toBe(1);
    expect(typedDataRequestCount(walletOnArbitrum)).toBe(0);
    expect(verificationClient.verifyHash).toHaveBeenCalledTimes(1);
    expect(switchNetworkMock).not.toHaveBeenCalled();
    expect(helperToastInfoMock).not.toHaveBeenCalled();
  });

  it("asks for a second signature on Arbitrum when the first one is invalid there", async () => {
    verificationFailsThenSucceeds();

    await expect(signOrderVerifiedOnArbitrum(walletOnBase)).resolves.toBe(SIGNATURE_FROM_ARBITRUM);

    expect(switchedChainIds()).toEqual([ARBITRUM, BASE]);
    expect(typedDataRequestCount(walletOnBase)).toBe(1);
    expect(typedDataRequestCount(walletOnArbitrum)).toBe(1);
    expect(verificationClient.verifyHash).toHaveBeenCalledTimes(2);
    // The user sees one message explaining why the wallet asks to change network.
    expect(helperToastInfoMock).toHaveBeenCalledTimes(1);
  });

  it("switches to Arbitrum before the first signature once it knows the wallet needs it", async () => {
    await learnThatWalletNeedsArbitrum();

    await expect(signOrderVerifiedOnArbitrum(walletOnBase)).resolves.toBe(SIGNATURE_FROM_ARBITRUM);

    expect(switchedChainIds()).toEqual([ARBITRUM, BASE]);
    expect(typedDataRequestCount(walletOnBase)).toBe(1); // only the one from learnThatWalletNeedsArbitrum
    expect(typedDataRequestCount(walletOnArbitrum)).toBe(2);
    // Nothing to check: the signature is made on the right chain from the start.
    expect(verificationClient.verifyHash).not.toHaveBeenCalled();
    expect(helperToastInfoMock).not.toHaveBeenCalled();
  });

  it("still knows the wallet needs Arbitrum after a page reload, because the flag is in localStorage", async () => {
    await learnThatWalletNeedsArbitrum();
    const signOrderAfterReload = await reloadThePage();

    await expect(signOrderAfterReload(walletOnBase)).resolves.toBe(SIGNATURE_FROM_ARBITRUM);

    expect(switchedChainIds()).toEqual([ARBITRUM, BASE]);
    expect(verificationClient.verifyHash).not.toHaveBeenCalled();
  });

  it("keeps the first signature when the verification RPC call fails, instead of asking to sign again", async () => {
    verificationIsUnavailable();

    await expect(signOrderVerifiedOnArbitrum(walletOnBase)).resolves.toBe(SIGNATURE_FROM_BASE);

    expect(switchNetworkMock).not.toHaveBeenCalled();
    expect(typedDataRequestCount(walletOnArbitrum)).toBe(0);
    expect(metricsPushErrorMock).toHaveBeenCalledTimes(1);
  });

  it("sends the second signature anyway when it also looks invalid, and remembers that it did not help", async () => {
    verificationAlwaysFails();

    await expect(signOrderVerifiedOnArbitrum(walletOnBase)).resolves.toBe(SIGNATURE_FROM_ARBITRUM);

    expect(switchedChainIds()).toEqual([ARBITRUM, BASE]);
    expect(typedDataRequestCount(walletOnArbitrum)).toBe(1);
    expect(verificationClient.verifyHash).toHaveBeenCalledTimes(2);
    expect(metricsPushErrorMock).toHaveBeenCalledTimes(1);
    expect(getChainBindingState(ACCOUNT, ARBITRUM)).toBe("chainSwitchDoesNotHelp");
  });

  it("sends the first signature when the user declines the switch, instead of failing the order", async () => {
    verificationAlwaysFails();
    walletRefusesToSwitchTo(ARBITRUM);

    await expect(signOrderVerifiedOnArbitrum(walletOnBase)).resolves.toBe(SIGNATURE_FROM_BASE);

    expect(typedDataRequestCount(walletOnArbitrum)).toBe(0);
    expect(metricsPushErrorMock).toHaveBeenCalledTimes(1);
  });

  it("fails the order when the user rejects the second signature, instead of sending the first one", async () => {
    verificationAlwaysFails();
    walletOnArbitrum.provider.send.mockRejectedValue(new Error("User rejected the request"));

    await expect(signOrderVerifiedOnArbitrum(walletOnBase)).rejects.toThrow("User rejected the request");
  });

  it("asks for the second signature only once, when signing on Arbitrum turns out not to help", async () => {
    verificationAlwaysFails();
    await signOrderVerifiedOnArbitrum(walletOnBase);

    switchNetworkMock.mockClear();
    helperToastInfoMock.mockClear();
    verificationClient.verifyHash.mockClear();

    await expect(signOrderVerifiedOnArbitrum(walletOnBase)).resolves.toBe(SIGNATURE_FROM_BASE);

    expect(switchNetworkMock).not.toHaveBeenCalled();
    expect(verificationClient.verifyHash).not.toHaveBeenCalled();
    expect(helperToastInfoMock).not.toHaveBeenCalled();
    expect(typedDataRequestCount(walletOnArbitrum)).toBe(1);
  });

  it("tries Arbitrum again a month later, in case the check only failed because of the RPC", async () => {
    verificationAlwaysFails();
    await signOrderVerifiedOnArbitrum(walletOnBase);
    aMonthPasses();

    switchNetworkMock.mockClear();
    await expect(signOrderVerifiedOnArbitrum(walletOnBase)).resolves.toBe(SIGNATURE_FROM_ARBITRUM);

    expect(switchedChainIds()).toEqual([ARBITRUM, BASE]);
  });

  it("keeps signing on Arbitrum a month later, because that flag was learned from a signature that worked", async () => {
    await learnThatWalletNeedsArbitrum();
    aMonthPasses();

    await expect(signOrderVerifiedOnArbitrum(walletOnBase)).resolves.toBe(SIGNATURE_FROM_ARBITRUM);

    expect(switchedChainIds()).toEqual([ARBITRUM, BASE]);
    expect(verificationClient.verifyHash).not.toHaveBeenCalled();
  });

  it("stops switching chains once the wallet is a plain EOA again, because the delegation was revoked", async () => {
    await learnThatWalletNeedsArbitrum();
    const signOrderAfterReload = await reloadThePage();
    getAccountTypeMock.mockResolvedValue(AccountType.EOA);

    await signOrderAfterReload(walletOnBase);
    await vi.waitFor(() => expect(getChainBindingState(ACCOUNT, ARBITRUM)).toBeUndefined());

    switchNetworkMock.mockClear();
    await expect(signOrderAfterReload(walletOnBase)).resolves.toBe(SIGNATURE_FROM_BASE);

    expect(switchNetworkMock).not.toHaveBeenCalled();
  });

  it("looks for a revoked delegation once per session, not before every signature", async () => {
    await learnThatWalletNeedsArbitrum();
    const signOrderAfterReload = await reloadThePage();

    await signOrderAfterReload(walletOnBase);
    await sleep(0);

    getAccountTypeMock.mockResolvedValue(AccountType.EOA);
    await expect(signOrderAfterReload(walletOnBase)).resolves.toBe(SIGNATURE_FROM_ARBITRUM);
    await sleep(0);

    expect(getChainBindingState(ACCOUNT, ARBITRUM)).toBe("needsVerificationChain");
  });

  it("keeps the learned flag when the account type cannot be read, instead of forgetting on an RPC error", async () => {
    await learnThatWalletNeedsArbitrum();
    const signOrderAfterReload = await reloadThePage();
    getAccountTypeMock.mockRejectedValue(new Error("RPC unavailable"));

    await expect(signOrderAfterReload(walletOnBase)).resolves.toBe(SIGNATURE_FROM_ARBITRUM);

    expect(switchedChainIds()).toEqual([ARBITRUM, BASE]);
    await vi.waitFor(() => expect(metricsPushErrorMock).toHaveBeenCalled());
    expect(getChainBindingState(ACCOUNT, ARBITRUM)).toBe("needsVerificationChain");
  });

  it("reports both signatures to telemetry, marking the second one as a retry", async () => {
    verificationFailsThenSucceeds();

    await signOrderVerifiedOnArbitrum(walletOnBase);

    await vi.waitFor(() => expect(metricsPushEventMock).toHaveBeenCalledTimes(2));
    expect(metricsPushEventMock.mock.calls.map(([event]) => event.data.isRetryAfterInvalidSignature)).toEqual([
      false,
      true,
    ]);
    expect(metricsPushEventMock.mock.calls[0][0].data).toMatchObject({
      signaturePurpose: "Test",
      signatureKind: "erc1271",
      signatureBytes: 200,
      signingChainId: BASE,
      verificationChainId: ARBITRUM,
      didSwitchChain: false,
      accountTypeOnSigningChain: "postEip7702Eoa",
      accountTypeOnVerificationChain: "postEip7702Eoa",
      signerSource: "wallet",
    });
  });

  it("reports a signature by a key other than the connected wallet as local, since no wallet prompt was shown", async () => {
    getAccountMock.mockReturnValue({ address: "0x0000000000000000000000000000000000000002" });

    await signOrderVerifiedOnArbitrum(walletOnArbitrum);

    await vi.waitFor(() => expect(metricsPushEventMock).toHaveBeenCalledTimes(1));
    expect(metricsPushEventMock.mock.calls[0][0].data.signerSource).toBe("local");
  });
});
