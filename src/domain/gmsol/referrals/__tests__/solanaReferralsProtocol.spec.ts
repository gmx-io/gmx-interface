import { getAddressEncoder, getBase58Decoder, getBase58Encoder } from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID, SOLANA_SYSTEM_PROGRAM_ID } from "config/gmsol/program";
import { GmsolInsufficientSolError } from "domain/gmsol/transactions/errors";
import { encodeSolanaReferralCodeBytes } from "domain/referrals/solana/solanaReferralCode";
import { copySolanaBytes } from "lib/solana/bytes";
import * as solanaRpc from "lib/solana/rpc";
import { SolanaWalletPromptTimeoutError } from "lib/solana/sendSignedTransaction";

import {
  buildGmsolInitializeReferralCodeInstruction,
  buildGmsolPrepareUserInstruction,
  buildGmsolSetReferrerInstruction,
  compileGmsolReferralTransaction,
  evaluateGmsolReferralSolBudget,
  formatGmsolReferralActionError,
  GmsolReferralUserFacingError,
  INITIALIZE_REFERRAL_CODE_DISCRIMINATOR,
  PREPARE_USER_DISCRIMINATOR,
  SET_REFERRER_DISCRIMINATOR,
  validateGmsolReferralUnsignedTransaction,
} from "../actions";
import {
  decodeGmsolReferralCodeV2,
  decodeGmsolStoreReferralState,
  decodeGmsolUserHeader,
  getGmsolReferralCodeAddress,
  REFERRAL_CODE_V2_ACCOUNT_SIZE,
  REFERRAL_CODE_V2_DISCRIMINATOR,
  STORE_DISCRIMINATOR,
  USER_HEADER_ACCOUNT_SIZE,
  USER_HEADER_DISCRIMINATOR,
  type EncodedSolanaAccount,
} from "../decoders";
import { fetchGmsolReferralOnChainState } from "../reads";
import {
  fetchGmsolAffiliateSqdStats,
  fetchGmsolRefereesLatestTrades,
  fetchGmsolTraderVolumeHistory,
  parseSqdUtcSeconds,
} from "../sqdReads";

const OWNER_A = "7dHbWXmci3dT8UFYWYZweBLXgycu7Y3iL6trKn1Y7ARj";
const OWNER_B = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const SAMPLE_BLOCKHASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N";
const E20 = 10n ** 20n;

function writePubkey(target: Uint8Array, offset: number, base58Address: string) {
  const encoded = getAddressEncoder().encode(base58Address as ReturnType<typeof import("@solana/kit").address>);
  target.set(copySolanaBytes(encoded), offset);
}

function writeU128LE(view: DataView, offset: number, value: bigint) {
  view.setBigUint64(offset, value & 0xffff_ffff_ffff_ffffn, true);
  view.setBigUint64(offset + 8, value >> 64n, true);
}

function buildStoreAccount({
  referredDiscountFactor = (10n * E20) / 100n,
  vipFactors = [0n, (3n * E20) / 100n, (8n * E20) / 100n],
  rewardFactors = [(50n * E20) / 100n, (60n * E20) / 100n, (75n * E20) / 100n],
}: {
  referredDiscountFactor?: bigint;
  vipFactors?: bigint[];
  rewardFactors?: bigint[];
} = {}): EncodedSolanaAccount {
  const bytes = new Uint8Array(9_208);
  bytes.set(STORE_DISCRIMINATOR, 0);
  const view = new DataView(bytes.buffer);
  writeU128LE(view, 6_088, referredDiscountFactor);

  const gtOffset = 8_120;
  view.setUint8(gtOffset, 7);
  const maxRank = vipFactors.length - 1;
  view.setBigUint64(gtOffset + 160, BigInt(maxRank), true);
  for (let i = 0; i < maxRank; i++) {
    view.setBigUint64(gtOffset + 168 + i * 8, BigInt((i + 1) * 1000), true);
  }
  for (let i = 0; i <= maxRank; i++) {
    writeU128LE(view, gtOffset + 288 + i * 16, vipFactors[i] ?? 0n);
    writeU128LE(view, gtOffset + 544 + i * 16, rewardFactors[i] ?? 0n);
  }

  return {
    owner: GMSOL_STORE_PROGRAM_ID,
    executable: false,
    data: bytes,
  };
}

