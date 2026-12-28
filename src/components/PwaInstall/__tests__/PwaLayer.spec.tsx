import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, AVALANCHE } from "config/chains";
import type { NotificationsStatus } from "context/NotificationsContext/NotificationsContextProvider";

import { PwaLayer } from "../PwaLayer";
import { resetPwaState } from "../pwaStore";

const { mocks, ACCOUNT, OTHER_ACCOUNT } = vi.hoisted(() => ({
  mocks: {
    account: "",
    chainId: 42161,
    pathname: "/earn",
    status: "notAsked" as NotificationsStatus,
    history: undefined as string[] | undefined,
    query: vi.fn(),
    events: [] as { account: string; orderKey: string; sizeInUsd: bigint; sizeDeltaUsd: bigint }[],
    turnOn: vi.fn(),
    openSettingsTab: vi.fn(),
  },
  ACCOUNT: "0x52908400098527886E0F7030069857D2E4169EE7",
  OTHER_ACCOUNT: "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
}));

vi.mock("../usePwaEnvironment", () => ({
  usePwaEnvironment: () => ({ platform: "android-chrome", isInstalled: false, account: mocks.account }),
}));
vi.mock("../pwaPlatform", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getIsPwaInstallUiEnabled: () => false,
}));
vi.mock("../useIsToastVisible", () => ({ useIsToastVisible: () => false }));
vi.mock("../InstallSheet", () => ({ InstallSheet: () => null }));
vi.mock("../PwaCards", () => ({
  CopyLinkCard: () => null,
  InstallCard: () => null,
  WelcomeBanner: () => null,
  WelcomeCard: () => null,
  NotificationsOfferCard: ({ isTurningOn, onTurnOn }: { isTurningOn?: boolean; onTurnOn: () => void }) => (
    <button onClick={onTurnOn}>{isTurningOn ? "turning on" : "offer"}</button>
  ),
  NotificationsOnCard: () => <div>on card</div>,
}));
vi.mock("context/NotificationsContext/NotificationsContextProvider", () => ({
  useNotificationsContext: () => ({ status: mocks.status, turnOn: mocks.turnOn }),
}));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => ({ openSettingsTab: mocks.openSettingsTab }),
}));
vi.mock("context/SyntheticsEvents/SyntheticsEventsProvider", () => ({
  useSyntheticsEvents: () => ({ positionIncreaseEvents: mocks.events }),
}));
vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: mocks.chainId, networkId: mocks.chainId }) }));
vi.mock("react-router-dom", () => ({ useLocation: () => ({ pathname: mocks.pathname }) }));
vi.mock("lib/pwa/blockAutoReload", () => ({ useIsAutoReloadBlocked: () => false }));
vi.mock("domain/supportChat/clipNotificationFrame", () => ({ useIsSupportChatPopupVisible: () => false }));
vi.mock("lib/indexers/clients", () => ({ getEvmEnvioGraphClient: () => ({ query: mocks.query }) }));

const USD = 10n ** 30n;

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function renderLayer() {
  const swrConfig = { provider: () => new Map() };
  const layer = () => (
    <SWRConfig value={swrConfig}>
      <PwaLayer />
    </SWRConfig>
  );
  const view = render(layer());
  await wait(100);

  const rerender = async () => {
    view.rerender(layer());
    await wait(100);
  };

  const open = (orderKey: string, { account = ACCOUNT, sizeInUsd = 10n * USD } = {}) => {
    mocks.events = [...mocks.events, { account, orderKey, sizeInUsd, sizeDeltaUsd: 10n * USD }];
    return rerender();
  };

  const setStatus = (status: NotificationsStatus) => {
    mocks.status = status;
    return rerender();
  };

  const goTo = (pathname: string) => {
    mocks.pathname = pathname;
    return rerender();
  };

  return { open, setStatus, goTo, rerender };
}

async function setTabVisible(isVisible: boolean) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(isVisible ? "visible" : "hidden");
  fireEvent(document, new Event("visibilitychange"));
  await wait(100);
}

const isOfferShown = () => screen.queryByRole("button", { name: "offer" }) !== null;

