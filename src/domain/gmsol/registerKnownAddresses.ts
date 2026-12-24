import { GMSOL_LOOKUP_TABLE_ADDRESSES } from "config/gmsol/lookupTables";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import {
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_ADDRESS_LOOKUP_TABLE_PROGRAM_ID,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { GMSOL_TOKENS } from "config/gmsol/tokens";
import { addKnownSolanaAddresses } from "lib/metrics/scrubPersonalData";

addKnownSolanaAddresses([
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_ADDRESS_LOOKUP_TABLE_PROGRAM_ID,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
  ...GMSOL_LOOKUP_TABLE_ADDRESSES,
  ...GMSOL_TOKENS.map((token) => token.address),
  ...GMSOL_MARKETS.flatMap((market) => Object.values(market)),
]);
