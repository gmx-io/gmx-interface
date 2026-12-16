import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { WrappedTribe } from "domain/wrapped/types";

import { WrappedTribeIcons } from "../WrappedVisuals";

describe("WrappedTribeIcons", () => {
  afterEach(cleanup);

  it("shows the Blue Chipper as BTC then ETH", () => {
    const { container } = render(<WrappedTribeIcons tribe={WrappedTribe.BlueChipper} />);

    expect(Array.from(container.querySelectorAll("img"), (img) => img.alt)).toEqual(["BTC", "ETH"]);
  });
});
