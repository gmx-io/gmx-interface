import { address, getAddressEncoder, getBase58Encoder } from "@solana/kit";
import { describe, expect, it } from "vitest";

import {
  GMSOL_LP_PROGRAM_ID,
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
} from "config/gmsol/program";
import { copySolanaBytes } from "lib/solana/bytes";

import {
  decodeGmsolGtExchange,
  decodeGmsolGtExchangeVault,
  GT_EXCHANGE_ACCOUNT_SIZE,
  GT_EXCHANGE_DISCRIMINATOR,
  GT_EXCHANGE_VAULT_ACCOUNT_SIZE,
  GT_EXCHANGE_VAULT_CONFIRMED_BIT,
  GT_EXCHANGE_VAULT_DISCRIMINATOR,
  selectClaimableGmsolRent,
  selectGmsolRentCandidates,
} from "../decoders/gtExchangeDecoder";
import {
  decodeGmsolStakeController,
  decodeGmsolStakePosition,
  getGmsolStakeGlobalStateAddress,
  getGmsolStakePda,
  STAKE_CONTROLLER_DISCRIMINATOR,
  STAKE_POSITION_DISCRIMINATOR,
} from "../decoders/stakeDecoder";
import {
  decodeGmsolReferralCode,
  decodeGmsolStoreGt,
  decodeGmsolUserHeader,
  REFERRAL_CODE_V2_ACCOUNT_SIZE,
  REFERRAL_CODE_V2_DISCRIMINATOR,
  STORE_DISCRIMINATOR,
  USER_HEADER_ACCOUNT_SIZE,
  USER_HEADER_DISCRIMINATOR,
} from "../decoders/storeGtDecoder";

const OWNER = "7r3XADNMW12k8QiLPaFjW1giYMJNZzUjmDA5HiK7hAPu";
const OTHER_RECEIVER = "HhVNkJ9EWi64j645aVfnNBqXguXvhvKHk7wRnS4wAYmz";
const LP_MINT = "6UU9sF5fryafHDYPcmVcV7ucfnYs6iMVcvb8p7SBQgTc";
const VAULT_CONFIRMED = "DAY6Qr1FKgJQFvjJAhFUZUWHzx8UbbbkRmt6G6AYswWG";
const VAULT_UNCONFIRMED = "Dqq58gS1TgRMDouUbdvhhzc51XXTNHG921WLxH9X2eB8";

const encodePubkey = (key: string) => copySolanaBytes(getAddressEncoder().encode(address(key)));

function writeU128LE(view: DataView, offset: number, value: bigint) {
  view.setBigUint64(offset, value & ((1n << 64n) - 1n), true);
  view.setBigUint64(offset + 8, value >> 64n, true);
}

function buildGtExchangeBytes({
  owner,
  store,
  vault,
  amount,
  rentReceiver,
}: {
  owner: string;
  store: string;
  vault: string;
  amount: bigint;
  rentReceiver?: string;
}) {
  const bytes = new Uint8Array(GT_EXCHANGE_ACCOUNT_SIZE);
  bytes.set(GT_EXCHANGE_DISCRIMINATOR, 0);
  bytes[9] = 1; // initialized
  const view = new DataView(bytes.buffer);
  view.setBigUint64(16, amount, true);
  bytes.set(encodePubkey(owner), 24);
  bytes.set(encodePubkey(store), 56);
  bytes.set(encodePubkey(vault), 88);
  if (rentReceiver) {
    bytes.set(encodePubkey(rentReceiver), 120);
  }
  return bytes;
}

function buildGtExchangeVaultBytes({
  store,
  flags,
  createdAt,
}: {
  store: string;
  flags: number;
  createdAt: number;
}) {
  const bytes = new Uint8Array(GT_EXCHANGE_VAULT_ACCOUNT_SIZE);
  bytes.set(GT_EXCHANGE_VAULT_DISCRIMINATOR, 0);
  bytes[9] = flags;
  const view = new DataView(bytes.buffer);
  view.setBigInt64(16, BigInt(createdAt), true);
  bytes.set(encodePubkey(store), 40);
  return bytes;
}

