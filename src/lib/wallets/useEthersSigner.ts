import { ethers } from "ethers";
import { useMemo } from "react";
import type { Account, Chain, Client, Transport } from "viem";
import { Config, useAccount, useConnectorClient } from "wagmi";

import { UncheckedJsonRpcSigner } from "lib/rpc/UncheckedJsonRpcSigner";

import { WalletSigner } from ".";
import { normalizeWalletRequestError } from "./walletRequestErrors";
import { walletRequestTracker } from "./walletRequestTracker";

const SIGNING_METHODS = ["eth_sendTransaction", "eth_signTypedData_v4", "personal_sign"];

export function clientToSigner(
  client: Client<Transport, Chain, Account>,
  account: string,
  validateBeforeRequest?: () => void
): WalletSigner {
  const { chain, transport } = client;
  const network = {
    chainId: chain.id,
    name: chain.name,
    ensAddress: chain.contracts?.ensRegistry?.address,
  };

  const provider = new ethers.BrowserProvider(
    {
      request: async (args) => {
        if (args.method === "eth_sendTransaction" || args.method === "eth_signTypedData_v4") {
          validateBeforeRequest?.();
        }

        const request = () => transport.request(args);

        try {
          return await (SIGNING_METHODS.includes(args.method) ? walletRequestTracker.track(request) : request());
        } catch (error) {
          throw normalizeWalletRequestError(error, args.method);
        }
      },
    },
    network
  );
  const signer = new UncheckedJsonRpcSigner(provider, account);

  if (!signer.address) {
    signer.address = account;
  }

  return signer as WalletSigner;
}

/** Hook to convert a Viem Client to an ethers.js Signer. */
export function useEthersSigner({ chainId }: { chainId?: number } = {}) {
  const { address } = useAccount();
  const { data: client } = useConnectorClient<Config>({ chainId });

  return useMemo(() => {
    if (!address || !client?.account) {
      return undefined;
    }

    try {
      return clientToSigner(client, address);
    } catch (error) {
      return undefined;
    }
  }, [client, address]);
}
