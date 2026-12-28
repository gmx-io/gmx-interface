import { autoUpdate, shift, useFloating } from "@floating-ui/react";
import type { MessageDescriptor } from "@lingui/core";
import { plural, t, Trans } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import cx from "classnames";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useCopyToClipboard } from "react-use";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Sankey, Tooltip, Treemap, XAxis, YAxis } from "recharts";

import { USD_DECIMALS } from "config/factors";
import {
  aggregate,
  bucketEnd,
  bucketStart,
  buybackAnnualizedRate,
  type DailyValues,
  type Grain,
  sumOf,
} from "domain/stats/statsPage/dailySeries";
import type {
  ChainKey,
  FeeFlow,
  FeeFlowOutput,
  FeeType,
  GmxDistribution,
  GmxHolders,
  GmxTokenSnapshot,
  HolderRow,
  HolderType,
  TopPeriod,
  TreasuryHoldings,
} from "domain/stats/statsPage/statsPageData";
import { type GmxPricePoint, useGmxPriceHistory } from "domain/stats/statsPage/useGmxPriceHistory";
import { useStatsPageChart } from "domain/stats/statsPage/useStatsPageChart";
import { SECONDS_IN_DAY } from "lib/dates";
import { helperToast } from "lib/helperToast";
import { shortenAddress } from "lib/legacy";
import { formatPercentage, formatUsd, numberToBigint } from "lib/numbers";
import { useBreakpoints } from "lib/useBreakpoints";

import AddressView from "components/AddressView/AddressView";
import { AppCard, AppCardSection } from "components/AppCard/AppCard";
import Button from "components/Button/Button";
import { BuyGmxModal } from "components/BuyGmxModal/BuyGmxModal";
import ExternalLink from "components/ExternalLink/ExternalLink";
import { Table, TableTd, TableTh, TableTheadTr, TableTr } from "components/Table/Table";

import CloseIcon from "img/ic_close.svg?react";
import CopyIcon from "img/ic_copy.svg?react";

import { grainOptions } from "./StatsChartCard";
import {
  ACTIVE_DOT,
  AXIS_TICK,
  ChartTip,
  ChartTipRow,
  GRID_PROPS,
  LINE_CURSOR,
  MAP_TIP,
  TOOLTIP_WRAPPER_STYLE,
} from "./StatsChartParts";
import {
  CARD_TITLE,
  InfoTitle,
  LegendChip,
  Segmented,
  SegToggle,
  SelectDropdown,
  TbdBadge,
  type SegOption,
} from "./StatsControls";
import { CardBoundary, NO_VALUE, StatsStatus } from "./statsDataState";
import { formatCompact, formatFull, formatPeriod, formatShare, formatSnapshotTime } from "./statsFormat";
import { useChartMotion, useFadeIn } from "./statsMotion";
import { OvBarChart, type OvRow, type StatItem, StatRow } from "./StatsOverview";
import { CHAINS, CHART_COLORS, DAILY_VIEW_DAYS, getTreasuryGroups, getTreasuryNote } from "./statsTabs";

/* ---------------- shared card head ---------------- */
export function CardHead({
  title,
  note,
  badge,
  eyebrow,
  tools,
}: {
  title: string;
  note?: string;
  badge?: string;
  eyebrow?: string;
  tools?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-16 gap-y-12">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-8">
          <InfoTitle heading title={title} note={note} className={CARD_TITLE} />
          {badge ? <TbdBadge>{badge}</TbdBadge> : null}
        </div>
        {eyebrow ? <div className="text-body-small text-typography-secondary">{eyebrow}</div> : null}
      </div>
      {tools ? <div className="flex flex-wrap items-center gap-8">{tools}</div> : null}
    </div>
  );
}

export function Card({ children, span2 }: { children: ReactNode; span2?: boolean }) {
  return (
    <section
      className={cx("flex min-w-0 flex-col gap-12 rounded-8 bg-slate-900 p-adaptive", { "lg:col-span-2": span2 })}
    >
      {children}
    </section>
  );
}

export const SCROLL_TABLE = "-mx-16 max-h-[360px] overflow-auto md:-mx-20";

/** A coloured dot with its style kept stable between renders. */
function Dot({ color, className }: { color: string; className?: string }) {
  const style = useMemo(() => ({ background: color }), [color]);
  return <span className={cx("size-8 shrink-0 rounded-full", className)} style={style} />;
}

/* ---------------- top users ---------------- */
function topPeriodOptions(): SegOption<TopPeriod>[] {
  return [
    { id: "7D", label: t({ message: "7D", comment: "Period button: the last 7 days" }), title: t`Last 7 days` },
    { id: "30D", label: t({ message: "30D", comment: "Period button: the last 30 days" }), title: t`Last 30 days` },
    { id: "All", label: t`All`, title: t`All time` },
  ];
}

const shortAddress = (address: string) => shortenAddress(address, 13)!;

export function TopUsersCard() {
  const { data: topUsers, state: dataState } = useStatsPageChart("top-users");
  const [p, setP] = useState<TopPeriod>("30D");
  const fadeRef = useFadeIn<HTMLDivElement>(p);
  const rows = topUsers?.[p] ?? [];
  const days = p === "7D" ? 7 : 30;
  return (
    <Card>
      <CardHead
        title={t`Top users by volume`}
        note={t`Addresses only, no labels. A wallet on two EVM chains appears once (EVM addresses are merged). An EVM address opens its trader profile; Solana wallets have no trader profile in the app.`}
        eyebrow={
          p === "All"
            ? t`Top 20 · all time`
            : plural(days, { one: "Top 20 · last # day", other: "Top 20 · last # days" })
        }
        tools={<Segmented label={t`Period`} options={topPeriodOptions()} value={p} onChange={setP} />}
      />
      <div ref={fadeRef} className="min-w-0">
        {dataState === "ready" ? (
          <div className={SCROLL_TABLE}>
            <Table>
              <thead className="sticky top-0 z-[1] bg-slate-900">
                <TableTheadTr>
                  <TableTh>#</TableTh>
                  <TableTh>
                    <Trans>Address</Trans>
                  </TableTh>
                  <TableTh>
                    <Trans>Chain</Trans>
                  </TableTh>
                  <TableTh className="!text-right">
                    <Trans>Volume</Trans>
                  </TableTh>
                  <TableTh className="!text-right">
                    <Trans>Trades</Trans>
                  </TableTh>
                </TableTheadTr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <TableTr key={r.address}>
                    <TableTd className="text-typography-secondary numbers">{i + 1}</TableTd>
                    <TableTd className="whitespace-nowrap font-medium" title={r.address}>
                      {r.traderChainId ? (
                        <div className="flex [&_.AddressView]:flex">
                          <AddressView size={20} address={r.address} chainId={r.traderChainId} breakpoint="XL" />
                        </div>
                      ) : (
                        // a Solana wallet has no trader profile: no link and no avatar, its place kept to line up
                        <span className="flex items-center gap-5">
                          <span className="size-20 shrink-0" />
                          {shortAddress(r.address)}
                        </span>
                      )}
                    </TableTd>
                    <TableTd className="text-typography-secondary">{r.chains.join(", ")}</TableTd>
                    <TableTd className="whitespace-nowrap text-right numbers">{formatFull(r.volume, "usd")}</TableTd>
                    <TableTd className="text-right numbers">{formatFull(r.trades, "count")}</TableTd>
                  </TableTr>
                ))}
              </tbody>
            </Table>
          </div>
        ) : (
          <StatsStatus state={dataState} className="min-h-[240px]" />
        )}
      </div>
    </Card>
  );
}

