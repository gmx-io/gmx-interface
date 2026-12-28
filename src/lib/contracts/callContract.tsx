import { Trans, t } from "@lingui/macro";
import { Contract, Overrides, Wallet } from "ethers";
import React, { ReactNode } from "react";
import type { Address, Hex } from "viem";

import { getExplorerUrl } from "config/chains";
import {
  PendingTransaction,
  PendingTransactionData,
  SetPendingTransactions,
} from "context/PendingTxnsContext/PendingTxnsContext";
import { makeTransactionErrorHandler } from "lib/errors/additionalValidation";
import { GasPriceData, getGasPrice } from "lib/gas/gasPrice";
import { OrderMetricId } from "lib/metrics/types";
import { sendOrderTxnSubmittedMetric } from "lib/metrics/utils";
import { getProvider } from "lib/rpc";
import { getTenderlyConfig, simulateTxWithTenderly } from "lib/tenderly";
import { toAddress } from "lib/transactions/iSigner";
import { assertNoPendingWalletBatch, sendWalletCalls, type WalletCallsBatch } from "lib/transactions/sendWalletCalls";

import { getErrorMessage } from "components/Errors/errorToasts";
import ExternalLink from "components/ExternalLink/ExternalLink";

import { helperToast } from "../helperToast";
import { getGasLimit } from "./utils";

/**
 * @deprecated use sendWalletTransaction instead
 */
