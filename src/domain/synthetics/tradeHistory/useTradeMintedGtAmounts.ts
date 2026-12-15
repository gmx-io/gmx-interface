import useSWR from "swr";

export type TradeMintEvent = { id: string; timestamp: number };

export function useTradeMintedGtAmounts(
  account: string | null | undefined,
  events: TradeMintEvent[],
  enabled: boolean
) {
  const serializedEvents = JSON.stringify(events);
  const key =
    enabled && account && events.length > 0
      ? (["solanaTradeMintedGtAmounts", account, serializedEvents] as const)
      : null;

  const { data, isLoading } = useSWR<Map<string, string | undefined>>(
    key,
    async ([, owner, serialized]: readonly [string, string, string]) => {
      const { fetchGmsolTradeMintedGtAmounts } = await import(
        "domain/gmsol/tradeHistory/fetchGmsolTradeMintedGtAmounts"
      );
      return fetchGmsolTradeMintedGtAmounts({ account: owner, events: JSON.parse(serialized) as TradeMintEvent[] });
    }
  );

  return { mintedGtAmounts: data, isMintGtLoading: isLoading && Boolean(key) };
}
