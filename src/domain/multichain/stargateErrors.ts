import type { SWRConfiguration } from "swr";
import { defaultConfig } from "swr/_internal";
import { decodeErrorResult, isHex } from "viem";

import { type MultichainTokenId, StargateErrorsAbi } from "config/multichain";
import { type ErrorLike } from "lib/errors";
import { extractErrorRevertData } from "lib/errors/customErrors";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";

const STARGATE_ROUTE_UNAVAILABLE_ERROR_NAMES = ["FeeLib_Paused", "Stargate_Paused", "Messaging_Unavailable"];

export function decodeStargateError(error: unknown) {
  if (!error || typeof error !== "object") {
    return undefined;
  }

  const data = extractErrorRevertData(error as ErrorLike);

  if (!isHex(data)) {
    return undefined;
  }

  try {
    const decoded = decodeErrorResult({ abi: StargateErrorsAbi, data });

    // viem also matches the generic Error(string) and Panic(uint256); those aren't Stargate's errors
    return StargateErrorsAbi.includes(decoded.abiItem) ? decoded : undefined;
  } catch {
    return undefined;
  }
}

export function getIsStargateRouteUnavailableError(error: unknown): boolean {
  const errorName = decodeStargateError(error)?.errorName;

  return errorName !== undefined && STARGATE_ROUTE_UNAVAILABLE_ERROR_NAMES.includes(errorName);
}

// An rpc or network failure carries no revert data
function getIsContractRevertError(error: unknown): boolean {
  return Boolean(error) && typeof error === "object" && isHex(extractErrorRevertData(error as ErrorLike));
}

// A plain OFT has no pause of its own: its owner closes the route by unsetting the peer or blocking the message
// library, and its quotes then revert (NoPeer, LZ_NotImplemented)
export function getIsRouteUnavailableError(error: unknown, tokenId: MultichainTokenId | undefined): boolean {
  return tokenId?.isStandardOft ? getIsContractRevertError(error) : getIsStargateRouteUnavailableError(error);
}

const slowRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();

// A quote revert (a paused, closed or empty route) stays for hours: recheck it once a minute instead of on swr's 5s to
// 20m backoff, which network errors keep. Every failed focus revalidation calls this too, so keep one timer per key or
// the chains pile up.
export const retryStargateQuoteOnError: NonNullable<SWRConfiguration["onErrorRetry"]> = (
  error,
  key,
  config,
  revalidate,
  opts
) => {
  if (getIsContractRevertError(error)) {
    clearTimeout(slowRetryTimers.get(key));
    slowRetryTimers.set(
      key,
      setTimeout(() => {
        slowRetryTimers.delete(key);
        // Restart the backoff so a later network error retries in seconds, not at the count these retries built up
        revalidate({ ...opts, retryCount: 0 });
      }, CONFIG_UPDATE_INTERVAL)
    );
    return;
  }

  defaultConfig.onErrorRetry(error, key, config, revalidate, opts);
};
