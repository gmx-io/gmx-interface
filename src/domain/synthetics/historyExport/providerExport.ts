import { formatUnits, isAddress, parseUnits, zeroAddress } from "viem";

import { CsvRow, serializeCsv } from "lib/csv";

import { COINLEDGER_UNIVERSAL_CSV_HEADERS, COINTRACKER_CSV_HEADERS, KOINLY_CSV_HEADERS } from "./csvSchemas";
import { absDecimal, createCsvRow, formatProviderTimestamp, getCsvString } from "./utils";

const DECIMAL_PRECISION = 30;
// Tax tools round or reject very long decimals: 8 places for tokens keeps satoshi-level precision,
// and a USD amount uses cents.
const PROVIDER_TOKEN_DECIMALS = 8;
const PROVIDER_USD_DECIMALS = 2;

// Each amount column with the currency column that names its unit. Fee columns are optional in
// every tool, so a fee too small to show is left out instead of kept with its long decimals.
type AmountColumn = readonly [amount: string, currency: string, isFee?: boolean];

const KOINLY_AMOUNT_COLUMNS: readonly AmountColumn[] = [
  ["Sent Amount", "Sent Currency"],
  ["Received Amount", "Received Currency"],
  ["Fee Amount", "Fee Currency", true],
];
const COINTRACKER_AMOUNT_COLUMNS: readonly AmountColumn[] = [
  ["Received Quantity", "Received Currency"],
  ["Sent Quantity", "Sent Currency"],
  ["Fee Amount", "Fee Currency", true],
];
const COINLEDGER_AMOUNT_COLUMNS: readonly AmountColumn[] = [
  ["Amount Sent", "Asset Sent"],
  ["Amount Received", "Asset Received"],
  ["Fee Amount (Optional)", "Fee Currency (Optional)", true],
];

type ProviderResult = {
  csv: string;
  rows: CsvRow[];
};

function parseDecimal(value: string): bigint {
  return value ? parseUnits(value, DECIMAL_PRECISION) : 0n;
}

function formatDecimal(value: bigint): string {
  return formatUnits(value, DECIMAL_PRECISION);
}

// Rounds half up to 8 decimals, or to 2 when the currency is USD.
function roundToProviderPrecision(value: string, currency?: string): bigint {
  const decimals = currency === "USD" ? PROVIDER_USD_DECIMALS : PROVIDER_TOKEN_DECIMALS;
  const raw = parseDecimal(value);
  const step = 10n ** BigInt(DECIMAL_PRECISION - decimals);
  const abs = raw < 0n ? -raw : raw;
  const rounded = ((abs + step / 2n) / step) * step;
  return raw < 0n ? -rounded : rounded;
}

// A non-zero amount that would round to 0 keeps its original value, because the tax tools reject
// a 0 amount. Fees are the exception: toProviderResult leaves them out.
export function roundProviderAmount(value: string, currency?: string): string {
  if (!value) return value;
  const rounded = roundToProviderPrecision(value, currency);
  if (rounded === 0n) return value;
  return formatDecimal(rounded);
}

function toProviderResult(
  headers: readonly string[],
  rows: CsvRow[],
  amountColumns: readonly AmountColumn[]
): ProviderResult {
  const roundedRows = rows.map((row) => {
    const result: CsvRow = { ...row };
    for (const [amountColumn, currencyColumn, isFee] of amountColumns) {
      const value = getCsvString(row, amountColumn);
      if (!value) continue;
      const currency = getCsvString(row, currencyColumn);
      // A fee below the column's precision (under $0.005, or 0.000000005 of a token) is left out:
      // the tools reject 0, and it moves the tax result by less than one rounding step.
      if (isFee && roundToProviderPrecision(value, currency) === 0n) {
        result[amountColumn] = "";
        result[currencyColumn] = "";
        continue;
      }
      result[amountColumn] = roundProviderAmount(value, currency);
    }
    return result;
  });
  return { rows: roundedRows, csv: serializeCsv(headers, roundedRows) };
}