/* ---------------- GMX holders map ---------------- */
type HoldPart = { key: "staked" | "free" | "liq"; label: string; color: string };

function holdPartDefs(): HoldPart[] {
  return [
    { key: "staked", label: t`Staked`, color: CHART_COLORS.staked },
    { key: "free", label: t`Not staked`, color: CHART_COLORS.notStaked },
    { key: "liq", label: t`In liquidity (LP pools)`, color: CHART_COLORS.lp },
  ];
}

function holderTypeLabel(type: HolderType | "other") {
  switch (type) {
    case "wallet":
      return t`Wallet`;
    case "treasury":
      return t`Treasury`;
    case "exchange":
      return t`Exchange`;
    case "lp":
      return t`LP pool`;
    case "protocol":
      return t`Protocol`;
    case "burn":
      return t`Burn address`;
    default:
      return t`Rest of supply`;
  }
}

/** Who holds it, shown under the address: a venue, exchange or protocol, the treasury. Plain wallets have none. */
function holderLabel(h: HolderRow, translate: (descriptor: MessageDescriptor) => string) {
  if (h.name) return typeof h.name === "string" ? h.name : translate(h.name);
  return h.type === "wallet" ? undefined : holderTypeLabel(h.type);
}

/** The label where the holder type shows next to it (tooltip, table): only when it says more than the type. */
function labelBesideType(d: HolderDatum) {
  return d.label && d.label !== holderTypeLabel(d.type) ? d.label : undefined;
}

/**
 * SVG text neither wraps nor clips: shorten a label that would run past its square, at about `charWidth` px a
 * character (~6.5 px at 11 px) with `pad` px of padding in all. Empty when fewer than `minChars` characters would show.
 */
export function fitLabel(text: string, width: number, { charWidth = 6.5, pad = 16, minChars = 1 } = {}) {
  const max = Math.floor((width - pad) / charWidth);
  if (text.length <= max) return text;
  return max - 1 >= minChars ? text.slice(0, max - 1) + "…" : "";
}

type HolderDatum = {
  name: string;
  label?: string;
  full?: string;
  size: number;
  staked: number;
  type: HolderType | "other";
};

const holdParts = (d: HolderDatum, parts: HoldPart[]) =>
  d.type === "lp"
    ? [{ p: parts[2], v: d.size }]
    : [
        { p: parts[0], v: d.staked },
        { p: parts[1], v: d.size - d.staked },
      ];

// Labels sit on fixed chart colours, so they use black in both themes (the design system has no token for this yet).
export const LABEL_ON_FILL = "var(--color-black)";

type HolderCell = HolderDatum & { x: number; y: number; width: number; height: number; depth: number };

function TreeCell(
  p: HolderCell,
  parts: HoldPart[],
  supply: number,
  onPin: (cell: HolderCell, opener: SVGGElement) => void
) {
  const { x, y, width, height, depth, name } = p;
  if (depth !== 1 || !width || !height) return <g />;
  const shownParts = holdParts(p, parts).filter((q) => q.v > 0);
  const total = shownParts.reduce((a, q) => a + q.v, 0) || 1;
  const wide = width >= height;
  let off = 0;
  const rects = shownParts.map((q, i) => {
    const len = ((wide ? width : height) * q.v) / total;
    const r = wide ? { x: x + off, y, w: len, h: height } : { x, y: y + off, w: width, h: len };
    off += len;
    return <rect key={i} x={r.x} y={r.y} width={Math.max(0, r.w)} height={Math.max(0, r.h)} fill={q.p.color} />;
  });
  const show = width > 88 && height > 30;
  const share = formatShare((p.size / supply) * 100);
  // under the address: who holds it, when known, then its share of supply
  const lines = p.label ? [fitLabel(p.label, width), share] : [share];
  return (
    <g
      className="group outline-none"
      role="button"
      tabIndex={0}
      aria-label={[name, p.label, share].filter(Boolean).join(", ")}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onPin(p, event.currentTarget);
      }}
    >
      {rects}
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        fill="none"
        stroke="var(--color-slate-900)"
        strokeWidth={3}
        rx={4}
      />
      {/* the focus ring is inside the square: the squares drawn next would cover an outer one */}
      <rect
        x={x + 3}
        y={y + 3}
        width={Math.max(1, width - 6)}
        height={Math.max(1, height - 6)}
        fill="none"
        stroke={LABEL_ON_FILL}
        className="opacity-0 group-focus-visible:opacity-100"
        strokeWidth={2}
        rx={2}
      />
      {show ? (
        <text x={x + 8} y={y + 18} fill={LABEL_ON_FILL} fontSize={12} fontWeight={600}>
          {name}
        </text>
      ) : null}
      {show
        ? lines.map((line, i) =>
            height > 44 + i * 16 ? (
              <text key={i} x={x + 8} y={y + 34 + i * 16} fill={LABEL_ON_FILL} fontSize={11} fontWeight={500}>
                {line}
              </text>
            ) : null
          )
        : null}
    </g>
  );
}

function holderViewOptions(): SegOption<"treemap" | "table">[] {
  return [
    { id: "treemap", icon: "treemap", title: t`Map` },
    { id: "table", icon: "table", title: t`Table` },
  ];
}

function topNOptions(): SegOption<"20" | "50">[] {
  return [
    { id: "20", label: t`Top 20` },
    { id: "50", label: t`Top 50` },
  ];
}

const NO_HOLDERS: GmxHolders = { rows: [], rest: { gmx: 0, staked: 0 }, supply: 0 };

/** The holder in a details popup's first line: its full address, or "Other holders", then who it is when known. */
function HolderHead({ d }: { d: HolderDatum }) {
  const label = labelBesideType(d);
  return (
    <>
      {d.full || d.name}
      {label ? <div>{label}</div> : null}
    </>
  );
}

/** A holder's GMX and its parts, and its share of the supply. */
function HolderDetails({ d, parts, supply }: { d: HolderDatum; parts: HoldPart[]; supply: number }) {
  return (
    <>
      <ChartTipRow label={holderTypeLabel(d.type)} value={formatFull(d.size, "gmx")} />
      {holdParts(d, parts).map((q) => (
        <ChartTipRow
          key={q.p.key}
          label={q.p.label}
          color={q.p.color}
          value={formatFull(q.v, "gmx") + " (" + formatShare((q.v / d.size) * 100) + ")"}
        />
      ))}
      <ChartTipRow total label={t`Share of supply`} value={formatShare((d.size / supply) * 100)} />
    </>
  );
}

/**
 * A square's details kept open after a click: where they open (the square's centre), and towards which side. `opener`
 * is the square when it was opened from the keyboard: the details take the focus, and give it back when they close.
 */
type PinnedHolder = { d: HolderDatum; x: number; y: number; left: boolean; up: boolean; opener?: SVGGElement };

const HOLDERS_MAP_HEIGHT = 330;

/**
 * A square's details, pinned: they stay open, so their text can be selected and copied, and a button copies the
 * holder's address. They open from the square's centre towards the middle of the map, moved as far as needed to stay
 * inside the map and the screen.
 */