function buildUserHeaderAccount({
  owner,
  store = GMSOL_STORE_ADDRESS,
  initialized = true,
  referrer = SOLANA_SYSTEM_PROGRAM_ID,
  referralCodePda = SOLANA_SYSTEM_PROGRAM_ID,
  gtRank = 0,
}: {
  owner: string;
  store?: string;
  initialized?: boolean;
  referrer?: string;
  referralCodePda?: string;
  gtRank?: number;
}): EncodedSolanaAccount {
  const bytes = new Uint8Array(USER_HEADER_ACCOUNT_SIZE);
  bytes.set(USER_HEADER_DISCRIMINATOR, 0);
  const view = new DataView(bytes.buffer);
  view.setUint8(10, initialized ? 1 : 0);
  writePubkey(bytes, 24, owner);
  writePubkey(bytes, 56, store);
  writePubkey(bytes, 88, referrer);
  writePubkey(bytes, 120, referralCodePda);
  view.setUint8(232, gtRank);

  return {
    owner: GMSOL_STORE_PROGRAM_ID,
    executable: false,
    space: BigInt(USER_HEADER_ACCOUNT_SIZE),
    data: bytes,
  };
}

function buildReferralCodeV2Account({
  code,
  owner,
  store = GMSOL_STORE_ADDRESS,
}: {
  code: string;
  owner: string;
  store?: string;
}): EncodedSolanaAccount {
  const bytes = new Uint8Array(REFERRAL_CODE_V2_ACCOUNT_SIZE);
  bytes.set(REFERRAL_CODE_V2_DISCRIMINATOR, 0);
  const codeBytes = encodeSolanaReferralCodeBytes(code)!;
  bytes.set(codeBytes, 10);
  writePubkey(bytes, 18, store);
  writePubkey(bytes, 50, owner);

  return {
    owner: GMSOL_STORE_PROGRAM_ID,
    executable: false,
    space: BigInt(REFERRAL_CODE_V2_ACCOUNT_SIZE),
    data: bytes,
  };
}

