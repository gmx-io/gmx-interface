// Wrapped prototype (design review only): the Tester panel to switch example states. Never ships.
import cx from "classnames";
import { ReactNode } from "react";
import { useHistory } from "react-router-dom";

import {
  BigWin,
  DareMode,
  DataMode,
  CardEdge,
  EndCard,
  EntryMode,
  MenuItemLook,
  GuessMode,
  MixTribe,
  ReferralCase,
  ShareChooser,
  TesterSettings,
  TribeCase,
  useWrappedState,
  wrapped,
  WalletMode,
  WideLayout,
} from "./store";
import type { CentreShade } from "./StoryBackground";
import type { BgStyle, BgTone } from "./storyBg";

function Segmented<T extends string | boolean>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-4">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx("rounded-6 px-8 py-4 text-12 font-medium", {
            "bg-blue-400 text-white": o.value === value,
            "bg-slate-800 text-typography-secondary hover:text-typography-primary": o.value !== value,
          })}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <span className="text-11 font-medium uppercase tracking-[0.08em] text-typography-secondary">{label}</span>
      {children}
    </div>
  );
}

export function WrappedTesterPanel() {
  const history = useHistory();
  const { settings, isSeen } = useWrappedState();
  const set = (next: Partial<TesterSettings>) => wrapped.setSettings(next);

  if (!settings.isPanelOpen) {
    return (
      <button
        type="button"
        onClick={() => set({ isPanelOpen: true })}
        className="fixed bottom-[calc(76px+env(safe-area-inset-bottom))] left-12 z-[1000] rounded-full border border-slate-600 bg-slate-900 px-12 py-6 text-12 font-medium text-typography-primary shadow-lg md:bottom-16 md:left-[188px]"
      >
        Wrapped · Tester
      </button>
    );
  }

  return (
    <div className="fixed bottom-[calc(76px+env(safe-area-inset-bottom))] left-12 z-[1000] flex max-h-[calc(100dvh-100px)] w-[300px] max-w-[calc(100vw-24px)] flex-col gap-12 overflow-y-auto rounded-12 border border-slate-600 bg-slate-900 p-12 text-typography-primary shadow-lg md:bottom-16 md:left-[188px]">
      <div className="flex items-center justify-between">
        <span className="text-14 font-medium">Wrapped · Tester</span>
        <button
          type="button"
          onClick={() => set({ isPanelOpen: false })}
          className="text-12 text-typography-secondary hover:text-typography-primary"
        >
          Hide
        </button>
      </div>
      <Row label="Wallet">
        <Segmented<WalletMode>
          value={settings.wallet}
          onChange={(wallet) => set({ wallet })}
          options={[
            { value: "connected", label: "Connected" },
            { value: "disconnected", label: "Disconnected" },
          ]}
        />
      </Row>
      <Row label="Trader">
        <Segmented<DataMode>
          value={settings.data}
          onChange={(data) => set({ data })}
          options={[
            { value: "full", label: "Full year" },
            { value: "short", label: "Short story" },
            { value: "none", label: "No 2026 trades" },
            { value: "loading", label: "Loading" },
            { value: "error", label: "Error" },
          ]}
        />
      </Row>
      <Row label="Guesses">
        <Segmented<GuessMode>
          value={settings.guesses}
          onChange={(guesses) => set({ guesses })}
          options={[
            { value: "all", label: "All guesses (picked)" },
            { value: "max5", label: "Up to 5" },
            { value: "plain", label: "All plain" },
          ]}
        />
      </Row>
      <Row label="Comparison lines (cards 1, 2, 4, 5)">
        <Segmented<boolean>
          value={settings.comparisons}
          onChange={(comparisons) => set({ comparisons })}
          options={[
            { value: true, label: "On" },
            { value: false, label: "Off" },
          ]}
        />
      </Row>
      <Row label="Way in">
        <Segmented<EntryMode>
          value={settings.entry}
          onChange={(entry) => {
            set({ entry });
            wrapped.resetEntry();
          }}
          options={[
            { value: "a", label: "A · Menu item" },
            { value: "b", label: "B · + Announcement" },
          ]}
        />
      </Row>
      <Row label="Menu item">
        <Segmented<MenuItemLook>
          value={settings.menuItem}
          onChange={(menuItem) => set({ menuItem })}
          options={[
            { value: "star", label: "A · Gift + star" },
            { value: "glow", label: "B · Shine" },
          ]}
        />
      </Row>
      <Row label="Watched Wrapped (menu item turns plain)">
        <Segmented<boolean>
          value={isSeen}
          onChange={(seen) => wrapped.setSeen(seen)}
          options={[
            { value: false, label: "Not yet" },
            { value: true, label: "Watched" },
          ]}
        />
      </Row>
      <Row label="Share: tall or wide image (fix 5 A/B)">
        <Segmented<ShareChooser>
          value={settings.shareChooser}
          onChange={(shareChooser) => set({ shareChooser })}
          options={[
            { value: "tabs", label: "A · Switch" },
            { value: "both", label: "B · Both" },
          ]}
        />
      </Row>
      <Row label="Wide image layout (fix 5 A/B)">
        <Segmented<WideLayout>
          value={settings.wideLayout}
          onChange={(wideLayout) => set({ wideLayout })}
          options={[
            { value: "story", label: "A · Like its card" },
            { value: "split", label: "B · Same split" },
          ]}
        />
      </Row>
      <Row label="Dare a friend (fix 5 A/B)">
        <Segmented<DareMode>
          value={settings.dare}
          onChange={(dare) => set({ dare })}
          options={[
            { value: "closing", label: "A · On closing card" },
            { value: "card", label: "B · Own score card" },
          ]}
        />
      </Row>
      <Row label="Referral code (PM feedback 5)">
        <Segmented<ReferralCase>
          value={settings.referral}
          onChange={(referral) => set({ referral })}
          options={[
            { value: "own", label: "Own code" },
            { value: "used", label: "Joined with a code" },
            { value: "none", label: "No code" },
          ]}
        />
      </Row>
      <Row label="Market tribe (made-up trader)">
        <Segmented<TribeCase>
          value={settings.tribeCase}
          onChange={(tribeCase) => set({ tribeCase })}
          options={[
            { value: "gold", label: "Gold Bug" },
            { value: "ethMaxi", label: "ETH Maxi" },
            { value: "mix", label: "BTC + ETH mix" },
          ]}
        />
      </Row>
      <Row label="BTC + ETH, no coin at 60% (tribe A/B)">
        <Segmented<MixTribe>
          value={settings.mixTribe}
          onChange={(mixTribe) => set({ mixTribe })}
          options={[
            { value: "blueChip", label: "A · Blue Chipper" },
            { value: "skip", label: "B · No tribe card" },
          ]}
        />
      </Row>
      <Row label="Biggest win (PM idea, A/B)">
        <Segmented<BigWin>
          value={settings.bigWin}
          onChange={(bigWin) => set({ bigWin })}
          options={[
            { value: "off", label: "Off" },
            { value: "card", label: "A · Own card" },
            { value: "heatmap", label: "B · Heatmap" },
          ]}
        />
      </Row>
      <Row label="Background style">
        <Segmented<BgStyle>
          value={settings.bgStyle}
          onChange={(bgStyle) => set({ bgStyle })}
          options={[
            { value: "pixels", label: "A · Pixels" },
            { value: "experiment", label: "B · Experiment (picked)" },
          ]}
        />
      </Row>
      <Row label="Card edge (desktop)">
        <Segmented<CardEdge>
          value={settings.cardEdge}
          onChange={(cardEdge) => set({ cardEdge })}
          options={[
            { value: "line", label: "A · Thin line" },
            { value: "glow", label: "B · Blue glow" },
            { value: "beam", label: "C · Moving glow (new)" },
          ]}
        />
      </Row>
      <Row label="Background (dark balance)">
        <Segmented<BgTone>
          value={settings.bgTone}
          onChange={(bgTone) => set({ bgTone })}
          options={[
            { value: "before", label: "Before" },
            { value: "a", label: "A · A bit darker" },
            { value: "b", label: "B · Darker" },
            { value: "c", label: "C · Darkest" },
            { value: "night", label: "Night · obsidian to azure (picked)" },
          ]}
        />
      </Row>
      <Row label="Darker centre behind the content">
        <Segmented<"off" | "on">
          value={settings.centreDark ? "on" : "off"}
          onChange={(value) => set({ centreDark: value === "on" })}
          options={[
            { value: "off", label: "Before" },
            { value: "on", label: "Darker centre" },
          ]}
        />
      </Row>
      <Row label="Centre shade (darker middle)">
        <Segmented<CentreShade>
          value={settings.centreShade}
          onChange={(centreShade) => set({ centreShade })}
          options={[
            { value: "off", label: "Off" },
            { value: "a", label: "A · Navy centre" },
            { value: "b", label: "B · Darker, all over" },
          ]}
        />
      </Row>
      <Row label="GMX in 2026 ending card (PM idea)">
        <Segmented<EndCard>
          value={settings.endCard}
          onChange={(endCard) => set({ endCard })}
          options={[
            { value: "off", label: "Off" },
            { value: "stats", label: "A · GMX stats" },
            { value: "light", label: "B · Lighter" },
          ]}
        />
      </Row>
      <div className="flex gap-8">
        <button
          type="button"
          onClick={() => wrapped.open("app")}
          className="flex-1 rounded-8 bg-blue-400 px-10 py-8 text-13 font-medium text-white"
        >
          Open Wrapped
        </button>
        <button
          type="button"
          onClick={() => history.push("/wrapped?shared=1")}
          className="flex-1 rounded-8 bg-slate-800 px-10 py-8 text-13 font-medium"
        >
          Open shared link
        </button>
      </div>
      <div className="flex items-center justify-between text-12 text-typography-secondary">
        <button type="button" onClick={wrapped.resetWish} className="hover:text-typography-primary">
          Reset wish
        </button>
        <span>Made-up numbers · nothing is sent</span>
      </div>
    </div>
  );
}
