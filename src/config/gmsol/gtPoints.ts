import { GT_BUYBACK_SEASON_2 } from "config/gtPoints";
import { GMSOL_GRAPHQL_URL } from "config/indexers";

export const GMSOL_MAIN_SQD_ENDPOINT = GMSOL_GRAPHQL_URL;
// GMTrade's production GT/buyback indexer, despite the "-test" project name.
export const GMSOL_GT_SQD_ENDPOINT = "https://gmsol-sqd-test.squids.live/gmtrade-gt:prod/api/graphql";

export const GMSOL_BUYBACK_NETWORK = "solana-mainnet";
export const GMSOL_BUYBACK_SEASON_ID = "prod-season-1";
export const GMSOL_BUYBACK_SEASON_2 = {
  ...GT_BUYBACK_SEASON_2,
  startedAtIso: new Date(GT_BUYBACK_SEASON_2.startsAt * 1000).toISOString(),
} as const;

export const GMSOL_KNOWN_GT_HOLDERS: Readonly<Record<string, string>> = {
  UxcS4ZQqkm2Aw9nTVQp1CXRqZ1J1qagnUhcu72yVwt9: "GMX GT Vault",
};

export type GmsolGlvMetadata = {
  address: string;
  /** Short category label shown inside `GLV (${name})` */
  name: string;
  iconSymbol: string;
  defaultPoolTokens: readonly [string, string];
};

export const GMSOL_GLV_METADATA_LIST: readonly GmsolGlvMetadata[] = [
  {
    address: "7r3XADNMW12k8QiLPaFjW1giYMJNZzUjmDA5HiK7hAPu",
    name: "Crypto",
    iconSymbol: "GLV",
    defaultPoolTokens: ["SOL", "USDC"],
  },
  {
    address: "7uwzUKKbXHNmpC5x67apE7JgAmPoWWQpCf7jJZRTqjMk",
    name: "Crypto",
    iconSymbol: "GLV",
    defaultPoolTokens: ["USDC", "USDC"],
  },
  {
    address: "HhVNkJ9EWi64j645aVfnNBqXguXvhvKHk7wRnS4wAYmz",
    name: "Crypto",
    iconSymbol: "GLV",
    defaultPoolTokens: ["SOL", "USDC"],
  },
  {
    address: "GYWBcNWvTHeKiQpV9P3gMpLAioZrx38NGBwmR7puLg9a",
    name: "Commodity",
    iconSymbol: "GLV",
    defaultPoolTokens: ["USDC", "USDC"],
  },
  {
    address: "ERHvgcB3PRqvPSPGBWckhzatM7Xzgifpp6FeawxShd7o",
    name: "Stock",
    iconSymbol: "GLV",
    defaultPoolTokens: ["USDC", "USDC"],
  },
  {
    address: "3JSkb3H1kP8F1HKhCiYa9FUnUa5mS2m9RnP8c2uiqCAF",
    name: "Forex",
    iconSymbol: "GLV",
    defaultPoolTokens: ["USDC", "USDC"],
  },
];

export const GMSOL_GLV_METADATA_BY_MINT: Readonly<Record<string, GmsolGlvMetadata>> = Object.fromEntries(
  GMSOL_GLV_METADATA_LIST.map((item) => [item.address, item])
);

/**
 * Display-only fallback labels for mainnet index/collateral mints outside `GMSOL_TOKENS`
 * so existing staked positions and staking history records retain readable market labels.
 * Never used for trading or oracle lookups.
 */
export const GMSOL_FALLBACK_MINT_LABELS: Readonly<
  Record<string, { symbol: string; marketName: string; isRwa?: boolean }>
