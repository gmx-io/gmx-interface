import { act, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID, type NetworkId } from "config/chains";
import { WRAPPED_HAS_CARDS_KEY } from "config/localStorage";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { suppressConsole } from "lib/__testUtils__/_utils";
import { HttpClient } from "sdk/utils/http/http";

import { useWrappedInvite } from "../useWrappedInvite";
import sample from "./wrappedSample.json";

type Wallet = { networkId: NetworkId; evm?: string; solana?: string; isRestoring?: boolean };
type Status = "connected" | "connecting" | "disconnected" | "reconnecting";
type Session = { isPrivyReady: boolean; isWalletsReady: boolean; wallets: number; status: Status };

const wallet = vi.hoisted(() => ({}) as { current: Wallet });
vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: 42161, networkId: wallet.current.networkId }) }));
vi.mock("lib/wallets/useWallet", () => ({ default: () => ({ account: wallet.current.evm }) }));
vi.mock("lib/wallets/useIsWalletInitializing", () => ({
  useIsWalletInitializing: () => Boolean(wallet.current.isRestoring),
}));
// what Privy and wagmi report while a wallet that already approved the site is connected on load
const session = vi.hoisted(() => ({
  current: {} as Session,
  listeners: new Set<(status: Status, prevStatus: Status) => void>(),
}));
vi.mock("@privy-io/react-auth", () => ({
  usePrivy: () => ({ ready: session.current.isPrivyReady }),
  useWallets: () => ({ ready: session.current.isWalletsReady, wallets: Array(session.current.wallets).fill({}) }),
}));
vi.mock("wagmi", () => ({
  useConfig: () => ({
    subscribe: (_selector: unknown, listener: (status: Status, prevStatus: Status) => void) => {
      session.listeners.add(listener);
      return () => session.listeners.delete(listener);
    },
  }),
}));
vi.mock("lib/wallets/solanaWalletSession", () => ({
  useSolanaWalletSession: () => ({
    address: wallet.current.solana,
    isRestoring: Boolean(wallet.current.isRestoring),
  }),
}));

const TRADER = "0x4Cd80aa0CE4881Eb8679EdA1f6fbe3d89AEc0F7F";
const NO_TRADES = "0x000000000000000000000000000000000000dEaD";
const EMPTY_CARDS = "0x0d40fB7816B01b0C4e5a829aD45e76341Eef0272";
const FAILING = "0x35d6EA76e87c3CE62BBe1b1F8c7c1cE5fd3F6D0D";
const SLOW = "0x9f7198eb1b9Ccc0Eb7A07eD228d8FbC12963ea33";
const SOLANA_TRADER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";

const hiddenCards = Object.fromEntries(Object.entries(sample.cards).map(([key, c]) => [key, { ...c, show: false }]));
const DOCUMENTS: Record<string, object> = {
  [TRADER]: sample,
  [SOLANA_TRADER]: sample,
  [NO_TRADES]: { ...sample, isTrader: false },
  [EMPTY_CARDS]: { ...sample, cards: hiddenCards },
};

let isFlagOn: boolean;
let requests: string[];
let seen: ("pending" | "shown" | "hidden")[];
// the menu item reads isShown alone, so it is followed apart from the pending state
let shown: boolean[];

function mount(useInvite = useWrappedInvite) {
  const cache = new Map();
  const swrConfig = { provider: () => cache };
  const view = renderHookProbe(
    () => {
      const { isShown, isPending } = useInvite();
      const state = isPending ? "pending" : isShown ? "shown" : "hidden";
      if (seen.at(-1) !== state) seen.push(state);
      if (shown.at(-1) !== isShown) shown.push(isShown);
    },
    undefined,
    ({ children }) => (
      <MemoryRouter>
        <SWRConfig value={swrConfig}>{children}</SWRConfig>
      </MemoryRouter>
    )
  );

  return {
    ...view,
    connect: (next: Wallet) => {
      wallet.current = next;
      seen = [];
      view.rerender();
      return wait(100);
    },
  };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

suppressConsole();

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  isFlagOn = true;
  requests = [];
  seen = [];
  shown = [];
  session.current = { isPrivyReady: true, isWalletsReady: true, wallets: 0, status: "disconnected" };
  session.listeners.clear();
  vi.stubGlobal("fetch", (url: string) =>
    Promise.resolve(
      Response.json(String(url).includes("/ui-flags/v2") ? { isWrapped2026Enabled: { enabled: isFlagOn } } : [])
    )
  );
  stubWrappedApi(HttpClient);
});

