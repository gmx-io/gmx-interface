import { t } from "@lingui/macro";
import { AccountRole, address, type AccountMeta, type Instruction } from "@solana/kit";

import {
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  GMSOL_TREASURY_CONFIG_ADDRESS,
  GMSOL_TREASURY_PROGRAM_ID,
  GMSOL_TREASURY_VAULT_CONFIG_ADDRESS,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import {
  decodeGmsolGtBank,
  decodeGmsolGtExchange,
  decodeGmsolGtExchangeVault,
  decodeGmsolTreasuryVaultConfig,
  getGmsolGtBankAddress,
  GT_EXCHANGE_VAULT_CONFIRMED_BIT,
  type GmsolDecodedGtBank,
  type GmsolDecodedGtExchange,
  type GmsolDecodedGtExchangeVault,
} from "domain/gmsol/gtPoints/decoders/gtExchangeDecoder";
import { decodeSolanaMintInfo } from "domain/gmsol/gtPoints/decoders/stakeDecoder";
import type { ActiveSolanaSession } from "lib/solana/activeSession";
import { getSolanaAssociatedTokenAddress } from "lib/solana/balances";
import { fetchSolanaAccounts } from "lib/solana/rpc";

import {
  buildCreateAtaIdempotentInstruction,
  runGmsolProgramBatchAction,
  type GmsolBatchBuildResult,
  type GmsolBatchItemResult,
  type GmsolPreparedAccountSpec,
  type GmsolProgramBatchOutcome,
  type GmsolProgramInstructionGroup,
} from "./sendGmsolProgramBatch";

export const COMPLETE_GT_EXCHANGE_DISCRIMINATOR = Uint8Array.from([15, 159, 24, 137, 211, 116, 174, 60]);

export async function buildCompleteGtExchangeGroup({
  owner,
  exchangeAddress,
  decodedExchange,
  decodedVault,
  gtBankAddress,
  decodedGtBank,
  tokenProgramByMint,
}: {
  owner: string;
  exchangeAddress: string;
  decodedExchange: GmsolDecodedGtExchange;
  decodedVault: GmsolDecodedGtExchangeVault;
  gtBankAddress: string;
  decodedGtBank: GmsolDecodedGtBank;
  tokenProgramByMint: ReadonlyMap<string, string>;
}): Promise<GmsolProgramInstructionGroup> {
  if (
    decodedExchange.owner !== owner ||
    decodedExchange.store !== GMSOL_STORE_ADDRESS ||
    decodedVault.store !== GMSOL_STORE_ADDRESS
  ) {
    throw new Error(t`GT exchange account does not match the connected wallet.`);
  }
  if (decodedExchange.rentReceiver !== owner) {
    throw new Error(t`This GT exchange account directs rent to a third-party payer.`);
  }
  if ((decodedVault.flags & GT_EXCHANGE_VAULT_CONFIRMED_BIT) === 0) {
    throw new Error(t`GT exchange vault has not been confirmed yet.`);
  }

  const prepInstructions: Instruction[] = [];
  const prepAccounts: GmsolPreparedAccountSpec[] = [];
  const remainingAccounts: AccountMeta[] = [];

  if (decodedExchange.amount > 0n && decodedGtBank.tokens.length > 0) {
    const bankTokens = decodedGtBank.tokens;
    const nonZeroSet = new Set(decodedGtBank.nonZeroTokens);

    const bankAtas = await Promise.all(
      bankTokens.map((mint) =>
        getSolanaAssociatedTokenAddress({
          owner: gtBankAddress,
          mint,
          tokenProgram: tokenProgramByMint.get(mint) ?? SOLANA_TOKEN_PROGRAM_ID,
        })
      )
    );
    const ownerAtas = await Promise.all(
      bankTokens.map((mint) =>
        getSolanaAssociatedTokenAddress({
          owner,
          mint,
          tokenProgram: tokenProgramByMint.get(mint) ?? SOLANA_TOKEN_PROGRAM_ID,
        })
      )
    );

    remainingAccounts.push(
      ...bankTokens.map((mint) => ({ address: address(mint), role: AccountRole.READONLY })),
      ...bankAtas.map((ata) => ({ address: ata, role: AccountRole.WRITABLE })),
      ...ownerAtas.map((ata) => ({ address: ata, role: AccountRole.WRITABLE }))
    );

    bankTokens.forEach((mint, idx) => {
      if (!nonZeroSet.has(mint)) return;
      const tokenProgram = tokenProgramByMint.get(mint) ?? SOLANA_TOKEN_PROGRAM_ID;
      const ownerAta = ownerAtas[idx];
      prepInstructions.push(
        buildCreateAtaIdempotentInstruction({
          payer: owner,
          ata: ownerAta,
          owner,
          mint,
          tokenProgram,
        })
      );
      prepAccounts.push({
        address: ownerAta,
        kind: "tokenAccount",
        tokenProgram,
      });
    });
  }

  const actionInstruction: Instruction = {
    programAddress: address(GMSOL_TREASURY_PROGRAM_ID),
    accounts: [
      { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
      { address: address(GMSOL_STORE_ADDRESS), role: AccountRole.READONLY },
      { address: address(GMSOL_TREASURY_CONFIG_ADDRESS), role: AccountRole.READONLY },
      { address: address(GMSOL_TREASURY_VAULT_CONFIG_ADDRESS), role: AccountRole.READONLY },
      { address: address(decodedExchange.vault), role: AccountRole.WRITABLE },
      { address: address(gtBankAddress), role: AccountRole.WRITABLE },
      { address: address(exchangeAddress), role: AccountRole.WRITABLE },
      { address: address(GMSOL_STORE_PROGRAM_ID), role: AccountRole.READONLY },
      { address: address(SOLANA_TOKEN_PROGRAM_ID), role: AccountRole.READONLY },
      { address: address(SOLANA_TOKEN_2022_PROGRAM_ID), role: AccountRole.READONLY },
      ...remainingAccounts,
    ],
    data: COMPLETE_GT_EXCHANGE_DISCRIMINATOR,
  };

  return {
    itemId: exchangeAddress,
    prepInstructions,
    prepAccounts,
    actionInstruction,
  };
}

export function submitClaimGtAccountRent({
  exchangeAddresses,
  onBatchConfirmed,
}: {
  exchangeAddresses: readonly string[];
  onBatchConfirmed?: (confirmedIds: readonly string[], signature: string) => Promise<void> | void;
}): Promise<GmsolProgramBatchOutcome> {
  return runGmsolProgramBatchAction({
    actionKind: "claimRent",
    itemIds: exchangeAddresses,
    build: buildClaimGtAccountRentGroups,
    onBatchConfirmed,
  });
}

async function buildClaimGtAccountRentGroups({
  session,
  itemIds: uniqueExchanges,
}: {
  session: ActiveSolanaSession;
  itemIds: string[];
}): Promise<GmsolBatchBuildResult> {
  const owner = session.owner;

  const [treasuryVaultConfigAcc, ...exchangeAccounts] = await fetchSolanaAccounts([
    address(GMSOL_TREASURY_VAULT_CONFIG_ADDRESS),
    ...uniqueExchanges.map(address),
  ]);
  if (!treasuryVaultConfigAcc) {
    throw new Error(t`Solana treasury vault configuration is unavailable.`);
  }
  const treasuryVaultConfig = decodeGmsolTreasuryVaultConfig(treasuryVaultConfigAcc);
  if (treasuryVaultConfig.config !== GMSOL_TREASURY_CONFIG_ADDRESS) {
    throw new Error(t`Invalid Solana treasury vault configuration.`);
  }

  const results: GmsolBatchItemResult[] = [];
  const decodedExchanges: GmsolDecodedGtExchange[] = [];
  for (let i = 0; i < uniqueExchanges.length; i++) {
    const raw = exchangeAccounts[i];
    // A closed account already returned its rent: nothing is left to claim for it.
    if (!raw) {
      results.push({ itemId: uniqueExchanges[i], status: "confirmed" });
      continue;
    }
    const decoded = decodeGmsolGtExchange(raw, uniqueExchanges[i]);
    if (decoded.owner !== owner || decoded.rentReceiver !== owner || decoded.store !== GMSOL_STORE_ADDRESS) {
      results.push({
        itemId: decoded.exchange,
        status: "failed",
        error: t`GT exchange account is not eligible for rent recovery by this wallet.`,
      });
      continue;
    }
    decodedExchanges.push(decoded);
  }

  if (decodedExchanges.length === 0) {
    return { groups: [], results };
  }

  const uniqueVaults = [...new Set(decodedExchanges.map((item) => item.vault))];
  const gtBanksByVault = new Map<string, string>();
  await Promise.all(
    uniqueVaults.map(async (vault) => {
      const bank = await getGmsolGtBankAddress({
        treasuryVaultConfig: GMSOL_TREASURY_VAULT_CONFIG_ADDRESS,
        gtExchangeVault: vault,
      });
      gtBanksByVault.set(vault, bank);
    })
  );

  const vaultAndBankAddresses = [
    ...uniqueVaults.map(address),
    ...uniqueVaults.map((vault) => address(gtBanksByVault.get(vault)!)),
  ];
  const vaultAndBankAccounts = await fetchSolanaAccounts(vaultAndBankAddresses);
  const vaultsByAddress = new Map<string, GmsolDecodedGtExchangeVault>();
  const banksByVault = new Map<string, GmsolDecodedGtBank>();

  for (let i = 0; i < uniqueVaults.length; i++) {
    const vaultAddr = uniqueVaults[i];
    const vaultAcc = vaultAndBankAccounts[i];
    const bankAcc = vaultAndBankAccounts[uniqueVaults.length + i];
    if (!vaultAcc || !bankAcc) {
      throw new Error(t`GT exchange vault or bank account is unavailable.`);
    }
    const decodedVault = decodeGmsolGtExchangeVault(vaultAcc);
    const decodedBank = decodeGmsolGtBank(bankAcc);
    if (
      decodedBank.treasuryVaultConfig !== GMSOL_TREASURY_VAULT_CONFIG_ADDRESS ||
      decodedBank.gtExchangeVault !== vaultAddr
    ) {
      throw new Error(t`GT bank account does not match the exchange vault.`);
    }
    vaultsByAddress.set(vaultAddr, decodedVault);
    banksByVault.set(vaultAddr, decodedBank);
  }

  // An exchange whose vault is not confirmed yet waits; the others can still close.
  const activeExchanges = decodedExchanges.filter((exchange) => {
    const vault = vaultsByAddress.get(exchange.vault)!;
    if ((vault.flags & GT_EXCHANGE_VAULT_CONFIRMED_BIT) !== 0) return true;
    results.push({
      itemId: exchange.exchange,
      status: "failed",
      error: t`GT exchange vault has not been confirmed yet.`,
    });
    return false;
  });

  const uniqueBankMints = [
    ...new Set(
      activeExchanges
        .filter((exchange) => exchange.amount > 0n)
        .flatMap((exchange) => banksByVault.get(exchange.vault)?.tokens ?? [])
    ),
  ];
  const mintAccounts = uniqueBankMints.length > 0 ? await fetchSolanaAccounts(uniqueBankMints.map(address)) : [];
  const tokenProgramByMint = new Map<string, string>();
  uniqueBankMints.forEach((mint, idx) => {
    const acc = mintAccounts[idx];
    tokenProgramByMint.set(mint, acc ? decodeSolanaMintInfo(acc).tokenProgram : SOLANA_TOKEN_PROGRAM_ID);
  });

  const groups = await Promise.all(
    activeExchanges.map((decodedExchange) =>
      buildCompleteGtExchangeGroup({
        owner,
        exchangeAddress: decodedExchange.exchange,
        decodedExchange,
        decodedVault: vaultsByAddress.get(decodedExchange.vault)!,
        gtBankAddress: gtBanksByVault.get(decodedExchange.vault)!,
        decodedGtBank: banksByVault.get(decodedExchange.vault)!,
        tokenProgramByMint,
      })
    )
  );

  return { groups, results };
}
