import { getAddress, isAddress, zeroAddress } from "viem";

import { CONTRACTS } from "sdk/configs/contracts";
import { GLV_MARKETS, MARKETS } from "sdk/configs/markets";
import { getMultichainTokenGroups } from "sdk/configs/multichainTokens";
import { TOKENS } from "sdk/configs/tokens";

// Stops before a following "0x", so two glued values are both caught
const HEX_VALUE_REGEX = /0[xX]((?:(?!0[xX])[0-9a-fA-F])+)/g;
const ADDRESS_HEX_LENGTH = 40;
const HASH_HEX_LENGTH = 64;
const ABI_WORD_HEX_LENGTH = 64;
const ABI_WORD_PADDING = "00000000";
// Selectors and small numbers stay; longer hex may be the start of an address cut by an earlier length limit
const MAX_KEPT_HEX_LENGTH = 8;
const SELECTOR_HEX_LENGTH = 8;
const MAX_DEPTH = 8;
// An EIP-7702 delegate is contract code shared by many wallets, and the metric exists to name it
const PUBLIC_ADDRESS_KEYS = ["delegateAddress"];
// Same on every chain; importing it from config/multichain would pull the Stargate SDK into metrics
const MULTICALL3_ADDRESS = "0xcA11bde05977b3631167028862bE2a173976CA11";

let knownAddresses: Set<string> | undefined;

function getKnownAddresses() {
  if (!knownAddresses) {
    const multichainTokens = Object.values(getMultichainTokenGroups({ includeTestnets: true })).flatMap((byChain) =>
      Object.values(byChain ?? {})
    );

    const addresses: unknown[] = [
      zeroAddress,
      MULTICALL3_ADDRESS,
      ...Object.values(TOKENS).flatMap((tokens) => tokens.map((token) => token.address)),
      ...Object.values(MARKETS).flatMap((markets) =>
        Object.values(markets).flatMap((market) => [
          market.marketTokenAddress,
          market.indexTokenAddress,
          market.longTokenAddress,
          market.shortTokenAddress,
        ])
      ),
      ...Object.values(GLV_MARKETS).flatMap((glvs) => Object.keys(glvs)),
      ...Object.values(CONTRACTS).flatMap((contracts) => Object.values(contracts)),
      ...multichainTokens.flatMap((token) => (token ? [token.address, token.stargate] : [])),
    ];

    knownAddresses = new Set();

    for (const address of addresses) {
      if (typeof address !== "string" || !isAddress(address, { strict: false })) {
        continue;
      }

      knownAddresses.add(address);

      // Mixed case is already a checksum; only unchecksummed config entries pay for hashing
      if (!/[a-f]/.test(address) || !/[A-F]/.test(address)) {
        knownAddresses.add(getAddress(address));
      }
    }
  }

  return knownAddresses;
}

function getIsKnownAddress(address: string) {
  const known = getKnownAddresses();

  return known.has(address) || (isAddress(address, { strict: false }) && known.has(getAddress(address)));
}

function scrubHexValue(value: string, hex: string) {
  if (hex.length <= MAX_KEPT_HEX_LENGTH) {
    return value;
  }

  if (hex.length === ADDRESS_HEX_LENGTH) {
    return getIsKnownAddress(`0x${hex}`) ? value : "<address>";
  }

  if (hex.length === HASH_HEX_LENGTH) {
    return "<hash>";
  }

  // Calldata keeps its function selector: whole ABI words follow it, and the first one starts with zero padding.
  // Signatures and packed data, which may start with a wallet, have another shape
  const isCalldata =
    (hex.length - SELECTOR_HEX_LENGTH) % ABI_WORD_HEX_LENGTH === 0 &&
    hex.startsWith(ABI_WORD_PADDING, SELECTOR_HEX_LENGTH);

  return isCalldata ? `${value.slice(0, 2 + SELECTOR_HEX_LENGTH)}<data>` : "<data>";
}

function scrubText(text: string) {
  return text.replace(HEX_VALUE_REGEX, (value: string, hex: string) => scrubHexValue(value, hex));
}

function getIsPublicAddress(key: string, value: unknown) {
  return PUBLIC_ADDRESS_KEYS.includes(key) && typeof value === "string" && isAddress(value, { strict: false });
}

function scrubEntries(value: object, itemDepth: number, ancestors: Set<object>): [string, unknown][] {
  const usedKeys = new Set<string>();

  return Object.entries(value).map(([key, item]) => {
    // A wallet can be a key too; numbering keeps two keys that both became <address> apart
    const scrubbedKey = scrubText(key);
    let uniqueKey = scrubbedKey;
    for (let index = 2; usedKeys.has(uniqueKey); index++) {
      uniqueKey = `${scrubbedKey} #${index}`;
    }
    usedKeys.add(uniqueKey);

    return [uniqueKey, getIsPublicAddress(key, item) ? item : scrubValue(item, itemDepth, ancestors)];
  });
}

function scrubValue(value: unknown, depth: number, ancestors: Set<object>): unknown {
  if (typeof value === "string") {
    return scrubText(value);
  }

  if (typeof value !== "object" || value === null) {
    return value;
  }

  // A cut is safer than sending an unscrubbed branch
  if (depth >= MAX_DEPTH) {
    return "<too deep>";
  }

  if (ancestors.has(value)) {
    return "<circular>";
  }

  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item) => scrubValue(item, depth + 1, ancestors));
    }

    // Every object is walked the way JSON.stringify will send it: class instances send their enumerable fields too,
    // and viem errors keep addresses in `details`
    if ("toJSON" in value && typeof value.toJSON === "function") {
      return scrubValue(value.toJSON(), depth + 1, ancestors);
    }

    return Object.fromEntries(scrubEntries(value, depth + 1, ancestors));
  } catch {
    // A throwing getter or toJSON must not break the caller that reports an error
    return "<unreadable>";
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Replaces wallet addresses, tx hashes, signatures and calldata in a UI report.
 * Token, market and contract addresses from the configs stay readable.
 * Objects come back as plain data, the way JSON.stringify would send them.
 */
export function scrubPersonalData(value: string): string;
export function scrubPersonalData(value: string | undefined): string | undefined;
export function scrubPersonalData(value: unknown): unknown;
export function scrubPersonalData(value: unknown): unknown {
  return scrubValue(value, 0, new Set());
}

/** The fields of a report object, keys included, scrubbed one by one */
export function scrubPersonalDataFields(fields: object): [string, unknown][] {
  return scrubEntries(fields, 0, new Set([fields]));
}
