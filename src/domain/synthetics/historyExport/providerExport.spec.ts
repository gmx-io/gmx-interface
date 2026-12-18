// @vitest-shared-worker
import { describe, expect, it } from "vitest";

import { CsvRow } from "lib/csv";

import { COINLEDGER_UNIVERSAL_CSV_HEADERS } from "./csvSchemas";
import {
  buildCoinLedgerClaimsExport,
  buildCoinLedgerTradeExport,
  buildCoinTrackerTradeExport,
  buildCoinTrackerClaimsExport,
  buildKoinlyTradeExport,
  roundProviderAmount,
} from "./providerExport";

const settledDecrease: CsvRow = {
  row_type: "action",
  status: "executed",
  action_id: "42161:decrease",
  record_id: "42161:decrease:action",
  timestamp_utc: "2026-07-02T12:00:00Z",
  order_type: "LimitDecrease",
  event_name: "OrderExecuted",
  market_name: "ETH/USD",
  is_long: true,
  transaction_hash: "0xbbb",
  collateral_token_symbol: "USDC",
  _collateral_token_price_usd: "1",
  base_pnl_usd: "250",
  position_price_impact_usd: "-1.4",
  swap_price_impact_usd: "",
  position_fee_amount: "2.4",
  position_fee_usd: "2.4",
  funding_fee_amount: "0.3",
  funding_fee_usd: "0.3",
  data_completeness: "complete",
};