export async function callContract(
  chainId: number,
  contract: Contract,
  method: string,
  params: any,
  opts: {
    value?: bigint | number;
    gasLimit?: bigint | number;
    gasPriceData?: GasPriceData;
    detailsMsg?: ReactNode;
    sentMsg?: string;
    successMsg?: string;
    successDetailsMsg?: ReactNode;
    hideSentMsg?: boolean;
    hideErrorMsg?: boolean;
    hideSuccessMsg?: boolean;
    showPreliminaryMsg?: boolean;
    failMsg?: string;
    bestNonce?: number;
    setPendingTxns?: SetPendingTransactions;
    pendingTransactionData?: PendingTransactionData;
    /** Runs once the transaction is mined successfully; needs `setPendingTxns` */
    onPendingTxnSuccess?: () => void;
    metricId?: OrderMetricId;
    walletCallsBatch?: WalletCallsBatch;
    batchFlow?: string;
    keepOtherToasts?: boolean;
  }
) {
  try {
    const wallet = contract.runner as Wallet;

    if (!Array.isArray(params) && typeof params === "object" && opts === undefined) {
      opts = params;
      params = [];
    }

    if (!opts) {
      opts = {};
    }

    const tenderlyConfig = getTenderlyConfig();

    if (tenderlyConfig) {
      const functionFragment = contract.interface.getFunction(method)!;
      await simulateTxWithTenderly({
        chainId,
        address: (await toAddress(contract.target))!,
        abi: [
          {
            name: functionFragment.name,
            type: "function",
            inputs: functionFragment.inputs,
            outputs: functionFragment.outputs,
            stateMutability: functionFragment.stateMutability,
            constant: functionFragment.constant,
            payable: functionFragment.payable,
          },
        ],
        account: wallet.address,
        method,
        params,
        gasLimit: opts.gasLimit !== undefined ? BigInt(opts.gasLimit) : undefined,
        value: opts.value !== undefined ? BigInt(opts.value) : undefined,
        comment: `calling ${method}`,
      });
      return;
    }

    const batchFlow = opts.batchFlow ?? opts.walletCallsBatch?.flow;

    if (batchFlow !== undefined) {
      await assertNoPendingWalletBatch({ chainId, account: wallet.address, flow: batchFlow });
    }

    const txnOpts: Overrides = { chainId };

    if (opts.value) {
      txnOpts.value = opts.value;
    }

    if (opts.bestNonce) {
      txnOpts.nonce = opts.bestNonce;
    }

    if (opts.showPreliminaryMsg && !opts.hideSentMsg) {
      showCallContractToast({
        chainId,
        sentMsg: opts.sentMsg || t`Transaction sent`,
        detailsMsg: opts.detailsMsg || "",
      });
    }

    const customGasLimits = [opts.gasLimit];
    const customGasPrices = [opts.gasPriceData];

    const txnCalls = [contract].map(async (cntrct, i) => {
      const txnInstance = { ...txnOpts };

      if (!cntrct.runner?.provider) {
        throw new Error("No provider found on contract.");
      }

      if (opts.walletCallsBatch) {
        if (opts.metricId) {
          sendOrderTxnSubmittedMetric(opts.metricId);
        }

        const { transactionHash } = await sendWalletCalls({
          chainId,
          account: wallet.address,
          calls: [
            ...opts.walletCallsBatch.calls,
            {
              to: (await toAddress(cntrct.target)) as Address,
              data: cntrct.interface.encodeFunctionData(method, params) as Hex,
              value: opts.value !== undefined ? BigInt(opts.value) : undefined,
            },
          ],
          batch: opts.walletCallsBatch,
        });

        return { hash: transactionHash, wait: () => cntrct.runner!.provider!.waitForTransaction(transactionHash) };
      }

      async function retrieveGasLimit() {
        return customGasLimits[i] !== undefined
          ? (customGasLimits[i] as bigint | number)
          : getGasLimit({ chainId, contract: cntrct, method, params, value: opts.value, from: wallet.address });
      }

      async function retrieveGasPrice() {
        const provider = getProvider(undefined, chainId);
        return customGasPrices[i] !== undefined
          ? (customGasPrices[i] as GasPriceData)
          : await getGasPrice(provider, chainId);
      }

      const gasLimitPromise = retrieveGasLimit().then((gasLimit) => {
        txnInstance.gasLimit = gasLimit;
      });

      const gasPriceDataPromise = retrieveGasPrice().then((gasPriceData) => {
        if ("gasPrice" in gasPriceData) {
          txnInstance.gasPrice = gasPriceData.gasPrice;
        } else {
          txnInstance.maxFeePerGas = gasPriceData.maxFeePerGas;
          txnInstance.maxPriorityFeePerGas = gasPriceData.maxPriorityFeePerGas;
          txnInstance.type = 2;
        }
      });

      await Promise.all([gasLimitPromise, gasPriceDataPromise]);

      if (opts.metricId) {
        sendOrderTxnSubmittedMetric(opts.metricId);
      }

      return cntrct[method](...params, txnInstance).catch(
        makeTransactionErrorHandler(chainId, cntrct, method, params, txnInstance, wallet.address)
      );
    });

    const res = await Promise.any(txnCalls).catch(({ errors }) => {
      if (errors.length > 1) {
        // eslint-disable-next-line no-console
        console.error("All transactions failed", ...errors);
      }

      throw errors[0];
    });

    if (!opts.hideSentMsg) {
      showCallContractToast({
        chainId,
        sentMsg: opts.sentMsg || t`Transaction sent`,
        detailsMsg: opts.detailsMsg || "",
        hash: res.hash,
        keepOtherToasts: opts.keepOtherToasts,
      });
    }

    if (opts.setPendingTxns) {
      const message = opts.hideSuccessMsg ? "" : opts.successMsg || t`Transaction completed`;
      const pendingTxn: PendingTransaction = {
        hash: res.hash,
        chainId,
        message,
        messageDetails: opts.successDetailsMsg ?? opts.detailsMsg,
        metricId: opts.metricId,
        data: opts.pendingTransactionData,
        onSuccess: opts.onPendingTxnSuccess,
        keepOtherToasts: opts.keepOtherToasts,
      };
      opts.setPendingTxns((pendingTxns) => [...pendingTxns, pendingTxn]);
    }

    return res;
  } catch (e) {
    if (!opts.hideErrorMsg) {
      const { failMsg, autoCloseToast } = getErrorMessage(chainId, e, opts?.failMsg);
      helperToast.error(failMsg, { autoClose: autoCloseToast, keepOtherToasts: opts.keepOtherToasts });
    }

    throw e;
  }
}

export function showCallContractToast({
  chainId,
  hash,
  sentMsg,
  detailsMsg,
  toastId,
  onOpen,
  keepOtherToasts,
}: {
  chainId: number;
  hash?: string;
  sentMsg: string;
  detailsMsg?: React.ReactNode;
  toastId?: string;
  onOpen?: () => void;
  keepOtherToasts?: boolean;
}) {
  helperToast.success(
    <div>
      {sentMsg || t`Transaction sent`}
      {hash && (
        <>
          <br />
          <br />
          <ExternalLink href={getExplorerUrl(chainId) + "tx/" + hash}>
            <Trans>View</Trans>
          </ExternalLink>
        </>
      )}
      {detailsMsg && (
        <>
          <br />
          <br />
          {detailsMsg}
        </>
      )}
    </div>,
    {
      toastId,
      onOpen,
      keepOtherToasts,
    }
  );
}
