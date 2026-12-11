import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

import AnnouncementsPage from "../Announcements";

vi.mock("components/AppPageLayout/AppPageLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("components/AppHeader/AppHeader", () => ({ AppHeader: () => null }));
vi.mock("components/UsdgPoolsAnnouncement/useUsdgPoolsAnnouncementEvent", () => ({
  useUsdgPoolsAnnouncementEvent: () => undefined,
}));
vi.mock("../useAnnouncementsUiFlags", () => ({ useAnnouncementsUiFlags: () => ({ uiFlags: {} }) }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("limits the Announcements calendar to today TRD-173", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 12));
  i18n.loadAndActivate({ locale: "en", messages: {} });
  render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>
        <AnnouncementsPage />
      </MemoryRouter>
    </I18nProvider>
  );

  fireEvent.click(screen.getByRole("button", { name: "All time" }));

  expect(screen.getByRole("button", { name: "December 9, 2026" }).hasAttribute("disabled")).toBe(false);
  expect(screen.getByRole("button", { name: "December 10, 2026" }).hasAttribute("disabled")).toBe(true);
  expect(document.querySelector(".react-calendar__navigation__next-button")?.hasAttribute("disabled")).toBe(true);
});
