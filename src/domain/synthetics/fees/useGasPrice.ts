import useSWR from "swr";

import { ContractsChainId, getExecutionFeeConfig } from "config/chains";
import { getIsSolanaNetworkSelected } from "config/solanaNetwork";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { getProvider } from "lib/rpc";
import { getExpressExtraExecutionFeeBufferBps } from "sdk/configs/express";

import {
  estimateExecutionGasPrice,
  getExecutionFeeBufferBps,
  getExecutionFeeGasPricePremium,
  getMaxPriorityFeePerGas,
} from "./utils/executionFee";

type GasPriceData = {
  gasPrice: bigint;
  expressExtraBufferBps: bigint;
};

function useGasPriceData(chainId: number | undefined) {
  const settings = useSettings();

  const queryCondition = chainId !== undefined && !getIsSolanaNetworkSelected();
  const { data } = useSWR<GasPriceData | undefined>(
    queryCondition ? ["gasPrice", chainId, settings.executionFeeBufferBps] : null,
    {
      refreshInterval: 2000,
      fetcher: () => {
        if (!queryCondition) {
          return undefined;
        }

        return new Promise<GasPriceData | undefined>(async (resolve, reject) => {
          const provider = getProvider(undefined, chainId);

          if (!provider) {
            resolve(undefined);
            return;
          }

          try {
            const feeData = getExecutionFeeConfig(chainId as ContractsChainId)?.shouldUseMaxPriorityFeePerGas
              ? await provider.getFeeData()
              : { gasPrice: BigInt(await provider.send("eth_gasPrice", [])), maxPriorityFeePerGas: undefined };

            const rawGasPrice = feeData.gasPrice ?? 0n;
            const expressExtraBufferBps = getExpressExtraExecutionFeeBufferBps(chainId, rawGasPrice);

            const bufferBps =
              (settings.executionFeeBufferBps ?? 0) +
              (settings.expressOrdersEnabled ? Number(expressExtraBufferBps) : 0);

            const gasPrice = estimateExecutionGasPrice({
              rawGasPrice,
              maxPriorityFeePerGas: getMaxPriorityFeePerGas(chainId, feeData?.maxPriorityFeePerGas),
              bufferBps: getExecutionFeeBufferBps(chainId, bufferBps),
              premium: getExecutionFeeGasPricePremium(chainId, false),
            });

            resolve({ gasPrice, expressExtraBufferBps });
          } catch (e) {
            // eslint-disable-next-line no-console
            console.error(e);
            reject(e);
          }
        });
      },
    }
  );

  return data;
}

export function useGasPrice(chainId: number | undefined) {
  const gasPrice = useGasPriceData(chainId)?.gasPrice;

  return gasPrice === undefined ? undefined : BigInt(gasPrice);
}

export function useExpressExtraExecutionFeeBufferBps(chainId: number | undefined) {
  return useGasPriceData(chainId)?.expressExtraBufferBps;
}