function sumDecimalValues(values: string[]): string {
  return formatDecimal(values.reduce((total, value) => total + parseDecimal(value), 0n));
}

function subtractDecimalValues(value: string, subtrahends: string[]): string {
  return formatDecimal(subtrahends.reduce((total, item) => total - parseDecimal(item), parseDecimal(value)));
}

function divideDecimal(numerator: string, denominator: string): string {
  const numeratorRaw = parseDecimal(absDecimal(numerator));
  const denominatorRaw = parseDecimal(absDecimal(denominator));
  return formatUnits((numeratorRaw * 10n ** 18n) / denominatorRaw, 18);
}

function isZero(value: string): boolean {
  return !value || parseDecimal(value) === 0n;
}

function getTransactionDescription(row: CsvRow): string {
  const eventName = getCsvString(row, "event_name");
  const orderType = getCsvString(row, "order_type");
  const market = getCsvString(row, "market_name");
  return ["GMX", orderType || eventName, market].filter(Boolean).join(" ");
}

function getPositionSide(row: CsvRow): string {
  const isLong = getCsvString(row, "is_long");
  if (!isLong) return "";
  return isLong === "true" ? "Long" : "Short";
}

function getAssetIdentifier(row: CsvRow, symbolKey: string, addressKey: string): string {
  return getCsvString(row, symbolKey) || getCsvString(row, addressKey);
}

const TOKEN_SYMBOL_ADDRESS_KEYS = [
  ["collateral_token_symbol", "collateral_token_address"],
  ["sent_currency", "sent_token_address"],
  ["received_currency", "received_token_address"],
  ["token_symbol", "token_address"],
] as const;

const KOINLY_CURRENCY_COLUMNS = ["Sent Currency", "Received Currency", "Fee Currency"] as const;

// Koinly picks the most popular token for a bare symbol, so a shared symbol can import as the
// wrong token. Its "extended symbol notation" (SYMBOL:CONTRACT_ADDRESS) pins the exact token.
// Native tokens (zero address) and symbols seen with more than one address stay as plain symbols.
function getKoinlyCurrencyBySymbol(canonicalRows: CsvRow[]): Map<string, string> {
  const addressesBySymbol = new Map<string, Set<string>>();
  for (const row of canonicalRows) {
    for (const [symbolKey, addressKey] of TOKEN_SYMBOL_ADDRESS_KEYS) {
      const symbol = getCsvString(row, symbolKey);
      const address = getCsvString(row, addressKey).toLowerCase();
      if (!symbol || !isAddress(address) || address === zeroAddress) continue;
      const addresses = addressesBySymbol.get(symbol) ?? new Set<string>();
      addresses.add(address);
      addressesBySymbol.set(symbol, addresses);
    }
  }

  const result = new Map<string, string>();
  for (const [symbol, addresses] of addressesBySymbol) {
    if (addresses.size === 1) result.set(symbol, `${symbol}:${[...addresses][0]}`);
  }
  return result;
}

function withKoinlyContractNotation(rows: CsvRow[], canonicalRows: CsvRow[]): CsvRow[] {
  const currencyBySymbol = getKoinlyCurrencyBySymbol(canonicalRows);
  return rows.map((row) => {
    const result: CsvRow = { ...row };
    for (const column of KOINLY_CURRENCY_COLUMNS) {
      const extended = currencyBySymbol.get(getCsvString(row, column));
      if (extended) result[column] = extended;
    }
    return result;
  });
}

function getCashflowCurrency(cashflow: CsvRow, direction: "sent" | "received"): string {
  return getAssetIdentifier(cashflow, `${direction}_currency`, `${direction}_token_address`);
}

