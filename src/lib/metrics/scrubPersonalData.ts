import { getAddress, isAddress, toFunctionSelector, zeroAddress } from "viem";

import { abis } from "sdk/abis";
import { CONTRACTS } from "sdk/configs/contracts";
import { GLV_MARKETS, MARKETS } from "sdk/configs/markets";
import { getMultichainTokenGroups } from "sdk/configs/multichainTokens";
import { TOKENS } from "sdk/configs/tokens";

import { maskSolanaValues, scrubTextUrls } from "./reportTextRules";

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
// Same on every chain; importing it from config/multichain would pull the Stargate SDK into metrics
const MULTICALL3_ADDRESS = "0xcA11bde05977b3631167028862bE2a173976CA11";

let knownAddresses: Set<string> | undefined;
let knownSelectors: Set<string> | undefined;
const knownSolanaAddresses = new Set<string>();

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

/** Solana configs stay out of the main bundle, so the Solana code adds its public addresses when it loads */
export function addKnownSolanaAddresses(addresses: readonly string[]) {
  addresses.forEach((address) => knownSolanaAddresses.add(address));
}

function getIsKnownAddress(address: string) {
  const known = getKnownAddresses();

  return known.has(address) || (isAddress(address, { strict: false }) && known.has(getAddress(address)));
}

type AbiParameterLike = { readonly type: string; readonly components?: readonly AbiParameterLike[] };

// Tuples are written out by their components in a function signature
function getSignatureType({ type, components }: AbiParameterLike): string {
  return type.startsWith("tuple") ? `(${(components ?? []).map(getSignatureType).join(",")})${type.slice(5)}` : type;
}

// Metrics already loads every ABI to decode contract errors
function getKnownSelectors() {
  if (!knownSelectors) {
    // Contract versions repeat most functions, so each signature is hashed once
    const signatures = new Set<string>();
    for (const abi of Object.values(abis)) {
      for (const item of abi) {
        if (item.type === "function") {
          signatures.add(`${item.name}(${item.inputs.map(getSignatureType).join(",")})`);
        }
      }
    }
    knownSelectors = new Set(Array.from(signatures, (signature) => toFunctionSelector(signature).slice(2)));
  }

  return knownSelectors;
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

  // Calldata keeps its function selector: whole ABI words follow it, and either the selector is one of our ABIs'
  // or the first word starts with zero padding. Signatures and packed data, which may start with a wallet, don't
  const isCalldata =
    (hex.length - SELECTOR_HEX_LENGTH) % ABI_WORD_HEX_LENGTH === 0 &&
    (hex.startsWith(ABI_WORD_PADDING, SELECTOR_HEX_LENGTH) ||
      getKnownSelectors().has(hex.slice(0, SELECTOR_HEX_LENGTH).toLowerCase()));

  return isCalldata ? `${value.slice(0, 2 + SELECTOR_HEX_LENGTH)}<data>` : "<data>";
}

function scrubText(text: string) {
  // URLs come first: the masks have brackets, which end a URL
  const scrubbedText = scrubTextUrls(text).replace(HEX_VALUE_REGEX, (value: string, hex: string) =>
    scrubHexValue(value, hex)
  );

  return maskSolanaValues(scrubbedText, (address) => knownSolanaAddresses.has(address));
}

function scrubEntries(
  value: object,
  itemDepth: number,
  ancestors: Set<object>,
  publicAddressKeys: string[] = []
): [string, unknown][] {
  const usedKeys = new Set<string>();

  return Object.entries(value).map(([key, item]) => {
    // A wallet can be a key too; numbering keeps two keys that both became <address> apart
    const scrubbedKey = scrubText(key);
    let uniqueKey = scrubbedKey;
    for (let index = 2; usedKeys.has(uniqueKey); index++) {
      uniqueKey = `${scrubbedKey} #${index}`;
    }
    usedKeys.add(uniqueKey);

    const isPublicAddress =
      publicAddressKeys.includes(key) && typeof item === "string" && isAddress(item, { strict: false });

    return [uniqueKey, isPublicAddress ? item : scrubValue(item, itemDepth, ancestors)];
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
 * Replaces wallet addresses, tx hashes, signatures and calldata in a UI report, and drops URL parameters
 * that aren't on the allowed list.
 * Token, market and contract addresses from the configs stay readable.
 * Objects come back as plain data, the way JSON.stringify would send them.
 */
export function scrubPersonalData(value: string): string;
export function scrubPersonalData(value: string | undefined): string | undefined;
export function scrubPersonalData(value: unknown): unknown;
export function scrubPersonalData(value: unknown): unknown {
  return scrubValue(value, 0, new Set());
}

/**
 * The fields of a report object, keys included, scrubbed one by one.
 * A top-level field named in publicAddressKeys keeps its address
 */
export function scrubPersonalDataFields(fields: object, publicAddressKeys?: string[]): [string, unknown][] {
  return scrubEntries(fields, 0, new Set([fields]), publicAddressKeys);
}
