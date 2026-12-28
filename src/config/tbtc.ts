export const TBTC_INFORMATION_URL = "https://x.com/GMX_IO/status/1833896397709463921";

export const TBTC_MARKET_ADDRESS = "0xd62068697bCc92AF253225676D618B0C9f17C663";

export const isTbtcIncentivizedMarket = function (marketAddress: string) {
  return marketAddress === TBTC_MARKET_ADDRESS;
};