// the SDK brings its own fetch
function stubWrappedApi(client: typeof HttpClient) {
  vi.spyOn(client.prototype, "fetchJson").mockImplementation((path) => {
    const address = path.split("/v1/wrapped/")[1];
    requests.push(address);
    if (address === SLOW) return new Promise(() => undefined);
    return DOCUMENTS[address] ? Promise.resolve(DOCUMENTS[address] as any) : Promise.reject(new Error("HTTP 500"));
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("asks for a wallet's cards after the first load, remembers that it has them and doesn't ask again", async () => {
  wallet.current = { networkId: ARBITRUM, evm: TRADER };
  const { unmount } = mount();
  await wait(1_900);
  expect(requests).toEqual([]);
  await wait(200);
  expect({ seen, requests }).toEqual({ seen: ["pending", "shown"], requests: [TRADER] });

  unmount();
  seen = [];
  mount();
  await wait(5_000);
  expect({ seen: seen.slice(-1), requests }).toEqual({ seen: ["shown"], requests: [TRADER] });
});

it.each<{ name: string; wallet: Wallet; states: string[]; asked: string[] }>([
  { name: "no wallet", wallet: { networkId: ARBITRUM }, states: ["pending", "shown"], asked: [] },
  {
    name: "no trades",
    wallet: { networkId: ARBITRUM, evm: NO_TRADES },
    states: ["pending", "hidden"],
    asked: [NO_TRADES],
  },
  {
    name: "no card to show",
    wallet: { networkId: ARBITRUM, evm: EMPTY_CARDS },
    states: ["pending", "hidden"],
    asked: [EMPTY_CARDS],
  },
  {
    name: "failed request",
    wallet: { networkId: ARBITRUM, evm: FAILING },
    states: ["pending", "shown"],
    asked: [FAILING],
  },
  { name: "slow request", wallet: { networkId: ARBITRUM, evm: SLOW }, states: ["pending"], asked: [SLOW] },
  { name: "wallet restoring", wallet: { networkId: ARBITRUM, isRestoring: true }, states: ["pending"], asked: [] },
  {
    name: "Solana wallet, not the EVM one",
    wallet: { networkId: SOLANA_NETWORK_ID, evm: NO_TRADES, solana: SOLANA_TRADER },
    states: ["pending", "shown"],
    asked: [SOLANA_TRADER],
  },
])("$name: $states, asked $asked, and a wallet without cards is asked again", async (row) => {
  wallet.current = row.wallet;
  const { unmount } = mount();
  await wait(5_000);
  expect({ seen, requests }).toEqual({ seen: row.states, requests: row.asked });

  unmount();
  requests = [];
  mount();
  await wait(5_000);
  expect(requests).toEqual(row.states.includes("shown") && !row.name.includes("failed") ? [] : row.asked);
});

type Step = { session?: Partial<Session>; wallet?: Wallet; ms?: number };

// the hook remembers the wallet's answer and the end of the wait for the whole page, so each case loads it afresh
async function loadFresh() {
  vi.resetModules();
  stubWrappedApi((await import("sdk/utils/http/http")).HttpClient);
  return (await import("../useWrappedInvite")).useWrappedInvite;
}

// an extension wallet: the accounts that already approved the site, or no answer at all
function inject(accounts: string[] | "no answer") {
  vi.stubGlobal("ethereum", {
    request: () => (accounts === "no answer" ? new Promise(() => undefined) : Promise.resolve(accounts)),
  });
}

async function play(steps: Step[], view: { rerender: () => void }) {
  for (const step of steps) {
    const prevStatus = session.current.status;
    session.current = { ...session.current, ...step.session };
    if (step.wallet) wallet.current = step.wallet;
    act(() => {
      if (session.current.status !== prevStatus)
        session.listeners.forEach((fn) => fn(session.current.status, prevStatus));
      view.rerender();
    });
    await wait(step.ms ?? 1_000);
  }
}

const LOADING = { isPrivyReady: false, isWalletsReady: false, wallets: 0, status: "disconnected" } as const;
const WALLET_LISTED: Step[] = [{ session: { isPrivyReady: true } }, { session: { isWalletsReady: true, wallets: 1 } }];

it.each<{
  name: string;
  accounts?: string[] | "no answer";
  wallet?: Wallet;
  steps: Step[];
  states: string[];
  shownStates: boolean[];
}>([
  {
    name: "no wallet extension",
    steps: [{ ms: 100 }],
    states: ["pending", "shown"],
    shownStates: [false, true],
  },
  {
    name: "an extension that hasn't approved the site",
    accounts: [],
    steps: [{ ms: 100 }],
    states: ["pending", "shown"],
    shownStates: [false, true],
  },
  {
    // the first step's rerender runs the effect React left pending when the flag answered
    name: "an extension that doesn't answer",
    accounts: "no answer",
    steps: [{ ms: 100 }, { ms: 900 }, { ms: 200 }],
    states: ["pending", "shown"],
    shownStates: [false, true],
  },
  {
    name: "an approved wallet without cards",
    accounts: [NO_TRADES],
    steps: [
      ...WALLET_LISTED,
      { session: { status: "connecting" } },
      { session: { status: "connected" }, wallet: { networkId: ARBITRUM, evm: NO_TRADES } },
    ],
    states: ["pending", "hidden"],
    shownStates: [false],
  },
  {
    name: "an approved wallet with cards",
    accounts: [TRADER],
    steps: [
      ...WALLET_LISTED,
      { session: { status: "connecting" } },
      { session: { status: "connected" }, wallet: { networkId: ARBITRUM, evm: TRADER } },
    ],
    states: ["pending", "shown"],
    shownStates: [false, true],
  },
  {
    name: "an approved wallet disconnected on purpose",
    accounts: [TRADER],
    steps: [...WALLET_LISTED, { session: { status: "connecting" } }, { session: { status: "disconnected" } }],
    states: ["pending", "shown"],
    shownStates: [false, true],
  },
  {
    name: "an approved wallet that fails to reconnect",
    accounts: [TRADER],
    steps: [
      { session: { isPrivyReady: true, isWalletsReady: true, wallets: 1 } },
      { session: { status: "reconnecting" } },
      { session: { status: "disconnected" } },
    ],
    states: ["pending", "shown"],
    shownStates: [false, true],
  },
  {
    name: "an approved wallet Privy never loads",
    accounts: [TRADER],
    steps: [{ ms: 9_900 }, { ms: 200 }],
    states: ["pending", "shown"],
    shownStates: [false, true],
  },
  {
    name: "an approved EVM wallet on Solana without a Solana wallet",
    accounts: [TRADER],
    wallet: { networkId: SOLANA_NETWORK_ID },
    steps: [{ ms: 100 }],
    states: ["pending", "shown"],
    shownStates: [false, true],
  },
])("ECO-101: $name while Privy loads: $states, the menu shows once at most", async (row) => {
  session.current = { ...LOADING };
  wallet.current = row.wallet ?? { networkId: ARBITRUM };
  if (row.accounts) inject(row.accounts);
  const view = mount(await loadFresh());
  await play(row.steps, view);
  expect({ seen, shown }).toEqual({ seen: row.states, shown: row.shownStates });
});

it("ECO-101: a menu mounted later keeps the first mount's 10 s wait and doesn't wait once it's over", async () => {
  session.current = { ...LOADING };
  wallet.current = { networkId: ARBITRUM };
  inject([TRADER]);
  const useInvite = await loadFresh();
  mount(useInvite).unmount();
  await wait(8_000);
  const second = mount(useInvite);
  await wait(2_100);
  expect(seen).toEqual(["pending", "shown"]);

  second.unmount();
  seen = [];
  mount(useInvite);
  await wait(0);
  expect(seen).toEqual(["shown"]);
});

it("follows a wallet switch, a disconnect and a network switch", async () => {
  wallet.current = { networkId: ARBITRUM, evm: TRADER };
  const { connect } = mount();
  await wait(5_000);
  expect(seen).toEqual(["pending", "shown"]);

  await connect({ networkId: ARBITRUM, evm: NO_TRADES });
  expect(seen).toEqual(["pending", "hidden"]);
  await connect({ networkId: ARBITRUM });
  expect(seen).toEqual(["shown"]);
  await connect({ networkId: ARBITRUM, evm: NO_TRADES });
  await connect({ networkId: SOLANA_NETWORK_ID, evm: NO_TRADES, solana: SOLANA_TRADER });
  expect(seen).toEqual(["pending", "shown"]);
  await connect({ networkId: ARBITRUM, evm: TRADER });
  expect(seen).toEqual(["shown"]);
  expect(requests).toEqual([TRADER, NO_TRADES, SOLANA_TRADER]);
});

it("asks nothing and shows nothing while the flag is off", async () => {
  isFlagOn = false;
  localStorage.setItem(JSON.stringify([WRAPPED_HAS_CARDS_KEY, TRADER]), "true");
  wallet.current = { networkId: ARBITRUM, evm: TRADER };
  const { connect } = mount();
  await wait(5_000);
  await connect({ networkId: ARBITRUM, evm: NO_TRADES });
  expect({ seen, requests }).toEqual({ seen: ["hidden"], requests: [] });
});
