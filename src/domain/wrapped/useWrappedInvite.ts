import { useEffect, useMemo, useState } from "react";

import { WRAPPED_HAS_CARDS_KEY } from "config/localStorage";
import { readLocalStorageItem, writeLocalStorageItem } from "lib/localStorage";
import { useIsWalletAutoConnecting } from "lib/wallets/useIsWalletAutoConnecting";

import { useWrappedAvailability } from "./useWrappedAvailability";
import { useWrappedDocument } from "./useWrappedDocument";
import { useWrappedWallet } from "./useWrappedWallet";
import { getHasWrappedCards } from "./wrappedStory";

const FIRST_LOAD_MS = 2_000;
let isFirstLoadOver = false;

// the menu can wait: prices, positions and balances load first
function useIsFirstLoadOver() {
  const [isOver, setIsOver] = useState(isFirstLoadOver);

  useEffect(() => {
    if (isOver) return;

    const timer = setTimeout(() => {
      isFirstLoadOver = true;
      setIsOver(true);
    }, FIRST_LOAD_MS);
    return () => clearTimeout(timer);
  }, [isOver]);

  return isOver;
}

/**
 * Whether the menu item and the banner invite this visitor to Wrapped: anyone without a wallet, and a wallet that has
 * cards. Only "has cards" is remembered, as a wallet without them may trade later.
 */
export function useWrappedInvite() {
  const { isEnabled, isPending } = useWrappedAvailability();
  const { address, isSolana, isWalletRestoring, isFixture, isSample } = useWrappedWallet();
  const isWalletAutoConnecting = useIsWalletAutoConnecting(
    isEnabled && address === undefined && !isWalletRestoring && !isSolana
  );
  const isLoadOver = useIsFirstLoadOver();

  const hadCards = useMemo(
    () => readLocalStorageItem([WRAPPED_HAS_CARDS_KEY, address], { deserializer: (value) => value === "true" }),
    [address]
  );
  const isCheckNeeded = isEnabled && address !== undefined && !hadCards && isLoadOver;
  const { document, error } = useWrappedDocument({
    address: isCheckNeeded ? address : undefined,
    isFixture: isCheckNeeded && isFixture,
    isSample: isCheckNeeded && isSample,
  });
  const hasCards = hadCards || (document && getHasWrappedCards(document));

  useEffect(() => {
    if (address && hasCards) {
      writeLocalStorageItem([WRAPPED_HAS_CARDS_KEY, address], true, { serializer: String });
    }
  }, [address, hasCards]);

  // a wallet about to connect may have no cards, so it isn't invited as a visitor without one
  const isWalletUnknown = isWalletRestoring || isWalletAutoConnecting;
  // a failed request is for the page to explain, so it doesn't hide the way there
  const isInvited = address === undefined ? !isWalletUnknown : hasCards ?? Boolean(error);
  const isChecking = address === undefined ? isWalletUnknown : hasCards === undefined && !error;

  return { isShown: isEnabled && isInvited, isPending: isPending || (isEnabled && isChecking) };
}