> = {
  TonDqfXQT4A9oexj8nWdQuUs97Zep5UG5auXByTKe79: { symbol: "GRAM", marketName: "GRAM/USD" },
  ukHH6c7mMyiWCf1b9pnWe25TSpkDDt3H5pQZgZ74J82: { symbol: "BOME", marketName: "BOME/USD" },
  FUAfBo2jgks6gB4Z4LfZkqSZgzNucisEHqnNebaRxM1P: { symbol: "MELANIA", marketName: "MELANIA/USD" },
  "9wX6Qz1Y5YQe71dfnFYFfZYXZhKqjYKQwdqfrRkmYUSX": { symbol: "GMX", marketName: "GMX/USD" },
  SpyoXYfv2RmbLkURbxyXvxs83PFFNMiirXgZhBAgxBQ: { symbol: "SPY", marketName: "SPY/USD", isRwa: true },
  Msftix9DNgRjxF7SXjjqfxjusmaXByNnDc6cdX3Z2qu: { symbol: "MSFT", marketName: "MSFT/USD", isRwa: true },
  AapaFKgsAsCMqSvXBPXqipX5WWxArgnPbADSNfhU9E9J: { symbol: "AAPL", marketName: "AAPL/USD", isRwa: true },
  AmzF1ANXKgmWzm8TLmjAUaZTeqT4gZGV9Xi81yLx1FF9: { symbol: "AMZN", marketName: "AMZN/USD", isRwa: true },
  GooBXeDfVwNPMCvHvGvUtEVxt1GwGzXxL8kqv8YKsAAy: { symbol: "GOOGL", marketName: "GOOGL/USD", isRwa: true },
  Metn9UEcTz2oUDL2rBmxrvTvhL2TfYBqvfYnjf1xptt: { symbol: "META", marketName: "META/USD", isRwa: true },
  Mst8Wf1EzeQi9pmtuhRoJ85DG7EPzBoa38bayRvNZXb: { symbol: "MSTR", marketName: "MSTR/USD", isRwa: true },
  NvdwZ2PeA9HaCnRu59ZmRXGQJfyaRVTVZuxZ79voGWP: { symbol: "NVDA", marketName: "NVDA/USD", isRwa: true },
  QqqSrHycWaS3f3o4fvEgeVfXfZbqdchUGB3rGxok9qj: { symbol: "QQQ", marketName: "QQQ/USD", isRwa: true },
  Spc8vPRaUMi4KKofgM8duFQRBK58xjS15pdzgioAAhD: { symbol: "SPCX", marketName: "SPCX/USD", isRwa: true },
  Ts1F5Xa8WR4mGqpZ35bhDM56MHf7Zzvq3L6dYGXVdk4: { symbol: "TSLA", marketName: "TSLA/USD", isRwa: true },
  XagEFqWzJtB3XezX6KLQtGkBQDdTpcXYDG7X3EdMH2Y: { symbol: "XAG", marketName: "XAG/USD" },
  Xauxf2VJhbue14FGbp3W8XwfQSECHYpiPMNMWSCwjSR: { symbol: "XAU", marketName: "XAU/USD" },
  XaurYjNVXW8w61bXjWHGLJbGjcDhRhGDUwS1hEoLCp7: { symbol: "XAU", marketName: "XAU/USD" },
  wtikDoxPLXGSBHacYcLf6SwLQEW5dqGKhErA73QeCrJ: { symbol: "WTI", marketName: "WTI/USD" },
  BzdSwajpPDpWrHzFJajvyzVpeJdnPsr2cmyowUh4P7VN: { symbol: "BZ", marketName: "BZ/USD" },
  NatUnX3bFG3XrT7P4HrJG2xhmCaz3uurT9fSkwGJ51P: { symbol: "NATGAS", marketName: "NATGAS/USD" },
  xcu22Giuo4jqkDgv3KtfyUrco3a42BFLTnS7XjQ5Taz: { symbol: "XCU", marketName: "XCU/USD" },
  xptah2VhwW4pcLdkMvUinEsDNvMXpgHiVfG2mmkEuGR: { symbol: "XPT", marketName: "XPT/USD" },
  xpd2uvvfPfoogQxyrLyqE3NgSHSbkNNXr7bGnJWLB6n: { symbol: "XPD", marketName: "XPD/USD" },
  EurdPiuWJazzqJLKE4Amb1ZQxVkpwEiSKCZfNgXC9Wi4: { symbol: "EURUSD", marketName: "EUR/USD", isRwa: true },
  GbpeVg2NBeL9Q2RDLrYkkkRXNMjaXg4vBZbh2cffH7aG: { symbol: "GBPUSD", marketName: "GBP/USD", isRwa: true },
  Audg5JLrnh6tRy6WWPRnZ1kh9xiWr2omtP5xdQRTvqQh: { symbol: "AUDUSD", marketName: "AUD/USD", isRwa: true },
  NzdGr62wT4t1xoHdYoVMEdWPb1yg9WQp2rQa34sscgJ: { symbol: "NZDUSD", marketName: "NZD/USD", isRwa: true },
  jpygxG9g45Lui4P3GQgfdfNSYcR9985HAcxBRPTHr66: { symbol: "USDJPY", marketName: "USD/JPY", isRwa: true },
  cadDuN2bphC1u8K61ZF9hJCshTRmEyVNd4qiMY28ijo: { symbol: "USDCAD", marketName: "USD/CAD", isRwa: true },
  chfdyavofe2ZXsU67oBnruALSgftfTntvDw3MvyEVRs: { symbol: "USDCHF", marketName: "USD/CHF", isRwa: true },
  mxnZft9hb7nH93UxTApmXzk95Fg6BERE1PPRzwg6SLL: { symbol: "USDMXN", marketName: "USD/MXN", isRwa: true },
};
