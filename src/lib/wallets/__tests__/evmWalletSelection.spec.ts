import { createConfig, getAccount } from "@wagmi/core";
import { http } from "viem";
import { arbitrum } from "viem/chains";
import { expect, it } from "vitest";
import { mock } from "wagmi/connectors";

import { saveEvmWalletSelection, watchEvmWalletSelection } from "../evmWalletSelection";

it("keeps unsolicited Wagmi reconnects out of the active wallet and honors explicit disconnect TRD-210", () => {
  const firstAddress = "0x0000000000000000000000000000000000000001";
  const secondAddress = "0x0000000000000000000000000000000000000002";
  const config = createConfig({
    chains: [arbitrum],
    transports: { [arbitrum.id]: http() },
    connectors: [mock({ accounts: [firstAddress] }), mock({ accounts: [secondAddress] })],
    storage: null,
  });
  const [chosen, unsolicited] = config.connectors;
  const publish = (connector: typeof chosen, address: typeof firstAddress | typeof secondAddress) => {
    config.setState((state) => ({
      ...state,
      current: connector.uid,
      connections: new Map([[connector.uid, { connector, accounts: [address], chainId: arbitrum.id }]]),
      status: "connected",
    }));
  };

  saveEvmWalletSelection({ connectorId: chosen.id, address: firstAddress }, config);
  const stop = watchEvmWalletSelection(config);
  try {
    publish(chosen, firstAddress);
    publish(unsolicited, secondAddress);
    expect(getAccount(config).address).toBe(firstAddress);

    saveEvmWalletSelection(false, config);
    publish(chosen, firstAddress);
    expect(getAccount(config).address).toBeUndefined();
  } finally {
    stop();
    localStorage.removeItem("EVM_WALLET_SELECTION");
  }
});
