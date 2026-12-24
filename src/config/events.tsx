// date format: d MMM yyyy, H:mm, time should be specifed based on UTC time

import { ReactNode } from "react";
import { Link } from "react-router-dom";

import { ARBITRUM, AVALANCHE, MEGAETH } from "config/chains";

import ExternalLink from "components/ExternalLink/ExternalLink";
import TokenIcon from "components/TokenIcon/TokenIcon";

import release117PositionFilterPoster from "img/release-117-position-filter-poster.webp";
import release117PositionFilterDemo from "img/release-117-position-filter.mp4";
import sparkleIcon from "img/sparkle.svg";

export type AnnouncementType = "listing" | "delisting" | "update" | "maintenance";
export type AnnouncementVariant = "info" | "warning" | "error" | "success";

export type EventLink = {
  text: string;
  href: string;
  /**
   * @default false
   */
  newTab?: boolean;
};

export type EventData = {
  id: string;
  type: AnnouncementType;
  title: ReactNode;
  summary?: ReactNode;
  description: ReactNode;

  isActive?: boolean;
  endDate: string;

  variant?: AnnouncementVariant;
  chains?: number[];
  link?: EventLink;

  requiresOpenPosition?: string;
} & (
  | { flagId?: undefined; startDate: string }
  | {
      /**
       * KLI UI flag ID. When present, overrides `isActive` — visibility is controlled by KLI.
       */
      flagId: string;
      startDate?: string;
    }
);

