import { update } from "@intercom/messenger-js-sdk";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getIsSolanaNetworkEnabled, setAbFlagEnabled } from "config/ab";
import { SOLANA_NETWORK_ID } from "config/chains";
import { expandDecimals } from "lib/numbers";
import graphqlFetcher from "sdk/utils/graphqlFetcher";

import SupportChatSolanaAttributes from "../SupportChatSolanaAttributes";

const mocks = vi.hoisted(() => ({
  shouldShowSupportChat: true,
  address: undefined as string | undefined,
  walletId: undefined as string | undefined,
  bootId: 1 as number | undefined,
  bootListeners: new Set<() => void>(),
  walletPortfolioUsd: undefined as bigint | undefined,
  isWalletAssetsLoading: false,
}));

vi.mock("@intercom/messenger-js-sdk", () => ({ update: vi.fn() }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: SOLANA_NETWORK_ID }) }));
vi.mock("lib/tradingErrorTracker", () => ({
  tradingErrorTracker: { setSupportChatContext: vi.fn() },
}));
vi.mock("sdk/utils/graphqlFetcher", () => ({ default: vi.fn() }));
vi.mock("domain/supportChat/useShowSupportChat", () => ({
  useShowSupportChat: () => ({ shouldShowSupportChat: mocks.shouldShowSupportChat }),
}));
vi.mock("lib/wallets/solanaWalletSession", () => ({
  useSolanaWalletSession: () => ({ address: mocks.address, walletId: mocks.walletId }),
}));
vi.mock("domain/supportChat/useSupportChat", () => ({
  getIntercomBootId: () => mocks.bootId,
  subscribeIntercomBoot: (listener: () => void) => {
    mocks.bootListeners.add(listener);
    return () => mocks.bootListeners.delete(listener);
  },
}));
vi.mock("../useGmsolWalletAssets", () => ({
  useGmsolWalletAssets: () => ({
    totalUsd: mocks.walletPortfolioUsd,
    isLoading: mocks.isWalletAssetsLoading,
  }),
}));

const OWNER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const usd20 = (usd: number) => expandDecimals(usd, 20).toString();
const usd30 = (usd: number) => expandDecimals(usd, 30);
const originalSolanaNetworkEnabled = getIsSolanaNetworkEnabled();

const CLEARED_ATTRIBUTES = {
  "Active Network": "Solana",
  "Total Volume": null,
  "Last 30d Volume": null,
  "Wallet Portfolio USD": null,
  Tier: null,
  "GMX Account Portfolio USD": null,
  "Wallet Type": null,
  "Trading Mode": null,
};

function renderWithSwrCache() {
  const config = { provider: () => new Map(), dedupingInterval: 0 };
  const wrapper = ({ children }: { children?: React.ReactNode }) => <SWRConfig value={config}>{children}</SWRConfig>;
  const view = render(<SupportChatSolanaAttributes />, { wrapper });
  return { ...view, rerender: () => view.rerender(<SupportChatSolanaAttributes />) };
}

function setBootId(nextBootId: number | undefined) {
  mocks.bootId = nextBootId;
  mocks.bootListeners.forEach((listener) => listener());
}

beforeEach(() => {
  setAbFlagEnabled("solanaNetwork", true);
  mocks.shouldShowSupportChat = true;
  mocks.address = undefined;
  mocks.walletId = undefined;
  mocks.bootId = 1;
  mocks.bootListeners.clear();
  mocks.walletPortfolioUsd = undefined;
  mocks.isWalletAssetsLoading = false;
  vi.mocked(update).mockReset();
  vi.mocked(graphqlFetcher).mockReset();
});

afterEach(() => {
  cleanup();
  setAbFlagEnabled("solanaNetwork", originalSolanaNetworkEnabled);
});

// Lifetime = a daily aggregate long before the 30-day window + today's running volume, which is also the 30-day volume.
function dailyVolumes(usd: number) {
  return { userTodayVolumeDailies: [{ timestamp: "2020-01-01T00:00:00.000000Z", todayVolume: usd20(usd) }] };
}

