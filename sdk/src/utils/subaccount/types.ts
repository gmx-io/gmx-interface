import type { AnyChainId, ContractsChainId } from "configs/chains";
import type { IAbstractSigner } from "utils/signer";

export type SubaccountOnchainData = {
  active: boolean;
  maxAllowedCount: bigint;
  currentActionsCount: bigint;
  expiresAt: bigint;
  approvalNonce: bigint;
  multichainApprovalNonce: bigint;
  integrationId: string | undefined;
  revocationCounter: bigint;
};

export type SubaccountSerializedConfig = {
  privateKey: string;
  address: string;
  isNew?: boolean;
  version?: number;
};

export type SubaccountApproval = {
  subaccount: string;
  nonce: bigint;
  shouldAdd: boolean;
  expiresAt: bigint;
  maxAllowedCount: bigint;
  actionType: string;
  desChainId: bigint;
  deadline: bigint;
  integrationId: string;
  revocationCounter?: bigint;
  eip6492SignatureWrapperHash?: string;
};

export type SignedSubaccountApproval = SubaccountApproval & {
  signature: string;
  signedAt: number;
  signatureChainId: AnyChainId;
  subaccountRouterAddress: string;
  /** The trader changed the limits with it, so it can't be dropped before they are on chain */
  isLimitsUpdate?: boolean;
};

export type EmptySubaccountApproval = SubaccountApproval & { signature: string };

export type SdkSubaccountApproval = SignedSubaccountApproval | EmptySubaccountApproval;

export type SdkSubaccountStatus = SubaccountOnchainData & {
  remainingActions: bigint;
};

export type StoredSubaccountApproval = {
  message: SignedSubaccountApproval;
  submittedRequestId?: string;
};

export type SubaccountState = {
  account?: string;
  address: string;
  approval?: StoredSubaccountApproval;
  onchainData?: SdkSubaccountStatus;
  lastStatusFetchedAt?: number;
};

export type Subaccount = {
  address: string;
  chainId: ContractsChainId;
  signerChainId: AnyChainId;
  signer: IAbstractSigner;
  signedApproval: SignedSubaccountApproval;
  onchainData: SubaccountOnchainData;
};

export type SubaccountValidations = {
  isExpired: boolean;
  isActionsExceeded: boolean;
  isNonceExpired: boolean;
  isApprovalInvalid: boolean;
  isValid: boolean;
};

export type SubaccountSession = {
  address: string;
  approval?: {
    message: Record<string, any>;
    signature: string;
  };
};
