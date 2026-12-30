import { createAnySignal } from "lib/abortSignalHelpers";

import type { GtMintingPoint } from "components/GtPoints/gtPointsTypes";

const GT_MINTING_HISTORY_TIMEOUT_MS = 15_000;

export type GtMintingHistoryHealth = "fresh" | "stale";
export type GtMintingHistoryCompleteness = "complete" | "partial";

export type GtMintingHistoryUnits = {
  totalMintedDecimals: number;
  mintingPriceDecimals: number;
};

export type GtMintingHistoryMeta = {
  asOf: number;
  fetchedAt: number;
  health: GtMintingHistoryHealth;
  completeness: GtMintingHistoryCompleteness;
  units: GtMintingHistoryUnits;
};

export type RawGtMintingHistoryPoint = {
  timestamp: number;
  totalMinted: string | null;
  mintingPrice: string | null;
  provisional: boolean;
};

export type RawGtMintingHistoryResponse = {
  meta: GtMintingHistoryMeta;
  points: RawGtMintingHistoryPoint[];
};

export type ParsedGtMintingHistory = {
  meta: GtMintingHistoryMeta;
  points: GtMintingPoint[];
};

export class GtMintingHistoryApiError extends Error {
  statusCode: number | undefined;
  code: string | undefined;

  constructor(message: string, statusCode?: number, code?: string) {
    super(message);
    this.name = "GtMintingHistoryApiError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Converts a non-negative integer string scaled by `decimals` into a JS number using BigInt quotient/remainder
 * decimal formatting so 30-decimal USD prices do not lose precision via `Number(BigInt(raw)) / 10 ** 30`.
 * Preserves `null` gaps without turning them into `0`.
 */
export function parseRawUnitsToNumber(raw: string | null, decimals: number): number | null {
  if (raw === null) {
    return null;
  }
  if (!Number.isSafeInteger(decimals) || decimals < 0) {
    throw new Error(`Invalid decimals for minting history conversion: ${String(decimals)}`);
  }
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
    throw new Error(`Invalid integer string in minting history: ${String(raw)}`);
  }

  const amount = BigInt(raw);
  let decimalText: string;
  if (decimals === 0) {
    decimalText = amount.toString();
  } else {
    const scale = 10n ** BigInt(decimals);
    const whole = amount / scale;
    const fraction = amount % scale;
    decimalText =
      fraction > 0n
        ? `${whole.toString()}.${fraction.toString().padStart(decimals, "0").replace(/0+$/, "")}`
        : whole.toString();
  }

  const parsed = Number(decimalText);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Minting history value out of finite range: ${raw}`);
  }
  return parsed;
}

export function parseGmsolGtMintingHistoryResponse(raw: unknown): ParsedGtMintingHistory {
  if (!isRecord(raw) || !isRecord(raw.meta) || !Array.isArray(raw.points)) {
    throw new Error("Invalid GT minting history response shape");
  }

  const { meta } = raw;
  const { asOf, fetchedAt, health, completeness, units } = meta;

  if (typeof asOf !== "number" || !Number.isFinite(asOf) || asOf < 0) {
    throw new Error("Invalid GT minting history meta.asOf");
  }
  if (typeof fetchedAt !== "number" || !Number.isFinite(fetchedAt) || fetchedAt < 0) {
    throw new Error("Invalid GT minting history meta.fetchedAt");
  }
  if (health !== "fresh" && health !== "stale") {
    throw new Error("Invalid GT minting history meta.health");
  }
  if (completeness !== "complete" && completeness !== "partial") {
    throw new Error("Invalid GT minting history meta.completeness");
  }
  if (
    !isRecord(units) ||
    typeof units.totalMintedDecimals !== "number" ||
    !Number.isSafeInteger(units.totalMintedDecimals) ||
    units.totalMintedDecimals < 0 ||
    typeof units.mintingPriceDecimals !== "number" ||
    !Number.isSafeInteger(units.mintingPriceDecimals) ||
    units.mintingPriceDecimals < 0
  ) {
    throw new Error("Invalid GT minting history meta.units");
  }

  const { totalMintedDecimals, mintingPriceDecimals } = units;
  let needsSort = false;
  let prevTimestamp = -Infinity;

  const points: GtMintingPoint[] = raw.points.map((entry) => {
    if (!isRecord(entry)) {
      throw new Error("Invalid GT minting history point");
    }
    const { timestamp, totalMinted, mintingPrice, provisional } = entry;
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) {
      throw new Error("Invalid GT minting history point timestamp");
    }
    if (totalMinted !== null && typeof totalMinted !== "string") {
      throw new Error("Invalid GT minting history point totalMinted");
    }
    if (mintingPrice !== null && typeof mintingPrice !== "string") {
      throw new Error("Invalid GT minting history point mintingPrice");
    }
    if (typeof provisional !== "boolean") {
      throw new Error("Invalid GT minting history point provisional");
    }

    if (timestamp < prevTimestamp) {
      needsSort = true;
    }
    prevTimestamp = timestamp;

    return {
      timestamp,
      totalMinted: parseRawUnitsToNumber(totalMinted, totalMintedDecimals),
      mintingPrice: parseRawUnitsToNumber(mintingPrice, mintingPriceDecimals),
      provisional,
    };
  });

  if (needsSort) {
    points.sort((a, b) => a.timestamp - b.timestamp);
  }

  return {
    meta: {
      asOf,
      fetchedAt,
      health,
      completeness,
      units: {
        totalMintedDecimals,
        mintingPriceDecimals,
      },
    },
    points,
  };
}

export async function fetchGmsolGtMintingHistory(
  apiUrl: string,
  { signal, fetchImpl = fetch }: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}
): Promise<ParsedGtMintingHistory> {
  const baseUrl = apiUrl.trim().replace(/\/+$/, "");
  if (!baseUrl) {
    throw new GtMintingHistoryApiError("Solana API URL is not configured");
  }

  const timeoutSignal = AbortSignal.timeout(GT_MINTING_HISTORY_TIMEOUT_MS);
  const abortSignal = signal ? createAnySignal([signal, timeoutSignal]) : timeoutSignal;

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/v1/gt-points/minting-history`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: abortSignal,
    });
  } catch (error) {
    throw new GtMintingHistoryApiError(error instanceof Error ? error.message : "Network error");
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => undefined);
    const code =
      isRecord(errorBody) && typeof errorBody.code === "string"
        ? errorBody.code
        : isRecord(errorBody) && isRecord(errorBody.error) && typeof errorBody.error.code === "string"
          ? errorBody.error.code
          : undefined;
    const message =
      isRecord(errorBody) && typeof errorBody.message === "string"
        ? `HTTP ${response.status}: ${errorBody.message}`
        : `HTTP ${response.status}: ${response.statusText || "Request failed"}`;
    throw new GtMintingHistoryApiError(message, response.status, code);
  }

  const raw = await response.json();
  return parseGmsolGtMintingHistoryResponse(raw);
}
