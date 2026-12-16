import { t } from "@lingui/macro";

import { WrappedOrderTool, WrappedTraderType, WrappedTribe } from "./types";

export function getTraderTypeLabel(type: WrappedTraderType) {
  switch (type) {
    case WrappedTraderType.Whale:
      return t`Whale`;
    case WrappedTraderType.Sniper:
      return t`Sniper`;
    case WrappedTraderType.Scalper:
      return t`Scalper`;
    case WrappedTraderType.DiamondHands:
      return t`Diamond Hands`;
    case WrappedTraderType.NightOwl:
      return t`Night Owl`;
    case WrappedTraderType.Contrarian:
      return t`Contrarian`;
    case WrappedTraderType.Explorer:
      return t`Explorer`;
    case WrappedTraderType.Phoenix:
      return t`Phoenix`;
    case WrappedTraderType.Tourist:
      return t`Tourist`;
  }
}

export function getTribeLabel(tribe: WrappedTribe) {
  switch (tribe) {
    case WrappedTribe.EthMaxi:
      return t`ETH Maxi`;
    case WrappedTribe.BtcMaxi:
      return t`BTC Maxi`;
    case WrappedTribe.AltHunter:
      return t`Alt Hunter`;
    case WrappedTribe.MemeLord:
      return t`Meme Lord`;
    case WrappedTribe.GoldBug:
      return t`Gold Bug`;
    case WrappedTribe.RwaExplorer:
      return t`RWA Explorer`;
    case WrappedTribe.BlueChipper:
      return t`Blue Chipper`;
  }
}

export function getToolLabel(tool: WrappedOrderTool) {
  switch (tool) {
    case WrappedOrderTool.StopLoss:
      return t`Stop-loss`;
    case WrappedOrderTool.TakeProfit:
      return t`Take-profit`;
    case WrappedOrderTool.Limit:
      return t`Limit order`;
    case WrappedOrderTool.Twap:
      return t`TWAP`;
  }
}
