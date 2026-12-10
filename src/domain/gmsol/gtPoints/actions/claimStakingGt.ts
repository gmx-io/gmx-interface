import { t } from "@lingui/macro";
import { AccountRole, address, type Instruction } from "@solana/kit";

import { GMSOL_LP_PROGRAM_ID, GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import {
  decodeGmsolStakeGlobalState,
  decodeGmsolStakePosition,
  getGmsolStakeGlobalStateAddress,
} from "domain/gmsol/gtPoints/decoders/stakeDecoder";
import { getGmsolEventAuthorityAddress, getGmsolUserAddress } from "domain/gmsol/transactions/addresses";
import { fetchGmsolUserExists } from "domain/gmsol/transactions/userAccount";
import type { ActiveSolanaSession } from "lib/solana/activeSession";
import { fetchSolanaAccounts } from "lib/solana/rpc";

import {
  buildGmsolPrepareUserInstruction,
  runGmsolProgramBatchAction,
  type GmsolBatchBuildResult,
  type GmsolBatchItemResult,
  type GmsolPreparedAccountSpec,
  type GmsolProgramBatchOutcome,
  type GmsolProgramInstructionGroup,
} from "./sendGmsolProgramBatch";

export const CLAIM_GT_DISCRIMINATOR = Uint8Array.from([13, 225, 198, 47, 68, 147, 199, 163]);

export function encodeClaimGtInstructionData(positionId: bigint): Uint8Array {
  const bytes = new Uint8Array(16);
  bytes.set(CLAIM_GT_DISCRIMINATOR, 0);
  new DataView(bytes.buffer).setBigUint64(8, positionId, true);
  return bytes;
}

export function buildGmsolClaimGtInstruction({
  owner,
  globalState,
  controller,
  position,
  gtUser,
  eventAuthority,
  positionId,
}: {
  owner: string;
  globalState: string;
  controller: string;
  position: string;
  gtUser: string;
  eventAuthority: string;
  positionId: bigint;
}): Instruction {
  return {
    programAddress: address(GMSOL_LP_PROGRAM_ID),
    accounts: [
      { address: address(globalState), role: AccountRole.READONLY },
      { address: address(controller), role: AccountRole.READONLY },
      { address: address(GMSOL_STORE_ADDRESS), role: AccountRole.WRITABLE },
      { address: address(GMSOL_STORE_PROGRAM_ID), role: AccountRole.READONLY },
      { address: address(position), role: AccountRole.WRITABLE },
      { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
      { address: address(gtUser), role: AccountRole.WRITABLE },
      { address: address(eventAuthority), role: AccountRole.READONLY },
    ],
    data: encodeClaimGtInstructionData(positionId),
  };
}

export function submitClaimStakingGt({
  positionAddresses,
  onBatchConfirmed,
}: {
  positionAddresses: readonly string[];
  onBatchConfirmed?: (confirmedIds: readonly string[], signature: string) => Promise<void> | void;
}): Promise<GmsolProgramBatchOutcome> {
  return runGmsolProgramBatchAction({
    actionKind: "claimGt",
    itemIds: positionAddresses,
    build: buildClaimStakingGtGroups,
    onBatchConfirmed,
  });
}

async function buildClaimStakingGtGroups({
  session,
  itemIds: uniquePositions,
}: {
  session: ActiveSolanaSession;
  itemIds: string[];
}): Promise<GmsolBatchBuildResult> {
  const owner = session.owner;

  const [globalStateAddress, gtUser, eventAuthority, hasUser] = await Promise.all([
    getGmsolStakeGlobalStateAddress(),
    getGmsolUserAddress(owner),
    getGmsolEventAuthorityAddress(),
    fetchGmsolUserExists(owner),
  ]);

  const accounts = await fetchSolanaAccounts([address(globalStateAddress), ...uniquePositions.map(address)]);
  const globalStateAccount = accounts[0];
  if (!globalStateAccount) {
    throw new Error(t`Solana staking program state is unavailable.`);
  }
  const globalState = decodeGmsolStakeGlobalState(globalStateAccount, globalStateAddress);
  if (!globalState.claimEnabled) {
    throw new Error(t`GT claiming is temporarily paused.`);
  }

  const prepInstructions: Instruction[] = [];
  const prepAccounts: GmsolPreparedAccountSpec[] = [];
  if (!hasUser) {
    prepInstructions.push(buildGmsolPrepareUserInstruction({ owner, userPda: gtUser }));
    prepAccounts.push({ address: gtUser, kind: "user" });
  }

  const groups: GmsolProgramInstructionGroup[] = [];
  const results: GmsolBatchItemResult[] = [];
  for (let i = 0; i < uniquePositions.length; i++) {
    const positionAddress = uniquePositions[i];
    const positionAccount = accounts[i + 1];
    if (!positionAccount) {
        results.push({ itemId: positionAddress, status: "failed", error: t`This staking position is no longer active.` });
        continue;
    }
    const decoded = await decodeGmsolStakePosition({
      account: positionAccount,
      positionAddress,
      owner,
    });
    if (decoded.owner !== owner || decoded.stakedAmount <= 0n) {
      throw new Error(t`Staking position does not belong to the connected wallet.`);
    }

    groups.push({
      itemId: positionAddress,
      prepInstructions,
      prepAccounts,
      actionInstruction: buildGmsolClaimGtInstruction({
        owner,
        globalState: globalStateAddress,
        controller: decoded.controller,
        position: positionAddress,
        gtUser,
        eventAuthority,
        positionId: decoded.positionId,
      }),
    });
  }

  return { groups, results };
}
