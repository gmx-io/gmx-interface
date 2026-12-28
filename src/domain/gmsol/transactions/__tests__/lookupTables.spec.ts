import { address, getAddressEncoder, getBase64Decoder } from "@solana/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GMSOL_LOOKUP_TABLE_ADDRESSES } from "config/gmsol/lookupTables";
import { fetchGmsolLookupTables } from "domain/gmsol/transactions/lookupTables";

const { fetchSolanaAccounts, reviewedAuthority } = vi.hoisted(() => ({
  fetchSolanaAccounts: vi.fn(),
  reviewedAuthority: "CoMLGFDWf5soeQ6vtzL6yXeARtwNhTV41cVsrTos31wg",
}));
vi.mock("lib/solana/rpc", () => ({ fetchSolanaAccounts }));
vi.mock("config/gmsol/lookupTables", async (importOriginal) => {
  const config = await importOriginal<typeof import("config/gmsol/lookupTables")>();
  return { ...config, GMSOL_LOOKUP_TABLE_AUTHORITIES: { [config.GMSOL_LOOKUP_TABLE_ADDRESSES[1]]: reviewedAuthority } };
});

function lookupTableBytes({ authority, addresses }: { authority: string | undefined; addresses: readonly string[] }) {
  const bytes = new Uint8Array(56 + 32 * addresses.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 1, true);
  view.setBigUint64(4, (1n << 64n) - 1n, true);
  const encoder = getAddressEncoder();
  if (authority !== undefined) {
    bytes[21] = 1;
    encoder.write(address(authority), bytes, 22);
  }
  addresses.forEach((value, index) => encoder.write(address(value), bytes, 56 + 32 * index));
  return bytes;
}

describe("lookupTables", () => {
  beforeEach(() => {
    fetchSolanaAccounts.mockReset();
  });

  it("reads a frozen LUT once per session and one with a reviewed authority on every read FESOL-56", async () => {
    const [frozen, owned] = GMSOL_LOOKUP_TABLE_ADDRESSES;
    fetchSolanaAccounts.mockImplementation(async (keys: string[]) =>
      keys.map((key) => {
        const bytes = lookupTableBytes({ authority: key === owned ? reviewedAuthority : undefined, addresses: [key] });
        return {
          owner: "AddressLookupTab1e1111111111111111111111111",
          executable: false,
          data: [getBase64Decoder().decode(bytes), "base64"],
        };
      })
    );
    // The build and the sender's re-read before signing; a caller's edit must not reach the cache.
    for (let read = 0; read < 2; read++) {
      const tables = await fetchGmsolLookupTables();
      expect(tables).toEqual({ [frozen]: [frozen], [owned]: [owned] });
      tables[frozen].push(owned);
    }
    expect(fetchSolanaAccounts.mock.calls).toEqual([[[frozen, owned]], [[owned]]]);
  });

  it("rejects a missing lookup table account FESOL-56", async () => {
    fetchSolanaAccounts.mockImplementationOnce(async (keys: string[]) => keys.map(() => null));
    await expect(fetchGmsolLookupTables()).rejects.toThrow("Invalid lookup table account");
  });
});
