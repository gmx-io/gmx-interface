import { WrappedTraderType } from "domain/wrapped/types";

import contrarian from "img/wrapped/wrapped_type_contrarian.png";
import diamond from "img/wrapped/wrapped_type_diamond.png";
import explorer from "img/wrapped/wrapped_type_explorer.png";
import owl from "img/wrapped/wrapped_type_owl.png";
import phoenix from "img/wrapped/wrapped_type_phoenix.png";
import scalper from "img/wrapped/wrapped_type_scalper.png";
import sniper from "img/wrapped/wrapped_type_sniper.png";
import tourist from "img/wrapped/wrapped_type_tourist.png";
import whale from "img/wrapped/wrapped_type_whale.png";

const TRADER_TYPE_ART: Record<WrappedTraderType, string> = {
  [WrappedTraderType.Whale]: whale,
  [WrappedTraderType.Sniper]: sniper,
  [WrappedTraderType.Scalper]: scalper,
  [WrappedTraderType.DiamondHands]: diamond,
  [WrappedTraderType.NightOwl]: owl,
  [WrappedTraderType.Contrarian]: contrarian,
  [WrappedTraderType.Explorer]: explorer,
  [WrappedTraderType.Phoenix]: phoenix,
  [WrappedTraderType.Tourist]: tourist,
};

export function getWrappedTraderArtUrl(type: WrappedTraderType) {
  return TRADER_TYPE_ART[type];
}

// the art has about 5% empty space around it, so it is drawn 1.2 times its box
export function WrappedTraderIcon({ type, size }: { type: WrappedTraderType; size: number }) {
  return (
    <img
      src={TRADER_TYPE_ART[type]}
      alt=""
      width={size}
      height={size}
      draggable={false}
      decoding="async"
      className="pointer-events-none block shrink-0 scale-[1.2] select-none"
    />
  );
}