function PinnedHolderDetails({
  pin,
  mapRef,
  parts,
  supply,
  onClose,
}: {
  pin: PinnedHolder;
  mapRef: RefObject<HTMLDivElement>;
  parts: HoldPart[];
  supply: number;
  onClose: () => void;
}) {
  const [, copyToClipboard] = useCopyToClipboard();
  const { refs, floatingStyles } = useFloating({
    placement: `${pin.up ? "top" : "bottom"}-${pin.left ? "end" : "start"}`,
    middleware: [shift({ boundary: mapRef.current ?? undefined, crossAxis: true })],
    whileElementsMounted: autoUpdate,
  });
  useLayoutEffect(() => {
    refs.setPositionReference({
      contextElement: mapRef.current ?? undefined,
      getBoundingClientRect: () => {
        const map = mapRef.current?.getBoundingClientRect();
        return new DOMRect((map?.x ?? 0) + pin.x, (map?.y ?? 0) + pin.y);
      },
    });
  }, [pin, mapRef, refs]);
  const { opener } = pin;
  useEffect(() => {
    if (!opener) return;
    refs.floating.current?.focus({ preventScroll: true });
    return () => {
      // the focus was in the details, not on something clicked outside
      if (document.activeElement === document.body) opener.focus({ preventScroll: true });
    };
  }, [opener, refs]);
  const address = pin.d.full;
  return (
    <div
      ref={refs.setFloating}
      className="z-10 w-max max-w-full select-text outline-none"
      style={floatingStyles}
      role="dialog"
      tabIndex={-1}
      aria-label={t`Holder details`}
    >
      <ChartTip
        className="!max-w-full"
        head={
          <div className="flex items-start justify-between gap-8">
            <div className="break-all">
              <HolderHead d={pin.d} />
            </div>
            <button
              type="button"
              className="-m-2 shrink-0 p-2 text-typography-secondary hover:text-typography-primary"
              aria-label={t({ message: "Close", context: "Closes a popup" })}
              onClick={onClose}
            >
              <CloseIcon className="size-16" />
            </button>
          </div>
        }
      >
        <HolderDetails d={pin.d} parts={parts} supply={supply} />
        {address ? (
          <Button
            variant="secondary"
            size="small"
            className="mt-8 w-full justify-center"
            onClick={() => {
              copyToClipboard(address);
              helperToast.success(t`Address copied`);
            }}
          >
            <CopyIcon className="size-16" />
            <Trans>Copy address</Trans>
          </Button>
        ) : null}
      </ChartTip>
    </div>
  );
}

