import { describe, expect, it, vi } from "vitest";

import { GMSOL_STORE_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";

import { getGmsolAta, getGmsolUserAddress } from "../addresses";
import { fetchGmsolPreparedWalletAccounts } from "../preparedWalletAccounts";

const read = vi.hoisted(() => vi.fn());
vi.mock("lib/solana/rpc", () => ({ fetchSolanaAccounts: read }));
const owner = "11111111111111111111111111111111";

describe("wallet account inputs to native Max", () => {
  it("credits only initialized user and Classic Token accounts at the owner's derived addresses", async () => {
    const user = await getGmsolUserAddress(owner);
    const wsol = await getGmsolAta(owner, GMSOL_NATIVE_TOKEN.wrappedAddress);
    read.mockImplementation(async (keys: string[]) =>
      keys.map((key) =>
        key === user
          ? { owner: GMSOL_STORE_PROGRAM_ID, space: 520n }
          : key === wsol
            ? { owner: SOLANA_TOKEN_PROGRAM_ID, space: 165n }
            : { owner: "11111111111111111111111111111111", space: 0n }
      )
    );
    expect(await fetchGmsolPreparedWalletAccounts(owner)).toEqual({
      hasUser: true,
      tokenMints: [GMSOL_NATIVE_TOKEN.wrappedAddress],
    });
    read.mockImplementation(async (keys: string[]) => keys.map(() => ({ owner: SOLANA_TOKEN_PROGRAM_ID, space: 1n })));
    expect(await fetchGmsolPreparedWalletAccounts(owner)).toEqual({ hasUser: false, tokenMints: [] });
  });

  it("keeps unavailable and incomplete reads out of the estimate", async () => {
    read.mockRejectedValue(new Error("RPC unavailable"));
    await expect(fetchGmsolPreparedWalletAccounts(owner)).rejects.toThrow("RPC unavailable");
    read.mockResolvedValue([]);
    await expect(fetchGmsolPreparedWalletAccounts(owner)).rejects.toThrow("Incomplete wallet preparation read");
  });
});
