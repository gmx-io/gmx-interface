import type { Provider } from "ethers";
import type { Address } from "viem";

import type { SettlementChainId, SourceChainId } from "config/chains";
import { fallbackCustomError } from "domain/multichain/fallbackCustomError";
import type { BridgeOutParams } from "domain/multichain/types";
import type { ISigner } from "lib/transactions/iSigner";
import type { WalletSigner } from "lib/wallets";

import { callRelayTransaction } from "./callRelayTransaction";
import { buildAndSignBridgeOutTxn } from "./expressOrderUtils";
import type { RawRelayParamsPayload } from "./types";

export async function simulateBridgeOutTxn({
  provider,
  signer,
  chainId,
  srcChainId,
  relayParamsPayload,
  relayerFeeTokenAddress,
  relayerFeeAmount,
  params,
}: {
  provider: Provider;
  signer: WalletSigner | ISigner;
  chainId: SettlementChainId;
  srcChainId: SourceChainId;
  relayerFeeTokenAddress: string;
  relayerFeeAmount: bigint;
  relayParamsPayload: RawRelayParamsPayload;
  params: BridgeOutParams;
}): Promise<void> {
  const { callData, to } = await buildAndSignBridgeOutTxn({
    signer,
    account: signer.address,
    chainId,
    srcChainId,
    relayParamsPayload,
    params,
    emptySignature: true,
    relayerFeeTokenAddress,
    relayerFeeAmount: relayerFeeAmount,
  });

  await fallbackCustomError(async () => {
    await callRelayTransaction({
      calldata: callData,
      provider,
      relayRouterAddress: to as Address,
    });
  }, "simulation");
}
