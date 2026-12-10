import { t } from "@lingui/macro";
import { AccountRole, address, type Instruction } from "@solana/kit";

import {
  GMSOL_LP_PROGRAM_ID,
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import {
  decodeGmsolStakeGlobalState,
  decodeGmsolStakePosition,
  decodeSolanaMintInfo,
  getGmsolStakeGlobalStateAddress,
} from "domain/gmsol/gtPoints/decoders/stakeDecoder";
import { getGmsolEventAuthorityAddress, getGmsolUserAddress } from "domain/gmsol/transactions/addresses";
import { fetchGmsolUserExists } from "domain/gmsol/transactions/userAccount";
import type { ActiveSolanaSession } from "lib/solana/activeSession";
import { getSolanaAssociatedTokenAddress } from "lib/solana/balances";
import { fetchSolanaAccounts } from "lib/solana/rpc";

import {
  buildCreateAtaIdempotentInstruction,
  buildGmsolPrepareUserInstruction,
  runGmsolProgramBatchAction,
  type GmsolBatchBuildResult,
  type GmsolBatchItemResult,
  type GmsolPreparedAccountSpec,
  type GmsolProgramBatchOutcome,
  type GmsolProgramInstructionGroup,
} from "./sendGmsolProgramBatch";

export const UNSTAKE_LP_DISCRIMINATOR = Uint8Array.from([114, 4, 7, 206, 251, 176, 233, 119]);

export function encodeUnstakeLpInstructionData(positionId: bigint, unstakeAmount: bigint): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set(UNSTAKE_LP_DISCRIMINATOR, 0);
  const view = new DataView(bytes.buffer);
  view.setBigUint64(8, positionId, true);
  view.setBigUint64(16, unstakeAmount, true);
  return bytes;
}

export function buildGmsolUnstakeLpInstruction({
  owner,
  globalState,
  controller,
  lpMint,
  position,
  positionVault,
  gtUser,
  userLpToken,
  eventAuthority,
  tokenProgram,
  positionId,
  unstakeAmount,
}: {
  owner: string;
  globalState: string;
  controller: string;
  lpMint: string;
  position: string;
  positionVault: string;
  gtUser: string;
  userLpToken: string;
  eventAuthority: string;
  tokenProgram: string;
  positionId: bigint;
  unstakeAmount: bigint;
}): Instruction {
  return {
    programAddress: address(GMSOL_LP_PROGRAM_ID),
    accounts: [
      { address: address(globalState), role: AccountRole.READONLY },
      { address: address(controller), role: AccountRole.WRITABLE },
      { address: address(lpMint), role: AccountRole.READONLY },
      { address: address(GMSOL_STORE_ADDRESS), role: AccountRole.WRITABLE },
      { address: address(GMSOL_STORE_PROGRAM_ID), role: AccountRole.READONLY },
      { address: address(position), role: AccountRole.WRITABLE },
      { address: address(positionVault), role: AccountRole.WRITABLE },
      { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
      { address: address(gtUser), role: AccountRole.WRITABLE },
      { address: address(userLpToken), role: AccountRole.WRITABLE },
      { address: address(eventAuthority), role: AccountRole.READONLY },
      { address: address(tokenProgram), role: AccountRole.READONLY },
    ],
    data: encodeUnstakeLpInstructionData(positionId, unstakeAmount),
  };
}

export function submitUnstakeGmsolLp({
  positionAddresses,
  onBatchConfirmed,
}: {
  positionAddresses: readonly string[];
  onBatchConfirmed?: (confirmedIds: readonly string[], signature: string) => Promise<void> | void;
}): Promise<GmsolProgramBatchOutcome> {
  return runGmsolProgramBatchAction({
    actionKind: "unstakeLp",
    itemIds: positionAddresses,
    build: buildUnstakeGmsolLpGroups,
    onBatchConfirmed,
  });
}

async function buildUnstakeGmsolLpGroups({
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
  // Verify GlobalState account integrity; full unstake remains allowed even when claimEnabled is false.
  decodeGmsolStakeGlobalState(globalStateAccount, globalStateAddress);

  const decodedPositions = [];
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
    decodedPositions.push(decoded);
  }

  if (decodedPositions.length === 0) {
    return { groups: [], results };
  }

  const uniqueMints = [...new Set(decodedPositions.map((position) => position.lpMint))];
  const mintAccounts = await fetchSolanaAccounts(uniqueMints.map(address));
  const tokenProgramByMint = new Map<string, string>();
  uniqueMints.forEach((mint, idx) => {
    const mintAcc = mintAccounts[idx];
    const tokenProgram = mintAcc ? decodeSolanaMintInfo(mintAcc).tokenProgram : SOLANA_TOKEN_PROGRAM_ID;
    tokenProgramByMint.set(mint, tokenProgram);
  });

  const groups: GmsolProgramInstructionGroup[] = await Promise.all(
    decodedPositions.map(async (decoded) => {
      const tokenProgram = tokenProgramByMint.get(decoded.lpMint) ?? SOLANA_TOKEN_PROGRAM_ID;
      const positionVault = decoded.vault;
      const userLpToken = await getSolanaAssociatedTokenAddress({
        owner,
        mint: decoded.lpMint,
        tokenProgram,
      });

      const prepInstructions: Instruction[] = [];
      const prepAccounts: GmsolPreparedAccountSpec[] = [];

      // UnstakeLp always deserializes `gt_user: AccountLoader<UserHeader>`, even when unclaimed GT is 0.
      if (!hasUser) {
        prepInstructions.push(buildGmsolPrepareUserInstruction({ owner, userPda: gtUser }));
        prepAccounts.push({ address: gtUser, kind: "user" });
      }
      prepInstructions.push(
        buildCreateAtaIdempotentInstruction({
          payer: owner,
          ata: userLpToken,
          owner,
          mint: decoded.lpMint,
          tokenProgram,
        })
      );
      prepAccounts.push({
        address: userLpToken,
        kind: "tokenAccount",
        tokenProgram,
      });

      return {
        itemId: decoded.address,
        prepInstructions,
        prepAccounts,
        actionInstruction: buildGmsolUnstakeLpInstruction({
          owner,
          globalState: globalStateAddress,
          controller: decoded.controller,
          lpMint: decoded.lpMint,
          position: decoded.address,
          positionVault,
          gtUser,
          userLpToken,
          eventAuthority,
          tokenProgram,
          positionId: decoded.positionId,
          unstakeAmount: decoded.stakedAmount,
        }),
      };
    })
  );

  return { groups, results };
}
