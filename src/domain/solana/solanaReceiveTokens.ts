import { getWrappedTokenAddress } from "domain/tokens/utils";
import type { TokenData } from "sdk/utils/tokens/types";

/** A gmsol increase takes the collateral mint itself, or native SOL for WSOL collateral. */
export function getIsSolanaCollateralToken(token: TokenData, collateralToken: TokenData) {
  return token.address === collateralToken.address || getWrappedTokenAddress(token) === collateralToken.address;
}