function isSafeSwapCashflow(cashflow: CsvRow | undefined): cashflow is CsvRow {
  return Boolean(
    cashflow &&
      getCsvString(cashflow, "sent_amount") &&
      getCashflowCurrency(cashflow, "sent") &&
      getCsvString(cashflow, "received_amount") &&
      getCashflowCurrency(cashflow, "received")
  );
}

function getActionRows(rows: CsvRow[]): CsvRow[] {
  return rows.filter((row) => getCsvString(row, "row_type") === "action");
}

function getCashflowByActionId(rows: CsvRow[]): Map<string, CsvRow> {
  const cashflows = new Map<string, CsvRow>();
  for (const row of rows) {
    if (getCsvString(row, "row_type") !== "cashflow") {
      continue;
    }

    const actionId = getCsvString(row, "action_id");
    if (actionId && !cashflows.has(actionId)) {
      cashflows.set(actionId, row);
    }
  }
  return cashflows;
}

function getSettledResultUsd(row: CsvRow): string {
  return sumDecimalValues([
    getCsvString(row, "base_pnl_usd"),
    getCsvString(row, "position_price_impact_usd"),
    getCsvString(row, "swap_price_impact_usd"),
  ]);
}

function getDiscountUsd(row: CsvRow): string {
  const aggregate = getCsvString(row, "trader_discount_usd");
  if (aggregate) {
    return aggregate;
  }
  return sumDecimalValues([getCsvString(row, "referral_discount_usd"), getCsvString(row, "pro_discount_usd")]);
}

function getNetSettledResultUsd(row: CsvRow): string {
  const result = sumDecimalValues([getSettledResultUsd(row), getDiscountUsd(row)]);
  return subtractDecimalValues(result, [
    getCsvString(row, "position_fee_usd"),
    getCsvString(row, "borrowing_fee_usd"),
    getCsvString(row, "funding_fee_usd"),
    getCsvString(row, "liquidation_fee_usd"),
    getCsvString(row, "swap_fee_usd"),
    getCsvString(row, "ui_fee_usd"),
  ]);
}

function getProviderAmountForUsd(row: CsvRow, usd: string): { amount: string; currency: string } {
  const price = getCsvString(row, "_collateral_token_price_usd");
  const currency = getAssetIdentifier(row, "collateral_token_symbol", "collateral_token_address");
  if (price && !isZero(price) && currency) {
    return { amount: divideDecimal(usd, price), currency };
  }

  return { amount: absDecimal(usd), currency: "USD" };
}

type FeeComponent = {
  amount: string;
  currency: string;
  description: string;
  koinlyTag: "futures fee" | "funding fee";
};

function getFeeComponents(row: CsvRow): FeeComponent[] {
  const tokenCurrency = getAssetIdentifier(row, "collateral_token_symbol", "collateral_token_address");
  const definitions = [
    ["position_fee_amount", "position_fee_usd", "position fee", "futures fee"],
    ["borrowing_fee_amount", "borrowing_fee_usd", "borrowing fee", "futures fee"],
    ["funding_fee_amount", "funding_fee_usd", "funding fee paid", "funding fee"],
    ["liquidation_fee_amount", "liquidation_fee_usd", "liquidation fee", "futures fee"],
    ["swap_fee_amount", "swap_fee_usd", "swap fee", "futures fee"],
    ["ui_fee_amount", "ui_fee_usd", "UI fee", "futures fee"],
  ] as const;

  return definitions.flatMap(([amountKey, usdKey, description, koinlyTag]) => {
    const usd = getCsvString(row, usdKey);
    const tokenAmount = getCsvString(row, amountKey);
    if (tokenAmount && !isZero(tokenAmount) && tokenCurrency) {
      return [{ amount: tokenAmount, currency: tokenCurrency, description, koinlyTag }];
    }

    if (usd && !isZero(usd)) {
      const providerAmount = getProviderAmountForUsd(row, usd);
      return [{ ...providerAmount, description, koinlyTag }];
    }

    if (!tokenAmount || isZero(tokenAmount)) {
      return [];
    }

    return [];
  });
}

