import {
  address,
  getAddressDecoder,
  getAddressEncoder,
  getBase58Decoder,
  getProgramDerivedAddress,
  type ReadonlyUint8Array,
} from "@solana/kit";

import { GMSOL_LP_PROGRAM_ID } from "config/gmsol/program";

// Borsh account layouts including the Anchor discriminator, protocol revision 7fe4008292ff.
// programs/liquidity-provider/src/lib.rs: Position and LpTokenController.
const PUBKEY_BYTES = 32;
const U32_BYTES = 4;
const U64_BYTES = 8;
const POSITION_LAYOUT = {
  owner: 8,
  controller: 40,
  lpMint: 72,
  vault: 104,
  positionId: 136,
  stakedAmount: 144,
  reservedOffset: 193,
  reservedCapacity: 64,
} as const;
const CONTROLLER_LAYOUT = {
  globalState: 8,
  lpTokenMint: 40,
  controllerIndex: 72,
  isEnabled: 88,
  reservedOffset: 114,
  reservedCapacity: 256,
} as const;

const POSITION_DISCRIMINATOR = [170, 188, 143, 228, 122, 64, 247, 208];
export const GMSOL_LP_POSITION_FILTER = getBase58Decoder().decode(Uint8Array.from(POSITION_DISCRIMINATOR));
const CONTROLLER_DISCRIMINATOR = [210, 163, 6, 69, 215, 217, 239, 57];

export type GmsolStakingPosition = {
  address: string;
  owner: string;
  controller: string;
  mint: string;
  vault: string;
  positionId: bigint;
  amount: bigint;
};

type StakingAccount = { owner: string; executable: boolean; data: readonly [string, "base64"] };

function decodeAccount(account: StakingAccount, discriminator: number[], reservedOffset: number, capacity: number) {
  const bytes = Uint8Array.from(atob(account.data[0]), (character) => character.charCodeAt(0));
  if (
    account.owner !== GMSOL_LP_PROGRAM_ID ||
    account.executable ||
    bytes.length < reservedOffset + U32_BYTES ||
    discriminator.some((byte, index) => bytes[index] !== byte)
  ) {
    throw new Error("Invalid Solana staking account");
  }
  const view = new DataView(bytes.buffer);
  const reservedLength = view.getUint32(reservedOffset, true);
  if (reservedLength > capacity || reservedOffset + U32_BYTES + reservedLength > bytes.length) {
    throw new Error("Invalid Solana staking account layout");
  }
  return {
    bytes,
    view,
    pubkey: (offset: number) => getAddressDecoder().decode(bytes.subarray(offset, offset + PUBKEY_BYTES)),
  };
}

export async function getGmsolStakingAddress(seeds: readonly (string | ReadonlyUint8Array)[]) {
  const [derived] = await getProgramDerivedAddress({
    programAddress: address(GMSOL_LP_PROGRAM_ID),
    seeds: seeds.map((seed) => (typeof seed === "string" ? new TextEncoder().encode(seed) : seed)),
  });
  return derived;
}

export async function decodeGmsolStakingPosition({
  account,
  positionAddress,
  owner,
}: {
  account: StakingAccount;
  positionAddress: string;
  owner: string;
}): Promise<GmsolStakingPosition> {
  const { view, pubkey } = decodeAccount(
    account,
    POSITION_DISCRIMINATOR,
    POSITION_LAYOUT.reservedOffset,
    POSITION_LAYOUT.reservedCapacity
  );
  const position = {
    address: positionAddress,
    owner: pubkey(POSITION_LAYOUT.owner),
    controller: pubkey(POSITION_LAYOUT.controller),
    mint: pubkey(POSITION_LAYOUT.lpMint),
    vault: pubkey(POSITION_LAYOUT.vault),
    positionId: view.getBigUint64(POSITION_LAYOUT.positionId, true),
    amount: view.getBigUint64(POSITION_LAYOUT.stakedAmount, true),
  };
  const encoder = getAddressEncoder();
  const id = new Uint8Array(U64_BYTES);
  new DataView(id.buffer).setBigUint64(0, position.positionId, true);
  const [expectedPosition, expectedVault] = await Promise.all([
    getGmsolStakingAddress([
      "position",
      encoder.encode(address(position.controller)),
      encoder.encode(address(owner)),
      id,
    ]),
    getGmsolStakingAddress(["vault", encoder.encode(address(positionAddress))]),
  ]);
  if (position.owner !== owner || positionAddress !== expectedPosition || position.vault !== expectedVault) {
    throw new Error("Solana staking position identity does not match");
  }
  return position;
}

export async function validateGmsolStakingController({
  account,
  position,
}: {
  account: StakingAccount;
  position: GmsolStakingPosition;
}) {
  const { bytes, view, pubkey } = decodeAccount(
    account,
    CONTROLLER_DISCRIMINATOR,
    CONTROLLER_LAYOUT.reservedOffset,
    CONTROLLER_LAYOUT.reservedCapacity
  );
  const globalState = await getGmsolStakingAddress(["global_state"]);
  const index = new Uint8Array(U64_BYTES);
  new DataView(index.buffer).setBigUint64(0, view.getBigUint64(CONTROLLER_LAYOUT.controllerIndex, true), true);
  const encoder = getAddressEncoder();
  const expected = await getGmsolStakingAddress([
    "lp_token_controller",
    encoder.encode(globalState),
    encoder.encode(address(position.mint)),
    index,
  ]);
  if (
    pubkey(CONTROLLER_LAYOUT.globalState) !== globalState ||
    pubkey(CONTROLLER_LAYOUT.lpTokenMint) !== position.mint ||
    position.controller !== expected ||
    bytes[CONTROLLER_LAYOUT.isEnabled] > 1
  ) {
    throw new Error("Solana staking controller identity does not match");
  }
  // Disabled controllers still own valid positions. Staking eligibility is not a balance filter.
  return globalState;
}
