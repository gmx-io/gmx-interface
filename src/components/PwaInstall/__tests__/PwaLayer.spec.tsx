import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, AVALANCHE } from "config/chains";
import type { NotificationsStatus } from "context/NotificationsContext/NotificationsContextProvider";

import { PwaLayer } from "../PwaLayer";
import { resetPwaState } from "../pwaStore";

const { mocks, ACCOUNT, OTHER_ACCOUNT } = vi.hoisted(() => ({
  mocks: {
    chainId: 42161,
    pathname: "/earn",
    status: "notAsked" as NotificationsStatus,
    history: undefined as string[] | undefined,
    events: [] as { account: string; orderKey: string; sizeInUsd: bigint; sizeDeltaUsd: bigint }[],
    turnOn: vi.fn(),
    openSettingsTab: vi.fn(),
  },
  ACCOUNT: "0x52908400098527886E0F7030069857D2E4169EE7",
  OTHER_ACCOUNT: "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
}));

vi.mock("../usePwaEnvironment", () => ({
  usePwaEnvironment: () => ({ platform: "android-chrome", isInstalled: false, account: ACCOUNT }),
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
  NotificationsOfferCard: ({ onTurnOn }: { onTurnOn: () => void }) => <button onClick={onTurnOn}>offer</button>,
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
vi.mock("domain/notifications/useArbitrumPositionsOpened", () => ({
  useArbitrumPositionsOpened: () => mocks.history,
}));

const USD = 10n ** 30n;

function renderLayer() {
  const { rerender } = render(<PwaLayer />);

  const open = (orderKey: string, { account = ACCOUNT, sizeInUsd = 10n * USD } = {}) => {
    mocks.events = [...mocks.events, { account, orderKey, sizeInUsd, sizeDeltaUsd: 10n * USD }];
    rerender(<PwaLayer />);
  };

  const setStatus = (status: NotificationsStatus) => {
    mocks.status = status;
    rerender(<PwaLayer />);
  };

  return { open, setStatus, rerender: () => rerender(<PwaLayer />) };
}

const isOfferShown = () => screen.queryByRole("button", { name: "offer" }) !== null;

describe("PwaLayer notifications offer", () => {
  beforeEach(() => {
    resetPwaState();
    mocks.chainId = ARBITRUM;
    mocks.pathname = "/earn";
    mocks.status = "notAsked";
    mocks.history = ["0x01", "0x02", "0x03"];
    mocks.events = [];
    mocks.turnOn.mockReset();
    mocks.openSettingsTab.mockReset();
  });

  afterEach(cleanup);

  it("shows the offer at the 5th opening, not the 4th", () => {
    const { open } = renderLayer();

    open("0x04");
    expect(isOfferShown()).toBe(false);

    open("0x05");
    expect(isOfferShown()).toBe(true);
  });

  it("counts an opening the history already has once", () => {
    mocks.history = ["0x01", "0x02", "0x03", "0x04"];
    const { open } = renderLayer();

    open("0x04");

    expect(isOfferShown()).toBe(false);
  });

  it("stays hidden while the count loads", () => {
    mocks.history = undefined;
    mocks.pathname = "/trade";
    const { open } = renderLayer();

    ["0x01", "0x02", "0x03", "0x04", "0x05"].forEach((orderKey) => open(orderKey));

    expect(isOfferShown()).toBe(false);
  });

  it("counts no increase, no other chain and no other account", () => {
    mocks.history = ["0x01", "0x02", "0x03", "0x04"];
    const { open, rerender } = renderLayer();

    open("0x05", { sizeInUsd: 20n * USD });
    open("0x06", { account: OTHER_ACCOUNT });
    mocks.chainId = AVALANCHE;
    rerender();
    open("0x07");
    expect(isOfferShown()).toBe(false);

    mocks.chainId = ARBITRUM;
    rerender();
    expect(isOfferShown()).toBe(false);

    open("0x08");
    expect(isOfferShown()).toBe(true);
  });

  it("shows the offer on returning to the trade page once 5 have opened", () => {
    mocks.history = ["0x01", "0x02", "0x03", "0x04", "0x05"];
    const { rerender } = renderLayer();
    expect(isOfferShown()).toBe(false);

    mocks.pathname = "/trade/long";
    rerender();
    expect(isOfferShown()).toBe(true);
  });

  it("keeps it hidden on the trade page with 4 openings or on another network", () => {
    mocks.history = ["0x01", "0x02", "0x03", "0x04"];
    mocks.pathname = "/trade";
    const { rerender } = renderLayer();
    expect(isOfferShown()).toBe(false);

    mocks.history = ["0x01", "0x02", "0x03", "0x04", "0x05"];
    mocks.chainId = AVALANCHE;
    rerender();
    expect(isOfferShown()).toBe(false);
  });

  it.each([
    ["on", true, false],
    ["blocked", false, false],
    ["turnOnFailed", false, true],
    ["limitReached", false, true],
  ] as const)("after a turn-on from the offer that ends as %s", (status, isOnCardShown, opensSettings) => {
    mocks.history = ["0x01", "0x02", "0x03", "0x04"];
    const { open, setStatus } = renderLayer();
    open("0x05");

    fireEvent.click(screen.getByRole("button", { name: "offer" }));
    setStatus("turningOn");
    setStatus(status);

    expect(mocks.turnOn).toHaveBeenCalledWith("notificationsOffer");
    expect(isOfferShown()).toBe(false);
    expect(screen.queryByText("on card") !== null).toBe(isOnCardShown);
    if (opensSettings) {
      expect(mocks.openSettingsTab).toHaveBeenCalledWith("notifications", "notificationsOffer");
    } else {
      expect(mocks.openSettingsTab).not.toHaveBeenCalled();
    }
  });
});
