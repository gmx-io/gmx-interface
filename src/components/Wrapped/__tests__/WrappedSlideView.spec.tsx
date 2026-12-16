import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import sample from "domain/wrapped/__tests__/wrappedSample.json";
import type { WrappedCards, WrappedDocument, WrappedTraderType } from "domain/wrapped/types";

import { WrappedClosingTraderType } from "../WrappedSlideView";

const cards = (sample as WrappedDocument).cards!;

function getCardsWithTraderType(traderType: string): WrappedCards {
  return { ...cards, summary: { ...cards.summary, traderType: traderType as WrappedTraderType } };
}

function renderClosingTraderType(traderType: string) {
  const withType = getCardsWithTraderType(traderType);

  return render(
    <I18nProvider i18n={i18n}>
      <WrappedClosingTraderType cards={withType} year={2026} />
    </I18nProvider>
  );
}

describe("WrappedClosingTraderType", () => {
  beforeAll(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });

  afterEach(cleanup);

  it("shows a known trader type and leaves out one of a newer document", () => {
    expect(renderClosingTraderType("nightOwl").container.textContent).toContain("Night Owl");
    cleanup();

    const { container } = renderClosingTraderType("futureType");

    expect(container.textContent).not.toContain("Trader type");
    expect(container.querySelector("img")).toBeNull();
  });
});
