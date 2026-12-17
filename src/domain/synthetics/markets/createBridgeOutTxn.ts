import { SettlementChainId, SourceChainId } from "config/chains";
import { extractRelayTaskError } from "context/SyntheticsEvents/utils";
import { BridgeOutParams } from "domain/multichain/types";
import { ExpressTxnParams } from "domain/synthetics/express";
import { sendExpressTransaction } from "lib/transactions";
import { ISigner } from "lib/transactions/iSigner";
import { WalletSigner } from "lib/wallets";

import { buildAndSignBridgeOutTxn } from "../express/expressOrderUtils";

type TxnParams = {
  chainId: SettlementChainId;
  srcChainId: SourceChainId;
  signer: WalletSigner | ISigner;
  relayerFeeTokenAddress: string;
  relayerFeeAmount: bigint;
  account: string;
  params: BridgeOutParams;
  expressTxnParams: ExpressTxnParams;
};

export async function createBridgeOutTxn({
  chainId,
  srcChainId,
  signer,
  account,
  expressTxnParams,
  relayerFeeAmount,
  relayerFeeTokenAddress,
  params,
}: TxnParams) {
  const txnData = await buildAndSignBridgeOutTxn({
    chainId,
    srcChainId: srcChainId,
    relayParamsPayload: expressTxnParams.relayParamsPayload,
    params,
    signer,
    account,
    relayerFeeTokenAddress,
    relayerFeeAmount,
  });

  const { wait } = await sendExpressTransaction({
    chainId,
    txnData,
  });

  const txResult = await wait();

  if (txResult.status === "failed") {
    throw txResult.relayStatus
      ? extractRelayTaskError(txResult.relayStatus)
      : new Error("Withdrawal transaction failed");
  }
}
