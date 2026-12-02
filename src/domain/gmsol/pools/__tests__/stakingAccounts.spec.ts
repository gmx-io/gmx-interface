import {
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  SolanaError,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_MIN_CONTEXT_SLOT_NOT_REACHED,
} from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SOLANA_TOKEN_2022_PROGRAM_ID } from "config/gmsol/program";

import { fetchGmsolPoolHoldings } from "../fetchPoolHoldings";
import {
  decodeGmsolStakingPosition,
  getGmsolStakingAddress,
  GMSOL_LP_PROGRAM_ID,
  validateGmsolStakingController,
} from "../stakingAccounts";

const owner = "23Q3xyAvpD5FqkcQ1WBeppHSyyLqfpwjfA1FFbUVceX9";
const mint = "7r3XADNMW12k8QiLPaFjW1giYMJNZzUjmDA5HiK7hAPu";
const otherOwner = "BbaNymU2AZaC1bCUzDahwgCE64b19pwoLMDAPYaeRPE7";
const encoder = getAddressEncoder();
const key = (value: string) => {
  const encoded = encoder.encode(address(value));
  return Uint8Array.from({ length: 32 }, (_, index) => encoded[index]);
};
const u64 = (value: bigint) => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
};
const account = (bytes: Uint8Array) => ({
  owner: GMSOL_LP_PROGRAM_ID,
  executable: false,
  data: [btoa(String.fromCharCode(...bytes)), "base64"] as const,
});

async function fixture(positionId: bigint, amount: bigint) {
  const globalState = await getGmsolStakingAddress(["global_state"]);
  const controller = await getGmsolStakingAddress(["lp_token_controller", key(globalState), key(mint), u64(2n)]);
  const positionAddress = await getGmsolStakingAddress(["position", key(controller), key(owner), u64(positionId)]);
  const vault = await getGmsolStakingAddress(["vault", key(positionAddress)]);
  const bytes = new Uint8Array(261);
  bytes.set([170, 188, 143, 228, 122, 64, 247, 208]);
  [owner, controller, mint, vault].forEach((value, index) => bytes.set(key(value), 8 + index * 32));
  bytes.set(u64(positionId), 136);
  bytes.set(u64(amount), 144);
  const controllerBytes = new Uint8Array(374);
  controllerBytes.set([210, 163, 6, 69, 215, 217, 239, 57]);
  controllerBytes.set(key(globalState), 8);
  controllerBytes.set(key(mint), 40);
  controllerBytes.set(u64(2n), 72);
  return { bytes, positionAddress, controllerBytes, globalState, controller, vault };
}

const source = vi.hoisted(() => ({ rpc: {} as Record<string, unknown> }));
vi.mock("lib/solana/rpc", () => ({
  getSolanaRpcTracker: () => ({
    getRpc: () => source.rpc,
    assertMainnet: () => undefined,
    fallbackTracker: { reportFailure: () => undefined },
  }),
}));
afterEach(() => {
  source.rpc = {};
});