describe("provider exports", () => {
  it("maps settled result and fees without adding net_action_result_usd again", () => {
    const result = buildKoinlyTradeExport([{ ...settledDecrease, net_action_result_usd: "999999" }]);
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0]).toMatchObject({
      "Received Amount": "248.6",
      "Received Currency": "USDC",
      Tags: "realized gain",
    });
    expect(result.rows[1]).toMatchObject({ "Sent Amount": "2.4", Tags: "futures fee" });
    expect(result.rows[2]).toMatchObject({ "Sent Amount": "0.3", Tags: "funding fee" });
  });

  it("emits a ui fee leg and nets it into CoinLedger manual rows", () => {
    const withUiFee = { ...settledDecrease, ui_fee_usd: "1.5" };

    const koinly = buildKoinlyTradeExport([withUiFee]);
    expect(koinly.rows).toHaveLength(4);
    expect(koinly.rows[3]).toMatchObject({
      "Sent Amount": "1.5",
      "Sent Currency": "USDC",
      Tags: "futures fee",
      Description: "GMX UI fee",
    });

    expect(buildCoinLedgerTradeExport([withUiFee]).rows[0]).toMatchObject({ "Amount Received": "244.4" });
  });

  it("never folds the claimable price impact diff into a provider result", () => {
    const withClaimableDiff = { ...settledDecrease, claimable_price_impact_diff_usd: "40" };

    expect(buildKoinlyTradeExport([withClaimableDiff]).rows[0]).toMatchObject({ "Received Amount": "248.6" });
    expect(buildCoinLedgerTradeExport([withClaimableDiff]).rows[0]).toMatchObject({ "Amount Received": "245.9" });
  });

  it("labels CoinLedger universal swap rows as trades", () => {
    const result = buildCoinLedgerTradeExport([
      {
        row_type: "action",
        status: "executed",
        order_type: "MarketSwap",
        action_id: "42161:swap",
        record_id: "42161:swap:action",
        timestamp_utc: "2026-07-02T12:00:00Z",
        transaction_hash: "0xSwap",
        data_completeness: "complete",
      },
      {
        row_type: "cashflow",
        action_id: "42161:swap",
        sent_amount: "100",
        sent_currency: "USDC",
        received_amount: "0.03",
        received_currency: "ETH",
      },
    ]);

    expect(result.rows).toEqual([
      expect.objectContaining({ Type: "Trade", "Asset Sent": "USDC", "Asset Received": "ETH" }),
    ]);
  });

  it("writes a CoinLedger position gain as a Universal Margin Gain row on the Received side", () => {
    const result = buildCoinLedgerTradeExport([settledDecrease]);
    // CoinLedger rejects the file unless the header matches its template text exactly.
    expect(result.csv.split("\r\n")[0]).toBe(
      "Date (UTC),Platform (Optional),Asset Sent,Amount Sent,Asset Received,Amount Received," +
        "Fee Currency (Optional),Fee Amount (Optional),Type,Description (Optional),TxHash (Optional)"
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      Type: "Margin Gain",
      "Asset Received": "USDC",
      "Amount Received": "245.9",
      "Asset Sent": "",
      "Amount Sent": "",
    });
  });

  it("writes a CoinLedger position loss on the Sent side with a positive amount", () => {
    const loss = { ...settledDecrease, base_pnl_usd: "-100", position_price_impact_usd: "" };
    const [row] = buildCoinLedgerTradeExport([loss]).rows;
    expect(row).toMatchObject({
      Type: "Margin Gain",
      "Asset Sent": "USDC",
      "Amount Sent": "102.7",
      "Asset Received": "",
      "Amount Received": "",
    });
  });

  it("writes CoinLedger claims as Universal Margin Gain rows", () => {
    const result = buildCoinLedgerClaimsExport([
      {
        status: "executed",
        timestamp_utc: "2026-07-02T12:00:00Z",
        event_name: "ClaimFunding",
        market_name: "ETH/USD",
        amount: "-1.5",
        token_symbol: "USDC",
        transaction_hash: "0xclaim",
      },
    ]);
    expect(result.csv.split("\r\n")[0]).toBe(COINLEDGER_UNIVERSAL_CSV_HEADERS.join(","));
    expect(result.rows[0]).toMatchObject({ Type: "Margin Gain", "Asset Sent": "USDC", "Amount Sent": "1.5" });
  });

  it("rounds provider amounts to 8 decimals and keeps dust instead of writing 0", () => {
    expect(roundProviderAmount("0.040059288551602352")).toBe("0.04005929");
    expect(roundProviderAmount("1262.46913568901234567890123456789")).toBe("1262.46913569");
    expect(roundProviderAmount("0.000000001")).toBe("0.000000001");
    expect(roundProviderAmount("-2.123456789")).toBe("-2.12345679");
    expect(roundProviderAmount("0.18151195", "USD")).toBe("0.18");
  });

  it("rounds a USD swap fee to 2 decimals in every provider export", () => {
    const swap: CsvRow[] = [
      {
        row_type: "action",
        status: "executed",
        order_type: "MarketSwap",
        action_id: "42161:swap",
        timestamp_utc: "2026-07-02T12:00:00Z",
        swap_fee_usd: "0.18151195",
        data_completeness: "complete",
      },
      {
        row_type: "cashflow",
        action_id: "42161:swap",
        sent_amount: "100",
        sent_currency: "USDC",
        received_amount: "0.123456789",
        received_currency: "ETH",
      },
    ];
    expect(buildKoinlyTradeExport(swap).rows[0]).toMatchObject({
      "Fee Amount": "0.18",
      "Fee Currency": "USD",
      "Received Amount": "0.12345679",
    });
    expect(buildCoinTrackerTradeExport(swap).rows[0]).toMatchObject({ "Fee Amount": "0.18", "Fee Currency": "USD" });
    expect(buildCoinLedgerTradeExport(swap).rows[0]).toMatchObject({
      "Fee Amount (Optional)": "0.18",
      "Fee Currency (Optional)": "USD",
    });
  });

  it("leaves out a USD swap fee that rounds to 0.00 in every provider export", () => {
    const swap: CsvRow[] = [
      {
        row_type: "action",
        status: "executed",
        order_type: "MarketSwap",
        action_id: "42161:swap",
        timestamp_utc: "2026-07-02T12:00:00Z",
        swap_fee_usd: "0.0000440019960131924986",
        data_completeness: "complete",
      },
      {
        row_type: "cashflow",
        action_id: "42161:swap",
        sent_amount: "0.1",
        sent_currency: "USDC",
        received_amount: "0.00003",
        received_currency: "ETH",
      },
    ];
    expect(buildKoinlyTradeExport(swap).rows[0]).toMatchObject({
      "Fee Amount": "",
      "Fee Currency": "",
      "Sent Amount": "0.1",
      "Received Amount": "0.00003",
    });
    expect(buildCoinTrackerTradeExport(swap).rows[0]).toMatchObject({ "Fee Amount": "", "Fee Currency": "" });
    expect(buildCoinLedgerTradeExport(swap).rows[0]).toMatchObject({
      "Fee Amount (Optional)": "",
      "Fee Currency (Optional)": "",
      "Amount Sent": "0.1",
    });
    expect(buildKoinlyTradeExport([{ ...swap[0], swap_fee_usd: "0.005" }, swap[1]]).rows[0]).toMatchObject({
      "Fee Amount": "0.01",
      "Fee Currency": "USD",
    });
  });

  it("pins Koinly currencies to their contract address, but not native or ambiguous symbols", () => {
    const usdc = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
    const result = buildKoinlyTradeExport([
      { ...settledDecrease, collateral_token_address: usdc },
      {
        row_type: "action",
        status: "executed",
        order_type: "MarketSwap",
        action_id: "42161:swap",
        timestamp_utc: "2026-07-02T13:00:00Z",
        data_completeness: "complete",
      },
      {
        row_type: "cashflow",
        action_id: "42161:swap",
        sent_amount: "100",
        sent_currency: "USDC",
        sent_token_address: usdc,
        received_amount: "0.03",
        received_currency: "ETH",
        received_token_address: "0x0000000000000000000000000000000000000000",
      },
    ]);
    const pinned = `USDC:${usdc.toLowerCase()}`;
    expect(result.rows[0]).toMatchObject({ "Received Currency": pinned, Tags: "realized gain" });
    expect(result.rows[1]).toMatchObject({ "Sent Currency": pinned });
    expect(result.rows[3]).toMatchObject({ "Sent Currency": pinned, "Received Currency": "ETH" });

    const ambiguous = buildKoinlyTradeExport([
      { ...settledDecrease, collateral_token_address: usdc },
      {
        ...settledDecrease,
        action_id: "42161:other",
        collateral_token_address: "0xff970a61a04b1ca14834a43f5de4533ebddb5cc8",
      },
    ]);
    expect(ambiguous.rows[0]).toMatchObject({ "Received Currency": "USDC" });
  });

  it("leaves collateral deposits out of every provider export", () => {
    const deposit: CsvRow = {
      ...settledDecrease,
      action_id: "42161:deposit",
      order_type: "MarketIncrease",
      size_delta_usd: "0",
      base_pnl_usd: "",
      position_price_impact_usd: "",
      position_fee_amount: "",
      position_fee_usd: "",
      funding_fee_amount: "",
      funding_fee_usd: "",
    };
    const input: CsvRow[] = [
      deposit,
      { row_type: "cashflow", action_id: "42161:deposit", sent_amount: "1000", sent_currency: "USDC" },
    ];
    expect(buildKoinlyTradeExport(input).rows).toHaveLength(0);
    expect(buildCoinTrackerTradeExport(input).rows).toHaveLength(0);
    expect(buildCoinLedgerTradeExport(input).rows).toHaveLength(0);
  });

  it("omits non-economic claim lifecycle rows", () => {
    const result = buildCoinTrackerClaimsExport([
      { status: "created", event_name: "SettleFundingFeeCreated", amount: "" },
      {
        status: "executed",
        event_name: "ClaimFunding",
        amount: "12.5",
        token_symbol: "USDC",
        timestamp_utc: "2026-07-07T12:00:00Z",
        data_completeness: "complete",
      },
    ]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ "Received Quantity": "12.5", Tag: "margin gain" });
  });

  it("does not reject an economic record for unrelated metadata gaps", () => {
    const result = buildKoinlyTradeExport([
      {
        ...settledDecrease,
        data_completeness: "partial",
        manual_review_reason: "market metadata unavailable",
      },
    ]);

    expect(result.rows).toHaveLength(3);
  });

  it("exports swaps with complete token legs when historical fee details are unavailable", () => {
    const result = buildKoinlyTradeExport([
      {
        row_type: "action",
        status: "executed",
        order_type: "MarketSwap",
        action_id: "42161:historical-swap",
        record_id: "42161:historical-swap:action",
        timestamp_utc: "2025-07-02T12:00:00Z",
        transaction_hash: "0xHistoricalSwap",
        collateral_token_symbol: "USDC",
        data_completeness: "partial",
        manual_review_reason: "swap fee unavailable; swap price impact unavailable",
      },
      {
        row_type: "cashflow",
        action_id: "42161:historical-swap",
        sent_amount: "100",
        sent_currency: "USDC",
        received_amount: "0.03",
        received_currency: "ETH",
      },
    ]);

    expect(result.rows).toEqual([
      expect.objectContaining({
        "Sent Amount": "100",
        "Sent Currency": "USDC",
        "Received Amount": "0.03",
        "Received Currency": "ETH",
        "Fee Amount": "",
        "Fee Currency": "",
      }),
    ]);
  });

  it("omits an incompatible swap without blocking the provider export", () => {
    const rows: CsvRow[] = [
      {
        row_type: "action",
        status: "executed",
        order_type: "MarketSwap",
        action_id: "42161:incomplete-swap",
        record_id: "42161:incomplete-swap:action",
        timestamp_utc: "2025-07-02T12:00:00Z",
        data_completeness: "partial",
      },
      {
        row_type: "cashflow",
        action_id: "42161:incomplete-swap",
        sent_amount: "100",
        sent_currency: "USDC",
        received_amount: "",
        received_currency: "ETH",
      },
      settledDecrease,
    ];

    expect(buildKoinlyTradeExport(rows).rows).toHaveLength(3);
    expect(buildCoinTrackerTradeExport(rows).rows).toHaveLength(3);
    expect(buildCoinLedgerTradeExport(rows).rows).toHaveLength(1);
  });

  it("uses USD when a swap fee cannot be converted to its fee token", () => {
    const swap: CsvRow[] = [
      {
        row_type: "action",
        status: "executed",
        order_type: "MarketSwap",
        action_id: "42161:swap",
        record_id: "42161:swap:action",
        timestamp_utc: "2026-07-02T12:00:00Z",
        collateral_token_symbol: "USDC",
        swap_fee_usd: "1",
        data_completeness: "complete",
      },
      {
        row_type: "cashflow",
        action_id: "42161:swap",
        sent_amount: "100",
        sent_currency: "USDC",
        received_amount: "0.03",
        received_currency: "ETH",
      },
    ];

    expect(buildKoinlyTradeExport(swap).rows[0]).toMatchObject({
      "Fee Amount": "1",
      "Fee Currency": "USD",
    });
  });

  it("uses USD for a settled result when its historical collateral price is unavailable", () => {
    const result = buildKoinlyTradeExport([
      {
        ...settledDecrease,
        _collateral_token_price_usd: "",
        data_completeness: "partial",
        manual_review_reason: "collateral token price unavailable",
      },
    ]);

    expect(result.rows[0]).toMatchObject({
      "Received Amount": "248.6",
      "Received Currency": "USD",
    });
  });

  it("maps an executed swap and its fee without inventing token legs", () => {
    const result = buildKoinlyTradeExport([
      {
        row_type: "action",
        status: "executed",
        order_type: "MarketSwap",
        action_id: "42161:swap",
        record_id: "42161:swap:action",
        timestamp_utc: "2026-07-02T12:00:00Z",
        transaction_hash: "0xSwap",
        collateral_token_symbol: "USDC",
        _collateral_token_price_usd: "1",
        swap_fee_usd: "0.3",
        data_completeness: "complete",
      },
      {
        row_type: "cashflow",
        action_id: "42161:swap",
        sent_amount: "100",
        sent_currency: "USDC",
        received_amount: "0.03",
        received_currency: "ETH",
      },
    ]);

    expect(result.rows).toEqual([
      expect.objectContaining({
        "Sent Amount": "100",
        "Sent Currency": "USDC",
        "Received Amount": "0.03",
        "Received Currency": "ETH",
        "Fee Amount": "0.3",
        "Fee Currency": "USDC",
      }),
    ]);
  });

  it("exports claims when only their optional USD price or market metadata is unavailable", () => {
    const result = buildCoinTrackerClaimsExport([
      {
        status: "executed",
        event_name: "ClaimFunding",
        amount: "12.5",
        amount_usd: "",
        token_symbol: "USDC",
        timestamp_utc: "2026-07-07T12:00:00Z",
        data_completeness: "partial",
        manual_review_reason: "claim token price unavailable; market metadata unavailable",
      },
    ]);

    expect(result.rows).toEqual([
      expect.objectContaining({
        "Received Quantity": "12.5",
        "Received Currency": "USDC",
      }),
    ]);
  });
});
