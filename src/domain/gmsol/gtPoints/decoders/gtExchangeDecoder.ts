import { address, getAddressEncoder, getBase58Decoder, getProgramDerivedAddress } from "@solana/kit";

import {
  GMSOL_STORE_PROGRAM_ID,
  GMSOL_TREASURY_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
} from "config/gmsol/program";

import {
  decodeBase64AccountBytes,
  hasDiscriminator,
  readPubkey,
  type EncodedSolanaAccount,
} from "./storeGtDecoder";

export const GT_EXCHANGE_DISCRIMINATOR = [59, 99, 208, 22, 219, 145, 65, 199] as const;
export const GT_EXCHANGE_VAULT_DISCRIMINATOR = [123, 227, 174, 214, 16, 219, 214, 148] as const;
export const TREASURY_VAULT_CONFIG_DISCRIMINATOR = [239, 10, 243, 108, 249, 129, 212, 29] as const;
export const GT_BANK_DISCRIMINATOR = [22, 238, 251, 171, 93, 246, 199, 113] as const;

export const GMSOL_GT_EXCHANGE_FILTER = getBase58Decoder().decode(Uint8Array.from(GT_EXCHANGE_DISCRIMINATOR));

export const GT_EXCHANGE_ACCOUNT_SIZE = 184;
export const GT_EXCHANGE_VAULT_ACCOUNT_SIZE = 136;
export const TREASURY_VAULT_CONFIG_ACCOUNT_SIZE = 1_868;
export const GT_BANK_ACCOUNT_SIZE = 2_024;
export const GT_EXCHANGE_VAULT_CONFIRMED_BIT = 1 << 1;

const GT_EXCHANGE_LAYOUT = {
  flags: 8 + 1,
  amount: 8 + 8,
  owner: 8 + 16, // 24
  store: 8 + 48, // 56
  vault: 8 + 80, // 88
  reservedRentReceiver: 8 + 112, // 120 (first 32 bytes of 64-byte reserved array)
} as const;

const GT_EXCHANGE_VAULT_LAYOUT = {
  flags: 8 + 1,
  ts: 8 + 8,
  timeWindow: 8 + 16,
  amount: 8 + 24,
  store: 8 + 32,
} as const;

const TREASURY_VAULT_CONFIG_LAYOUT = {
  config: 8 + 16,
  tokensData: 8 + 304,
  tokenEntrySize: 97,
  maxTokens: 16,
  tokensCount: 8 + 304 + 1_552,
} as const;

const GT_BANK_LAYOUT = {
  treasuryVaultConfig: 8 + 16,
  gtExchangeVault: 8 + 48,
  remainingConfirmedGtAmount: 8 + 80,
  balancesData: 8 + 344,
  balanceEntrySize: 104,
  balanceAmountRelOffset: 32,
  maxBalances: 16,
  balancesCount: 8 + 344 + 1_668,
} as const;

export type GmsolDecodedGtExchange = {
  exchange: string;
  programOwner: string;
  owner: string;
  /** TRD-157: defaults to `owner` when `reserved[0..32]` is unset (`PublicKey.default`) */
  rentReceiver: string;
  store: string;
  vault: string;
  amount: bigint;
  lamports: bigint;
};

export type GmsolDecodedGtExchangeVault = {
  programOwner: string;
  store: string;
  flags: number;
  createdAt: number;
};

export type GmsolRentSellRequestCandidate = {
  exchange: string;
  gtExchangeVault: string;
};

export type GmsolRentScope = {
  owner: string;
  store: string;
  program: string;
};

export type GmsolDecodedTreasuryVaultConfig = {
  config: string;
  tokens: string[];
};

export type GmsolDecodedGtBank = {
  treasuryVaultConfig: string;
  gtExchangeVault: string;
  remainingConfirmedGtAmount: bigint;
  /** All token keys registered in `GtBank.balances` (in on-chain order, matching `gt_bank.tokens()`) */
  tokens: string[];
  nonZeroTokens: string[];
};

