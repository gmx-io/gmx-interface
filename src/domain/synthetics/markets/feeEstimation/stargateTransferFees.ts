import { maxUint256, StateOverride, zeroAddress } from "viem";

import type { AnyChainId, ContractsChainId, SettlementChainId, SourceChainId } from "config/chains";
import { RANDOM_WALLET } from "config/multichain";
import { SendParam } from "domain/multichain/types";
import type { GasPaymentParams } from "domain/synthetics/express/types";
import { getTokenData, type TokensData } from "domain/tokens";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";
import { abis } from "sdk/abis";
import { getWrappedToken } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { applyGasLimitBuffer } from "sdk/utils/gas/applyBuffer";
import { quoteFromNativeFee } from "sdk/utils/multichain/sendParams";
import { getUnlimitedTokenStateOverride } from "sdk/utils/multichain/stateOverrides";
import { BASIS_POINTS_DIVISOR_BIGINT } from "sdk/utils/numbers";

const LZ_NATIVE_FEE_BUFFER_BPS = 3000n; // 30%

function applyBufferBps(value: bigint, bufferBps: bigint): bigint {
  const buffer = bigMath.mulDiv(value, bufferBps, BASIS_POINTS_DIVISOR_BIGINT);
  return value + buffer;
}

export async function fetchLayerZeroNativeFee({
  chainId,
  stargateAddress,
  sendParams,
}: {
  chainId: AnyChainId;
  stargateAddress: string;
  sendParams: SendParam;
}): Promise<bigint> {
  const client = getPublicClientWithRpc(chainId);
  const result = await client.readContract({
    address: stargateAddress,
    abi: abis.IStargate,
    functionName: "quoteSend",
    args: [sendParams, false],
  });
  return applyBufferBps(result.nativeFee, LZ_NATIVE_FEE_BUFFER_BPS);
}

/**
 * `bridgeOut` takes the network fee and then the bridge fee from the GMX Account WNT, without our quote buffer.
 * Returns undefined until both the balance and the bridge fee are known.
 */
export function getIsWntInsufficientForBridgeOut({
  chainId,
  tokensData,
  bufferedNativeFee,
  gasPaymentParams,
  bridgedWntAmount = 0n,
}: {
  chainId: ContractsChainId;
  tokensData: TokensData | undefined;
  bufferedNativeFee: bigint | undefined;
  gasPaymentParams: Pick<GasPaymentParams, "gasPaymentTokenAddress" | "gasPaymentTokenAmount"> | undefined;
  /** Set when WNT itself is withdrawn: the amount leaves the same balance as the fees. */
  bridgedWntAmount?: bigint;
}): boolean | undefined {
  const wntAddress = getWrappedToken(chainId).address;
  const wntBalance = getTokenData(tokensData, wntAddress)?.gmxAccountBalance;

  if (wntBalance === undefined || bufferedNativeFee === undefined) {
    return undefined;
  }

  const nativeFee = bigMath.mulDiv(
    bufferedNativeFee,
    BASIS_POINTS_DIVISOR_BIGINT,
    BASIS_POINTS_DIVISOR_BIGINT + LZ_NATIVE_FEE_BUFFER_BPS,
    true
  );
  const networkFee =
    gasPaymentParams?.gasPaymentTokenAddress === wntAddress ? gasPaymentParams.gasPaymentTokenAmount : 0n;

  return wntBalance < bridgedWntAmount + nativeFee + networkFee;
}

export async function stargateTransferFees({
  chainId,
  stargateAddress,
  sendParams,
  tokenAddress,
  isPlatformToken = false,
  forceFullOverride = false,
  account = RANDOM_WALLET.address,
}: {
  chainId: SettlementChainId | SourceChainId;
  /**
   * From chain stargate address
   */
  stargateAddress: string;
  sendParams: SendParam;
  /**
   * From chain token address
   */
  tokenAddress: string;
  isPlatformToken?: boolean;
  /**
   * For platform tokens this can only be turned on if we transfer from settlement chain. Because on settlement chains stargate != token address, so we can safely override token code.
   * For trade tokens changes nothing.
   */
  forceFullOverride?: boolean;
  /**
   * Always pass account if platform token is used, because we dont override account balance for platform tokens.
   */
  account?: string;
}): Promise<{
  nativeFee: bigint;
  amountReceivedLD: bigint;
  transferGasLimit: bigint;
}> {
  const client = getPublicClientWithRpc(chainId);
  if (isPlatformToken && !account) {
    throw new Error("Account is required if platform token is used");
  }

  // Read quotes in parallel
  const [nativeFee, amountReceivedLD] = await Promise.all([
    fetchLayerZeroNativeFee({ chainId, stargateAddress, sendParams }),
    isPlatformToken
      ? Promise.resolve(sendParams.amountLD)
      : client
          .readContract({
            address: stargateAddress,
            abi: abis.IStargate,
            functionName: "quoteOFT",
            args: [sendParams],
          })
          .then((result) => result[2].amountReceivedLD),
  ]);

  const isNativeToken = tokenAddress === zeroAddress;
  const value = nativeFee + (isNativeToken ? sendParams.amountLD : 0n);

  const transferGasLimit = await client
    .estimateContractGas({
      address: stargateAddress,
      abi: abis.IStargate,
      functionName: "send",
      account: account,
      args: [sendParams, quoteFromNativeFee(nativeFee), account],
      value,
      stateOverride:
        isPlatformToken && !forceFullOverride
          ? getPlatformTokenStateOverride(account)
          : getTradeTokenStateOverride(chainId, account, tokenAddress),
    })
    .then(applyGasLimitBuffer);

  return {
    nativeFee,
    amountReceivedLD,
    transferGasLimit,
  };
}

function getPlatformTokenStateOverride(account: string): StateOverride {
  return [
    {
      address: account,
      balance: maxUint256,
    },
  ];
}

function getTradeTokenStateOverride(chainId: number, account: string, tokenAddress: string): StateOverride {
  return [
    {
      address: account,
      balance: maxUint256,
    },
    getUnlimitedTokenStateOverride(chainId, tokenAddress, [account]),
  ];
}