export function HoldersCard() {
  const { data: holdersData, state: dataState } = useStatsPageChart("gmx-holders");
  const holders = holdersData ?? NO_HOLDERS;
  const { _ } = useLingui();
  const ready = dataState === "ready";
  const [topN, setTopN] = useState<"20" | "50">("20");
  const [view, setView] = useState<"treemap" | "table">("treemap");
  const fadeRef = useFadeIn<HTMLDivElement>(view + topN);
  const mapRef = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState<PinnedHolder | null>(null);
  // a click on a square pins its details; a click on the same square, outside the map or Escape closes them
  const pin = useCallback((cell: HolderCell, opener?: SVGGElement) => {
    // the squares are the root's children; the root itself is the whole map
    if (cell.depth !== 1) return;
    const d: HolderDatum = {
      name: cell.name,
      label: cell.label,
      full: cell.full,
      size: cell.size,
      staked: cell.staked,
      type: cell.type,
    };
    const width = mapRef.current?.clientWidth ?? 0;
    const x = cell.x + cell.width / 2;
    const y = cell.y + cell.height / 2;
    setPinned((current) =>
      current?.d.name === d.name ? null : { d, x, y, left: x > width / 2, up: y > HOLDERS_MAP_HEIGHT / 2, opener }
    );
  }, []);
  useEffect(() => {
    if (!pinned) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!mapRef.current?.contains(event.target as Node)) setPinned(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPinned(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pinned]);
  const parts = holdPartDefs();
  const supply = holders.supply;
  const n = +topN;
  const otherName = t`Other holders`;
  const data = useMemo(() => {
    const top = holders.rows.slice(0, n);
    const rest = holders.rows.slice(n);
    const out: HolderDatum[] = top.map((h) => ({
      name: shortAddress(h.address),
      label: holderLabel(h, _),
      full: h.address,
      size: h.gmx,
      staked: h.staked,
      type: h.type,
    }));
    // other holders: the rest of the listed holders plus everyone the source doesn't list
    out.push({
      name: otherName,
      size: rest.reduce((a, h) => a + h.gmx, holders.rest.gmx),
      staked: rest.reduce((a, h) => a + h.staked, holders.rest.staked),
      type: "other",
    });
    return out;
  }, [holders, n, otherName, _]);
  return (
    <Card>
      <CardHead
        title={t`GMX holders map`}
        note={t`GMX on Arbitrum and Avalanche, current snapshot. Each square is one holder, sized by the GMX it holds. The darker blue part is staked GMX and the lighter blue part is GMX not staked. LP pools can't stake, so their squares are green. Staked GMX is counted under its owner, so the staking contract is not one giant square. Known owners are named under the address: LP pools, the treasury, exchanges and protocol contracts.`}
        tools={
          <>
            <Segmented
              label={t({ message: "View", context: "How the data is shown: map or table" })}
              options={holderViewOptions()}
              value={view}
              onChange={(v) => {
                setPinned(null);
                setView(v);
              }}
            />
            <Segmented
              label={t`Top N`}
              options={topNOptions()}
              value={topN}
              onChange={(v) => {
                setPinned(null);
                setTopN(v);
              }}
            />
          </>
        }
      />
      <div className="-mx-8 flex flex-wrap gap-4">
        {parts.map((part) => (
          <span key={part.key} className="px-8">
            <LegendChip label={part.label} color={part.color} />
          </span>
        ))}
      </div>
      <div ref={fadeRef} className="min-w-0">
        {!ready ? (
          <StatsStatus state={dataState} className="h-[330px]" />
        ) : view === "treemap" ? (
          <div ref={mapRef} className="relative">
            <ResponsiveContainer width="100%" height={HOLDERS_MAP_HEIGHT}>
              <Treemap
                data={data}
                dataKey="size"
                nameKey="name"
                isAnimationActive={false}
                className="cursor-pointer"
                onClick={(node: unknown) => pin(node as HolderCell)}
                content={((p: HolderCell) => TreeCell(p, parts, supply, pin)) as never}
              >
                <Tooltip
                  isAnimationActive={false}
                  wrapperStyle={TOOLTIP_WRAPPER_STYLE}
                  content={({ active, payload }) => {
                    // pinned details replace the hover popup until they close
                    if (pinned || !active || !payload?.length) return null;
                    const d = payload[0].payload as HolderDatum;
                    return (
                      <ChartTip head={<HolderHead d={d} />} className={MAP_TIP}>
                        <HolderDetails d={d} parts={parts} supply={supply} />
                        <div className="mt-4 text-typography-secondary">
                          {d.full
                            ? t`Click the square to keep this open and copy the address.`
                            : t`Click the square to keep this open.`}
                        </div>
                      </ChartTip>
                    );
                  }}
                />
              </Treemap>
            </ResponsiveContainer>
            {pinned ? (
              <PinnedHolderDetails
                pin={pinned}
                mapRef={mapRef}
                parts={parts}
                supply={supply}
                onClose={() => setPinned(null)}
              />
            ) : null}
          </div>
        ) : (
          <div className={SCROLL_TABLE}>
            <Table>
              <thead className="sticky top-0 z-[1] bg-slate-900">
                <TableTheadTr>
                  <TableTh>#</TableTh>
                  <TableTh>
                    <Trans>Holder</Trans>
                  </TableTh>
                  <TableTh>
                    <Trans>Type</Trans>
                  </TableTh>
                  <TableTh className="!text-right">GMX</TableTh>
                  <TableTh className="!text-right">
                    <Trans>Staked</Trans>
                  </TableTh>
                  <TableTh className="!text-right">
                    <Trans>Not staked</Trans>
                  </TableTh>
                  <TableTh className="!text-right">
                    <Trans context="Part of the total, in percent">Share</Trans>
                  </TableTh>
                </TableTheadTr>
              </thead>
              <tbody>
                {data.map((d, i) => (
                  <TableTr key={d.name + i}>
                    <TableTd className="text-typography-secondary numbers">{i < n ? i + 1 : ""}</TableTd>
                    <TableTd className="whitespace-nowrap">
                      <div className="font-medium">{d.name}</div>
                      {labelBesideType(d) ? (
                        <div className="text-body-small text-typography-secondary">{labelBesideType(d)}</div>
                      ) : null}
                    </TableTd>
                    <TableTd className="text-typography-secondary">
                      {d.type === "other" ? NO_VALUE : holderTypeLabel(d.type)}
                    </TableTd>
                    <TableTd className="text-right numbers">{formatFull(d.size, "count")}</TableTd>
                    <TableTd className="text-right numbers">
                      {d.type === "lp" ? NO_VALUE : formatFull(d.staked, "count")}
                    </TableTd>
                    <TableTd className="whitespace-nowrap text-right numbers">
                      {d.type === "lp" ? <Trans>In liquidity</Trans> : formatFull(d.size - d.staked, "count")}
                    </TableTd>
                    <TableTd className="text-right numbers">{formatShare((d.size / supply) * 100)}</TableTd>
                  </TableTr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </div>
    </Card>
  );
}

/* ---------------- treasury ---------------- */
function treasuryKpiItems(holdings: TreasuryHoldings | undefined): StatItem[] {
  const usd = (value: (h: TreasuryHoldings) => number) => holdings && formatFull(value(holdings), "usd");
  return [
    { k: t`Total treasury`, v: usd((h) => h.total) },
    { k: t`Excluding GMX token`, v: usd((h) => h.total - h.byAsset.gmx) },
    { k: t`Stablecoins`, v: usd((h) => h.byAsset.stable) },
  ];
}

function TreasuryKpiRow() {
  const { data } = useStatsPageChart("treasury-holdings");
  return <StatRow items={treasuryKpiItems(data)} />;
}

export function TreasuryKpis() {
  return (
    <CardBoundary id="treasuryKpis">
      <TreasuryKpiRow />
    </CardBoundary>
  );
}

/** A part of a whole: its share as a figure and a bar. With a value, that is the main figure; a detail goes under the bar. */
function ShareRow({
  label,
  color,
  share,
  value,
  detail,
}: {
  label: string;
  color: string;
  share: number;
  value?: string;
  detail?: string;
}) {
  const barStyle = useMemo(() => ({ width: share + "%", background: color }), [share, color]);
  return (
    <div className="flex flex-col gap-6">
      <div className="text-body-medium flex items-center justify-between gap-12">
        <span className="flex items-center gap-8 text-typography-secondary">
          <Dot color={color} />
          {label}
        </span>
        <span className="flex items-baseline gap-6 numbers">
          <span className="font-medium">{value ?? formatShare(share)}</span>
          {value ? <span className="text-body-small text-typography-secondary">{formatShare(share)}</span> : null}
        </span>
      </div>
      <div className="h-6 overflow-hidden rounded-full bg-slate-800">
        {/* a part too small for its bar stays visible as a dot */}
        <div className={cx("h-full rounded-full", { "min-w-6": share > 0 })} style={barStyle} />
      </div>
      {detail ? (
        <span className="text-body-small !whitespace-normal text-right text-typography-secondary numbers">
          {detail}
        </span>
      ) : null}
    </div>
  );
}

export function HoldingsCard() {
  const { data: treasuryHoldings, state: dataState } = useStatsPageChart("treasury-holdings");
  const [group, setGroup] = useState("asset");
  const fadeRef = useFadeIn<HTMLDivElement>(group);
  const groups = getTreasuryGroups();
  const g = groups.find((x) => x.id === group) ?? groups[0];
  // the largest holding first
  const rows = g.series
    .map((s) => ({ a: s, v: s.parts.reduce((sum, part) => sum + (treasuryHoldings?.byAsset[part] ?? 0), 0) }))
    .filter((r) => r.v > 0)
    .sort((a, b) => b.v - a.v);
  const total = rows.reduce((sum, r) => sum + r.v, 0);
  const time = treasuryHoldings ? formatSnapshotTime(treasuryHoldings.asOf) : NO_VALUE;
  return (
    <Card>
      <CardHead
        title={t`Holdings`}
        note={t`As of ${time} (UTC), refreshed every 10 minutes.` + " " + getTreasuryNote()}
        tools={
          <Segmented
            label={t`Group by`}
            options={groups.map((x) => ({ id: x.id, label: x.label }))}
            value={group}
            onChange={setGroup}
          />
        }
      />
      {dataState === "ready" ? (
        <div ref={fadeRef} className="flex flex-col gap-16 pt-4">
          {rows.map((r) => (
            <ShareRow
              key={r.a.key}
              label={r.a.label}
              color={r.a.color}
              share={(r.v / total) * 100}
              value={formatCompact(r.v, "usd", 2)}
            />
          ))}
        </div>
      ) : (
        <StatsStatus state={dataState} className="min-h-[200px]" />
      )}
    </Card>
  );
}

/* ---------------- GMX token ---------------- */
const GMX_TOKEN_DOCS_URL = "https://docs.gmx.io/docs/tokenomics/gmx-token/";

const formatGmxPrice = (price: number) => formatUsd(numberToBigint(price, USD_DECIMALS))!;

const FIGURE_TITLE = "text-body-small font-medium text-typography-secondary";
/** A size smaller below 375px, so the three figures also fit side by side on the smallest phones. */
const TOKEN_FIGURE = "text-h2 numbers max-[374px]:text-20";

/** Room for the half of the top and bottom price that is outside the chart. */
const PRICE_MARGIN = { top: 5, right: 0, bottom: 5, left: 0 };
/** Fits "$10.00". */
const PRICE_SCALE_WIDTH = 44;
/** The prices start at the card's left edge, like the text above them. */
const PRICE_TICK = { ...AXIS_TICK, textAnchor: "start", dx: 8 - PRICE_SCALE_WIDTH };
/** Without room after it, the last day would react to the pointer in the chart's last pixel only. */
const PRICE_AXIS_PADDING = { right: 6 };

/** Three even prices with the whole line between them, rounded to 10 cents: the chart's bottom, middle and top. */
function getPriceScale(points: GmxPricePoint[]) {
  const dimes = points.map((point) => point.price * 10);
  const bottom = Math.floor(Math.min(...dimes));
  const half = Math.max(1, Math.ceil((Math.max(...dimes) - bottom) / 2));
  const ticks = [bottom, bottom + half, bottom + 2 * half].map((value) => value / 10);
  return { ticks, domain: [ticks[0], ticks[2]] };
}

function GmxPriceChart({ token }: { token: GmxTokenSnapshot | undefined }) {
  const { data: history, state } = useGmxPriceHistory(DAILY_VIEW_DAYS);
  // the last day ends on the price the card shows, when that is from the same day
  const points = useMemo(() => {
    if (!history || !token) return history;
    const last = history[history.length - 1];
    const isSameDay = last.d === Math.floor(token.asOf / SECONDS_IN_DAY) * SECONDS_IN_DAY;
    return isSameDay ? [...history.slice(0, -1), { ...last, price: token.price }] : history;
  }, [history, token]);

  if (!points) return <StatsStatus state={state} className="absolute inset-0 overflow-hidden" />;

  const { ticks, domain } = getPriceScale(points);
  return (
    // the hover dot at the highest and lowest price shows past the chart's own box
    <div className="absolute inset-0 [&_.recharts-surface]:overflow-visible">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={PRICE_MARGIN}>
          <CartesianGrid {...GRID_PROPS} />
          <XAxis dataKey="d" hide padding={PRICE_AXIS_PADDING} />
          <YAxis
            domain={domain}
            ticks={ticks}
            interval={0}
            tickFormatter={formatGmxPrice}
            tick={PRICE_TICK}
            axisLine={false}
            tickLine={false}
            width={PRICE_SCALE_WIDTH}
          />
          <Tooltip
            cursor={LINE_CURSOR}
            isAnimationActive={false}
            wrapperStyle={TOOLTIP_WRAPPER_STYLE}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as GmxPricePoint;
              return (
                <ChartTip head={formatPeriod(point.d, "D", true)}>
                  <ChartTipRow label={t`Price`} value={formatGmxPrice(point.price)} />
                </ChartTip>
              );
            }}
          />
          <Line
            dataKey="price"
            type="monotone"
            stroke={CHART_COLORS.s1}
            strokeWidth={2}
            dot={false}
            activeDot={ACTIVE_DOT}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** What the GMX token is for, its figures and price chart, and the app's Buy GMX dialog, opened over the page. */
function GmxTokenCard() {
  const { data: token } = useStatsPageChart("gmx-token");
  const [isBuyGmxModalVisible, setIsBuyGmxModalVisible] = useState(false);
  const openBuyGmxModal = useCallback(() => setIsBuyGmxModalVisible(true), []);

  return (
    <Card>
      <div className="flex grow flex-col gap-20 max-md:gap-16">
        <div className="flex flex-col gap-6">
          <h3 className={CARD_TITLE}>GMX</h3>
          {/* text-balance keeps the link off a line of its own; 3px lower, it stands on the sentence's line */}
          <p className="text-body-medium text-balance text-typography-secondary">
            <Trans>
              Governance token of the protocol. 27% of protocol fees buy back GMX for stakers.{" "}
              <ExternalLink
                href={GMX_TOKEN_DOCS_URL}
                variant="icon"
                className="text-body-small align-[-3px] font-medium text-typography-primary"
              >
                Read more
              </ExternalLink>
            </Trans>
          </p>
        </div>
        <div className="flex grow flex-col gap-16 max-md:gap-12">
          {/* shared rows keep the figures on one line when a title wraps; the columns are as wide as the figures from
              the start, so nothing moves when these arrive */}
          <div
            className={cx(
              "grid grid-flow-col grid-cols-[minmax(72px,auto)_minmax(88px,auto)_auto] grid-rows-[auto_auto] items-baseline justify-start gap-x-24 gap-y-4",
              "max-[374px]:grid-cols-[minmax(56px,min-content)_minmax(74px,min-content)_minmax(86px,min-content)] max-[374px]:justify-between max-[374px]:gap-x-8"
            )}
          >
            <InfoTitle
              title={t`Price`}
              note={t`The chart shows the price at the end of each day, last 180 days`}
              className={FIGURE_TITLE}
            />
            <span className={TOKEN_FIGURE}>{token ? formatGmxPrice(token.price) : NO_VALUE}</span>
            <span className={FIGURE_TITLE}>{t`Total supply`}</span>
            <span className={TOKEN_FIGURE}>{token ? formatCompact(token.supply, "count", 2) : NO_VALUE}</span>
            <span className={FIGURE_TITLE}>{t`Market cap`}</span>
            <span className={TOKEN_FIGURE}>{token ? formatCompact(token.marketCap, "usd", 2) : NO_VALUE}</span>
          </div>
          {/* says what the line is: the price at the end of each day, last 180 days */}
          <div className="mt-8 flex grow flex-col gap-8">
            <span className="text-body-small text-typography-secondary">{t`Price, last 180 days`}</span>
            <div className="relative min-h-[104px] grow">
              <GmxPriceChart token={token} />
            </div>
          </div>
          <Button variant="primary" className="w-full justify-center" onClick={openBuyGmxModal}>
            {t`Buy GMX`}
          </Button>
        </div>
      </div>
      <BuyGmxModal isVisible={isBuyGmxModalVisible} setIsVisible={setIsBuyGmxModalVisible} />
    </Card>
  );
}

/** The GMX pools the page has always shown, in their order. Any other pool in the data follows them. */
const LIQUIDITY_VENUES = ["Uniswap", "TraderJoe", "GMX V2"];

/** How the GMX supply splits. Without a price, the amounts are in GMX only. */
function GmxSupplyRows({ data, price }: { data: GmxDistribution; price: number | undefined }) {
  const { supply, staked, notStaked, liquidity } = data;
  const share = (gmx: number) => (supply ? (gmx / supply) * 100 : 0);
  const amount = (gmx: number) =>
    (price === undefined ? "" : formatCompact(gmx * price, "usd", 2) + " · ") + formatCompact(gmx, "count", 2) + " GMX";
  const inLiquidity = Object.values(liquidity).reduce((sum, gmx) => sum + gmx, 0);
  // no-break spaces inside a pool: a line that is too long breaks between two of them
  const venues = [...new Set([...LIQUIDITY_VENUES, ...Object.keys(liquidity)])]
    .map((venue) => (venue + " " + formatShare(share(liquidity[venue] ?? 0))).replace(/ /g, "\u00a0"))
    .join("\u00a0· ");
  return (
    <div className="flex flex-col gap-24 pt-12">
      <ShareRow label={t`Staked`} color={CHART_COLORS.staked} share={share(staked)} detail={amount(staked)} />
      <ShareRow
        label={t`Not staked`}
        color={CHART_COLORS.notStaked}
        share={share(notStaked)}
        detail={amount(notStaked)}
      />
      <ShareRow label={t`In liquidity`} color={CHART_COLORS.lp} share={share(inLiquidity)} detail={venues} />
    </div>
  );
}

function GmxDistributionCard() {
  const { data, state } = useStatsPageChart("gmx-distribution");
  const { data: token } = useStatsPageChart("gmx-token");
  return (
    <Card>
      <CardHead title={t`GMX distribution`} note={t`Share of total supply, Arbitrum and Avalanche`} />
      {data ? (
        <GmxSupplyRows data={data} price={token?.price} />
      ) : (
        // as tall as the rows, so nothing moves when they arrive
        <StatsStatus state={state} className="min-h-[215px] grow" />
      )}
    </Card>
  );
}

/** The top of the GMX token section: the token, and how its supply splits. */
export function GmxTokenTop() {
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <CardBoundary id="gmxToken">
        <GmxTokenCard />
      </CardBoundary>
      <CardBoundary id="gmxDistribution">
        <GmxDistributionCard />
      </CardBoundary>
    </div>
  );
}

/* ---------------- buyback ---------------- */
const BUYBACK_GRAINS: Grain[] = ["M", "Y"];

function BuybackMetric({ label, note, value, sub }: { label: string; note: string; value: string; sub?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <InfoTitle title={label} note={note} className="text-body-small font-medium text-typography-secondary" />
      <div className="flex flex-wrap items-baseline gap-x-8">
        <span className="text-h2 numbers">{value}</span>
        {sub ? <span className="text-14 font-medium text-typography-secondary numbers">{sub}</span> : null}
      </div>
    </div>
  );
}

/**
 * Laid out like the old Stats page's buyback dashboard, without its title: the totals, then GMX bought per period and
 * the running total. The chart and the GMX bought come from gmx-buyback; the USD value and the rate also need the GMX
 * price and supply (gmx-token), and show a dash without them.
 */
export function BuybackCard() {
  const buyback = useStatsPageChart("gmx-buyback");
  const { data: gmxToken } = useStatsPageChart("gmx-token");
  const { isMobile } = useBreakpoints();
  const [grain, setGrain] = useState<Grain>("M");
  const motion = useChartMotion();
  const fadeRef = useFadeIn<HTMLDivElement>(grain);
  const data = buyback.data;
  const rows = useMemo(() => {
    if (!data) return [];
    const series = [
      { key: "v", arr: data.series.gmx },
      { key: "usd", arr: data.series.usd },
    ];
    const r = aggregate(data.axis, series, "flow", grain, 0) as OvRow[];
    let cum = 0;
    let cumUsd = 0;
    for (const x of r) {
      cum += x.v;
      cumUsd += x.usd ?? 0;
      x.cum = cum;
      x.cumUsd = cumUsd;
    }
    return r;
  }, [data, grain]);
  const dataState = buyback.state;
  const total = data ? sumOf(data.series.gmx) : undefined;
  const rate = data && gmxToken ? buybackAnnualizedRate(data.axis, data.series.gmx, gmxToken.supply) : undefined;
  const barLabel = grain === "Y" ? t`Yearly bought` : t`Monthly bought`;
  return (
    <div className="lg:col-span-2">
      <AppCard>
        <AppCardSection>
          <div className="flex flex-wrap items-start justify-between gap-12">
            <div className="flex gap-28 max-md:flex-col max-md:gap-12">
              <BuybackMetric
                label={t`Total bought GMX`}
                note={t`Total amount of GMX bought back since tracking began. The USD value is based on the current GMX price.`}
                value={total !== undefined ? formatFull(total, "gmx") : NO_VALUE}
                sub={total !== undefined && gmxToken ? `(${formatFull(total * gmxToken.price, "usd")})` : undefined}
              />
              <BuybackMetric
                label={t`Annualized rate`}
                note={t`Estimated yearly buyback rate. At the recent average pace, GMX buybacks would equal this percentage of total GMX supply over one year. This is a protocol-wide buyback metric, not a personal staking APR.`}
                value={
                  rate !== undefined
                    ? formatPercentage(BigInt(Math.round(rate * 10_000)), { displayDecimals: 2 })!
                    : NO_VALUE
                }
              />
            </div>
            <Segmented
              label={t`Granularity`}
              options={grainOptions(BUYBACK_GRAINS).filter((o) => !o.disabled)}
              value={grain}
              onChange={setGrain}
            />
          </div>
        </AppCardSection>
        <AppCardSection>
          <div className="flex flex-wrap items-center justify-between gap-8">
            <div className="-mx-8 flex flex-wrap gap-4">
              <span className="px-8">
                <LegendChip label={barLabel} color={CHART_COLORS.s1} />
              </span>
              <span className="px-8">
                <LegendChip label={t`Cumulative`} color={CHART_COLORS.muted} />
              </span>
            </div>
            <InfoTitle
              title={t`USD estimate`}
              note={t`USD values are estimated using each day's closing GMX price. Actual buyback execution amounts may differ due to execution timing, conversions, and price movements.`}
              className="text-body-small font-medium text-typography-secondary"
            />
          </div>
          <div ref={fadeRef}>
            {dataState === "ready" ? (
              <OvBarChart
                view={rows}
                grain={grain}
                height={isMobile ? 260 : 300}
                unit="gmx"
                animate={motion.animate}
                cumulative
                barLabel={barLabel}
              />
            ) : (
              <StatsStatus state={dataState} className={isMobile ? "h-[260px]" : "h-[300px]"} />
            )}
          </div>
        </AppCardSection>
      </AppCard>
    </div>
  );
}

/* ---------------- fee flow (sankey) ---------------- */
const FEE_TYPE_KEYS: FeeType[] = ["oc", "borrow", "liq", "swap"];

function feeTypeLabel(type: FeeType) {
  switch (type) {
    case "oc":
      return t`Position fees`;
    case "borrow":
      return t`Borrowing fees`;
    case "liq":
      return t`Liquidation fees`;
    default:
      return t`Swap fees`;
  }
}

const FLOW_OUTPUT_KEYS: FeeFlowOutput[] = ["lp", "referrals", "stakers", "treasury", "chainlink", "gt"];

function flowOutputLabel(key: FeeFlowOutput) {
  switch (key) {
    case "lp":
      return t`LPs (GM pools)`;
    case "referrals":
      return t`Referral rebates`;
    case "stakers":
      return t`GMX buyback`;
    case "treasury":
      return t`Treasury`;
    case "chainlink":
      return "Chainlink";
    default:
      return t`GT buyback`;
  }
}
/** Destinations named without the chain in front: the buybacks name their token (GMX on EVM, GT on Solana). */
const OUTPUTS_NAMING_THEIR_CHAIN: FeeFlowOutput[] = ["stakers", "gt"];

const SANKEY_MARGIN = { top: 44, right: 190, bottom: 20, left: 200 };

type FlowGrain = "M" | "Q" | "Y" | "All";
type FlowNodeT = {
  key: string;
  name: string;
  side: "in" | "mid" | "out";
  /** For an output: where the money goes. */
  out?: FeeFlowOutput;
  color?: string;
  chain?: ChainKey;
  by?: Partial<Record<ChainKey, number>>;
  v: number;
};
/** What a Sankey node or link holds; Recharts hands it to the tooltip one level down, as payload.payload. */
type SankeyDatum = Partial<FlowNodeT> & { source?: FlowNodeT; target?: FlowNodeT; value?: number };

/** The sum of a daily array over one period (g, b), or over all days. */
function periodSum({ axis }: FeeFlow, a: DailyValues, g: FlowGrain, b: number | null) {
  let sum = 0;
  for (let i = 0; i < axis.n; i++) if (g === "All" || bucketStart(axis.days[i], g as Grain) === b) sum += a[i];
  return sum;
}

/**
 * The period's flow: every chain's fees by type go into "Total fees", which splits into each chain's own destinations
 * (EVM first). The Treasury gets money from both chains: it is one destination between them, fed by one link per
 * chain. Treasury reserves (treasury money spent on GT buybacks beyond the fees, not a fee) go straight to the GT
 * buyback, so "Total fees" stays fees only and every node still balances. Links carry their chain's colour.
 */
function buildFlow(data: FeeFlow, g: FlowGrain, b: number | null) {
  const { inputs, outputs } = data;
  const sum = (a: DailyValues) => periodSum(data, a, g, b);
  const byChain = {} as Record<ChainKey, number>;
  const reserves = {} as Record<ChainKey, number>;
  const feeInputs: FlowNodeT[] = [];
  const reserveInputs: FlowNodeT[] = [];
  for (const c of CHAINS) {
    byChain[c.key] = 0;
    for (const k of FEE_TYPE_KEYS) {
      const v = sum(inputs[c.key][k]);
      byChain[c.key] += v;
      if (v > 0)
        feeInputs.push({
          key: c.key + ":" + k,
          name: c.label + " · " + feeTypeLabel(k),
          side: "in",
          chain: c.key,
          color: c.color,
          v,
        });
    }
    reserves[c.key] = sum(inputs[c.key].reserves);
    if (reserves[c.key] > 0)
      reserveInputs.push({
        key: c.key + ":reserves",
        name: c.label + " · " + t`Treasury reserves`,
        side: "in",
        chain: c.key,
        color: c.color,
        v: reserves[c.key],
      });
  }
  const total = byChain.evm + byChain.sol;
  const ownOutputs = (c: (typeof CHAINS)[number]) =>
    FLOW_OUTPUT_KEYS.filter((o) => o !== "treasury").map((o): FlowNodeT => {
      const v = sum(outputs[c.key][o]);
      const label = flowOutputLabel(o);
      const name = OUTPUTS_NAMING_THEIR_CHAIN.includes(o) ? label : c.label + " · " + label;
      return { key: c.key + ":" + o, out: o, name, side: "out", chain: c.key, color: c.color, by: { [c.key]: v }, v };
    });
  const treasury: FlowNodeT = {
    key: "treasury",
    out: "treasury",
    name: flowOutputLabel("treasury"),
    side: "out",
    by: {},
    v: 0,
  };
  for (const c of CHAINS) {
    const x = sum(outputs[c.key].treasury);
    if (x > 0) {
      treasury.by![c.key] = x;
      treasury.v += x;
    }
  }
  const [first, ...others] = CHAINS;
  const outs = [...ownOutputs(first), treasury, ...others.flatMap(ownOutputs)].filter((o) => o.v > 0);
  // the part of an output that comes from the fees: the GT buyback without the treasury reserves
  const fromFees = (node: FlowNodeT) => {
    if (node.out !== "gt") return { v: node.v, by: node.by! };
    const by: Partial<Record<ChainKey, number>> = {};
    let v = 0;
    for (const c of CHAINS)
      if (node.by?.[c.key] !== undefined) {
        by[c.key] = node.by[c.key]! - reserves[c.key];
        v += by[c.key]!;
      }
    return { v, by };
  };
  // a chain's treasury reserves go to the GT buyback it pays for
  const gtOf = (chain: ChainKey) => outs.findIndex((o) => o.out === "gt" && o.chain === chain);
  const mid: FlowNodeT = { key: "total", name: t`Total fees`, side: "mid", by: byChain, v: total };
  const nodes = [...feeInputs, ...reserveInputs, mid, ...outs];
  const m = feeInputs.length + reserveInputs.length;
  const links = [
    ...feeInputs.map((node, i) => ({ source: i, target: m, value: node.v, chain: node.chain, color: node.color })),
    ...reserveInputs.map((node, i) => {
      const gt = gtOf(node.chain!);
      return {
        source: feeInputs.length + i,
        target: gt >= 0 ? m + 1 + gt : m,
        value: node.v,
        chain: node.chain,
        color: node.color,
      };
    }),
    // one link per chain: two into the Treasury, EVM's first, so it arrives on top
    ...outs.flatMap((node, i) => {
      const parts = fromFees(node).by;
      return CHAINS.map((c) => ({
        source: m,
        target: m + 1 + i,
        value: parts[c.key] ?? 0,
        chain: c.key,
        color: c.color,
      }));
    }),
  ].filter((link) => link.value > 0);
  const rows = [
    ...feeInputs.map((node) => ({
      from: node.name,
      to: mid.name,
      v: node.v,
      by: { [node.chain!]: node.v } as Partial<Record<ChainKey, number>>,
    })),
    ...reserveInputs.map((node) => ({
      from: node.name,
      to: outs[gtOf(node.chain!)]?.name ?? flowOutputLabel("gt"),
      v: node.v,
      by: { [node.chain!]: node.v } as Partial<Record<ChainKey, number>>,
    })),
    ...outs.map((node) => ({ from: mid.name, to: node.name, ...fromFees(node) })).filter((row) => row.v > 0),
  ];
  return { nodes, links, total, byChain, rows };
}

function FlowNode(
  p: { x: number; y: number; width: number; height: number; payload: FlowNodeT & { value: number } },
  total: number,
  compact: boolean
) {
  const { x, y, width, height, payload } = p;
  const pct = total ? (payload.value / total) * 100 : 0;
  const val = formatCompact(payload.value, "usd", 2) + " · " + formatShare(pct);
  // a destination of both chains (the Treasury) shows each chain's part in its colour, EVM on top like its links
  const parts = payload.side === "out" ? CHAINS.filter((c) => (payload.by?.[c.key] ?? 0) > 0) : [];
  let rect: ReactNode = (
    <rect
      x={x}
      y={y}
      width={width}
      height={Math.max(1, height)}
      rx={2}
      fill={payload.color ?? "var(--color-slate-100)"}
    />
  );
  if (parts.length > 1) {
    let top = y;
    rect = parts.map((c) => {
      const h = (height * payload.by![c.key]!) / payload.v;
      const part = <rect key={c.key} x={x} y={top} width={width} height={Math.max(1, h)} fill={c.color} />;
      top += h;
      return part;
    });
  }
  if (payload.side === "mid")
    return (
      <g>
        {rect}
        <text
          x={x + width / 2}
          y={y - 24}
          textAnchor="middle"
          fontSize={13}
          fontWeight={500}
          fill="var(--color-typography-primary)"
        >
          {payload.name}
        </text>
        <text x={x + width / 2} y={y - 8} textAnchor="middle" fontSize={12} fill="var(--color-typography-secondary)">
          {formatCompact(payload.value, "usd", 2)}
        </text>
      </g>
    );
  const left = payload.side === "in";
  const tx = left ? x - 8 : x + width + 8;
  const anchor = left ? "end" : "start";
  return (
    <g>
      {rect}
      <text
        x={tx}
        y={y + height / 2 - 2}
        textAnchor={anchor}
        fontSize={compact ? 12 : 13}
        fontWeight={500}
        fill="var(--color-typography-primary)"
      >
        {payload.name}
      </text>
      <text x={tx} y={y + height / 2 + 14} textAnchor={anchor} fontSize={12} fill="var(--color-typography-secondary)">
        {val}
      </text>
    </g>
  );
}

function FlowLink(p: {
  sourceX: number;
  targetX: number;
  sourceY: number;
  targetY: number;
  sourceControlX: number;
  targetControlX: number;
  linkWidth: number;
  payload: { color?: string };
}) {
  const { sourceX, targetX, sourceY, targetY, sourceControlX, targetControlX, linkWidth, payload } = p;
  const c = payload?.color;
  return (
    <path
      d={`M${sourceX},${sourceY}C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
      fill="none"
      stroke={c || "var(--color-slate-500)"}
      strokeOpacity={c ? 0.3 : 0.45}
      strokeWidth={Math.max(1, linkWidth)}
    />
  );
}

const fromChain = (chainName: string) => t`From ${chainName}`;

function flowGrainOptions(): SegOption<FlowGrain>[] {
  return [
    { id: "M", label: t({ message: "M", comment: "Fee flow period button: one month" }), title: t`Month` },
    { id: "Q", label: t({ message: "Q", comment: "Fee flow period button: one quarter" }), title: t`Quarter` },
    { id: "Y", label: t({ message: "Y", comment: "Fee flow period button: one year" }), title: t`Year` },
    { id: "All", label: t`All`, title: t`All time` },
  ];
}

export function FeeFlowCard() {
  const { data, state: dataState } = useStatsPageChart("fee-flow");
  const ready = data !== undefined;
  const [g, setG] = useState<FlowGrain>("M");
  const [table, setTable] = useState(false);
  const periods = useMemo(() => {
    if (g === "All" || !data) return [];
    const out: number[] = [];
    let last: number | null = null;
    for (const day of data.axis.days) {
      const b = bucketStart(day, g);
      if (b !== last) {
        out.push(b);
        last = b;
      }
    }
    return out.reverse();
  }, [data, g]);
  const [sel, setSel] = useState<number | null>(null);
  const b = g === "All" ? null : sel !== null && periods.includes(sel) ? sel : periods[0] ?? null;
  const { i18n } = useLingui();
  // buildFlow translates the node and link labels with `t`, which the hook rule can't see: the locale rebuilds them
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const flow = useMemo(() => (data ? buildFlow(data, g, b) : undefined), [data, g, b, i18n.locale]);
  const fadeRef = useFadeIn<HTMLDivElement>(`${g}-${b}-${table}`);
  const sankeyData = useMemo(() => ({ nodes: flow?.nodes ?? [], links: flow?.links ?? [] }), [flow]);
  const total = flow?.total ?? 0;
  const pct = (v: number) => (total ? formatShare((v / total) * 100) : "–");
  const label = (x: number) => {
    const period = formatPeriod(x, g as Grain, true);
    return data && bucketEnd(x, g as Grain) > data.axis.end ? t`${period} (partial)` : period;
  };
  const totalText = ready ? formatCompact(total, "usd", 2) : NO_VALUE;
  const periodText = b === null ? t`all time` : label(b);
  return (
    <Card span2>
      <CardHead
        title={t`Fee flow`}
        note={t`Where every dollar of trading fees goes, coloured by chain: each chain's fees go to its own destinations, and the Treasury gets both. The LP, referral and fee-receiver parts are measured per order, so the shares change from period to period. Treasury reserves are treasury money spent on GT buybacks beyond the day's fees on Solana; they are not fees. Funding fees are excluded.`}
        eyebrow={t`${totalText} total fees · ${periodText}`}
        tools={
          <>
            {g !== "All" ? (
              <SelectDropdown
                label={t`Period`}
                options={periods.map((x) => ({ id: String(x), label: label(x) }))}
                value={String(b)}
                onChange={(v) => setSel(+v)}
              />
            ) : null}
            <Segmented
              label={t`Interval`}
              options={flowGrainOptions()}
              value={g}
              onChange={(x) => {
                setG(x);
                setSel(null);
              }}
            />
            <SegToggle icon="table" on={table} onToggle={() => setTable((x) => !x)} label={t`Table view`} />
          </>
        }
      />
      <div className="-mx-8 flex flex-wrap gap-4">
        {CHAINS.map((c) => (
          <span key={c.key} className="px-8">
            <LegendChip
              label={c.label}
              color={c.color}
              extra={
                flow ? (
                  <span className="text-typography-primary numbers">
                    {formatCompact(flow.byChain[c.key], "usd", 2)} · {pct(flow.byChain[c.key])}
                  </span>
                ) : null
              }
            />
          </span>
        ))}
      </div>
      <div ref={fadeRef} className="min-w-0">
        {!flow ? (
          <StatsStatus state={dataState} className="min-h-[320px]" />
        ) : table ? (
          <div className={SCROLL_TABLE}>
            <Table>
              <thead className="sticky top-0 z-[1] bg-slate-900">
                <TableTheadTr>
                  <TableTh>
                    <Trans>From</Trans>
                  </TableTh>
                  <TableTh>
                    <Trans>To</Trans>
                  </TableTh>
                  <TableTh className="!text-right">
                    <Trans>Amount</Trans>
                  </TableTh>
                  {CHAINS.map((c) => (
                    <TableTh key={c.key} className="!text-right">
                      {c.label}
                    </TableTh>
                  ))}
                  <TableTh className="!text-right">
                    <Trans context="Part of the total, in percent">Share</Trans>
                  </TableTh>
                </TableTheadTr>
              </thead>
              <tbody>
                {flow.rows.map((r, i) => (
                  <TableTr key={i}>
                    <TableTd className="whitespace-nowrap">{r.from}</TableTd>
                    <TableTd className="whitespace-nowrap">{r.to}</TableTd>
                    <TableTd className="whitespace-nowrap text-right numbers">{formatFull(r.v, "usd")}</TableTd>
                    {CHAINS.map((c) => (
                      <TableTd key={c.key} className="whitespace-nowrap text-right numbers">
                        {r.by[c.key] !== undefined ? formatFull(r.by[c.key]!, "usd") : "–"}
                      </TableTd>
                    ))}
                    <TableTd className="text-right numbers">{pct(r.v)}</TableTd>
                  </TableTr>
                ))}
              </tbody>
            </Table>
          </div>
        ) : total > 0 ? (
          <div className="-mx-16 overflow-x-auto px-16 md:mx-0 md:px-0">
            <div className="min-w-[760px]">
              <ResponsiveContainer width="100%" height={580}>
                <Sankey
                  data={sankeyData}
                  nodeWidth={12}
                  nodePadding={32}
                  iterations={32}
                  sort={false}
                  margin={SANKEY_MARGIN}
                  node={((p: never) => FlowNode(p, total, false)) as never}
                  link={((p: never) => FlowLink(p)) as never}
                >
                  <Tooltip
                    isAnimationActive={false}
                    wrapperStyle={TOOLTIP_WRAPPER_STYLE}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d: SankeyDatum = (payload[0].payload as { payload?: SankeyDatum })?.payload ?? {};
                      const link = d.source && d.target ? { source: d.source, target: d.target } : null;
                      const name = link
                        ? link.source.name + " → " + link.target.name
                        : d.name || String(payload[0].name);
                      const val = d.value ?? Number(payload[0].value);
                      // a node lists its chains (Total fees, Treasury); a link into the Treasury is one chain's part
                      const by = !link && d.by && Object.keys(d.by).length > 1 ? d.by : null;
                      const linkChain =
                        link?.target.side === "out" && !link.target.chain
                          ? CHAINS.find((c) => c.key === d.chain)
                          : undefined;
                      return (
                        <ChartTip head={name}>
                          <ChartTipRow
                            label={linkChain ? fromChain(linkChain.label) : t`Amount`}
                            color={linkChain?.color}
                            value={formatFull(val, "usd")}
                          />
                          {by
                            ? CHAINS.filter((c) => by[c.key] !== undefined).map((c) => (
                                <ChartTipRow
                                  key={c.key}
                                  label={fromChain(c.label)}
                                  color={c.color}
                                  value={formatFull(by[c.key]!, "usd")}
                                />
                              ))
                            : null}
                          <ChartTipRow total label={t`Share of total fees`} value={pct(val)} />
                        </ChartTip>
                      );
                    }}
                  />
                </Sankey>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <div className="text-body-medium py-12 text-typography-secondary">
            <Trans>No fees in this period.</Trans>
          </div>
        )}
      </div>
    </Card>
  );
}
