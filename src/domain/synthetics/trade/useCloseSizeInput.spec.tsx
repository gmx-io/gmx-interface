import { act, cleanup, render } from "@testing-library/react";
import { type ChangeEvent, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { getTokenBySymbol } from "sdk/configs/tokens";

import { useCloseSizeInput } from "./useCloseSizeInput";

vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => {
    const [showCloseSizeInTokens, setShowCloseSizeInTokens] = useState(true);
    return { showCloseSizeInTokens, setShowCloseSizeInTokens };
  },
}));

const POSITION_SIZE_USD = 20_580_351_234_567_890_000_000_000_000_000_000n;
const POSITION_SIZE_IN_TOKENS = 10_010_123_456_789_012_345n;

let closeSize: ReturnType<typeof useCloseSizeInput>;

// the editor passes forceUsd while there is no position
function Harness({ hasPosition }: { hasPosition: boolean }) {
  closeSize = useCloseSizeInput({
    forceUsd: !hasPosition,
    positionSizeInUsd: hasPosition ? POSITION_SIZE_USD : undefined,
    positionSizeInTokens: hasPosition ? POSITION_SIZE_IN_TOKENS : undefined,
    indexToken: getTokenBySymbol(ARBITRUM, "ETH"),
  });
  return null;
}

describe("useCloseSizeInput", () => {
  afterEach(cleanup);

  it("drops an amount typed in tokens when the position closes", () => {
    const { rerender } = render(<Harness hasPosition />);
    act(() => closeSize.handleInputChange({ target: { value: "5.0049" } } as ChangeEvent<HTMLInputElement>));
    expect(closeSize.closeSizeUsd > 0n).toBe(true);

    rerender(<Harness hasPosition={false} />);

    expect([closeSize.closeSizeInput, closeSize.closeSizeUsd]).toEqual(["", 0n]);
  });

  it("uses kPEPE for manual close size and Max TRD-187", () => {
    function PepePosition() {
      closeSize = useCloseSizeInput({
        positionSizeInUsd: 200n * 10n ** 30n,
        positionSizeInTokens: 50_000n * 10n ** 18n,
        indexToken: getTokenBySymbol(ARBITRUM, "PEPE"),
      });
      return null;
    }
    render(<PepePosition />);
    act(() => closeSize.handleInputChange({ target: { value: "10" } } as ChangeEvent<HTMLInputElement>));
    expect(closeSize.closeSizeUsd).toBe(40n * 10n ** 30n);
    expect(closeSize.closePercentage).toBe(20);
    expect(closeSize.tokenLabel).toBe("kPEPE");
    act(() => closeSize.handleInputChange({ target: { value: "10.125" } } as ChangeEvent<HTMLInputElement>));
    act(() => closeSize.handleSizeToggle());
    expect(closeSize.closeSizeInput).toBe("40.50");
    expect(closeSize.closeSizeUsd).toBe(405n * 10n ** 29n);
    act(() => closeSize.handleSizeToggle());
    act(() => closeSize.setMaxCloseSize());
    expect(closeSize.formattedMaxCloseSize).toBe("50.0000");
    expect(closeSize.closeSizeInput).toBe("50.0000");
    expect(closeSize.closeSizeUsd).toBe(200n * 10n ** 30n);
  });
});