describe("PwaLayer notifications offer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetPwaState();
    mocks.account = ACCOUNT;
    mocks.chainId = ARBITRUM;
    mocks.pathname = "/earn";
    mocks.status = "notAsked";
    mocks.history = ["0x01", "0x02", "0x03"];
    mocks.events = [];
    mocks.query.mockReset().mockImplementation(async () => {
      if (!mocks.history) return new Promise(() => undefined);
      const size = (10n * USD).toString();
      return {
        data: {
          positionChanges: mocks.history.map((orderKey) => ({ orderKey, sizeInUsd: size, sizeDeltaUsd: size })),
        },
      };
    });
    mocks.turnOn.mockReset();
    mocks.openSettingsTab.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("shows the offer at the 5th opening, not the 4th", async () => {
    const { open } = await renderLayer();

    await open("0x04");
    expect(isOfferShown()).toBe(false);

    await open("0x05");
    expect(isOfferShown()).toBe(true);
  });

  it("counts an opening the history already has once", async () => {
    mocks.history = ["0x01", "0x02", "0x03", "0x04"];
    const { open } = await renderLayer();

    await open("0x04");

    expect(isOfferShown()).toBe(false);
  });

  it("stays hidden while the count loads", async () => {
    mocks.history = undefined;
    mocks.pathname = "/trade";
    const { open } = await renderLayer();

    for (const orderKey of ["0x01", "0x02", "0x03", "0x04", "0x05"]) {
      await open(orderKey);
    }

    expect(isOfferShown()).toBe(false);
  });

  it("counts no increase, no other chain and no other account", async () => {
    mocks.history = ["0x01", "0x02", "0x03", "0x04"];
    const { open, rerender } = await renderLayer();

    await open("0x05", { sizeInUsd: 20n * USD });
    await open("0x06", { account: OTHER_ACCOUNT });
    mocks.chainId = AVALANCHE;
    await rerender();
    await open("0x07");
    expect(isOfferShown()).toBe(false);

    mocks.chainId = ARBITRUM;
    await rerender();
    expect(isOfferShown()).toBe(false);

    await open("0x08");
    expect(isOfferShown()).toBe(true);
  });

  it("shows the offer on returning to the trade page once 5 have opened", async () => {
    mocks.history = ["0x01", "0x02", "0x03", "0x04", "0x05"];
    const { goTo } = await renderLayer();
    expect(isOfferShown()).toBe(false);

    await goTo("/trade/long");
    expect(isOfferShown()).toBe(true);
  });

  it("keeps it hidden on the trade page with 4 openings or on another network", async () => {
    mocks.history = ["0x01", "0x02", "0x03", "0x04"];
    mocks.pathname = "/trade";
    await renderLayer();
    expect(isOfferShown()).toBe(false);
    cleanup();

    mocks.history = ["0x01", "0x02", "0x03", "0x04", "0x05"];
    mocks.chainId = AVALANCHE;
    await renderLayer();
    expect(isOfferShown()).toBe(false);
  });

  it.each(["another page", "another tab"])(
    "counts a 5th opening from another device on the return from %s",
    async (away) => {
      mocks.pathname = "/trade";
      const { open, goTo } = await renderLayer();
      await open("0x04");
      mocks.history = ["0x01", "0x02", "0x03", "0x04"];

      const leave = () => (away === "another page" ? goTo("/earn") : setTabVisible(false));
      const comeBack = () => (away === "another page" ? goTo("/trade") : setTabVisible(true));

      await leave();
      await wait(60_000);
      mocks.history = ["0x01", "0x02", "0x03", "0x04", "0x05"];
      expect(isOfferShown()).toBe(false);
      const before = mocks.query.mock.calls.length;

      await comeBack();
      expect(isOfferShown()).toBe(true);
      expect(mocks.query).toHaveBeenCalledTimes(before + 1);

      // 5 is enough: no more queries, and the offer stays.
      await leave();
      await wait(60_000);
      await comeBack();
      expect(isOfferShown()).toBe(true);
      expect(mocks.query).toHaveBeenCalledTimes(before + 1);
    }
  );

  it("sends no query on quick tab switches or once notifications are blocked", async () => {
    mocks.pathname = "/trade";
    const { setStatus } = await renderLayer();
    expect(mocks.query).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 5; i++) {
      await setTabVisible(false);
      await wait(1000);
      await setTabVisible(true);
    }
    expect(mocks.query).toHaveBeenCalledTimes(1);

    await setStatus("blocked");
    await setTabVisible(false);
    await wait(60_000);
    await setTabVisible(true);
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["on", ACCOUNT, true, false],
    ["blocked", ACCOUNT, false, false],
    ["turnOnFailed", ACCOUNT, false, true],
    ["limitReached", ACCOUNT, false, true],
    ["on", OTHER_ACCOUNT, true, false],
    ["turnOnFailed", OTHER_ACCOUNT, false, true],
  ] as const)("after a turn-on from the offer that ends as %s with wallet %s", async (...args) => {
    const [status, accountAtEnd, isOnCardShown, opensSettings] = args;
    mocks.history = ["0x01", "0x02", "0x03", "0x04"];
    const { open, setStatus } = await renderLayer();
    await open("0x05");

    fireEvent.click(screen.getByRole("button", { name: "offer" }));
    await setStatus("turningOn");
    mocks.account = accountAtEnd;
    await setStatus("turningOn");
    expect(screen.queryByRole("button", { name: "turning on" })).not.toBeNull();
    await setStatus(status);

    expect(mocks.turnOn).toHaveBeenCalledWith("notificationsOffer");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("on card") !== null).toBe(isOnCardShown);
    if (opensSettings) {
      expect(mocks.openSettingsTab).toHaveBeenCalledWith("notifications", "notificationsOffer");
    } else {
      expect(mocks.openSettingsTab).not.toHaveBeenCalled();
    }
  });
});