describe("Solana staking account identity", () => {
  it("preserves u64 precision and nonconsecutive position IDs", async () => {
    for (const [id, amount] of [
      [0n, 0n],
      [901n, 213478964404n],
      [2n ** 64n - 1n, 2n ** 64n - 1n],
    ]) {
      const { bytes, positionAddress } = await fixture(id, amount);
      const position = await decodeGmsolStakingPosition({ account: account(bytes), positionAddress, owner });
      expect(position).toMatchObject({ owner, mint, positionId: id, amount });
    }
  });

  it("rejects mismatched ownership, layouts and PDA identities", async () => {
    const { bytes, positionAddress } = await fixture(901n, 213478964404n);
    for (const mutate of [
      (value: Uint8Array) => {
        value[0] ^= 1;
      },
      (value: Uint8Array) => {
        value.set(key(otherOwner), 8);
      },
      (value: Uint8Array) => {
        value.set(key(otherOwner), 40);
      },
      (value: Uint8Array) => {
        value.set(key(otherOwner), 104);
      },
      (value: Uint8Array) => {
        value[136] ^= 1;
      },
      (value: Uint8Array) => {
        new DataView(value.buffer).setUint32(193, 65, true);
      },
    ]) {
      const changed = bytes.slice();
      mutate(changed);
      await expect(decodeGmsolStakingPosition({ account: account(changed), positionAddress, owner })).rejects.toThrow();
    }
    for (const invalid of [
      { ...account(bytes), owner: otherOwner },
      { ...account(bytes), executable: true },
      account(bytes.slice(0, 196)),
    ]) {
      await expect(decodeGmsolStakingPosition({ account: invalid, positionAddress, owner })).rejects.toThrow(
        "staking account"
      );
    }
  });

  it("retains disabled-controller holdings but rejects a different controller mint or identity", async () => {
    const { bytes, positionAddress, controllerBytes, globalState } = await fixture(901n, 213478964404n);
    const position = await decodeGmsolStakingPosition({ account: account(bytes), positionAddress, owner });
    for (const enabled of [0, 1]) {
      controllerBytes[88] = enabled;
      expect(await validateGmsolStakingController({ account: account(controllerBytes), position })).toBe(globalState);
    }
    for (const offset of [8, 40, 72, 88]) {
      const changed = controllerBytes.slice();
      changed[offset] ^= 3;
      await expect(validateGmsolStakingController({ account: account(changed), position })).rejects.toThrow(
        "controller identity"
      );
    }
  });
});

