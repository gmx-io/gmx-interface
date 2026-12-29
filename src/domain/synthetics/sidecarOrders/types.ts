import { OrderInfo, OrdersInfoData, PositionOrderInfo, OrderTxnType } from "domain/synthetics/orders";
import { DecreasePositionAmounts, IncreasePositionAmounts } from "domain/synthetics/trade";

export type GroupPrefix = "sl" | "tp" | "limit";
export type SidecarOrderEntryMode = "keepSize" | "keepPercentage" | "fitPercentage";

export type EntryField = {
  input: string;
  value: bigint | null;
  error: string | null;
  /** Non-blocking warning; does not block submission. */
  warning?: string | null;
};

export type InitialEntry = {
  order: PositionOrderInfo | null;
  sizeUsd: EntryField;
  price: EntryField;
  percentage?: EntryField;
  mode?: SidecarOrderEntryMode;
};

export type SidecarOrderEntryBase = {
  id: string;
  price: EntryField;
  sizeUsd: EntryField;
  percentage: EntryField;
  txnType: OrderTxnType | null;
  mode: SidecarOrderEntryMode;
  order: null | PositionOrderInfo;
  /** The orders when the trader typed the stop, and the full-position ones seen since then, of any position */
  typedWith?: { orders: OrdersInfoData; fullOrders: Record<string, OrderInfo> };
  /** The key of the position the trader typed the stop for */
  typedAt?: string;
  /** The other positions the stop is outdated on: it stays empty there even if their orders are cancelled later */
  outdatedAt?: string[];
  /** The typed price while such a position is selected */
  hiddenPrice?: EntryField;
  /** The last entry whose typed stop was cleared, tells the row to forget its Gain/Loss */
  droppedEntryId?: string;
};

export type SidecarSlTpOrderEntry = SidecarOrderEntryBase & {
  increaseAmounts: undefined;
  decreaseAmounts?: DecreasePositionAmounts;
};

export type SidecarSlTpOrderEntryValid = SidecarSlTpOrderEntry & {
  decreaseAmounts: DecreasePositionAmounts;
};

export type SidecarLimitOrderEntry = SidecarOrderEntryBase & {
  increaseAmounts?: IncreasePositionAmounts;
  decreaseAmounts: undefined;
};

export type SidecarLimitOrderEntryValid = SidecarLimitOrderEntry & {
  increaseAmounts: IncreasePositionAmounts;
};

export type SidecarOrderEntry = SidecarSlTpOrderEntry | SidecarLimitOrderEntry;

export type SidecarOrderEntryGroupBase<T extends SidecarOrderEntryBase> = {
  entries: T[];
  canAddEntry: boolean;
  allowAddEntry: boolean;
  addEntry: () => void;
  updateEntry: (id: string, field: "price", value: string, error?: string) => void;
  deleteEntry: (id: string) => void;
  markTyped: (id: string) => void;
  reset: () => void;
  carryOver: (options: { keepTypedPrice: boolean }) => void;
};

export type SidecarOrderEntryGroup = SidecarOrderEntryGroupBase<SidecarOrderEntry> & {
  totalPnL: bigint;
  totalPnLPercentage: bigint;
  error?: null | {
    price?: string;
    percentage?: string;
  };
};
