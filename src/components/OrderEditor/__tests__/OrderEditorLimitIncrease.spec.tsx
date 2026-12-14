import { i18n } from "@lingui/core";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { OrderEditorContainer } from "components/OrderEditorContainer/OrderEditorContainer";

vi.mock("@privy-io/react-auth", () => import("../../../../playwright/mocks/privyReactAuth"));
vi.mock("@privy-io/wagmi", () => import("../../../../playwright/mocks/privyWagmi"));

vi.mock("components/Modal/Modal", () => ({
  default: ({ children, isVisible }: PropsWithChildren<{ isVisible: boolean }>) =>
    isVisible ? <section role="dialog">{children}</section> : null,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("opens a Solana limit increase with a rounded size and omits size from a price-only update", async () => {
  i18n.load("en", {});
  i18n.activate("en");
  const [{ default: Fixture }, { gmsolOrderSubmitter }] = await Promise.all([
    import("domain/gmsol/orderActions/__tests__/GmsolOrderEditorFixture"),
    import("domain/gmsol/transactions/GmsolOrderSubmitter"),
  ]);
  // The fixture observes the actual dispatch. Refuse execution before any RPC or wallet prompt.
  const acquire = gmsolOrderSubmitter.acquire.bind(gmsolOrderSubmitter);
  vi.spyOn(gmsolOrderSubmitter, "acquire").mockImplementation((request) => {
    const lease = acquire(request);
    return (
      lease && {
        ...lease,
        submit: async () => {
          throw new Error("Offline order editor test");
        },
      }
    );
  });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline order editor test")));

  const view = render(
    <Fixture storedTriggerUsd={95} limitIncrease>
      <OrderEditorContainer />
    </Fixture>
  );
  fireEvent.click(await view.findByRole("button", { name: "Open order" }));
  const input = (name: string) => view.baseElement.querySelector<HTMLInputElement>(`[data-qa="${name}-input"]`)!;
  await waitFor(() => expect(input("amount-input")?.value).toBe("100.00"));
  fireEvent.change(input("trigger-price-input"), { target: { value: "90" } });
  const update = view.getByRole("button", { name: /^Update /i });
  expect(update.hasAttribute("disabled")).toBe(false);
  await act(async () => fireEvent.click(update));
  const outgoing = view.container.querySelector('[data-qa="outgoing-updates"]');
  expect(JSON.parse(outgoing?.textContent ?? "[]")).toMatchObject([
    { type: "update", size: null, trigger: (90n * 10n ** 30n).toString() },
  ]);
  expect(view.container.querySelector('[data-qa="wallet-prompts"]')?.textContent).toBe("0");
});