export const appEventsData: EventData[] = [
  {
    id: "tradfi-batch-2-arbitrum-listing",
    type: "listing",
    variant: "info",
    flagId: "showTradfiBatch2ArbitrumListing",
    chains: [ARBITRUM],
    endDate: "22 Dec 2026, 23:59",
    title: "PALLADIUM, EWY and US100 markets added on Arbitrum",
    description: (
      <>
        Trade <Link to="/trade/long?to=PALLADIUM&pool=WETH-USDC&chainId=42161">PALLADIUM</Link>,{" "}
        <Link to="/trade/long?to=EWY&pool=WETH-USDC&chainId=42161">EWY</Link> and{" "}
        <Link to="/trade/long?to=US100&pool=WETH-USDC&chainId=42161">US100</Link> perpetuals 24/7, or{" "}
        <Link to="/pools/details?market=0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9&chainId=42161">
          provide liquidity
        </Link>{" "}
        via GLV [WETH-USDC]. Find them under TradFi in the market dropdown.
      </>
    ),
  },
  {
    id: "tradfi-batch-1-arbitrum-listing",
    type: "listing",
    variant: "info",
    flagId: "showTradfiBatch1ArbitrumListing",
    chains: [ARBITRUM],
    endDate: "10 Dec 2026, 23:59",
    title: "COPPER, PLATINUM and DRAM markets added on Arbitrum",
    description: (
      <>
        Trade <Link to="/trade/long?to=COPPER&pool=WETH-USDC&chainId=42161">COPPER</Link>,{" "}
        <Link to="/trade/long?to=PLATINUM&pool=WETH-USDC&chainId=42161">PLATINUM</Link> and{" "}
        <Link to="/trade/long?to=DRAM&pool=WETH-USDC&chainId=42161">DRAM</Link> perpetuals 24/7, or{" "}
        <Link to="/pools/details?market=0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9&chainId=42161">
          provide liquidity
        </Link>{" "}
        via GLV [WETH-USDC]. Find them under TradFi in the market dropdown.
      </>
    ),
  },
  {
    id: "ant-arbitrum-listing",
    type: "listing",
    variant: "info",
    flagId: "showAntArbitrumListing",
    endDate: "07 Dec 2026, 00:00",
    chains: [ARBITRUM],
    title: "Anthropic market added on Arbitrum",
    description: (
      <>
        <Link to="/trade/long?to=ANT&pool=WETH-USDC&chainId=42161">Trade Anthropic (ANT)</Link> perpetuals 24/7, or{" "}
        <Link to="/pools/details?market=0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9&chainId=42161">
          provide liquidity
        </Link>{" "}
        via GLV <span className="text-slate-100">[WETH-USDC]</span>. Find ANT under TradFi &gt; Stocks in the market
        dropdown.
      </>
    ),
  },
  {
    id: "release-134-135-136-137-highlights",
    type: "update",
    isActive: true,
    startDate: "27 Nov 2026, 15:00",
    endDate: "04 Dec 2026, 15:00",
    variant: "info",
    title: "App Update: Notifications, Closed Markets, Fewer Approvals",
    summary: (
      <>
        Turn on order and liquidation notifications in Settings, see at a glance when a market is closed, and sign a
        permit instead of an approval transaction in more places.
      </>
    ),
    description: (
      <span className="flex flex-col gap-12">
        <span>
          <span className="font-medium text-typography-primary">Notifications:</span> on Arbitrum, turn on order and
          liquidation notifications in Settings
        </span>
        <span>
          <span className="font-medium text-typography-primary">Closed markets:</span> the app now shows when a market
          is closed and which orders still work
        </span>
        <span>
          <span className="font-medium text-typography-primary">Approvals:</span> on Arbitrum, sign a permit for USDC,
          USDT and WETH, also without Express
        </span>
        <span>
          <span className="font-medium text-typography-primary">One confirmation:</span> on wallets that support
          batching, approve and act in one step
        </span>
        <span>
          <span className="font-medium text-typography-primary">Privy wallets:</span> Express orders, edits and cancels
          no longer open a confirmation window
        </span>
        <span>
          <span className="font-medium text-typography-primary">USDG for gas:</span> pay Express and One-Click network
          fees with USDG on Arbitrum
        </span>
        <span>
          <span className="font-medium text-typography-primary">One-Click limits:</span> set your limits in Trading
          settings before you activate One-Click
        </span>
        <span>
          <span className="font-medium text-typography-primary">Transfer history:</span> now shows GM, GLV and USDG
          deposits and withdrawals
        </span>
      </span>
    ),
  },
  {
    id: "gt-airdrop-allocation",
    type: "update",
    isActive: true,
    startDate: "12 Nov 2026, 09:00",
    endDate: "19 Nov 2026, 09:00",
    variant: "info",
    chains: [ARBITRUM, AVALANCHE],
    title: "GT airdrop: check your allocation",
    summary: (
      <>
        GMX stakers can now see their GT airdrop amount. Find it under{" "}
        <Link to="/earn/portfolio">Earn &gt; Portfolio</Link>. Selling into GT buybacks follows in a later update.
      </>
    ),
    description: (
      <span className="flex flex-col gap-12">
        <span>
          <span className="font-medium text-typography-primary">Who qualifies:</span> a daily average of at least 100
          GMX staked on Arbitrum or Avalanche from 1 October to 1 November 2026 (00:00 UTC). Staked GMX on 1 November
          must not be below that average. esGMX does not count.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Allocation:</span> 1 GT for each daily-average staked
          GMX. The GT card shows the amount and its USD value. No GT card means no allocation.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Buyback:</span> selling GT is not open yet, so the
          buyback button on the GT card is disabled. Selling GT comes in a later update. No date is set yet.
        </span>
        <span>
          Full rules in governance proposal GMLabs-002.{" "}
          <ExternalLink href="https://gov.gmx.io/t/gmlabs-002-gt-airdrop-for-gmx-stakers-and-gt-buyback-season-2/5159">
            Read more
          </ExternalLink>
          .
        </span>
      </span>
    ),
  },
  {
    id: "glv-usdg-launch",
    type: "listing",
    isActive: true,
    startDate: "06 Oct 2026, 00:00",
    endDate: "13 Oct 2026, 00:00",
    title: "New: GLV [USDG-USDG] is live with an 8%+ launch boost",
    description: (
      <>
        Deposit dollars, earn dollars, with no crypto price exposure on your deposit. USDC works too; the app converts
        it for you in the same flow. For the first 8 weeks, the GMX Dollar Vault earns a launch boost of 8% APR or
        higher on top of trading fees, paid into the GLV price every 4 hours. Nothing to claim. Rates for later periods
        will be published before each one starts.
      </>
    ),
    link: { text: "Read the announcement", href: "https://x.com/GMX_IO/status/2107458863469302101", newTab: true },
  },
  {
    id: "release-127-128-129-highlights",
    type: "update",
    isActive: true,
    startDate: "02 Oct 2026, 00:00",
    endDate: "09 Oct 2026, 00:00",
    variant: "info",
    title: "App Update: Clearer Network Fees, Fewer Failed Orders, Instant TP/SL",
    summary: (
      <>
        Fees show the token you pay with, increases that would fail are blocked before you sign, and TP/SL shows
        instantly.
      </>
    ),
    description: (
      <span className="flex flex-col gap-12">
        <span>
          <span className="font-medium text-typography-primary">Network fees:</span> every fee row shows the token you
          pay with and which balance pays it
        </span>
        <span>
          <span className="font-medium text-typography-primary">Low balance:</span> fee messages now name the missing
          token and how to top it up
        </span>
        <span>
          <span className="font-medium text-typography-primary">Max button:</span> it now shows how much it keeps back
          for the network fee
        </span>
        <span>
          <span className="font-medium text-typography-primary">Tradebox:</span> a position increase that would fail is
          now blocked before you sign
        </span>
        <span>
          <span className="font-medium text-typography-primary">One-Click Trading:</span> an outdated approval no longer
          blocks your orders
        </span>
        <span>
          <span className="font-medium text-typography-primary">TP/SL:</span> your orders show in the Orders tab the
          moment you submit them
        </span>
        <span>
          <span className="font-medium text-typography-primary">Startup:</span> an app update no longer leaves you on a
          blank screen
        </span>
        <span>
          <span className="font-medium text-typography-primary">Chart:</span> colors you set in Chart settings now stay
          after a reload or a theme switch
        </span>
        <span>
          <span className="font-medium text-typography-primary">Homepage:</span> picking a network now opens the app on
          that network
        </span>
        <span>
          <span className="font-medium text-typography-primary">Earn:</span> fees earned on GM no longer show N/A with a
          tiny GM balance
        </span>
      </span>
    ),
  },
  {
    id: "release-124-125-126-highlights",
    type: "update",
    isActive: true,
    startDate: "14 Sep 2026, 08:00",
    endDate: "21 Sep 2026, 08:00",
    variant: "info",
    title: "App Update: Installed App, Earn Portfolio, Referrals Refresh",
    summary: (
      <>
        The installed app gets shortcuts and an update prompt, Earn Portfolio is fixed and faster, and Referrals is
        refreshed.
      </>
    ),
    description: (
      <span className="flex flex-col gap-12">
        <span>
          <span className="font-medium text-typography-primary">Earn:</span> the Portfolio overview figures are
          corrected and now sit in a single band with Staking and LP aligned, Expected 365d fees is back, and GM earned
          fees read N/A instead of $0.00 for balances held outside your wallet. LP earnings load in a fraction of the
          time. The undelegated DAO voting power notice no longer blocks the Stake and Claim buttons.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Referrals:</span> your codes now sit above the overview,
          so you see them without scrolling. The tabs are Trader Benefits and Affiliate Dashboard, the page advertises
          up to 25% commission, and the Rebates chart no longer rounds sub-cent amounts away.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Positions and orders:</span> closing 100% of a position
          at market now cancels that position's pending margin deposits in the same transaction and refunds the reserved
          collateral and execution fee, and a deposit orphaned by a liquidation gets its own message on the Orders tab
          telling you to cancel and reclaim. Settling funding fees on a position below its minimum collateral is blocked
          with a reason instead of failing silently, and editing margin no longer switches your Express gas payment
          token. A warning that your order may not execute now carries the fix inside the message, with Deposit margin
          and Increase the deposit amount as links you can act on, and Gain/Loss and Est. PnL are hidden for invalid
          TP/SL prices instead of showing a misleading number.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Links:</span> app URLs no longer contain "#", so links
          preview properly and can be shared anywhere, and your old links still work. A link like /trade?to=BTC now
          arrives with the market and pool already selected, without overriding the direction you were on.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Installed app and mobile:</span> the install dialog now
          describes the app and adds Trade, Pools and Earn shortcuts, the installed app loads network-first so a new
          release is picked up instead of the cached one, and an Update available banner offers a reload instead of
          switching versions mid-session. Modals, toasts and the trade curtain respect the notch and home indicator.
          Mobile Safari no longer stalls on a blank page, the Max button in mobile wallet browsers fills the full token
          precision instead of stopping at five decimals and leaving a balance behind, and picking Solana in the network
          dropdown opens GMTrade instead of leaving the dropdown open.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Market and token search:</span> searching inside the
          Crypto, TradFi or Recently Listed filters now finds markets outside the active filter and offers to widen the
          search, and empty states name what you searched for and point at the tab that has results. The Swap receive
          list is sorted by liquidity, so the order is stable and the deepest options come first.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Stats:</span> the buyback chart plots monthly bars
          across the full history, with total bought GMX valued at today's price, and the stats page draws each headline
          figure and its per-chain breakdown from one source, naming a chain with missing data instead of blanking the
          totals.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Fixes:</span> the Trade History margin delta is correct
          when your pay token is not the position collateral, and returning users see a loading state instead of a
          Connect wallet flash while the session restores.
        </span>
      </span>
    ),
  },
  {
    id: "qqq-spy-arbitrum-listing",
    type: "listing",
    flagId: "showQqqSpyArbitrumListing",
    endDate: "01 Sep 2026, 12:00",
    chains: [ARBITRUM],
    title: "QQQ and SPY markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> QQQ and SPY perpetuals 24/7, or <Link to="/pools">provide liquidity</Link> via
        GLV <span className="text-slate-100">[WETH-USDC]</span>. Find them under TradFi &gt; Indices in the market
        dropdown.
      </>
    ),
  },
  {
    id: "release-122-123-highlights",
    type: "update",
    isActive: true,
    startDate: "21 Aug 2026, 08:00",
    endDate: "28 Aug 2026, 08:00",
    variant: "info",
    title: "App Update: Earnings Overview, Conditional Margin Deposits, Tax Exports",
    summary: (
      <>
        Earn Portfolio now shows what you've earned, margin deposits can wait for a trigger, and history exports for tax
        tools.
      </>
    ),
    description: (
      <span className="flex flex-col gap-12">
        <span>
          <span className="font-medium text-typography-primary">Earn Portfolio:</span> the Portfolio tab now shows what
          you have earned without hovering. Lifetime and last-7-day totals sit above your assets, split into Staking and
          LP, and GLV vault earnings appear for the first time. Every GM pool and GLV card carries its own 7d, expected
          365d and lifetime line.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Margin deposits:</span> Edit margin now takes a trigger
          price, so you can queue extra margin that only lands if the market reaches it. It shows as a Deposit margin
          order you can edit or replace from the Orders tab.
        </span>
        <span>
          <span className="font-medium text-typography-primary">History exports:</span> the CSV button on Trade History
          and Claims History now opens an export picker, with a detailed GMX format plus Koinly, CoinTracker and
          CoinLedger. Exports cover your full filtered history, not just the rows on screen.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Trade History:</span> the settlement tooltip on a closed
          position now reconciles the whole lifecycle, from the margin you put in through every increase, withdrawal and
          partial close to the final payout. Executed swaps show their swap fee and price impact alongside.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Order warnings:</span> the copy for an order that cannot
          execute is now the same across the Orders tab, the tradebox and position editing, and each one tells you what
          to do about it. A limit increase with a trigger beyond your liquidation price is now previewed as a fresh
          position and warns you.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Wallet funding:</span> Buy with card and Transfer from
          another chain are available from Receive for every wallet, not just email and social logins. On desktop,
          Receive to Wallet has a proper Back button.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Links:</span> app URLs no longer contain "#". Your old
          links and bookmarks still work and are rewritten in place, keeping your referral code, network and page.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Fixes:</span> position PnL matches what the contract
          settles when the pool PnL cap applies, Staking Power Share shows three decimals on the GMX card so you can see
          small changes in your share, swap slippage no longer accepts values above 99%, and the TP/SL edit icon on the
          chart is visible again in light mode.
        </span>
      </span>
    ),
  },
  {
    id: "release-121-highlights",
    type: "update",
    isActive: true,
    startDate: "07 Aug 2026, 08:00",
    endDate: "14 Aug 2026, 08:00",
    variant: "info",
    title: "App Update: Builder and Affiliate Programs, Trader Profiles, Referral Fixes",
    summary: (
      <>
        New Builders and Trader &amp; Affiliate pages, trader profiles moved to /traders, and referral share cards are
        fixed.
      </>
    ),
    description: (
      <span className="flex flex-col gap-12">
        <span>
          <span className="font-medium text-typography-primary">Builders:</span>{" "}
          <ExternalLink href="https://gmx.io/builders">gmx.io/builders</ExternalLink> is a new home for teams building
          on GMX, with the SDK, REST API and subgraph side by side, a calculator for what a builder code earns, and a
          direct contact route.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Trader &amp; Affiliate Program:</span>{" "}
          <ExternalLink href="https://gmx.io/trader-affiliate-program">a new page</ExternalLink> for high-volume traders
          and affiliates covering the 25% rate, tiers from $10m volume, a dedicated account manager and marketing
          support. Apply from the page, or reach the team on Telegram or a call.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Trader profiles:</span> trader activity and address
          pages now live at /traders, and the address page is called Trader Profile. GMX Account keeps its own meaning,
          your trading balance. Your existing links still work.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Referrals:</span> the share card now prints a code you
          actually own. A code you transferred away no longer appears on the card, in the QR, or in the copied link, so
          your shares credit you. The two network warnings on your code are now a single icon.
        </span>
        <span>
          <span className="font-medium text-typography-primary">GMX Account:</span> you can deposit any asset you hold
          on Arbitrum, not just ETH, USDC and USDT.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Fixes:</span> your selected pool stays put after you
          close a position, and the Daily and cumulative PnL chart shows its first and last dates.
        </span>
      </span>
    ),
  },
  {
    id: "release-120-highlights",
    type: "update",
    isActive: true,
    startDate: "31 Jul 2026, 08:00",
    endDate: "07 Aug 2026, 08:00",
    variant: "info",
    title: "App Update: Smart Wallets, Swap Routing, and App Install",
    summary: (
      <>Smart wallets can now use Express and One-Click, swap routing is clearer, and you can install GMX as an app.</>
    ),
    description: (
      <span className="flex flex-col gap-12">
        <span>
          <span className="font-medium text-typography-primary">Smart wallets:</span> Safe, Coinbase Smart Wallet, and
          other contract accounts can now use Express and One-Click Trading. If your wallet can't sign or is on the
          wrong network, the app tells you exactly what to fix.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Swaps:</span> the trade box now shows whether your swap
          routes through GMX pools or an external aggregator, and tells you which one is short on liquidity instead of a
          generic insufficient-liquidity message.
        </span>
        <span>
          <span className="font-medium text-typography-primary">One-Click Trading:</span> turning One-Click on and off
          is reliable again. Declining a signature no longer leaves it half-enabled, switching back to Express works
          without clearing your cache, and changing GMX Account networks no longer asks you to re-sign.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Orders and positions:</span> market orders that expire
          before they can be executed are now labeled as expired in Trade History rather than looking like failures, and
          liquidation time estimates line up with when liquidations actually trigger.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Install as an app:</span> add GMX to your home screen or
          desktop and launch straight into the app. A more refined experience and further functionality, such as push
          notifications, are still to come.
        </span>
      </span>
    ),
  },
  {
    id: "release-118-highlights",
    type: "update",
    isActive: true,
    startDate: "16 Jul 2026, 12:00",
    endDate: "24 Jul 2026, 14:00",
    variant: "info",
    title: "App Update: Passkey Login, Wallet Funding, and Performance Sharing",
    summary: (
      <>
        Sign in with a passkey, fund your wallet with a card, share your performance, and skip swap fees on TP/SL
        closes.
      </>
    ),
    description: (
      <span className="flex flex-col gap-12">
        <span>
          <span className="font-medium text-typography-primary">Wallet:</span> create a wallet with just a passkey. Face
          ID, Touch ID, Windows Hello, or Android biometrics get you trading, with no email or seed phrase required.
          Funding is built into the Receive flow: buy crypto with a card, Apple Pay, or Google Pay, or transfer from
          another wallet, exchange, or chain.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Account Dashboard:</span> share your results with a
          performance card showing your PnL, win rate, and cumulative PnL curve, carrying your referral code.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Orders:</span> TP/SL and TWAP close orders can now
          return profit and collateral separately, skipping the internal swap and its fee. The app also warns you if a
          resting increase order would be liquidatable at its trigger price.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Chart:</span> your TradingView drawings and tool
          settings now survive refreshes.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Support:</span> the menu now shows how many replies came
          in while you were away.
        </span>
      </span>
    ),
  },
  {
    id: "release-117-highlights",
    type: "update",
    isActive: true,
    startDate: "09 Jul 2026, 14:00",
    endDate: "20 Jul 2026, 14:00",
    variant: "info",
    title: "App Update: PnL Charts, Trade History, and Wallet functionality",
    summary: (
      <>
        Analyze your PnL in more detail, follow any position's full history, and manage funds without leaving the app.
      </>
    ),
    description: (
      <span className="flex flex-col gap-12">
        <span>
          <span className="font-medium text-typography-primary">Account Dashboard:</span> the PnL chart now supports
          daily, weekly, and monthly views, zoom and pan (pinch on mobile), and shares its date range with Trade
          History. Performance details now show your trader rank and a full breakdown of realized and unrealized PnL and
          fees.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Trade History:</span> filter by position to follow every
          action in a position's lifecycle, from open to full close.
        </span>
        <video
          aria-label="Filter Trade History by position"
          className="h-auto w-full rounded-8"
          autoPlay
          controls
          loop
          muted
          playsInline
          poster={release117PositionFilterPoster}
          preload="metadata"
          width={800}
          height={250}
        >
          <source src={release117PositionFilterDemo} type="video/mp4" />
        </video>
        <span>
          <span className="font-medium text-typography-primary">Wallet:</span> new Send and Receive buttons for your
          connected wallet. Receive shows your address as a QR code to copy or scan, and Send transfers tokens to any
          address, with the network fee shown before you confirm.
        </span>
        <span>
          <span className="font-medium text-typography-primary">GMX Account:</span> deposits now start by picking the
          asset you want to move, and each deposit's progress is tracked in Transfer history.
        </span>
        <span>
          <span className="font-medium text-typography-primary">TP/SL orders:</span> the app now warns when a TP or SL
          trigger price is beyond your liquidation price.
        </span>
        <span>
          <span className="font-medium text-typography-primary">Additional bug fixes:</span> market orders no longer get
          stuck as pending after executing, and GM pool fee data loads reliably again in Pools and Earn.
        </span>
      </span>
    ),
  },
  {
    id: "spcx-stock-arbitrum-transition",
    type: "update",
    isActive: true,
    startDate: "12 Jun 2026, 12:00",
    endDate: "19 Jun 2026, 12:00",
    chains: [ARBITRUM],
    title: "SpaceX pre-IPO market is now a 24/7 stock perp on Arbitrum",
    description: (
      <>
        SpaceX pre-IPO market transitioned into a stock market. <Link to="/trade">Trade SPCX</Link> under TradFi &gt;
        Stocks. Existing positions transitioned automatically.
      </>
    ),
  },
  {
    id: "mega-arbitrum-megaeth-listing",
    type: "listing",
    flagId: "showMegaListingArbitrumMegaeth",
    startDate: "01 May 2026, 12:00",
    endDate: "07 May 2026, 12:00",
    chains: [ARBITRUM, MEGAETH],
    title: "MEGA market added on Arbitrum and MegaETH",
    description: (
      <>
        <Link to="/trade">Trade</Link> MEGA, or <Link to="/pools">provide liquidity</Link> using GM, GLV{" "}
        <span className="text-slate-100">[WETH-USDC]</span> on Arbitrum, or GLV{" "}
        <span className="text-slate-100">[USDM-USDM]</span> on MegaETH.
      </>
    ),
  },
  {
    id: "megaeth-points-program",
    type: "update",
    flagId: "showMegaethPoints",
    startDate: "30 Apr 2026, 0:00",
    endDate: "31 Dec 2026, 0:00",
    chains: [MEGAETH],
    title: "Earn points on GMX MegaETH",
    summary: (
      <>
        Earn points each epoch across four activities: trading, referral volume, trader PnL, and GLV{" "}
        <span className="text-slate-100">[USDM-USDM]</span> liquidity.
      </>
    ),
    description: (
      <span className="grid grid-cols-[auto_1fr] items-start gap-x-8 gap-y-12">
        <img className="mt-3 h-12" src={sparkleIcon} alt="" />
        <span>
          <span className="block font-medium">Trading activity</span>
          <span className="block text-12 text-slate-100">Based on cumulative trading volume</span>
        </span>
        <img className="mt-3 h-12" src={sparkleIcon} alt="" />
        <span>
          <span className="block font-medium">Referral volume</span>
          <span className="block text-12 text-slate-100">Trading volume from wallets using your referral code</span>
        </span>
        <img className="mt-3 h-12" src={sparkleIcon} alt="" />
        <span>
          <span className="block font-medium">Trader PnL</span>
          <span className="block text-12 text-slate-100">Net positive realized PnL only, to reward skill</span>
        </span>
        <img className="mt-3 h-12" src={sparkleIcon} alt="" />
        <span>
          <span className="block font-medium">
            GLV <span className="text-slate-100">[USDM-USDM]</span> liquidity
          </span>
          <span className="block text-12 text-slate-100">Time-weighted share of the vault over the epoch</span>
        </span>
      </span>
    ),
  },
  {
    id: "gold-silver-fee-reduction",
    type: "update",
    flagId: "showGoldSilverFeeReduction",
    startDate: "16 Apr 2026, 12:00",
    endDate: "21 Apr 2026, 12:00",
    chains: [ARBITRUM],
    title: "GOLD and SILVER trading fees heavily reduced",
    description: (
      <>Position fees for GOLD/USD and SILVER/USD have been lowered to 1/2 bps from 4/6 bps during on-hours.</>
    ),
    link: { text: "Read more", href: "https://docs.gmx.io/docs/trading/overview/#fees", newTab: true },
  },
  {
    id: "gold-silver-arbitrum-listing",
    type: "listing",
    isActive: true,
    startDate: "10 Apr 2026, 12:00",
    endDate: "17 Apr 2026, 12:00",
    chains: [ARBITRUM],
    title: "GOLD and SILVER commodity markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> GOLD and SILVER perpetuals 24/7 with up to 100x leverage, or{" "}
        <Link to="/pools">provide liquidity</Link> via GLV <span className="text-slate-100">[WETH-USDC]</span>. Find
        them under the TradFi category in the market dropdown.
      </>
    ),
  },
  {
    id: "energy-markets-arbitrum-listing",
    type: "listing",
    flagId: "showEnergyMarketsArbitrumListing",
    startDate: "23 Apr 2026, 12:00",
    endDate: "30 Apr 2026, 12:00",
    chains: [ARBITRUM],
    title: "WTI Crude Oil, Brent Crude Oil and Natural Gas energy commodity markets added on Arbitrum",
    description: (
      <>
        Trade WTIOIL, BRENTOIL (up to 100x leverage) and NATGAS (up to 40x leverage) perpetuals 24/7, or{" "}
        <Link to="/pools">provide liquidity</Link> via GLV <span className="text-slate-100">[WETH-USDC]</span>.
      </>
    ),
    link: {
      text: "Read more",
      href: "https://docs.gmx.io/docs/trading/overview/#rwa-and-commodity-markets",
      newTab: true,
    },
  },
  {
    id: "megaeth-launch",
    type: "update",
    isActive: true,
    startDate: "03 Apr 2026, 0:00",
    endDate: "10 Apr 2026, 16:00",
    title: "GMX is now live on MegaETH",
    description: (
      <>
        Trade perpetuals, create and share your referral code, and provide liquidity on MegaETH using its native
        stablecoin: USDm.
      </>
    ),
    link: { text: "Read more", href: "https://gmxio.substack.com/p/gmx-is-now-live-on-megaeth-trade", newTab: true },
  },
  {
    id: "cc-met-arbitrum-listing",
    type: "listing",
    isActive: true,
    startDate: "13 Feb 2026, 14:00",
    endDate: "20 Feb 2026, 14:00",
    chains: [ARBITRUM],
    title: "CC (Canton) and MET (Meteora) markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> these markets, or <Link to="/pools">provide liquidity</Link> using GM or GLV{" "}
        <span className="text-slate-100">[WBTC-USDC]</span>.
      </>
    ),
  },
  {
    id: "xaut-lit-ip-arbitrum-listing",
    type: "listing",
    isActive: true,
    startDate: "23 Jan 2026, 11:00",
    endDate: "30 Jan 2026, 10:00",
    chains: [ARBITRUM],
    title: "XAUT (Tether Gold), LIT and IP markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> these markets, or <Link to="/pools">provide liquidity</Link> using GM, GLV{" "}
        <span className="text-slate-100">[WBTC-USDC]</span>, or GLV <span className="text-slate-100">[WETH-USDC]</span>
      </>
    ),
  },
  {
    id: "listing-01-09-26",
    type: "listing",
    isActive: true,
    startDate: "09 Jan 2026, 10:00",
    endDate: "16 Jan 2026, 12:00",
    chains: [ARBITRUM],
    title: "AR, DASH, JTO, SYRUP and CHZ markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> these markets, or <Link to="/pools">provide liquidity</Link> using GM, GLV{" "}
        <span className="text-slate-100">[WBTC-USDC]</span>, or GLV <span className="text-slate-100">[WETH-USDC]</span>
      </>
    ),
  },
  {
    id: "mon-sky-zec-listing",
    type: "listing",
    isActive: true,
    startDate: "22 Dec 2025, 16:10",
    endDate: "29 Dec 2025, 16:10",
    chains: [ARBITRUM],
    title: "MON (Monad), SKY and ZEC (Zcash) markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> these markets, or <Link to="/pools">provide liquidity</Link> using GM, GLV{" "}
        <span className="text-slate-100">[WBTC-USDC]</span>, or GLV <span className="text-slate-100">[WETH-USDC]</span>
      </>
    ),
  },
  {
    id: "open-interest-calculation-update",
    type: "update",
    isActive: true,
    startDate: "19 Dec 2025, 08:00",
    endDate: "26 Dec 2025, 08:00",
    title: "Open Interest Calculation Update",
    description: (
      <>
        From 22nd December, open interest will be tracked in token amounts instead of USD values for improved balance
        accuracy.
      </>
    ),
    link: { text: "Read more", href: "https://t.me/GMX_Announcements/1175", newTab: true },
  },
  {
    id: "xaut0-avalanche-listing",
    type: "listing",
    isActive: true,
    startDate: "17 Oct 2025, 10:00",
    endDate: "24 Oct 2025, 10:00",
    chains: [AVALANCHE],
    title: "XAUt0 markets added on Avalanche",
    description: (
      <>
        <Link to="/trade">Trade</Link> these markets, or <Link to="/pools">provide liquidity</Link> using GM{" "}
        <span className="text-slate-100">[XAUt0-XAUt0]</span> or GM <span className="text-slate-100">[XAUt0-USDT]</span>
      </>
    ),
  },
  {
    id: "morpho-glv-lending",
    type: "update",
    isActive: true,
    startDate: "14 Oct 2025, 6:00",
    endDate: "21 Oct 2025, 6:00",
    chains: [ARBITRUM],
    title: "Morpho now supports GLV",
    description: (
      <>
        Lending and borrowing are now available for GLV assets:{" "}
        <TokenIcon symbol="GLV" displaySize={16} className="mb-4" /> <span className="text-slate-100">[BTC-USDC]</span>{" "}
        and <TokenIcon symbol="GLV" displaySize={16} className="mb-4" />{" "}
        <span className="text-slate-100">[ETH-USDC]</span> on{" "}
        <ExternalLink href="https://app.morpho.org/arbitrum/borrow?search=GLV">Morpho</ExternalLink>
      </>
    ),
  },
  {
    id: "aster-0g-avnt-linea-listing",
    type: "listing",
    isActive: true,
    startDate: "09 Oct 2025, 14:30",
    endDate: "16 Oct 2025, 12:00",
    chains: [ARBITRUM],
    title: "0G, ASTER, AVNT and LINEA markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> these markets, or <Link to="/pools">provide liquidity</Link> using GM, GLV{" "}
        <span className="text-slate-100">[WETH-USDC]</span>, or GLV <span className="text-slate-100">[WBTC-USDC]</span>
      </>
    ),
  },
  {
    id: "xpl-bnb-sol-listing",
    type: "listing",
    isActive: true,
    startDate: "25 Sep 2025, 16:50",
    endDate: "02 Oct 2025, 18:00",
    chains: [ARBITRUM],
    title: "XPL (Plasma), BNB and SOL markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> these markets, or <Link to="/pools">provide liquidity</Link> using GM or GLV{" "}
        <span className="text-slate-100">[WBTC-USDC]</span>
      </>
    ),
  },
  {
    id: "zora-kta-listing",
    type: "listing",
    isActive: true,
    startDate: "18 Sep 2025, 14:00",
    endDate: "25 Sep 2025, 12:00",
    chains: [ARBITRUM],
    title: "ZORA and KTA markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> these markets, or <Link to="/pools">provide liquidity</Link> using GM or GLV{" "}
        <span className="text-slate-100">[WETH-USDC]</span>
      </>
    ),
  },
  {
    id: "new-interface-and-price-impact-improvements",
    type: "update",
    isActive: true,
    startDate: "08 Sep 2025, 12:00",
    endDate: "22 Sep 2025, 12:00",
    title: "New interface and price impact improvements",
    description: (
      <>
        The app has a revamped interface, including a new light theme. Price impact is now capped and charged only on
        position close.
      </>
    ),
    link: { text: "Read more", href: "https://x.com/GMX_IO/status/1965077965236056467", newTab: true },
  },
  {
    id: "listing-09-04",
    type: "listing",
    isActive: true,
    startDate: "04 Sep 2025, 10:00",
    endDate: "11 Sep 2025, 12:00",
    chains: [ARBITRUM],
    title: "LINK, MORPHO, VVV and WELL markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> these markets, or <Link to="/pools">provide liquidity</Link> using GM or GLV{" "}
        <span className="text-slate-100">[WETH-USDC]</span>
      </>
    ),
  },
  {
    id: "wlfi-listing",
    type: "listing",
    isActive: true,
    startDate: "01 Sep 2025, 12:00",
    endDate: "07 Sep 2025, 12:00",
    chains: [AVALANCHE, ARBITRUM],
    title: "WLFI market added on Avalanche and Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> this market, or <Link to="/pools">provide liquidity</Link> using GM or GLV{" "}
        <span className="text-slate-100">[WAVAX-USDC]</span> for WLFI on Avalanche, and GM or GLV{" "}
        <span className="text-slate-100">[WETH-USDC]</span> on Arbitrum
      </>
    ),
  },
  {
    id: "aero-brett-listing",
    type: "listing",
    isActive: true,
    startDate: "28 Aug 2025, 10:00",
    endDate: "04 Sep 2025, 12:00",
    chains: [ARBITRUM],
    title: "AERO and BRETT markets added on Arbitrum",
    description: (
      <>
        <Link to="/trade">Trade</Link> these markets, or <Link to="/pools">provide liquidity</Link> using GM or GLV{" "}
        <span className="text-slate-100">[WETH-USDC]</span> for AERO and BRETT
      </>
    ),
  },
];