function buildKoinlySwap(row: CsvRow, cashflow: CsvRow): CsvRow {
  const result = createCsvRow(KOINLY_CSV_HEADERS);
  result.Date = formatProviderTimestamp(getCsvString(row, "timestamp_utc"), "iso");
  result["Sent Amount"] = getCsvString(cashflow, "sent_amount");
  result["Sent Currency"] = getCashflowCurrency(cashflow, "sent");
  result["Received Amount"] = getCsvString(cashflow, "received_amount");
  result["Received Currency"] = getCashflowCurrency(cashflow, "received");
  const [swapFee] = getFeeComponents(row).filter((fee) => fee.description === "swap fee");
  result["Fee Amount"] = swapFee?.amount ?? "";
  result["Fee Currency"] = swapFee?.currency ?? "";
  result.TxHash = getCsvString(row, "transaction_hash");
  result.Description = getTransactionDescription(row);
  return result;
}

function buildCoinTrackerSwap(row: CsvRow, cashflow: CsvRow): CsvRow {
  const result = createCsvRow(COINTRACKER_CSV_HEADERS);
  result.Date = formatProviderTimestamp(getCsvString(row, "timestamp_utc"), "us");
  result["Received Quantity"] = getCsvString(cashflow, "received_amount");
  result["Received Currency"] = getCashflowCurrency(cashflow, "received");
  result["Sent Quantity"] = getCsvString(cashflow, "sent_amount");
  result["Sent Currency"] = getCashflowCurrency(cashflow, "sent");
  const [swapFee] = getFeeComponents(row).filter((fee) => fee.description === "swap fee");
  result["Fee Amount"] = swapFee?.amount ?? "";
  result["Fee Currency"] = swapFee?.currency ?? "";
  return result;
}

function buildCoinLedgerSwap(row: CsvRow, cashflow: CsvRow): CsvRow {
  const result = createCsvRow(COINLEDGER_UNIVERSAL_CSV_HEADERS);
  result["Date (UTC)"] = formatProviderTimestamp(getCsvString(row, "timestamp_utc"), "us");
  result["Platform (Optional)"] = "GMX";
  result["Asset Sent"] = getCashflowCurrency(cashflow, "sent");
  result["Amount Sent"] = getCsvString(cashflow, "sent_amount");
  result["Asset Received"] = getCashflowCurrency(cashflow, "received");
  result["Amount Received"] = getCsvString(cashflow, "received_amount");
  const [swapFee] = getFeeComponents(row).filter((fee) => fee.description === "swap fee");
  result["Fee Currency (Optional)"] = swapFee?.currency ?? "";
  result["Fee Amount (Optional)"] = swapFee?.amount ?? "";
  result.Type = "Trade";
  result["Description (Optional)"] = getTransactionDescription(row);
  result["TxHash (Optional)"] = getCsvString(row, "transaction_hash");
  return result;
}

