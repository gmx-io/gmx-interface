import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { MemoryRouter, Route } from "react-router-dom";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID, type NetworkId } from "config/chains";
import { suppressConsole } from "lib/__testUtils__/_utils";

import { MainRoutes } from "../MainRoutes";

const network = vi.hoisted(() => ({ id: 0 as NetworkId }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: 42161, networkId: network.id }) }));
vi.mock("domain/gmsol/GmsolSyntheticsStateProvider", () => ({ default: () => null }));
vi.mock("pages/SyntheticsPage/SyntheticsPage", () => ({ SyntheticsPage: () => null }));
vi.mock("context/SyntheticsStateContext/SyntheticsStateContextProvider", () => ({
  SyntheticsStateContextProvider: () => null,
}));
vi.mock("pages/Wrapped/WrappedPage", () => ({ WrappedPage: () => <div>wrapped-page</div> }));
vi.mock("components/AppPageLayout/AppPageLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const QUERY = "?ref=CODE&card=closing&score=3-5&type=nightOwl&utm_source=wrapped2026";
const INITIAL_ENTRIES = [`/wrapped${QUERY}`];
const FLAG = { enabled: true, createdAt: "", updatedAt: "" };

let answerFlags: (response: Promise<Response>) => void;
let swrConfig: { provider: () => Map<string, any> };
let view: { url: string; text: () => string | null };

function openSharedLink(networkId: NetworkId) {
  network.id = networkId;
  const { container } = render(
    <I18nProvider i18n={i18n}>
      <SWRConfig value={swrConfig}>
        <MemoryRouter initialEntries={INITIAL_ENTRIES}>
          <MainRoutes openSettings={vi.fn()} />
          <Route
            render={({ location }) => {
              view = { url: `${location.pathname}${location.search}`, text: () => container.textContent };
              return null;
            }}
          />
        </MemoryRouter>
      </SWRConfig>
    </I18nProvider>
  );
}

suppressConsole();

beforeEach(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  localStorage.clear();
  const cache = new Map();
  swrConfig = { provider: () => cache };
  vi.stubGlobal("scrollTo", vi.fn());
  const flags = new Promise<Response>((resolve) => (answerFlags = resolve));
  vi.stubGlobal("fetch", (url: string) =>
    String(url).includes("/ui-flags/v2")
      ? flags.then((response) => response.clone())
      : Promise.resolve(Response.json([]))
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each<NetworkId>([ARBITRUM, SOLANA_NETWORK_ID])("/wrapped from a shared link, network %s", (networkId) => {
  it("waits for the flag and opens the page with the link's params", async () => {
    openSharedLink(networkId);
    expect(view.url).toBe(`/wrapped${QUERY}`);
    expect(view.text()).toBe("");

    await act(async () => {
      answerFlags(Promise.resolve(Response.json({ isWrapped2026Enabled: FLAG })));
      await vi.waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
      await vi.dynamicImportSettled();
    });

    await waitFor(() => expect(view.text()).toBe("wrapped-page"));
    expect(view.url).toBe(`/wrapped${QUERY}`);
  });

  it("goes to /trade when the keeper doesn't answer in 10 seconds, counted while the tab is shown", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    openSharedLink(networkId);

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTimeAsync(9_900));
    expect(view.url).toBe(`/wrapped${QUERY}`);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(view.url).toBe(`/trade${QUERY}`);
  });
});
