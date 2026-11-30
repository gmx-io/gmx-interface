import {
  address,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  type ReadonlyUint8Array,
} from "@solana/kit";

export const GMSOL_LP_PROGRAM_ID = "LPMWczEVgXyQ3979XaqqEttanCXmYGvtJqPVtw1PvC8";
export const GMSOL_LP_POSITION_FILTER = "VZMoMoKgZQb";

const POSITION_DISCRIMINATOR = [170, 188, 143, 228, 122, 64, 247, 208];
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

// liquidity-provider Position and LpTokenController at SDK revision 7fe4008292ff.
function decodeAccount(account: StakingAccount, discriminator: number[], reservedOffset: number, capacity: number) {
  const bytes = Uint8Array.from(atob(account.data[0]), (character) => character.charCodeAt(0));
  if (
    account.owner !== GMSOL_LP_PROGRAM_ID ||
    account.executable ||
    bytes.length < reservedOffset + 4 ||
    discriminator.some((byte, index) => bytes[index] !== byte)
  ) {
    throw new Error("Invalid Solana staking account");
  }
  const view = new DataView(bytes.buffer);
  const reservedLength = view.getUint32(reservedOffset, true);
  if (reservedLength > capacity || reservedOffset + 4 + reservedLength > bytes.length) {
    throw new Error("Invalid Solana staking account layout");
  }
  return {
    bytes,
    view,
    pubkey: (offset: number) => getAddressDecoder().decode(bytes.subarray(offset, offset + 32)),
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
  const { view, pubkey } = decodeAccount(account, POSITION_DISCRIMINATOR, 193, 64);
  const position = {
    address: positionAddress,
    owner: pubkey(8),
    controller: pubkey(40),
    mint: pubkey(72),
    vault: pubkey(104),
    positionId: view.getBigUint64(136, true),
    amount: view.getBigUint64(144, true),
  };
  const encoder = getAddressEncoder();
  const id = new Uint8Array(8);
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
  const { bytes, view, pubkey } = decodeAccount(account, CONTROLLER_DISCRIMINATOR, 114, 256);
  const globalState = await getGmsolStakingAddress(["global_state"]);
  const index = new Uint8Array(8);
  new DataView(index.buffer).setBigUint64(0, view.getBigUint64(72, true), true);
  const encoder = getAddressEncoder();
  const expected = await getGmsolStakingAddress([
    "lp_token_controller",
    encoder.encode(globalState),
    encoder.encode(address(position.mint)),
    index,
  ]);
  if (pubkey(8) !== globalState || pubkey(40) !== position.mint || position.controller !== expected || bytes[88] > 1) {
    throw new Error("Solana staking controller identity does not match");
  }
  // Disabled controllers still own valid positions. Staking eligibility is not a balance filter.
  return globalState;
}
