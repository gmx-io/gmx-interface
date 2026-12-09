import useSWR from "swr";
import { isAddressEqual, zeroHash } from "viem";

import type { AnyChainId } from "config/chains";
import { getLayerZeroEndpointId, type MultichainTokenId } from "config/multichain";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";

const STARGATE_STATUS_ABI = [
  { type: "function", name: "status", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
] as const;

const OFT_RECEIVE_ABI = [
  {
    type: "function",
    name: "peers",
    stateMutability: "view",
    inputs: [{ type: "uint32" }],
    outputs: [{ type: "bytes32" }],
  },
  { type: "function", name: "endpoint", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

const LZ_ENDPOINT_RECEIVE_ABI = [
  {
    type: "function",
    name: "getReceiveLibrary",
    stateMutability: "view",
    inputs: [{ type: "address" }, { type: "uint32" }],
    outputs: [{ type: "address" }, { type: "bool" }],
  },
  { type: "function", name: "blockedLibrary", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

const STARGATE_PAUSED_STATUS = 3;

async function getIsOftReceiveClosed(tokenId: MultichainTokenId, fromEid: number): Promise<boolean> {
  const client = getPublicClientWithRpc(tokenId.chainId);
  const oft = tokenId.stargate as `0x${string}`;

  const [peer, endpoint] = await Promise.all([
    client.readContract({ address: oft, abi: OFT_RECEIVE_ABI, functionName: "peers", args: [fromEid] }),
    client.readContract({ address: oft, abi: OFT_RECEIVE_ABI, functionName: "endpoint" }),
  ]);

  if (peer === zeroHash) {
    return true;
  }

  const [[receiveLibrary], blockedLibrary] = await Promise.all([
    client.readContract({
      address: endpoint,
      abi: LZ_ENDPOINT_RECEIVE_ABI,
      functionName: "getReceiveLibrary",
      args: [oft, fromEid],
    }),
    client.readContract({ address: endpoint, abi: LZ_ENDPOINT_RECEIVE_ABI, functionName: "blockedLibrary" }),
  ]);

  return isAddressEqual(receiveLibrary, blockedLibrary);
}

// Neither a pool-wide Stargate pause nor a plain OFT closed on its receiving end (no peer for the sender, a blocked
// receive library) shows in the sender's quotes, and the transfer would get stuck, so the receiving chain is read too
export function useIsStargatePoolPaused(
  tokenId: MultichainTokenId | undefined,
  fromChainId?: AnyChainId
): {
  isPaused: boolean;
  isLoading: boolean;
} {
  const fromEid = fromChainId !== undefined ? getLayerZeroEndpointId(fromChainId) : undefined;

  let key: unknown[] | null = null;

  if (tokenId?.isStandardOft) {
    key = fromEid !== undefined ? ["oftReceiveClosed", tokenId.chainId, tokenId.stargate, fromEid] : null;
  } else if (tokenId !== undefined) {
    key = ["stargatePoolStatus", tokenId.chainId, tokenId.stargate];
  }

  const { data, isLoading } = useSWR<boolean>(key, {
    fetcher: async () => {
      if (tokenId!.isStandardOft) {
        return getIsOftReceiveClosed(tokenId!, fromEid!);
      }

      const status = await getPublicClientWithRpc(tokenId!.chainId).readContract({
        address: tokenId!.stargate,
        abi: STARGATE_STATUS_ABI,
        functionName: "status",
      });

      return status === STARGATE_PAUSED_STATUS;
    },
    refreshInterval: CONFIG_UPDATE_INTERVAL,
  });

  return { isPaused: data === true, isLoading };
}
