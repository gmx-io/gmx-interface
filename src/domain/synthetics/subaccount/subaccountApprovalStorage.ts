import { zeroHash } from "viem";

import { SOURCE_CHAIN_IDS, type ContractsChainId, type SourceChainId } from "config/chains";
import { getSubaccountApprovalKey } from "config/localStorage";
import { isSourceChain } from "config/multichain";
import { readLocalStorageItem, removeLocalStorageItem, writeLocalStorageItem } from "lib/localStorage";
import { getIsLocalStoragePersistent } from "lib/localStorage/pinLocalStorage";
import type { SignedSubaccountApproval } from "sdk/utils/subaccount";

import { getSubaccountApprovalContextSrcChainId } from "./utils";

export function serializeSubaccountApproval(approval: SignedSubaccountApproval | undefined): string {
  if (!approval) {
    return "";
  }

  return JSON.stringify(approval, (_key, value) => (typeof value === "bigint" ? value.toString() : value));
}

export function deserializeSubaccountApproval(stored: string): SignedSubaccountApproval | undefined {
  if (!stored) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(stored);
    return {
      ...parsed,
      maxAllowedCount: BigInt(parsed.maxAllowedCount),
      expiresAt: BigInt(parsed.expiresAt),
      deadline: BigInt(parsed.deadline),
      nonce: BigInt(parsed.nonce),
      desChainId: BigInt(parsed.desChainId),
      revocationCounter: BigInt(parsed.revocationCounter ?? 0),
      eip6492SignatureWrapperHash: parsed.eip6492SignatureWrapperHash ?? zeroHash,
    };
  } catch (e) {
    return undefined;
  }
}

export function readStoredSubaccountApproval(
  chainId: ContractsChainId,
  account: string,
  srcChainId: SourceChainId | undefined
): SignedSubaccountApproval | undefined {
  const key = getSubaccountApprovalKey(chainId, account, srcChainId);

  if (!key) {
    return undefined;
  }

  return readLocalStorageItem(key, { deserializer: deserializeSubaccountApproval });
}

export function writeStoredSubaccountApproval(
  chainId: ContractsChainId,
  account: string,
  approval: SignedSubaccountApproval
): boolean {
  const srcChainId = getSubaccountApprovalContextSrcChainId(chainId, approval);
  const key = getSubaccountApprovalKey(chainId, account, srcChainId);

  if (!key) {
    return false;
  }

  writeLocalStorageItem(key, approval, { serializer: serializeSubaccountApproval });
  return readStoredSubaccountApproval(chainId, account, srcChainId)?.signature === approval.signature;
}

export function removeStoredSubaccountApproval(
  chainId: ContractsChainId,
  account: string,
  srcChainId: SourceChainId | undefined
): void {
  const key = getSubaccountApprovalKey(chainId, account, srcChainId);

  if (key) {
    removeLocalStorageItem(key);
  }
}

function getRelatedSourceChainIds(chainId: ContractsChainId): SourceChainId[] {
  return SOURCE_CHAIN_IDS.filter((sourceChainId) => isSourceChain(sourceChainId, chainId));
}

export function removeAllStoredSubaccountApprovals(
  chainId: ContractsChainId,
  account: string,
  except?: SignedSubaccountApproval
): void {
  const contextSrcChainIds: (SourceChainId | undefined)[] = [undefined, ...getRelatedSourceChainIds(chainId)];
  const keptSrcChainId = except && getSubaccountApprovalContextSrcChainId(chainId, except);

  for (const srcChainId of contextSrcChainIds) {
    if (!except || srcChainId !== keptSrcChainId) {
      removeStoredSubaccountApproval(chainId, account, srcChainId);
    }
  }
}

export function migrateLegacySubaccountApprovalSlot(chainId: ContractsChainId, account: string | undefined): void {
  if (!account || !getIsLocalStoragePersistent()) {
    return;
  }

  const legacyApproval = readStoredSubaccountApproval(chainId, account, undefined);

  if (!legacyApproval) {
    return;
  }

  const contextSrcChainId = getSubaccountApprovalContextSrcChainId(chainId, legacyApproval);

  if (contextSrcChainId === undefined) {
    return;
  }

  const existingContextApproval = readStoredSubaccountApproval(chainId, account, contextSrcChainId);

  if (!existingContextApproval && !writeStoredSubaccountApproval(chainId, account, legacyApproval)) {
    return;
  }

  const legacyKey = getSubaccountApprovalKey(chainId, account, undefined);

  if (legacyKey) {
    removeLocalStorageItem(legacyKey);
  }
}

export function findStoredSubaccountApprovals(
  chainId: ContractsChainId,
  account: string,
  subaccountAddress: string
): SignedSubaccountApproval[] {
  const contextSrcChainIds: (SourceChainId | undefined)[] = [undefined, ...getRelatedSourceChainIds(chainId)];
  const approvals: SignedSubaccountApproval[] = [];

  for (const srcChainId of contextSrcChainIds) {
    const candidate = readStoredSubaccountApproval(chainId, account, srcChainId);

    if (candidate?.subaccount === subaccountAddress) {
      approvals.push(candidate);
    }
  }

  return approvals;
}

/** Limits the trader saved replace every approval signed before them, also the ones of other networks */
export function findContextSubaccountApproval(
  chainId: ContractsChainId,
  account: string,
  subaccountAddress: string,
  srcChainId: SourceChainId | undefined
): SignedSubaccountApproval | undefined {
  const contextApproval = readStoredSubaccountApproval(chainId, account, srcChainId);
  let result = contextApproval?.subaccount === subaccountAddress ? contextApproval : undefined;

  for (const candidate of findStoredSubaccountApprovals(chainId, account, subaccountAddress)) {
    if (candidate.isLimitsUpdate && (!result || candidate.signedAt > result.signedAt)) {
      result = candidate;
    }
  }

  return result;
}

export function findFallbackSubaccountApproval(
  chainId: ContractsChainId,
  account: string,
  subaccountAddress: string
): SignedSubaccountApproval | undefined {
  let latestApproval: SignedSubaccountApproval | undefined;

  for (const candidate of findStoredSubaccountApprovals(chainId, account, subaccountAddress)) {
    if (!latestApproval || candidate.signedAt > latestApproval.signedAt) {
      latestApproval = candidate;
    }
  }

  return latestApproval;
}
