import type { Provider } from "ethers";

import { SettlementChainId, SourceChainId } from "config/chains";
import { BridgeOutParams } from "domain/multichain/types";
import { waitForRelayTxnSuccess } from "domain/multichain/waitForRelayTxn";
import { ExpressTxnParams } from "domain/synthetics/express";
import { sendExpressTransaction } from "lib/transactions";
import { ISigner } from "lib/transactions/iSigner";
import { WalletSigner } from "lib/wallets";

import { buildAndSignBridgeOutTxn } from "../express/expressOrderUtils";
import { simulateBridgeOutTxn } from "../express/simulateBridgeOutTxn";

type TxnParams = {
  chainId: SettlementChainId;
  srcChainId: SourceChainId;
  signer: WalletSigner | ISigner;
  provider: Provider;
  relayerFeeTokenAddress: string;
  relayerFeeAmount: bigint;
  account: string;
  params: BridgeOutParams;
  expressTxnParams: ExpressTxnParams;
  validateBeforeSign?: () => void;
  validateBeforeSend?: () => void;
};

export async function createBridgeOutTxn({
  chainId,
  srcChainId,
  signer,
  provider,
  account,
  expressTxnParams,
  relayerFeeAmount,
  relayerFeeTokenAddress,
  params,
  validateBeforeSign,
  validateBeforeSend,
}: TxnParams) {
  // the fees or the balance can change after the form checked them
  await simulateBridgeOutTxn({
    provider,
    signer,
    chainId,
    srcChainId,
    relayParamsPayload: expressTxnParams.relayParamsPayload,
    params,
    relayerFeeTokenAddress,
    relayerFeeAmount,
  });

  validateBeforeSign?.();

  let isSigningStarted = false;

  const txnData = await buildAndSignBridgeOutTxn({
    chainId,
    srcChainId: srcChainId,
    relayParamsPayload: expressTxnParams.relayParamsPayload,
    params,
    signer,
    account,
    relayerFeeTokenAddress,
    relayerFeeAmount,
    validateBeforeSign: () => {
      // a smart wallet can be asked twice, and then the first signature is already there
      (isSigningStarted ? validateBeforeSend : validateBeforeSign)?.();
      isSigningStarted = true;
    },
  });

  validateBeforeSend?.();

  const txn = await sendExpressTransaction({
    chainId,
    txnData,
  });

  await waitForRelayTxnSuccess(txn);
}
