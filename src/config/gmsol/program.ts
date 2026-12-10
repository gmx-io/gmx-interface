export const GMSOL_STORE_PROGRAM_ID = "Gmso1uvJnLbawvw7yezdfCDcPydwW2s2iqG3w6MDucLo";
export const GMSOL_STORE_ADDRESS = "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN";
export const GMSOL_LP_PROGRAM_ID = "LPMWczEVgXyQ3979XaqqEttanCXmYGvtJqPVtw1PvC8";
export const GMSOL_TREASURY_PROGRAM_ID = "GTuvYD5SxkTq4FLG6JV1FQ5dkczr1AfgDcBHaFsBdtBg";
export const GMSOL_TREASURY_CONFIG_ADDRESS = "55tVJJu5En1u4Vizh8yKbe9P6TtAx8BB6nqhFMQt4aB";
export const GMSOL_TREASURY_VAULT_CONFIG_ADDRESS = "4tf9zEjvj2BUR9ZaAr53sQdULDWGGpJTr2zngSrmjtN6";

// An atomic action is one increase with at most one TP and one SL.
export const GMSOL_MAX_TRIGGERS_PER_INCREASE = 2;
export const GMSOL_MAX_ORDERS_PER_ACTION = 1 + GMSOL_MAX_TRIGGERS_PER_INCREASE;

// Do not import @solana-program/system: the application build stubs that package.
export const SOLANA_SYSTEM_PROGRAM_ID = "11111111111111111111111111111111";
export const SOLANA_TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const SOLANA_TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const SOLANA_COMPUTE_BUDGET_PROGRAM_ID = "ComputeBudget111111111111111111111111111111";
// Wallets add its guard instructions to a transaction
export const SOLANA_LIGHTHOUSE_PROGRAM_ID = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";
export const SOLANA_ADDRESS_LOOKUP_TABLE_PROGRAM_ID = "AddressLookupTab1e1111111111111111111111111";
