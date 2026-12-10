import {
  address,
  getAddressEncoder,
  getBase58Decoder,
  getProgramDerivedAddress,
  type ReadonlyUint8Array,
} from "@solana/kit";

import {
  GMSOL_LP_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { GMSOL_STAKE_APY_BUCKETS } from "sdk/utils/gmsol";

import {
  decodeBase64AccountBytes,
  hasDiscriminator,
  readPubkey,
  readU128LE,
  type EncodedSolanaAccount,
} from "./storeGtDecoder";

const U32_BYTES = 4;
const U64_BYTES = 8;
const U128_BYTES = 16;
const SPL_MINT_MIN_SIZE = 82;

export const STAKE_GLOBAL_STATE_DISCRIMINATOR = [163, 46, 74, 168, 216, 123, 133, 98] as const;
export const STAKE_CONTROLLER_DISCRIMINATOR = [210, 163, 6, 69, 215, 217, 239, 57] as const;
export const STAKE_POSITION_DISCRIMINATOR = [170, 188, 143, 228, 122, 64, 247, 208] as const;

export const GMSOL_STAKE_CONTROLLER_FILTER = getBase58Decoder().decode(Uint8Array.from(STAKE_CONTROLLER_DISCRIMINATOR));
export const GMSOL_STAKE_POSITION_FILTER = getBase58Decoder().decode(Uint8Array.from(STAKE_POSITION_DISCRIMINATOR));

// Borsh account layouts including the 8-byte Anchor discriminator (programs/liquidity-provider/src/lib.rs).
const GLOBAL_STATE_LAYOUT = {
  authority: 8,
  pendingAuthority: 40,
  apyGradient: 72, // 53 * 16 = 848 bytes -> ends at 920
  minStakeValue: 920,
  claimEnabled: 936,
  bump: 937,
  pricingStalenessSeconds: 938,
  reservedOffset: 942,
  reservedCapacity: 256,
} as const;

const CONTROLLER_LAYOUT = {
  globalState: 8,
  lpTokenMint: 40,
  controllerIndex: 72,
  totalPositions: 80,
  isEnabled: 88,
  disabledAt: 89,
  disabledCumInvCost: 97,
  bump: 113,
  reservedOffset: 114,
  reservedCapacity: 256,
} as const;

const POSITION_LAYOUT = {
  owner: 8,
  controller: 40,
  lpMint: 72,
  vault: 104,
  positionId: 136,
  stakedAmount: 144,
  stakedValueUsd: 152,
  stakeStartTime: 168,
  cumInvCost: 176,
  bump: 192,
  reservedOffset: 193,
  reservedCapacity: 64,
} as const;

export type GmsolStakeGlobalState = {
  address: string;
  apyGradient: bigint[];
  minStakeValueUsd20: bigint;
  claimEnabled: boolean;
  pricingStalenessSeconds: number;
};

export type GmsolStakeController = {
  address: string;
  globalState: string;
  lpTokenMint: string;
  controllerIndex: bigint;
  totalPositions: bigint;
  isEnabled: boolean;
  disabledAt: number;
  disabledCumInvCost: bigint;
};

export type GmsolStakePosition = {
  address: string;
  owner: string;
  controller: string;
  lpMint: string;
  vault: string;
  positionId: bigint;
  stakedAmount: bigint;
  stakedValueUsd20: bigint;
  stakeStartTime: number;
  cumInvCost: bigint;
};

export type DecodedSolanaMint = {
  decimals: number;
  supply: bigint;
  tokenProgram: typeof SOLANA_TOKEN_PROGRAM_ID | typeof SOLANA_TOKEN_2022_PROGRAM_ID;
};

function encodeU64LE(value: bigint): Uint8Array {
  const bytes = new Uint8Array(U64_BYTES);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
}

function decodeStakeBorshEnvelope(
  account: EncodedSolanaAccount,
  discriminator: readonly number[],
  reservedOffset: number,
  reservedCapacity: number
) {
  const bytes = decodeBase64AccountBytes(account.data);
  if (
    account.owner !== GMSOL_LP_PROGRAM_ID ||
    account.executable ||
    bytes.length < reservedOffset + U32_BYTES ||
    !hasDiscriminator(bytes, discriminator)
  ) {
    throw new Error("Invalid Solana staking account");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const reservedLength = view.getUint32(reservedOffset, true);
  if (reservedLength > reservedCapacity || reservedOffset + U32_BYTES + reservedLength > bytes.length) {
    throw new Error("Invalid Solana staking account layout");
  }
  return { bytes, view };
}

export async function getGmsolStakePda(seeds: readonly (string | ReadonlyUint8Array)[]) {
  const [derived] = await getProgramDerivedAddress({
    programAddress: address(GMSOL_LP_PROGRAM_ID),
    seeds: seeds.map((seed) => (typeof seed === "string" ? new TextEncoder().encode(seed) : seed)),
  });
  return derived;
}

export function getGmsolStakeGlobalStateAddress() {
  return getGmsolStakePda(["global_state"]);
}

export function getGmsolStakeEventAuthorityAddress() {
  return getGmsolStakePda(["__event_authority"]);
}

export function decodeGmsolStakeGlobalState(
  account: EncodedSolanaAccount,
  stateAddress: string
): GmsolStakeGlobalState {
  const { bytes, view } = decodeStakeBorshEnvelope(
    account,
    STAKE_GLOBAL_STATE_DISCRIMINATOR,
    GLOBAL_STATE_LAYOUT.reservedOffset,
    GLOBAL_STATE_LAYOUT.reservedCapacity
  );
  const claimByte = bytes[GLOBAL_STATE_LAYOUT.claimEnabled]!;
  if (claimByte > 1) {
    throw new Error("Invalid Solana Stake GlobalState claim_enabled flag");
  }

  const apyGradient: bigint[] = [];
  for (let i = 0; i < GMSOL_STAKE_APY_BUCKETS; i++) {
    apyGradient.push(readU128LE(view, GLOBAL_STATE_LAYOUT.apyGradient + i * U128_BYTES));
  }

  return {
    address: stateAddress,
    apyGradient,
    minStakeValueUsd20: readU128LE(view, GLOBAL_STATE_LAYOUT.minStakeValue),
    claimEnabled: claimByte === 1,
    pricingStalenessSeconds: view.getUint32(GLOBAL_STATE_LAYOUT.pricingStalenessSeconds, true),
  };
}

export async function decodeGmsolStakeController({
  account,
  controllerAddress,
  expectedGlobalState,
}: {
  account: EncodedSolanaAccount;
  controllerAddress: string;
  expectedGlobalState: string;
}): Promise<GmsolStakeController> {
  const { bytes, view } = decodeStakeBorshEnvelope(
    account,
    STAKE_CONTROLLER_DISCRIMINATOR,
    CONTROLLER_LAYOUT.reservedOffset,
    CONTROLLER_LAYOUT.reservedCapacity
  );

  const enabledByte = bytes[CONTROLLER_LAYOUT.isEnabled]!;
  if (enabledByte > 1) {
    throw new Error("Invalid Solana Stake controller is_enabled flag");
  }

  const globalState = readPubkey(bytes, CONTROLLER_LAYOUT.globalState);
  const lpTokenMint = readPubkey(bytes, CONTROLLER_LAYOUT.lpTokenMint);
  const controllerIndex = view.getBigUint64(CONTROLLER_LAYOUT.controllerIndex, true);
  const encoder = getAddressEncoder();
  const expectedAddress = await getGmsolStakePda([
    "lp_token_controller",
    encoder.encode(address(expectedGlobalState)),
    encoder.encode(address(lpTokenMint)),
    encodeU64LE(controllerIndex),
  ]);

  if (globalState !== expectedGlobalState || controllerAddress !== expectedAddress) {
    throw new Error("Solana staking controller identity does not match");
  }

  return {
    address: controllerAddress,
    globalState,
    lpTokenMint,
    controllerIndex,
    totalPositions: view.getBigUint64(CONTROLLER_LAYOUT.totalPositions, true),
    isEnabled: enabledByte === 1,
    disabledAt: Number(view.getBigInt64(CONTROLLER_LAYOUT.disabledAt, true)),
    disabledCumInvCost: readU128LE(view, CONTROLLER_LAYOUT.disabledCumInvCost),
  };
}

export async function decodeGmsolStakePosition({
  account,
  positionAddress,
  owner,
}: {
  account: EncodedSolanaAccount;
  positionAddress: string;
  owner: string;
}): Promise<GmsolStakePosition> {
  const { bytes, view } = decodeStakeBorshEnvelope(
    account,
    STAKE_POSITION_DISCRIMINATOR,
    POSITION_LAYOUT.reservedOffset,
    POSITION_LAYOUT.reservedCapacity
  );

  const decodedOwner = readPubkey(bytes, POSITION_LAYOUT.owner);
  const controller = readPubkey(bytes, POSITION_LAYOUT.controller);
  const lpMint = readPubkey(bytes, POSITION_LAYOUT.lpMint);
  const vault = readPubkey(bytes, POSITION_LAYOUT.vault);
  const positionId = view.getBigUint64(POSITION_LAYOUT.positionId, true);

  const encoder = getAddressEncoder();
  const [expectedPosition, expectedVault] = await Promise.all([
    getGmsolStakePda([
      "position",
      encoder.encode(address(controller)),
      encoder.encode(address(owner)),
      encodeU64LE(positionId),
    ]),
    getGmsolStakePda(["vault", encoder.encode(address(positionAddress))]),
  ]);

  if (decodedOwner !== owner || positionAddress !== expectedPosition || vault !== expectedVault) {
    throw new Error("Solana staking position identity does not match");
  }

  return {
    address: positionAddress,
    owner: decodedOwner,
    controller,
    lpMint,
    vault,
    positionId,
    stakedAmount: view.getBigUint64(POSITION_LAYOUT.stakedAmount, true),
    stakedValueUsd20: readU128LE(view, POSITION_LAYOUT.stakedValueUsd),
    stakeStartTime: Number(view.getBigInt64(POSITION_LAYOUT.stakeStartTime, true)),
    cumInvCost: readU128LE(view, POSITION_LAYOUT.cumInvCost),
  };
}

export function decodeSolanaMintInfo(account: EncodedSolanaAccount | null | undefined): DecodedSolanaMint {
  if (!account || account.executable) {
    throw new Error("Missing Solana SPL Mint account");
  }
  if (account.owner !== SOLANA_TOKEN_PROGRAM_ID && account.owner !== SOLANA_TOKEN_2022_PROGRAM_ID) {
    throw new Error(`Unsupported Solana Mint owner program: ${account.owner}`);
  }
  const bytes = decodeBase64AccountBytes(account.data);
  if (bytes.length < SPL_MINT_MIN_SIZE) {
    throw new Error("Invalid Solana SPL Mint account size");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isInitialized = view.getUint8(45);
  if (isInitialized !== 1) {
    throw new Error("Solana SPL Mint is not initialized");
  }
  return {
    supply: view.getBigUint64(36, true),
    decimals: view.getUint8(44),
    tokenProgram: account.owner,
  };
}
