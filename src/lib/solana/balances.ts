import {
  address,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  getStructDecoder,
  getU8Decoder,
  getU32Decoder,
  getU64Decoder,
} from "@solana/kit";

import {
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
} from "config/gmsol/program";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";

import { fetchSolanaAccounts, type SolanaAccountReadOptions } from "./rpc";

export const TOKEN_ACCOUNT_SIZE = 165;
// SPL Token account states, the Token-2022 account type, and its extension TLV header: a u16 type, then a u16 length.
const TOKEN_ACCOUNT_STATE = { initialized: 1, frozen: 2 } as const;
const TOKEN_2022_ACCOUNT_TYPE = 2;
const TLV_HEADER_BYTES = 4;
const TLV_LENGTH_OFFSET = 2;

const tokenAccountDecoder = getStructDecoder([
  ["mint", getAddressDecoder()],
  ["owner", getAddressDecoder()],
  ["amount", getU64Decoder()],
  ["delegateOption", getU32Decoder()],
  ["delegate", getAddressDecoder()],
  ["state", getU8Decoder()],
  ["nativeOption", getU32Decoder()],
  ["nativeReserve", getU64Decoder()],
  ["delegatedAmount", getU64Decoder()],
  ["closeAuthorityOption", getU32Decoder()],
  ["closeAuthority", getAddressDecoder()],
]);

export type SolanaBalances = Record<string, bigint>;

export type SolanaBalanceToken = {
  address: string;
  tokenProgram: typeof SOLANA_TOKEN_PROGRAM_ID | typeof SOLANA_TOKEN_2022_PROGRAM_ID;
};

export async function getSolanaAssociatedTokenAddress({
  owner,
  mint,
  tokenProgram,
}: {
  owner: string;
  mint: string;
  tokenProgram: string;
}) {
  const encoder = getAddressEncoder();
  const [ata] = await getProgramDerivedAddress({
    programAddress: address(SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID),
    seeds: [encoder.encode(address(owner)), encoder.encode(address(tokenProgram)), encoder.encode(address(mint))],
  });
  return ata;
}

export async function fetchSolanaBalances(params: {
  owner: string;
  tokens: readonly SolanaBalanceToken[];
  readOptions?: SolanaAccountReadOptions;
}): Promise<SolanaBalances> {
  return (await fetchSolanaWalletState(params)).balances;
}

export async function fetchSolanaWalletState({
  owner,
  tokens,
  readOptions,
}: {
  owner: string;
  tokens: readonly SolanaBalanceToken[];
  readOptions?: SolanaAccountReadOptions;
}): Promise<{ balances: SolanaBalances; initializedTokenMints: string[] }> {
  const ownerAddress = address(owner);
  const tokenAccounts = await Promise.all(
    tokens.map(async (token) => {
      const ata = await getSolanaAssociatedTokenAddress({
        owner: ownerAddress,
        mint: token.address,
        tokenProgram: token.tokenProgram,
      });
      return { token, ata };
    })
  );
  const [nativeAccount, ...accounts] = await fetchSolanaAccounts([
    ownerAddress,
    ...tokenAccounts.map(({ ata }) => ata),
  ], readOptions);
  if (nativeAccount && (nativeAccount.owner !== SOLANA_SYSTEM_PROGRAM_ID || nativeAccount.executable)) {
    throw new Error(`Invalid Solana wallet account: ${owner}`);
  }
  const balances: SolanaBalances = { [NATIVE_TOKEN_ADDRESS]: nativeAccount?.lamports ?? 0n };

  const initializedTokenMints: string[] = [];
  tokenAccounts.forEach(({ token, ata }, index) => {
    const account = accounts[index];
    if (!account || isSolanaEmptyAccount(account)) {
      balances[token.address] = 0n;
      return;
    }
    balances[token.address] = decodeSolanaTokenBalance({ account, token, owner: ownerAddress, ata });
    initializedTokenMints.push(token.address);
  });
  return { balances, initializedTokenMints };
}

export function isSolanaEmptyAccount(account: {
  owner: string;
  executable: boolean;
  data: readonly [string, "base64"];
}) {
  return account.owner === SOLANA_SYSTEM_PROGRAM_ID && !account.executable && account.data[0] === "";
}

export function decodeSolanaTokenBalance({
  account,
  token,
  owner,
  ata,
}: {
  account: { owner: string; executable: boolean; data: readonly [string, "base64"] };
  token: SolanaBalanceToken;
  owner: string;
  ata: string;
}) {
  if (account.owner !== token.tokenProgram || account.executable) {
    throw new Error(`Invalid Solana token program for account: ${ata}`);
  }
  const data = Uint8Array.from(atob(account.data[0]), (char) => char.charCodeAt(0));
  if (
    data.length < TOKEN_ACCOUNT_SIZE ||
    (token.tokenProgram === SOLANA_TOKEN_PROGRAM_ID && data.length !== TOKEN_ACCOUNT_SIZE)
  ) {
    throw new Error(`Invalid Solana token account size: ${ata}`);
  }
  if (data.length > TOKEN_ACCOUNT_SIZE) {
    validateTokenExtensions(data);
  }
  const decoded = tokenAccountDecoder.decode(data);
  if (
    decoded.mint !== token.address ||
    decoded.owner !== owner ||
    (decoded.state !== TOKEN_ACCOUNT_STATE.initialized && decoded.state !== TOKEN_ACCOUNT_STATE.frozen) ||
    decoded.delegateOption > 1 ||
    decoded.nativeOption > 1 ||
    decoded.closeAuthorityOption > 1
  ) {
    throw new Error(`Invalid Solana token account data: ${ata}`);
  }
  return decoded.amount;
}

// Token-2022 shares the base layout, followed by an account type and TLV extensions.
// Validate the envelope without interpreting extensions as spendable balances.
function validateTokenExtensions(data: Uint8Array) {
  if (data[TOKEN_ACCOUNT_SIZE] !== TOKEN_2022_ACCOUNT_TYPE) {
    throw new Error("Invalid Token-2022 account type");
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = TOKEN_ACCOUNT_SIZE + 1;
  while (offset < data.length) {
    if (data.subarray(offset).every((byte) => byte === 0)) {
      break;
    }
    if (offset + TLV_HEADER_BYTES > data.length) {
      throw new Error("Truncated Token-2022 extension header");
    }
    const length = view.getUint16(offset + TLV_LENGTH_OFFSET, true);
    offset += TLV_HEADER_BYTES + length;
    if (offset > data.length) {
      throw new Error("Truncated Token-2022 extension data");
    }
  }
}