export async function getGmsolGtBankAddress({
  treasuryVaultConfig,
  gtExchangeVault,
}: {
  treasuryVaultConfig: string;
  gtExchangeVault: string;
}) {
  const encoder = getAddressEncoder();
  const [derived] = await getProgramDerivedAddress({
    programAddress: address(GMSOL_TREASURY_PROGRAM_ID),
    seeds: [
      new TextEncoder().encode("gt_bank"),
      encoder.encode(address(treasuryVaultConfig)),
      encoder.encode(address(gtExchangeVault)),
    ],
  });
  return derived;
}

export function decodeGmsolGtExchange(
  account: EncodedSolanaAccount,
  exchangeAddress: string
): GmsolDecodedGtExchange {
  const bytes = decodeBase64AccountBytes(account.data);
  if (
    account.owner !== GMSOL_STORE_PROGRAM_ID ||
    account.executable ||
    bytes.length !== GT_EXCHANGE_ACCOUNT_SIZE ||
    !hasDiscriminator(bytes, GT_EXCHANGE_DISCRIMINATOR)
  ) {
    throw new Error("Invalid Solana GtExchange account");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const owner = readPubkey(bytes, GT_EXCHANGE_LAYOUT.owner);
  const rawReceiver = readPubkey(bytes, GT_EXCHANGE_LAYOUT.reservedRentReceiver);
  const rentReceiver = rawReceiver === SOLANA_SYSTEM_PROGRAM_ID ? owner : rawReceiver;

  return {
    exchange: exchangeAddress,
    programOwner: account.owner,
    owner,
    rentReceiver,
    store: readPubkey(bytes, GT_EXCHANGE_LAYOUT.store),
    vault: readPubkey(bytes, GT_EXCHANGE_LAYOUT.vault),
    amount: view.getBigUint64(GT_EXCHANGE_LAYOUT.amount, true),
    lamports: account.lamports ?? 0n,
  };
}

export function decodeGmsolGtExchangeVault(account: EncodedSolanaAccount): GmsolDecodedGtExchangeVault {
  const bytes = decodeBase64AccountBytes(account.data);
  if (
    account.owner !== GMSOL_STORE_PROGRAM_ID ||
    account.executable ||
    bytes.length !== GT_EXCHANGE_VAULT_ACCOUNT_SIZE ||
    !hasDiscriminator(bytes, GT_EXCHANGE_VAULT_DISCRIMINATOR)
  ) {
    throw new Error("Invalid Solana GtExchangeVault account");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  return {
    programOwner: account.owner,
    store: readPubkey(bytes, GT_EXCHANGE_VAULT_LAYOUT.store),
    flags: view.getUint8(GT_EXCHANGE_VAULT_LAYOUT.flags),
    createdAt: Number(view.getBigInt64(GT_EXCHANGE_VAULT_LAYOUT.ts, true)),
  };
}

/**
 * Filters candidate GtExchange accounts against valid SQD sell requests and excludes
 * any exchange whose recorded `rentReceiver` differs from `scope.owner` (TRD-157).
 */
export function selectGmsolRentCandidates(
  accounts: readonly GmsolDecodedGtExchange[],
  requests: readonly GmsolRentSellRequestCandidate[],
  scope: GmsolRentScope
): GmsolDecodedGtExchange[] {
  const requestPairs = new Set(requests.map((request) => `${request.exchange}:${request.gtExchangeVault}`));
  const unique = new Map<string, GmsolDecodedGtExchange>();
  for (const account of accounts) {
    if (
      account.programOwner === scope.program &&
      account.owner === scope.owner &&
      account.rentReceiver === scope.owner &&
      account.store === scope.store &&
      requestPairs.has(`${account.exchange}:${account.vault}`)
    ) {
      unique.set(account.exchange, account);
    }
  }
  return [...unique.values()];
}

export function selectClaimableGmsolRent({
  candidates,
  vaults,
  scope,
}: {
  candidates: readonly GmsolDecodedGtExchange[];
  vaults: ReadonlyMap<string, GmsolDecodedGtExchangeVault>;
  scope: GmsolRentScope;
}) {
  const accounts = candidates.filter((account) => {
    const vault = vaults.get(account.vault);
    return (
      account.owner === scope.owner &&
      account.rentReceiver === scope.owner &&
      vault !== undefined &&
      vault.programOwner === scope.program &&
      vault.store === scope.store &&
      (vault.flags & GT_EXCHANGE_VAULT_CONFIRMED_BIT) !== 0
    );
  });

  return {
    accounts: accounts.map((account) => ({
      ...account,
      createdAt: vaults.get(account.vault)!.createdAt,
    })),
    totalLamports: accounts.reduce((sum, account) => sum + account.lamports, 0n),
    accountCount: accounts.length,
  };
}

export function decodeGmsolTreasuryVaultConfig(account: EncodedSolanaAccount): GmsolDecodedTreasuryVaultConfig {
  const bytes = decodeBase64AccountBytes(account.data);
  if (
    account.owner !== GMSOL_TREASURY_PROGRAM_ID ||
    account.executable ||
    bytes.length < TREASURY_VAULT_CONFIG_ACCOUNT_SIZE ||
    !hasDiscriminator(bytes, TREASURY_VAULT_CONFIG_DISCRIMINATOR)
  ) {
    throw new Error("Invalid Solana TreasuryVaultConfig account");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(TREASURY_VAULT_CONFIG_LAYOUT.tokensCount, true);
  if (count > TREASURY_VAULT_CONFIG_LAYOUT.maxTokens) {
    throw new Error("Invalid Solana TreasuryVaultConfig token count");
  }
  const tokens: string[] = [];
  for (let i = 0; i < count; i++) {
    tokens.push(
      readPubkey(bytes, TREASURY_VAULT_CONFIG_LAYOUT.tokensData + i * TREASURY_VAULT_CONFIG_LAYOUT.tokenEntrySize)
    );
  }
  return {
    config: readPubkey(bytes, TREASURY_VAULT_CONFIG_LAYOUT.config),
    tokens,
  };
}

export function decodeGmsolGtBank(account: EncodedSolanaAccount): GmsolDecodedGtBank {
  const bytes = decodeBase64AccountBytes(account.data);
  if (
    account.owner !== GMSOL_TREASURY_PROGRAM_ID ||
    account.executable ||
    bytes.length < GT_BANK_ACCOUNT_SIZE ||
    !hasDiscriminator(bytes, GT_BANK_DISCRIMINATOR)
  ) {
    throw new Error("Invalid Solana GtBank account");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(GT_BANK_LAYOUT.balancesCount, true);
  if (count > GT_BANK_LAYOUT.maxBalances) {
    throw new Error("Invalid Solana GtBank balances count");
  }
  const tokens: string[] = [];
  const nonZeroTokens: string[] = [];
  for (let i = 0; i < count; i++) {
    const entryOffset = GT_BANK_LAYOUT.balancesData + i * GT_BANK_LAYOUT.balanceEntrySize;
    const token = readPubkey(bytes, entryOffset);
    const amount = view.getBigUint64(entryOffset + GT_BANK_LAYOUT.balanceAmountRelOffset, true);
    tokens.push(token);
    if (amount > 0n) {
      nonZeroTokens.push(token);
    }
  }
  return {
    treasuryVaultConfig: readPubkey(bytes, GT_BANK_LAYOUT.treasuryVaultConfig),
    gtExchangeVault: readPubkey(bytes, GT_BANK_LAYOUT.gtExchangeVault),
    remainingConfirmedGtAmount: view.getBigUint64(GT_BANK_LAYOUT.remainingConfirmedGtAmount, true),
    tokens,
    nonZeroTokens,
  };
}