function getKoinlyPositionRows(row: CsvRow): CsvRow[] {
  const rows: CsvRow[] = [];
  const timestamp = formatProviderTimestamp(getCsvString(row, "timestamp_utc"), "iso");
  const resultUsd = getSettledResultUsd(row);

  if (!isZero(resultUsd)) {
    const result = createCsvRow(KOINLY_CSV_HEADERS);
    result.Date = timestamp;
    const { amount, currency } = getProviderAmountForUsd(row, resultUsd);
    if (parseDecimal(resultUsd) > 0n) {
      result["Received Amount"] = amount;
      result["Received Currency"] = currency;
    } else {
      result["Sent Amount"] = amount;
      result["Sent Currency"] = currency;
    }
    result.Tags = "realized gain";
    result.TxHash = getCsvString(row, "transaction_hash");
    result.Description = `${getTransactionDescription(row)} realized result`;
    rows.push(result);
  }

  for (const fee of getFeeComponents(row)) {
    const result = createCsvRow(KOINLY_CSV_HEADERS);
    result.Date = timestamp;
    result["Sent Amount"] = fee.amount;
    result["Sent Currency"] = fee.currency;
    result.Tags = fee.koinlyTag;
    result.TxHash = getCsvString(row, "transaction_hash");
    result.Description = `GMX ${fee.description}`;
    rows.push(result);
  }

  const tokenDiscountAmount = getCsvString(row, "trader_discount_amount");
  const discountUsd = getDiscountUsd(row);
  if ((tokenDiscountAmount && !isZero(tokenDiscountAmount)) || (discountUsd && !isZero(discountUsd))) {
    const tokenCurrency = getAssetIdentifier(row, "collateral_token_symbol", "collateral_token_address");
    let providerAmount: { amount: string; currency: string };
    if (tokenDiscountAmount && tokenCurrency) {
      providerAmount = { amount: tokenDiscountAmount, currency: tokenCurrency };
    } else if (discountUsd && !isZero(discountUsd)) {
      providerAmount = getProviderAmountForUsd(row, discountUsd);
    } else return rows;
    const result = createCsvRow(KOINLY_CSV_HEADERS);
    result.Date = timestamp;
    result["Received Amount"] = providerAmount.amount;
    result["Received Currency"] = providerAmount.currency;
    result.Tags = "futures fee";
    result.TxHash = getCsvString(row, "transaction_hash");
    result.Description = "GMX trader fee discount";
    rows.push(result);
  }

  return rows;
}

function getCoinTrackerPositionRows(row: CsvRow): CsvRow[] {
  const rows: CsvRow[] = [];
  const timestamp = formatProviderTimestamp(getCsvString(row, "timestamp_utc"), "us");
  const resultUsd = getSettledResultUsd(row);

  if (!isZero(resultUsd)) {
    const result = createCsvRow(COINTRACKER_CSV_HEADERS);
    result.Date = timestamp;
    const { amount, currency } = getProviderAmountForUsd(row, resultUsd);
    if (parseDecimal(resultUsd) > 0n) {
      result["Received Quantity"] = amount;
      result["Received Currency"] = currency;
      result.Tag = "margin gain";
    } else {
      result["Sent Quantity"] = amount;
      result["Sent Currency"] = currency;
      result.Tag = "margin loss";
    }
    rows.push(result);
  }

  for (const fee of getFeeComponents(row)) {
    const result = createCsvRow(COINTRACKER_CSV_HEADERS);
    result.Date = timestamp;
    result["Sent Quantity"] = fee.amount;
    result["Sent Currency"] = fee.currency;
    result.Tag = "margin fee";
    rows.push(result);
  }

  const tokenDiscountAmount = getCsvString(row, "trader_discount_amount");
  const discountUsd = getDiscountUsd(row);
  if ((tokenDiscountAmount && !isZero(tokenDiscountAmount)) || (discountUsd && !isZero(discountUsd))) {
    const tokenCurrency = getAssetIdentifier(row, "collateral_token_symbol", "collateral_token_address");
    let providerAmount: { amount: string; currency: string };
    if (tokenDiscountAmount && tokenCurrency) {
      providerAmount = { amount: tokenDiscountAmount, currency: tokenCurrency };
    } else if (discountUsd && !isZero(discountUsd)) {
      providerAmount = getProviderAmountForUsd(row, discountUsd);
    } else return rows;
    const result = createCsvRow(COINTRACKER_CSV_HEADERS);
    result.Date = timestamp;
    result["Received Quantity"] = providerAmount.amount;
    result["Received Currency"] = providerAmount.currency;
    result.Tag = "margin rebate";
    rows.push(result);
  }

  return rows;
}