describe("solanaReferralsProtocol", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("Base58 parity with @solana/kit codec", () => {
    it.each(["2", "GMX", "Gms99", "jpXCZedGfVQ"])(
      "matches @solana/kit Base58 left-padded 8-byte representation for %s",
      (code) => {
        const kitRaw = copySolanaBytes(getBase58Encoder().encode(code));
        const expected = new Uint8Array(8);
        expected.set(kitRaw, 8 - kitRaw.length);

        const actual = encodeSolanaReferralCodeBytes(code)!;
        expect(actual).toEqual(expected);

        let firstNonZero = 0;
        while (firstNonZero < actual.length && actual[firstNonZero] === 0) {
          firstNonZero++;
        }
        expect(getBase58Decoder().decode(actual.subarray(firstNonZero))).toBe(code);
      }
    );
  });

  describe("account decoders and on-chain snapshot reads", () => {
    it("decodes Store, UserHeader, and ReferralCodeV2 accounts and computes combined VIP + referral discount", async () => {
      const ownCodeBytes = encodeSolanaReferralCodeBytes("MyC9de")!;
      const referrerCodeBytes = encodeSolanaReferralCodeBytes("A7ice")!;
      const [ownCodePda, referrerCodePda] = await Promise.all([
        getGmsolReferralCodeAddress(ownCodeBytes),
        getGmsolReferralCodeAddress(referrerCodeBytes),
      ]);

      const fetchSpy = vi
        .spyOn(solanaRpc, "fetchSolanaAccounts")
        .mockResolvedValueOnce([
          buildStoreAccount() as never,
          buildUserHeaderAccount({
            owner: OWNER_A,
            referrer: OWNER_B,
            referralCodePda: ownCodePda,
            gtRank: 1,
          }) as never,
        ])
        .mockResolvedValueOnce([
          buildReferralCodeV2Account({ code: "MyC9de", owner: OWNER_A }) as never,
          buildUserHeaderAccount({
            owner: OWNER_B,
            referralCodePda: referrerCodePda,
          }) as never,
        ])
        .mockResolvedValueOnce([buildReferralCodeV2Account({ code: "A7ice", owner: OWNER_B }) as never]);

      const snapshot = await fetchGmsolReferralOnChainState(OWNER_A);

      expect(fetchSpy).toHaveBeenCalledTimes(3);
      // 1 - (1 - 0.03) * (1 - 0.10) = 1 - 0.97 * 0.90 = 0.127 => 12.7%
      expect(snapshot).toEqual({
        owner: OWNER_A,
        hasReferrer: true,
        referrerOwner: OWNER_B,
        appliedCode: "A7ice",
        ownCode: "MyC9de",
        gtRank: 1,
        rewardRatePercent: 60,
        onChainTradingFeeDiscountPercent: 12.7,
      });
    });

    it("treats missing UserHeader as unbound, falls back when referrer transferred code, and throws on corrupt accounts", async () => {
      vi.spyOn(solanaRpc, "fetchSolanaAccounts")
        .mockResolvedValueOnce([buildStoreAccount() as never, null])
        .mockResolvedValueOnce([
          buildStoreAccount() as never,
          buildUserHeaderAccount({ owner: OWNER_A, referrer: OWNER_B }) as never,
        ])
        .mockResolvedValueOnce([buildUserHeaderAccount({ owner: OWNER_B }) as never]);

      const unbound = await fetchGmsolReferralOnChainState(OWNER_A);
      expect(unbound.hasReferrer).toBe(false);
      expect(unbound.appliedCode).toBeUndefined();
      expect(unbound.ownCode).toBeUndefined();

      const transferredReferrer = await fetchGmsolReferralOnChainState(OWNER_A);
      expect(transferredReferrer.hasReferrer).toBe(true);
      expect(transferredReferrer.appliedCode).toBe("9xQeWv…usVFin");

      expect(() =>
        decodeGmsolStoreReferralState({
          owner: SOLANA_SYSTEM_PROGRAM_ID,
          executable: false,
          data: new Uint8Array(9_208),
        })
      ).toThrow("Invalid Solana Store account");
      expect(() =>
        decodeGmsolUserHeader({
          owner: GMSOL_STORE_PROGRAM_ID,
          executable: false,
          data: new Uint8Array(100),
        })
      ).toThrow("Invalid Solana UserHeader account");
      expect(() =>
        decodeGmsolReferralCodeV2({
          owner: GMSOL_STORE_PROGRAM_ID,
          executable: false,
          data: new Uint8Array(REFERRAL_CODE_V2_ACCOUNT_SIZE),
        })
      ).toThrow("Invalid Solana ReferralCodeV2 account");
    });
  });

  describe("referral transaction instructions, allowlist validation, and SOL fee safety", () => {
    it("encodes prepare_user, set_referrer, and initialize_referral_code with exact IDL discriminators and account order", async () => {
      const codeBytes = encodeSolanaReferralCodeBytes("GMX")!;
      const referralCodePda = await getGmsolReferralCodeAddress(codeBytes);

      const prepareIx = buildGmsolPrepareUserInstruction({ owner: OWNER_A, userPda: OWNER_B });
      expect(prepareIx.data).toEqual(PREPARE_USER_DISCRIMINATOR);
      expect(prepareIx.accounts?.map((a) => a.address)).toEqual([
        OWNER_A,
        GMSOL_STORE_ADDRESS,
        OWNER_B,
        SOLANA_SYSTEM_PROGRAM_ID,
      ]);

      const initIx = buildGmsolInitializeReferralCodeInstruction({
        owner: OWNER_A,
        userPda: OWNER_B,
        referralCodePda,
        codeBytes,
      });
      expect(initIx.data?.slice(0, 8)).toEqual(INITIALIZE_REFERRAL_CODE_DISCRIMINATOR);
      expect(initIx.data?.slice(8)).toEqual(codeBytes);
      // InitializeReferralCode IDL order: owner, store, referral_code, user, system_program
      expect(initIx.accounts?.map((a) => a.address)).toEqual([
        OWNER_A,
        GMSOL_STORE_ADDRESS,
        referralCodePda,
        OWNER_B,
        SOLANA_SYSTEM_PROGRAM_ID,
      ]);

      const setRefIx = buildGmsolSetReferrerInstruction({
        owner: OWNER_A,
        userPda: OWNER_B,
        referralCodePda,
        referrerUserPda: OWNER_A,
        codeBytes,
      });
      expect(setRefIx.data?.slice(0, 8)).toEqual(SET_REFERRER_DISCRIMINATOR);
      expect(setRefIx.accounts?.map((a) => a.address)).toEqual([
        OWNER_A,
        GMSOL_STORE_ADDRESS,
        OWNER_B,
        referralCodePda,
        OWNER_A,
      ]);

      const compiledCreate = compileGmsolReferralTransaction({
        owner: OWNER_A,
        recentBlockhash: SAMPLE_BLOCKHASH,
        lastValidBlockHeight: 500n,
        computeUnits: 120_000,
        needsPrepareUser: true,
        userPda: OWNER_B,
        actionInstruction: initIx,
      });
      expect(() =>
        validateGmsolReferralUnsignedTransaction({
          bytes: compiledCreate,
          owner: OWNER_A,
          recentBlockhash: SAMPLE_BLOCKHASH,
          lastValidBlockHeight: 500n,
          actionKind: "createReferralCode",
        })
      ).not.toThrow();

      // Reject mismatched action kind (e.g. initialize_referral_code inside an applyReferralCode flow)
      expect(() =>
        validateGmsolReferralUnsignedTransaction({
          bytes: compiledCreate,
          owner: OWNER_A,
          recentBlockhash: SAMPLE_BLOCKHASH,
          lastValidBlockHeight: 500n,
          actionKind: "applyReferralCode",
        })
      ).toThrow();
    });

    it.each([
      {
        label: "blocks when wallet lacks user + referralCode rent + wallet reserve + network fee",
        walletLamports: 5_000_000n,
        existing: new Map<string, EncodedSolanaAccount | null>(),
        expectedRequired: 890_880n + 15_000n + 4_509_600n + 2_129_760n,
        expectedSufficient: false,
      },
      {
        label: "does not double-reserve rent when UserHeader is already initialized",
        walletLamports: 3_100_000n,
        existing: new Map<string, EncodedSolanaAccount | null>([
          ["userPda", buildUserHeaderAccount({ owner: OWNER_A })],
        ]),
        expectedRequired: 890_880n + 15_000n + 2_129_760n,
        expectedSufficient: true,
      },
      {
        label: "credits pre-funded lamports on an uninitialized 0-space System PDA",
        walletLamports: 2_600_000n,
        existing: new Map<string, EncodedSolanaAccount | null>([
          ["userPda", buildUserHeaderAccount({ owner: OWNER_A })],
          [
            "codePda",
            {
              owner: SOLANA_SYSTEM_PROGRAM_ID,
              executable: false,
              space: 0n,
              lamports: 500_000n,
              data: ["", "base64"],
            },
          ],
        ]),
        expectedRequired: 890_880n + 15_000n + (2_129_760n - 500_000n),
        expectedSufficient: true,
      },
    ])("SOL budget check: $label", ({ walletLamports, existing, expectedRequired, expectedSufficient }) => {
      const budget = evaluateGmsolReferralSolBudget({
        walletLamports,
        networkFee: 15_000n,
        createdAccounts: [
          { address: "userPda", kind: "user" },
          { address: "codePda", kind: "referralCode" },
        ],
        existingAccountsByAddress: existing,
        rent: {
          wallet: 890_880n,
          user: 4_509_600n,
          referralCode: 2_129_760n,
        },
      });

      expect(budget.requiredLamports).toBe(expectedRequired);
      expect(budget.isSufficient).toBe(expectedSufficient);
    });

    it.each([
      {
        err: new GmsolInsufficientSolError(),
        expected: "Insufficient SOL in your wallet for gas.",
      },
      {
        err: new GmsolReferralUserFacingError("Referral code does not exist"),
        expected: "Referral code does not exist",
      },
      {
        err: new SolanaWalletPromptTimeoutError(),
        expected: "Wallet signature request timed out. Please try again.",
      },
      {
        err: Object.assign(new Error("User rejected the request."), { code: 4001 }),
        expected: "Transaction rejected in wallet",
      },
      {
        err: new Error("AnchorError occurred. Error Code: ReferrerHasBeenSet."),
        expected: "A referral code is already applied to this wallet",
      },
      {
        err: new Error("Allocate: account Address { address: ... } already in use"),
        expected: "Referral code already taken",
      },
      {
        err: new Error("RPC 502 Bad Gateway"),
        expected: "Failed to submit referral transaction. Please try again.",
      },
    ])("maps error to exact user-facing message without false SOL insufficiency ($expected)", ({ err, expected }) => {
      expect(formatGmsolReferralActionError(err)).toBe(expected);
    });
  });

  describe("SQD queries and UTC / pre-quota parsing", () => {
    it("parses zoneless and zoned SQD timestamps as UTC seconds", () => {
      expect(parseSqdUtcSeconds("2026-10-30T01:00:00.000")).toBe(1_793_322_000);
      expect(parseSqdUtcSeconds("2026-10-30T01:00:00.000Z")).toBe(1_793_322_000);
      expect(parseSqdUtcSeconds(1_793_322_000_000)).toBe(1_793_322_000);
    });

    it("aggregates trader leverage volume by hour in 30-decimal USD while excluding swaps and LP events", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            volumeRecords: [
              { id: "1", timestamp: "2026-10-30T01:15:00.000", eventType: "TradeEvent", volume: (100n * E20).toString() },
              { id: "2", timestamp: "2026-10-30T01:45:00.000Z", eventType: "TradeEvent", volume: (50n * E20).toString() },
              { id: "3", timestamp: "2026-10-30T01:50:00.000Z", eventType: "SwapExecuted", volume: (999n * E20).toString() },
              { id: "4", timestamp: "2026-10-30T02:05:00.000Z", eventType: "DepositExecuted", volume: (500n * E20).toString() },
            ],
          },
        }),
      });
      vi.stubGlobal("fetch", fetchMock);

      const history = await fetchGmsolTraderVolumeHistory({ owner: OWNER_A });

      expect(history.points).toEqual([
        {
          timestamp: 1_793_322_000,
          volumeUsd: 150n * 10n ** 30n,
          discountsUsd: 0n,
        },
      ]);
      // Resumes from the newest record's hour (02:00), including the excluded LP record
      expect(history.resumeFromHour).toBe(1_793_325_600);
      expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body)).variables.since).toBe("1970-01-01T00:00:00.000Z");
    });

    it("refreshes trader volume from the last seen hour, keeping older hours and recomputing that hour", async () => {
      const hour1 = 1_793_322_000; // 2026-10-30T01:00:00Z
      const hour2 = hour1 + 3_600;
      const previous = {
        owner: OWNER_A,
        points: [
          { timestamp: hour1, volumeUsd: 150n * 10n ** 30n, discountsUsd: 0n },
          { timestamp: hour2, volumeUsd: 10n * 10n ** 30n, discountsUsd: 0n },
        ],
        resumeFromHour: hour2,
      };
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            volumeRecords: [
              { id: "5", timestamp: "2026-10-30T02:10:00.000Z", eventType: "TradeEvent", volume: (10n * E20).toString() },
              { id: "6", timestamp: "2026-10-30T02:40:00.000Z", eventType: "TradeEvent", volume: (5n * E20).toString() },
            ],
          },
        }),
      });
      vi.stubGlobal("fetch", fetchMock);

      const history = await fetchGmsolTraderVolumeHistory({ owner: OWNER_A, previous });

      expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body)).variables.since).toBe("2026-10-30T02:00:00.000Z");
      expect(history.points).toEqual([
        { timestamp: hour1, volumeUsd: 150n * 10n ** 30n, discountsUsd: 0n },
        { timestamp: hour2, volumeUsd: 15n * 10n ** 30n, discountsUsd: 0n },
      ]);
      expect(history.resumeFromHour).toBe(hour2);

      // Another wallet's history is never reused
      await fetchGmsolTraderVolumeHistory({ owner: OWNER_B, previous });
      expect(JSON.parse(String(fetchMock.mock.calls[1]![1].body)).variables.since).toBe("1970-01-01T00:00:00.000Z");
    });

    it("merges GT SQD quota rewards with pre-2026-09-28 Main SQD rewards (sellableQuota undefined) and referee stats", async () => {
      // Anchor time: 2026-11-10T00:00:00Z (91-day window reaches August 2026, before 2026-09-28)
      const nowMs = Date.parse("2026-11-10T00:00:00.000Z");

      const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { query: string };
        if (body.query.includes("referralRewardRecords")) {
          return {
            ok: true,
            json: async () => ({
              data: {
                referralRewardRecords: [
                  {
                    id: "post-1",
                    timestamp: "2026-11-08T12:00:00.000Z",
                    refereeOwner: OWNER_B,
                    rewardAmount: "25000000",
                    sellableQuota: "50000000",
                  },
                ],
              },
            }),
          };
        }
        if (body.query.includes("gtUpdateds")) {
          return {
            ok: true,
            json: async () => ({
              data: {
                gtUpdateds: [
                  {
                    id: "pre-1",
                    timestamp: "2026-09-15T08:00:00.000Z",
                    receiverDelta: "10000000",
                  },
                ],
              },
            }),
          };
        }
        if (body.query.includes("gtRewardRecords")) {
          return {
            ok: true,
            json: async () => ({
              data: {
                gtRewardRecords: [{ id: "pre-1", source: OWNER_B }],
              },
            }),
          };
        }
        if (body.query.includes("setReferrers")) {
          return {
            ok: true,
            json: async () => ({
              data: {
                setReferrers: [{ id: "ref-1", owner: OWNER_B, timestamp: "2026-09-01T00:00:00.000Z" }],
              },
            }),
          };
        }
        throw new Error(`Unexpected GraphQL query: ${body.query}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      const stats = await fetchGmsolAffiliateSqdStats({ owner: OWNER_A, nowMs });

      expect(stats.totalReferrals).toBe(1);
      expect(stats.activeReferrals).toBe(1);
      expect(stats.activity).toEqual([
        {
          id: "post-1",
          timestamp: Math.floor(Date.parse("2026-11-08T12:00:00.000Z") / 1000),
          referee: OWNER_B,
          gtReward: 25_000_000n,
          sellableQuota: 50_000_000n,
        },
        {
          id: "pre-1",
          timestamp: Math.floor(Date.parse("2026-09-15T08:00:00.000Z") / 1000),
          referee: OWNER_B,
          gtReward: 10_000_000n,
          sellableQuota: undefined,
        },
      ]);
      expect(stats.referees).toEqual([
        {
          address: OWNER_B,
          joinedAt: Math.floor(Date.parse("2026-09-01T00:00:00.000Z") / 1000),
        },
      ]);
    });

    it("reads referees' latest trades separately, 50 aliases per query", async () => {
      const referees = Array.from({ length: 51 }, (_, index) => `referee-${index}`);
      const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
        const { variables } = JSON.parse(String(init?.body ?? "{}")) as { variables: Record<string, string> };
        const data = Object.fromEntries(
          Object.entries(variables).map(([alias, user]) => [
            alias.replace("u", "t"),
            user === "referee-50" ? [{ timestamp: "2026-11-09T06:00:00.000Z" }] : [],
          ])
        );
        return { ok: true, json: async () => ({ data }) };
      });
      vi.stubGlobal("fetch", fetchMock);

      const latest = await fetchGmsolRefereesLatestTrades(referees);

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect([...latest]).toEqual([["referee-50", Math.floor(Date.parse("2026-11-09T06:00:00.000Z") / 1000)]]);
    });
  });
});