describe("Solana wallet and staked pool holdings", () => {
  it("sums registered positions separately from spendable wallet LP and ignores vault dust", async () => {
    for (const [walletAmount, count] of [
      [0n, 44],
      [32615059981n, 2],
    ] as const) {
      const positions = await Promise.all(
        Array.from({ length: count }, (_, index) => fixture(BigInt(index), index === 0 ? 100507633820n : 1n))
      );
      const stakedBalance = 100507633820n + BigInt(count - 1);
      const entries = positions.map((position) => ({
        pubkey: position.positionAddress,
        account: account(position.bytes),
      }));
      const [ata] = await getProgramDerivedAddress({
        programAddress: address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
        seeds: [key(owner), key(SOLANA_TOKEN_2022_PROGRAM_ID), key(mint)],
      });
      const tokenAccount = (authority: string, amount: bigint) => {
        const bytes = new Uint8Array(165);
        bytes.set(key(mint));
        bytes.set(key(authority), 32);
        bytes.set(u64(amount), 64);
        bytes[108] = 1;
        return { ...account(bytes), owner: SOLANA_TOKEN_2022_PROGRAM_ID };
      };
      const values = new Map([
        [ata as string, walletAmount ? tokenAccount(owner, walletAmount) : null],
        ...positions.flatMap(
          (position) =>
            [
              [position.positionAddress, account(position.bytes)],
              [position.controller, account(position.controllerBytes)],
              [
                position.vault,
                tokenAccount(position.globalState, new DataView(position.bytes.buffer).getBigUint64(144, true) + 7n),
              ],
            ] as [string, ReturnType<typeof account> | null][]
        ),
      ]);
      source.rpc = {
        getProgramAccounts: () => ({ send: async () => ({ context: { slot: 100n }, value: entries }) }),
        getMultipleAccounts: (addresses: string[]) => ({
          send: async () => {
            if (addresses.length > 100) throw new Error("RPC account limit exceeded");
            return { context: { slot: 100n }, value: addresses.map((key) => values.get(key) ?? null) };
          },
        }),
      };
      const result = await fetchGmsolPoolHoldings({
        owner,
        tokens: [{ address: mint, tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID }],
      });
      expect(result.tokens[mint]).toEqual({
        walletBalance: walletAmount,
        stakedBalance,
        balance: walletAmount + stakedBalance,
      });
    }
  });

  it("returns zero only for a successful empty read and propagates an RPC failure", async () => {
    source.rpc = {
      getProgramAccounts: () => ({ send: async () => ({ context: { slot: 100n }, value: [] }) }),
      getMultipleAccounts: (addresses: string[]) => ({
        send: async () => ({ context: { slot: 100n }, value: addresses.map(() => null) }),
      }),
    };
    const input = { owner, tokens: [{ address: mint, tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID }] } as const;
    expect((await fetchGmsolPoolHoldings(input)).tokens[mint]).toEqual({
      walletBalance: 0n,
      stakedBalance: 0n,
      balance: 0n,
    });
    const failedRead = vi.fn().mockRejectedValue(new Error("RPC unavailable"));
    source.rpc.getProgramAccounts = () => ({ send: failedRead });
    await expect(fetchGmsolPoolHoldings(input)).rejects.toThrow("RPC unavailable");
    expect(failedRead).toHaveBeenCalledTimes(1);
  });
  it("waits for lagging RPC nodes without lowering the holdings snapshot slot TRD-116", async () => {
    const minimumSlotError = new SolanaError(SOLANA_ERROR__JSON_RPC__SERVER_ERROR_MIN_CONTEXT_SLOT_NOT_REACHED, {
      contextSlot: 99n,
    });
    const discoverySlots: (bigint | undefined)[] = [];
    const batchSlots: bigint[] = [];
    const input = {
      minContextSlot: 100n,
      owner,
      tokens: [{ address: mint, tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID }],
    } as const;
    source.rpc = {
      getProgramAccounts: (_program: string, config: { minContextSlot?: bigint }) => ({
        send: async () => {
          discoverySlots.push(config.minContextSlot);
          if (config.minContextSlot === 101n && discoverySlots.length === 2) throw minimumSlotError;
          return { context: { slot: config.minContextSlot === 100n ? 100n : 102n }, value: [] };
        },
      }),
      getMultipleAccounts: (addresses: string[], config: { minContextSlot: bigint }) => ({
        send: async () => {
          batchSlots.push(config.minContextSlot);
          if (batchSlots.length === 1) throw minimumSlotError;
          return { context: { slot: 101n }, value: addresses.map(() => null) };
        },
      }),
    };
    const result = await fetchGmsolPoolHoldings(input);
    expect(discoverySlots).toEqual([100n, 101n, 101n]);
    expect(batchSlots).toEqual([100n, 100n]);
    expect(result).toEqual({
      tokens: { [mint]: { walletBalance: 0n, stakedBalance: 0n, balance: 0n } },
      minSlot: 101n,
      maxSlot: 101n,
    });

    const failedRead = vi.fn().mockRejectedValue(minimumSlotError);
    source.rpc.getMultipleAccounts = () => ({ send: failedRead });
    await expect(fetchGmsolPoolHoldings(input)).rejects.toBe(minimumSlotError);
    expect(failedRead).toHaveBeenCalledTimes(5);
  });

  it("restarts a changing position snapshot and refuses a collection that never stabilizes", async () => {
    const position = await fixture(9n, 100n);
    const entry = { pubkey: position.positionAddress, account: account(position.bytes) };
    const input = { owner, tokens: [{ address: mint, tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID }] } as const;
    let reads = 0;
    let unstable = false;
    source.rpc = {
      getProgramAccounts: () => ({
        send: async () => ({
          context: { slot: 100n },
          value: (unstable ? reads++ % 2 === 0 : reads++ === 0) ? [entry] : [],
        }),
      }),
      getMultipleAccounts: (addresses: string[]) => ({
        send: async () => ({ context: { slot: 100n }, value: addresses.map(() => null) }),
      }),
    };
    expect((await fetchGmsolPoolHoldings(input)).tokens[mint]).toEqual({
      walletBalance: 0n,
      stakedBalance: 0n,
      balance: 0n,
    });
    reads = 0;
    unstable = true;
    await expect(fetchGmsolPoolHoldings(input)).rejects.toThrow("changed during reading");
  });
});
