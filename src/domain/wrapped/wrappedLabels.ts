import { t } from "@lingui/macro";

import type { WrappedOrderTool, WrappedTraderType, WrappedTribe } from "./types";

export function getTraderTypeLabel(type: WrappedTraderType) {
  switch (type) {
    case "whale":
      return t`Whale`;
    case "sniper":
      return t`Sniper`;
    case "scalper":
      return t`Scalper`;
    case "diamondHands":
      return t`Diamond Hands`;
    case "nightOwl":
      return t`Night Owl`;
    case "contrarian":
      return t`Contrarian`;
    case "explorer":
      return t`Explorer`;
    case "phoenix":
      return t`Phoenix`;
    case "tourist":
      return t`Tourist`;
  }
}

export function getTribeLabel(tribe: WrappedTribe) {
  switch (tribe) {
    case "ethMaxi":
      return t`ETH Maxi`;
    case "btcMaxi":
      return t`BTC Maxi`;
    case "altHunter":
      return t`Alt Hunter`;
    case "memeLord":
      return t`Meme Lord`;
    case "goldBug":
      return t`Gold Bug`;
    case "rwaExplorer":
      return t`RWA Explorer`;
    case "blueChipper":
      return t`Blue Chipper`;
  }
}

export function getToolLabel(tool: WrappedOrderTool) {
  switch (tool) {
    case "stopLoss":
      return t`Stop-loss`;
    case "takeProfit":
      return t`Take-profit`;
    case "limit":
      return t`Limit order`;
    case "twap":
      return t`TWAP`;
  }
}