function buildCoinLedgerMarginRow(row: CsvRow): CsvRow | undefined {
  const netUsd = getNetSettledResultUsd(row);
  if (isZero(netUsd)) {
    return undefined;
  }

  const { amount, currency } = getProviderAmountForUsd(row, netUsd);
  return buildCoinLedgerMarginGainRow({
    timestampUtc: getCsvString(row, "timestamp_utc"),
    isGain: parseDecimal(netUsd) > 0n,
    amount,
    currency,
    description: [`Net settled result for ${getTransactionDescription(row)}`, getPositionSide(row)]
      .filter(Boolean)
      .join(" "),
    txHash: getCsvString(row, "transaction_hash"),
  });
}

// CoinLedger Universal template: "Margin Gain" fills only one side. A gain uses the Received
// columns, a loss uses the Sent columns, both with a positive amount.
function buildCoinLedgerMarginGainRow({
  timestampUtc,
  isGain,
  amount,
  currency,
  description,
  txHash,
}: {
  timestampUtc: string;
  isGain: boolean;
  amount: string;
  currency: string;
  description: string;
  txHash: string;
}): CsvRow {
  const result = createCsvRow(COINLEDGER_UNIVERSAL_CSV_HEADERS);
  result["Date (UTC)"] = formatProviderTimestamp(timestampUtc, "us");
  result["Platform (Optional)"] = "GMX";
  result[isGain ? "Asset Received" : "Asset Sent"] = currency;
  result[isGain ? "Amount Received" : "Amount Sent"] = absDecimal(amount);
  result.Type = "Margin Gain";
  result["Description (Optional)"] = description;
  result["TxHash (Optional)"] = txHash;
  return result;
}

function isPureSwap(row: CsvRow): boolean {
  return ["MarketSwap", "LimitSwap"].includes(getCsvString(row, "order_type"));
}

function isExecuted(row: CsvRow): boolean {
  return getCsvString(row, "status") === "executed";
}

// Collateral deposits and withdrawals are left out of the provider exports on purpose (TRD-395):
// collateral stays the trader's, so moving it is not a tax event, and the tools treated these rows
// as unmatched sends with a gain. Fees and realized results of those actions are still exported.

export function buildKoinlyTradeExport(canonicalRows: CsvRow[]): ProviderResult {
  const cashflows = getCashflowByActionId(canonicalRows);
  const rows = getActionRows(canonicalRows).flatMap((row) => {
    if (!isExecuted(row)) return [];
    const cashflow = cashflows.get(getCsvString(row, "action_id"));
    if (isPureSwap(row)) {
      if (!isSafeSwapCashflow(cashflow)) return [];
      return [buildKoinlySwap(row, cashflow)];
    }
    return getKoinlyPositionRows(row);
  });
  return toProviderResult(KOINLY_CSV_HEADERS, withKoinlyContractNotation(rows, canonicalRows), KOINLY_AMOUNT_COLUMNS);
}

export function buildCoinTrackerTradeExport(canonicalRows: CsvRow[]): ProviderResult {
  const cashflows = getCashflowByActionId(canonicalRows);
  const rows = getActionRows(canonicalRows).flatMap((row) => {
    if (!isExecuted(row)) return [];
    const cashflow = cashflows.get(getCsvString(row, "action_id"));
    if (isPureSwap(row)) {
      if (!isSafeSwapCashflow(cashflow)) return [];
      return [buildCoinTrackerSwap(row, cashflow)];
    }
    return getCoinTrackerPositionRows(row);
  });
  return toProviderResult(COINTRACKER_CSV_HEADERS, rows, COINTRACKER_AMOUNT_COLUMNS);
}

export function buildCoinLedgerTradeExport(canonicalRows: CsvRow[]): ProviderResult {
  const cashflows = getCashflowByActionId(canonicalRows);
  const rows: CsvRow[] = [];
  for (const row of getActionRows(canonicalRows)) {
    if (!isExecuted(row)) continue;
    const cashflow = cashflows.get(getCsvString(row, "action_id"));
    if (isPureSwap(row)) {
      if (!isSafeSwapCashflow(cashflow)) continue;
      rows.push(buildCoinLedgerSwap(row, cashflow));
      continue;
    }
    const margin = buildCoinLedgerMarginRow(row);
    if (margin) rows.push(margin);
  }

  return toProviderResult(COINLEDGER_UNIVERSAL_CSV_HEADERS, rows, COINLEDGER_AMOUNT_COLUMNS);
}

