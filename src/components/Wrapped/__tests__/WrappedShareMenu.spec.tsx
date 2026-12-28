import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import sample from "domain/wrapped/__tests__/wrappedSample.json";
import { type WrappedCards, type WrappedDocument, WrappedTraderType } from "domain/wrapped/types";
import { getWrappedSlides, WrappedSlideKind } from "domain/wrapped/wrappedStory";
import { encodeReferralCode } from "sdk/utils/referrals";

import { getWrappedStoryCard } from "../wrappedCards";
import { WrappedShareMenu } from "../WrappedShareMenu";

const document = sample as WrappedDocument;
const cards = document.cards as WrappedCards;
const slides = getWrappedSlides(document);
const slide = { kind: WrappedSlideKind.Volume, isGuess: false };
const getVolumeCard = (isUsdHidden: boolean) =>
  getWrappedStoryCard(slide, { document, cards, slides, isMine: true, isUsdHidden });

const LOOKUP_MS = 3000;
const ownedCode = { data: { affiliateStats: [], referralCodes: [{ code: encodeReferralCode("snakether") }] } };
const mocks = vi.hoisted(() => ({ savedImages: [] as Blob[], queryCodes: (): Promise<unknown> => Promise.resolve() }));

vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: ARBITRUM }) }));
vi.mock("lib/indexers/clients", () => ({
  getEvmEnvioGraphClient: () => ({ query: () => mocks.queryCodes() }),
  REFERRAL_SUPPORTED_CHAIN_IDS: [42161],
}));
vi.mock("lib/multicall/useMulticall", () => ({ useMulticall: () => ({ data: undefined, isLoading: false }) }));
// the "image" is the text on the card, so a test can read what was saved
vi.mock("lib/copyElementAsImage", () => ({
  renderElementToBlob: async (element: HTMLElement) => new Blob([element.textContent ?? ""]),
  downloadBlob: (blob: Blob) => mocks.savedImages.push(blob),
  shareOrCopyElementAsImage: async () => undefined,
}));

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ id: "img1" })));
  mocks.queryCodes = () => new Promise((resolve) => setTimeout(() => resolve(ownedCode), LOOKUP_MS));
});

afterEach(() => {
  cleanup();
  mocks.savedImages.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderMenu() {
  render(
    <I18nProvider i18n={i18n}>
      <WrappedShareMenu
        getCard={getVolumeCard}
        bg={{} as never}
        year={2026}
        account="0x0d40fB7816B01b0C4e5a829aD45e76341Eef0272"
        traderType={WrappedTraderType.NightOwl}
        onShareMethod={() => undefined}
        onClose={() => undefined}
      />
    </I18nProvider>
  );
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function click(element: HTMLElement) {
  fireEvent.click(element);
  await wait(0);
}

const clickButton = (name: string) => click(screen.getByRole("button", { name }));
const clickTab = (name: string) => click(screen.getByRole("tab", { name }));

function getPostedLinkParams(open: { mock: { calls: unknown[][] } }) {
  const posts = open.mock.calls.map(([url]) => new URL(String(url)).searchParams.get("text") ?? "");
  return posts.map((post) => Object.fromEntries(new URL(post.match(/https:\S+/)?.[0] ?? "").searchParams));
}

const LINK_PARAMS = { id: "img1", page: "wrapped", utm_source: "wrapped2026", card: "volume", type: "nightOwl" };

it("shares only once the referral code is known, with the code on the link and the saved image", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  renderMenu();

  await clickButton("X");
  await clickTab("Story");
  await clickButton("Save image");
  await wait(LOOKUP_MS);
  expect([open.mock.calls, mocks.savedImages]).toEqual([[], []]);

  await clickButton("Save image");
  await clickTab("Wide");
  await clickButton("X");

  expect(await mocks.savedImages[0].text()).toContain("snakether");
  expect(getPostedLinkParams(open)).toEqual([{ ...LINK_PARAMS, ref: "snakether" }]);
});

it.each([
  ["fails", () => Promise.reject(new Error("indexer down")), 0],
  ["never answers", () => new Promise(() => undefined), 10_000],
])("says the code is missing and lets share without it when the lookup %s", async (_, queryCodes, waitMs) => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  mocks.queryCodes = queryCodes;
  renderMenu();
  await wait(waitMs);

  expect(screen.queryByText(/Couldn't load your referral code/)).not.toBeNull();
  await clickButton("X");
  expect(getPostedLinkParams(open)).toEqual([LINK_PARAMS]);
});

it("never saves an image made while $ amounts were shown after they are hidden again", async () => {
  renderMenu();
  await wait(LOOKUP_MS);
  await clickTab("Story");
  // ToggleSwitch has no role: the switch itself sits next to its label
  const toggle = screen.getByText("Show $ amounts").nextElementSibling?.firstElementChild as HTMLElement;

  await click(toggle);
  await wait(1000);
  await clickButton("Save image");
  await click(toggle);
  await clickButton("Save image");

  const [shown, hidden] = await Promise.all(mocks.savedImages.map((blob) => blob.text()));
  expect(shown).toContain("$4.2m");
  expect(hidden).toContain("$••••");
  expect(hidden).not.toContain("$4.2m");
});
