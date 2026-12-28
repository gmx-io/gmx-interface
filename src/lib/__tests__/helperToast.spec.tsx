import { act, cleanup, render, screen } from "@testing-library/react";
import { toast, ToastContainer } from "react-toastify";
import { afterEach, describe, expect, it } from "vitest";

import { helperToast, NOTICE_TOAST_CONTAINER_ID, WALLET_TRANSACTION_TOAST_CONTAINER_ID } from "lib/helperToast";

describe("helperToast", () => {
  afterEach(() => {
    act(() => {
      toast.dismiss();
    });
    cleanup();
  });

  it("TRD-418: shows a gas payment token notice next to the order status instead of closing it", async () => {
    // the app's containers: one toast in each
    render(
      <>
        <ToastContainer containerId={NOTICE_TOAST_CONTAINER_ID} limit={1} />
        <ToastContainer limit={1} />
      </>
    );

    act(() => {
      helperToast.success("Order request sent", { autoClose: false, toastId: "order-status" });
    });
    expect(await screen.findByText("Order request sent")).toBeTruthy();

    act(() => {
      helperToast.infoOrUpdate("Gas payment token switched to WETH", "gas-payment-token-switched");
    });
    expect(await screen.findByText("Gas payment token switched to WETH")).toBeTruthy();
    expect(toast.isActive("order-status")).toBe(true);
  });

  it.each(["success", "error", "info"] as const)(
    "TRD-452: %s replaces other toasts but not a notice about a wallet transaction",
    (type) => {
      render(
        <>
          <ToastContainer containerId={NOTICE_TOAST_CONTAINER_ID} limit={1} />
          <ToastContainer containerId={WALLET_TRANSACTION_TOAST_CONTAINER_ID} />
          <ToastContainer limit={1} />
        </>
      );

      act(() => {
        toast("Check your wallet", { toastId: "wallet", containerId: WALLET_TRANSACTION_TOAST_CONTAINER_ID });
        toast("Order request sent", { toastId: "order-status" });
        helperToast.infoOrUpdate("Gas payment token switched to WETH", "gas-payment-token");
        helperToast[type]("Transaction canceled");
      });

      expect(["wallet", "order-status", "gas-payment-token"].filter((id) => toast.isActive(id))).toEqual(["wallet"]);
    }
  );
});
