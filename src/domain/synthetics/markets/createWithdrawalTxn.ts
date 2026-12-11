import { t } from "@lingui/macro";
import { Signer, ethers } from "ethers";
import { Abi, encodeFunctionData, zeroAddress } from "viem";

import { getContract } from "config/contracts";
import { UI_FEE_RECEIVER_ACCOUNT } from "config/ui";
import type { SetPendingWithdrawal } from "context/SyntheticsEvents";
import { callContract } from "lib/contracts";
import type { OrderMetricId } from "lib/metrics/types";
import type { WalletCallsBatch } from "lib/transactions/sendWalletCalls";
import type { WalletTxnResult } from "lib/transactions/sendWalletTransaction";
import type { BlockTimestampData } from "lib/useBlockTimestampRequest";
import { abis } from "sdk/abis";
import type { ContractsChainId } from "sdk/configs/chains";

import { validateSignerAddress } from "components/Errors/errorToasts";

import { SwapPricingType } from "../orders";
import { prepareOrderTxn } from "../orders/prepareOrderTxn";
import { simulateExecuteTxn } from "../orders/simulateExecuteTxn";
import type { TokensData } from "../tokens";
import type { CreateWithdrawalParams } from "./types";

export function getCreateWithdrawalMulticallPayload({
  chainId,
  params,
  marketTokenAmount,
}: {
  chainId: ContractsChainId;
  params: CreateWithdrawalParams;
  marketTokenAmount: bigint;
}) {
  const withdrawalVaultAddress = getContract(chainId, "WithdrawalVault");

  const multicall = [
    { method: "sendWnt", params: [withdrawalVaultAddress, params.executionFee] },
    { method: "sendTokens", params: [params.addresses.market, withdrawalVaultAddress, marketTokenAmount] },
    {
      method: "createWithdrawal",
      params: [
        {
          addresses: {
            receiver: params.addresses.receiver,
            callbackContract: zeroAddress,
            market: params.addresses.market,
            longTokenSwapPath: params.addresses.longTokenSwapPath,
            shortTokenSwapPath: params.addresses.shortTokenSwapPath,
            uiFeeReceiver: UI_FEE_RECEIVER_ACCOUNT ?? zeroAddress,
          },
          minLongTokenAmount: params.minLongTokenAmount,
          minShortTokenAmount: params.minShortTokenAmount,
          shouldUnwrapNativeToken: params.shouldUnwrapNativeToken,
          executionFee: params.executionFee,
          callbackGasLimit: 0n,
          dataList: [],
        } satisfies CreateWithdrawalParams,
      ],
    },
  ];

  return multicall.filter(Boolean).map((call) =>
    encodeFunctionData({
      abi: abis.ExchangeRouter as Abi,
      functionName: call!.method,
      args: call!.params,
    })
  );
}

export async function createWithdrawalTxn({
  chainId,
  signer,
  marketTokenAmount,
  executionGasLimit,
  skipSimulation,
  tokensData,
  metricId,
  blockTimestampData,
  params,
  setPendingTxns,
  setPendingWithdrawal,
  walletCallsBatch,
}: {
  chainId: ContractsChainId;
  signer: Signer;
  marketTokenAmount: bigint;
  executionGasLimit: bigint;
  skipSimulation?: boolean;
  tokensData: TokensData;
  metricId?: OrderMetricId;
  blockTimestampData: BlockTimestampData | undefined;
  params: CreateWithdrawalParams;
  setPendingTxns: (txns: any) => void;
  setPendingWithdrawal?: SetPendingWithdrawal;
  walletCallsBatch?: WalletCallsBatch;
}): Promise<Pick<WalletTxnResult, "transactionHash">> {
  const contract = new ethers.Contract(getContract(chainId, "ExchangeRouter"), abis.ExchangeRouter, signer);

  await validateSignerAddress(signer, params.addresses.receiver);

  const encodedPayload = getCreateWithdrawalMulticallPayload({ chainId, params, marketTokenAmount });

  const simulationPromise = !skipSimulation
    ? simulateExecuteTxn(chainId, {
        account: params.addresses.receiver,
        primaryPriceOverrides: {},
        tokensData: tokensData,
        createMulticallPayload: encodedPayload,
        method: "simulateExecuteLatestWithdrawal",
        errorTitle: t`Withdrawal error`,
        value: params.executionFee,
        swapPricingType: SwapPricingType.Withdrawal,
        metricId: metricId,
        blockTimestampData: blockTimestampData,
        preCalls: walletCallsBatch?.calls,
      })
    : undefined;

  const { gasLimit, gasPriceData } = await prepareOrderTxn(
    chainId,
    contract,
    "multicall",
    [encodedPayload],
    params.executionFee,
    simulationPromise,
    metricId,
    undefined,
    walletCallsBatch !== undefined
  );

  return callContract(chainId, contract, "multicall", [encodedPayload], {
    value: params.executionFee,
    hideSentMsg: true,
    hideSuccessMsg: true,
    metricId: metricId,
    gasLimit,
    gasPriceData,
    setPendingTxns: setPendingTxns,
    walletCallsBatch: walletCallsBatch,
    batchFlow: "gmSell",
    pendingTransactionData: {
      estimatedExecutionFee: params.executionFee,
      estimatedExecutionGasLimit: executionGasLimit,
    },
  }).then((res) => {
    setPendingWithdrawal?.({
      account: params.addresses.receiver,
      marketAddress: params.addresses.market,
      marketTokenAmount: marketTokenAmount,
      minLongTokenAmount: params.minLongTokenAmount,
      minShortTokenAmount: params.minShortTokenAmount,
      shouldUnwrapNativeToken: params.shouldUnwrapNativeToken,
    });

    return { transactionHash: res?.hash };
  });
}