describe("gmsol GT Points decoders and TRD-157 rent selection", () => {
  it("decodes Store GT configuration, UserHeader GT state, and padded ReferralCodeV2 base58 strings", () => {
    const storeBytes = new Uint8Array(10_232);
    storeBytes.set(STORE_DISCRIMINATOR, 0);
    const storeView = new DataView(storeBytes.buffer);
    // Referred trader discount factor = 10% (10^19) at offset 6088
    writeU128LE(storeView, 6_088, 10n ** 19n);
    // GtState starts at 8120
    storeView.setUint8(8_120, 7); // decimals
    storeView.setBigUint64(8_120 + 16, 1_500_000_0000000n, true); // totalMinted
    storeView.setBigUint64(8_120 + 24, 210_000_0000000n, true); // growStepAmount
    storeView.setBigUint64(8_120 + 32, 7n, true); // growSteps
    storeView.setBigInt64(8_120 + 48, 1_760_000_000n, true); // lastCumulativeInvCostFactorTs
    writeU128LE(storeView, 8_120 + 64, 999_888_777n); // cumulativeInvCostFactor
    writeU128LE(storeView, 8_120 + 96, 543_210_000_000n); // mintingCost
    storeView.setBigUint64(8_120 + 160, 2n, true); // maxRank = 2
    storeView.setBigUint64(8_120 + 168, 600_0000000n, true); // rank 1 threshold
    storeView.setBigUint64(8_120 + 176, 2_000_0000000n, true); // rank 2 threshold
    writeU128LE(storeView, 8_120 + 288, 0n); // tier 0 discount 0%
    writeU128LE(storeView, 8_120 + 304, 2n * 10n ** 18n); // tier 1 discount 2%
    writeU128LE(storeView, 8_120 + 320, 3n * 10n ** 18n); // tier 2 discount 3%
    writeU128LE(storeView, 8_120 + 544, 50n * 10n ** 18n); // tier 0 ref reward 50%
    writeU128LE(storeView, 8_120 + 560, 60n * 10n ** 18n); // tier 1 ref reward 60%
    writeU128LE(storeView, 8_120 + 576, 65n * 10n ** 18n); // tier 2 ref reward 65%

    const decodedStore = decodeGmsolStoreGt({
      owner: GMSOL_STORE_PROGRAM_ID,
      executable: false,
      data: storeBytes,
    });
    expect(decodedStore.decimals).toBe(7);
    expect(decodedStore.growSteps).toBe(7n);
    expect(decodedStore.growStepAmount).toBe(210_000_0000000n);
    expect(decodedStore.mintingCost).toBe(543_210_000_000n);
    expect(decodedStore.ranks).toEqual([600_0000000n, 2_000_0000000n]);
    expect(decodedStore.orderFeeDiscountFactors).toEqual([0n, 2n * 10n ** 18n, 3n * 10n ** 18n]);
    expect(decodedStore.referralRewardFactors).toEqual([50n * 10n ** 18n, 60n * 10n ** 18n, 65n * 10n ** 18n]);
    expect(decodedStore.orderFeeDiscountForReferredUser).toBe(10n ** 19n);

    // UserHeader
    const userBytes = new Uint8Array(USER_HEADER_ACCOUNT_SIZE);
    userBytes.set(USER_HEADER_DISCRIMINATOR, 0);
    userBytes[10] = 1; // initialized flag
    userBytes.set(encodePubkey(OWNER), 24);
    userBytes.set(encodePubkey(GMSOL_STORE_ADDRESS), 56);
    userBytes.set(encodePubkey(VAULT_CONFIRMED), 120); // referralCodePda
    const userView = new DataView(userBytes.buffer);
    userView.setUint8(232, 4); // rank = VIP 4 (distinct from balance)
    userView.setBigUint64(232 + 16, 800_0000000n, true); // totalMinted
    userView.setBigUint64(232 + 24, 250_0000000n, true); // amount
    writeU128LE(userView, 232 + 64, 900_000_000_000n); // paidFeeValue
    writeU128LE(userView, 232 + 80, 500_000_000_000n); // mintedFeeValue

    const decodedUser = decodeGmsolUserHeader(
      { owner: GMSOL_STORE_PROGRAM_ID, executable: false, data: userBytes },
      { owner: OWNER, store: GMSOL_STORE_ADDRESS }
    );
    expect(decodedUser).toMatchObject({
      owner: OWNER,
      store: GMSOL_STORE_ADDRESS,
      referrer: undefined,
      referralCodeAddress: VAULT_CONFIRMED,
      gt: {
        rank: 4,
        totalMinted: 800_0000000n,
        amount: 250_0000000n,
        paidFeeValue: 900_000_000_000n,
        mintedFeeValue: 500_000_000_000n,
      },
    });

    // ReferralCodeV2: leading zero bytes before base58 payload
    const codeBytes = new Uint8Array(REFERRAL_CODE_V2_ACCOUNT_SIZE);
    codeBytes.set(REFERRAL_CODE_V2_DISCRIMINATOR, 0);
    const encodedCode = copySolanaBytes(getBase58Encoder().encode("gmx58So"));
    codeBytes.set(encodedCode, 10 + (8 - encodedCode.length));
    codeBytes.set(encodePubkey(GMSOL_STORE_ADDRESS), 18);
    codeBytes.set(encodePubkey(OWNER), 50);

    expect(
      decodeGmsolReferralCode(
        { owner: GMSOL_STORE_PROGRAM_ID, executable: false, data: codeBytes },
        { store: GMSOL_STORE_ADDRESS, owner: OWNER }
      )
    ).toBe("gmx58So");
  });

  it("verifies staking controller and position PDAs and rejects mismatched identities", async () => {
    const globalState = await getGmsolStakeGlobalStateAddress();
    const indexBytes = new Uint8Array(8);
    new DataView(indexBytes.buffer).setBigUint64(0, 0n, true);
    const controllerAddress = await getGmsolStakePda([
      "lp_token_controller",
      encodePubkey(globalState),
      encodePubkey(LP_MINT),
      indexBytes,
    ]);

    const controllerData = new Uint8Array(118);
    controllerData.set(STAKE_CONTROLLER_DISCRIMINATOR, 0);
    controllerData.set(encodePubkey(globalState), 8);
    controllerData.set(encodePubkey(LP_MINT), 40);
    const controllerView = new DataView(controllerData.buffer);
    controllerView.setBigUint64(72, 0n, true);
    controllerView.setBigUint64(80, 3n, true);
    controllerData[88] = 0; // disabled
    controllerView.setBigInt64(89, 1_750_000_000n, true);
    writeU128LE(controllerView, 97, 123_456_789n);
    controllerView.setUint32(114, 0, true); // reserved vec len

    const controller = await decodeGmsolStakeController({
      account: { owner: GMSOL_LP_PROGRAM_ID, executable: false, data: controllerData },
      controllerAddress,
      expectedGlobalState: globalState,
    });
    expect(controller.isEnabled).toBe(false);
    expect(controller.disabledAt).toBe(1_750_000_000);
    expect(controller.disabledCumInvCost).toBe(123_456_789n);

    const posIdBytes = new Uint8Array(8);
    new DataView(posIdBytes.buffer).setBigUint64(0, 7n, true);
    const positionAddress = await getGmsolStakePda([
      "position",
      encodePubkey(controllerAddress),
      encodePubkey(OWNER),
      posIdBytes,
    ]);
    const vaultAddress = await getGmsolStakePda(["vault", encodePubkey(positionAddress)]);

    const posData = new Uint8Array(197);
    posData.set(STAKE_POSITION_DISCRIMINATOR, 0);
    posData.set(encodePubkey(OWNER), 8);
    posData.set(encodePubkey(controllerAddress), 40);
    posData.set(encodePubkey(LP_MINT), 72);
    posData.set(encodePubkey(vaultAddress), 104);
    const posView = new DataView(posData.buffer);
    posView.setBigUint64(136, 7n, true);
    posView.setBigUint64(144, 5_000_000_000n, true); // 5 LP (9 decimals)
    writeU128LE(posView, 152, 250n * 10n ** 20n);
    posView.setBigInt64(168, 1_740_000_000n, true);
    writeU128LE(posView, 176, 42_000n);
    posView.setUint32(193, 0, true);

    const position = await decodeGmsolStakePosition({
      account: { owner: GMSOL_LP_PROGRAM_ID, executable: false, data: posData },
      positionAddress,
      owner: OWNER,
    });
    expect(position.stakedAmount).toBe(5_000_000_000n);
    expect(position.stakedValueUsd20).toBe(250n * 10n ** 20n);

    // Wrong position address fails PDA check
    await expect(
      decodeGmsolStakePosition({
        account: { owner: GMSOL_LP_PROGRAM_ID, executable: false, data: posData },
        positionAddress: OTHER_RECEIVER,
        owner: OWNER,
      })
    ).rejects.toThrow("Solana staking position identity does not match");
  });

  it("includes unset/owner rentReceiver exchanges on confirmed vaults and excludes distinct rentReceivers TRD-157", () => {
    const exUnsetReceiver = "AC7iz89CBopxsuzoPU5drW59PB9rZJYpvqaedGxAjFeK";
    const exDistinctReceiver = "BvC73rarCMrhEnk3JmqaLntpnrwfUCR5eTrf7HQu6ieg";
    const exUnconfirmedVault = "9JMZj2F9EEMLoJTpftpxSHeixoPZXXkbJ9qLH5vhPXWT";

    const decodedAccounts = [
      decodeGmsolGtExchange(
        {
          owner: GMSOL_STORE_PROGRAM_ID,
          executable: false,
          lamports: 2_178_000n,
          data: buildGtExchangeBytes({
            owner: OWNER,
            store: GMSOL_STORE_ADDRESS,
            vault: VAULT_CONFIRMED,
            amount: 10_0000000n,
          }),
        },
        exUnsetReceiver
      ),
      decodeGmsolGtExchange(
        {
          owner: GMSOL_STORE_PROGRAM_ID,
          executable: false,
          lamports: 2_178_000n,
          data: buildGtExchangeBytes({
            owner: OWNER,
            store: GMSOL_STORE_ADDRESS,
            vault: VAULT_CONFIRMED,
            amount: 15_0000000n,
            rentReceiver: OTHER_RECEIVER,
          }),
        },
        exDistinctReceiver
      ),
      decodeGmsolGtExchange(
        {
          owner: GMSOL_STORE_PROGRAM_ID,
          executable: false,
          lamports: 2_178_000n,
          data: buildGtExchangeBytes({
            owner: OWNER,
            store: GMSOL_STORE_ADDRESS,
            vault: VAULT_UNCONFIRMED,
            amount: 20_0000000n,
          }),
        },
        exUnconfirmedVault
      ),
    ];

    expect(decodedAccounts[0]!.rentReceiver).toBe(OWNER);
    expect(decodedAccounts[1]!.rentReceiver).toBe(OTHER_RECEIVER);

    const scope = { owner: OWNER, store: GMSOL_STORE_ADDRESS, program: GMSOL_STORE_PROGRAM_ID };
    const requests = [
      { exchange: exUnsetReceiver, gtExchangeVault: VAULT_CONFIRMED },
      { exchange: exDistinctReceiver, gtExchangeVault: VAULT_CONFIRMED },
      { exchange: exUnconfirmedVault, gtExchangeVault: VAULT_UNCONFIRMED },
    ];

    const candidates = selectGmsolRentCandidates(decodedAccounts, requests, scope);
    expect(candidates.map((c) => c.exchange)).toEqual([exUnsetReceiver, exUnconfirmedVault]);

    const vaults = new Map([
      [
        VAULT_CONFIRMED,
        decodeGmsolGtExchangeVault({
          owner: GMSOL_STORE_PROGRAM_ID,
          executable: false,
          data: buildGtExchangeVaultBytes({
            store: GMSOL_STORE_ADDRESS,
            flags: 1 | GT_EXCHANGE_VAULT_CONFIRMED_BIT,
            createdAt: 1_761_609_600,
          }),
        }),
      ],
      [
        VAULT_UNCONFIRMED,
        decodeGmsolGtExchangeVault({
          owner: GMSOL_STORE_PROGRAM_ID,
          executable: false,
          data: buildGtExchangeVaultBytes({
            store: GMSOL_STORE_ADDRESS,
            flags: 1, // initialized only, not confirmed
            createdAt: 1_761_696_000,
          }),
        }),
      ],
    ]);

    const claimable = selectClaimableGmsolRent({ candidates, vaults, scope });
    expect(claimable.accountCount).toBe(1);
    expect(claimable.totalLamports).toBe(2_178_000n);
    expect(claimable.accounts[0]).toMatchObject({
      exchange: exUnsetReceiver,
      createdAt: 1_761_609_600,
      lamports: 2_178_000n,
    });
  });
});