function currentDayVolume(usd: number) {
  return { userTodayVolumes: [{ timestamp: new Date().toISOString(), todayVolume: usd20(usd) }] };
}

describe("SupportChatSolanaAttributes", () => {
  it("clears stale Intercom attributes once on a fresh Solana boot without a wallet", () => {
    const { rerender } = renderWithSwrCache();

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(CLEARED_ATTRIBUTES);

    rerender();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("fetches a fresh volume snapshot when the same wallet reconnects in a new chat session", async () => {
    mocks.address = OWNER;
    mocks.walletId = "phantom";
    mocks.walletPortfolioUsd = usd30(1_000);

    vi.mocked(graphqlFetcher)
      .mockResolvedValueOnce(dailyVolumes(8_000))
      .mockResolvedValueOnce(currentDayVolume(2_000))
      .mockResolvedValueOnce(dailyVolumes(250_000))
      .mockResolvedValueOnce(currentDayVolume(250_000));

    const { rerender } = renderWithSwrCache();

    await waitFor(() => {
      expect(graphqlFetcher).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith({
        ...CLEARED_ATTRIBUTES,
        "Total Volume": 10_000,
        "Last 30d Volume": 2_000,
        "Wallet Portfolio USD": 1_000,
        Tier: "Retail",
      });
    });
    expect(graphqlFetcher).toHaveBeenCalledTimes(2);

    // Wallet disconnects and chat shuts down.
    mocks.shouldShowSupportChat = false;
    mocks.address = undefined;
    setBootId(undefined);
    rerender();

    // Same wallet reconnects in the same tab, starting a new Intercom boot.
    mocks.shouldShowSupportChat = true;
    mocks.address = OWNER;
    setBootId(2);
    rerender();

    await waitFor(() => {
      expect(update).toHaveBeenLastCalledWith({
        ...CLEARED_ATTRIBUTES,
        "Total Volume": 500_000,
        "Last 30d Volume": 250_000,
        "Wallet Portfolio USD": 1_000,
        Tier: "Active",
      });
    });
    // One fresh 2-query snapshot per chat session, no extra polling: per boot the portfolio first, then the volume.
    expect(graphqlFetcher).toHaveBeenCalledTimes(4);
    expect(update).toHaveBeenCalledTimes(4);
  });

  it("clears the previous wallet's attributes at boot and sends each input as it becomes available", async () => {
    mocks.address = OWNER;
    mocks.isWalletAssetsLoading = true;
    let resolveDailyVolumes: (value: unknown) => void = () => undefined;
    vi.mocked(graphqlFetcher)
      .mockImplementationOnce(() => new Promise((resolve) => (resolveDailyVolumes = resolve)))
      .mockResolvedValueOnce(currentDayVolume(2_000));

    const { rerender } = renderWithSwrCache();
    await waitFor(() => {
      expect(graphqlFetcher).toHaveBeenCalledTimes(2);
    });

    // The volume request is still open: nothing of the previous wallet or network may stay on the contact.
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(CLEARED_ATTRIBUTES);

    mocks.isWalletAssetsLoading = false;
    mocks.walletPortfolioUsd = usd30(1_000);
    rerender();
    expect(update).toHaveBeenLastCalledWith({ ...CLEARED_ATTRIBUTES, "Wallet Portfolio USD": 1_000 });

    await act(async () => {
      resolveDailyVolumes(dailyVolumes(8_000));
    });
    await waitFor(() => {
      expect(update).toHaveBeenLastCalledWith({
        ...CLEARED_ATTRIBUTES,
        "Total Volume": 10_000,
        "Last 30d Volume": 2_000,
        "Wallet Portfolio USD": 1_000,
        Tier: "Retail",
      });
    });
    expect(update).toHaveBeenCalledTimes(3);
  });
});
