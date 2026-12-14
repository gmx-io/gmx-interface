// Wrapped prototype (design review only): the real art for the 9 trader types (the Figma design "Wrapped 2026",
// 2026-12-10), in place of the pixel stand-ins. 2026-12-14 design review: new art from the Figma section "Trader type
// icons" (brighter holographic style); later that day a second set from the same section (deeper metal colours).
// Third set the same day (design review: new icons in Figma, Figma section "Trader type icons" 547:486): grainy
// holographic art with a colour-dodge sheen, exported whole; the diamond padded to a square. Bull and bear too.
// The PNGs are see-through with about 5% empty space around the art, so they
// are drawn 1.2× their box: same visual weight as before, no layout change.
// The Socrates face (guess score) has no art, so it stays a pixel face.
import contrarian from "./assets/types/contrarian.png";
import diamond from "./assets/types/diamond.png";
import explorer from "./assets/types/explorer.png";
import owl from "./assets/types/owl.png";
import phoenix from "./assets/types/phoenix.png";
import scalper from "./assets/types/scalper.png";
import sniper from "./assets/types/sniper.png";
import tourist from "./assets/types/tourist.png";
import whale from "./assets/types/whale.png";
import { GlyphName, PixelGlyph } from "./pixelGlyphs";

const TYPE_ART: Partial<Record<GlyphName, string>> = {
  whale,
  sniper,
  scalper,
  diamond,
  moon: owl,
  contrarian,
  flag: explorer,
  flame: phoenix,
  camera: tourist,
};

// the picture for a trader type, if it has one (preload.ts loads only this story's)
export const traderArtUrl = (name: string): string | undefined => TYPE_ART[name as GlyphName];

export function TraderIcon({ name, size }: { name: GlyphName; size: number }) {
  const src = TYPE_ART[name];
  if (!src) return <PixelGlyph name={name} size={size} />;
  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      draggable={false}
      decoding="async"
      className="pointer-events-none block shrink-0 scale-[1.2] select-none"
    />
  );
}