function getClaimsEconomicRows(canonicalRows: CsvRow[]): CsvRow[] {
  return canonicalRows.filter((row) => {
    if (getCsvString(row, "status") !== "executed") {
      return false;
    }

    return Boolean(getCsvString(row, "amount") && getAssetIdentifier(row, "token_symbol", "token_address"));
  });
}

function getClaimDirection(row: CsvRow): "gain" | "loss" {
  return parseDecimal(getCsvString(row, "amount")) >= 0n ? "gain" : "loss";
}

export function buildKoinlyClaimsExport(canonicalRows: CsvRow[]): ProviderResult {
  const rows = getClaimsEconomicRows(canonicalRows).map((row) => {
    const result = createCsvRow(KOINLY_CSV_HEADERS);
    const direction = getClaimDirection(row);
    result.Date = formatProviderTimestamp(getCsvString(row, "timestamp_utc"), "iso");
    result[direction === "gain" ? "Received Amount" : "Sent Amount"] = absDecimal(getCsvString(row, "amount"));
    result[direction === "gain" ? "Received Currency" : "Sent Currency"] = getAssetIdentifier(
      row,
      "token_symbol",
      "token_address"
    );
    result.Tags =
      getCsvString(row, "event_name") === "ClaimFunding" ||
      getCsvString(row, "event_name") === "SettleFundingFeeExecuted"
        ? "funding fee"
        : "realized gain";
    result.TxHash = getCsvString(row, "transaction_hash");
    result.Description = `GMX ${getCsvString(row, "event_name")} ${getCsvString(row, "market_name")}`;
    return result;
  });
  return toProviderResult(KOINLY_CSV_HEADERS, withKoinlyContractNotation(rows, canonicalRows), KOINLY_AMOUNT_COLUMNS);
}

export function buildCoinTrackerClaimsExport(canonicalRows: CsvRow[]): ProviderResult {
  const rows = getClaimsEconomicRows(canonicalRows).map((row) => {
    const result = createCsvRow(COINTRACKER_CSV_HEADERS);
    const direction = getClaimDirection(row);
    result.Date = formatProviderTimestamp(getCsvString(row, "timestamp_utc"), "us");
    result[direction === "gain" ? "Received Quantity" : "Sent Quantity"] = absDecimal(getCsvString(row, "amount"));
    result[direction === "gain" ? "Received Currency" : "Sent Currency"] = getAssetIdentifier(
      row,
      "token_symbol",
      "token_address"
    );
    result.Tag = direction === "gain" ? "margin gain" : "margin loss";
    return result;
  });
  return toProviderResult(COINTRACKER_CSV_HEADERS, rows, COINTRACKER_AMOUNT_COLUMNS);
}

export function buildCoinLedgerClaimsExport(canonicalRows: CsvRow[]): ProviderResult {
  const rows = getClaimsEconomicRows(canonicalRows).map((row) =>
    buildCoinLedgerMarginGainRow({
      timestampUtc: getCsvString(row, "timestamp_utc"),
      isGain: getClaimDirection(row) === "gain",
      amount: getCsvString(row, "amount"),
      currency: getAssetIdentifier(row, "token_symbol", "token_address"),
      description: ["GMX", getCsvString(row, "event_name"), getCsvString(row, "market_name")].filter(Boolean).join(" "),
      txHash: getCsvString(row, "transaction_hash"),
    })
  );
  return toProviderResult(COINLEDGER_UNIVERSAL_CSV_HEADERS, rows, COINLEDGER_AMOUNT_COLUMNS);
}
