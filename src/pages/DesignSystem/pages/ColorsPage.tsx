import { type CSSProperties, Fragment, type ReactNode } from "react";

import { colors } from "config/colors";
import type { ColorTree, ColorValue } from "lib/generateColorConfig";

import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import Button from "components/Button/Button";
import { MarketClosedBadge } from "components/MarketClosedBadge/MarketClosedBadge";

import CalendarIcon from "img/ic_calendar.svg?react";
import CheckIcon from "img/ic_check.svg?react";
import CopyIcon from "img/ic_copy_stroke.svg?react";
import InfoCircleStrokeIcon from "img/ic_info_circle_stroke.svg?react";
import MoonIcon from "img/ic_moon.svg?react";
import PnlAnalysisIcon from "img/ic_pnl_analysis.svg?react";
import RepeatIcon from "img/ic_repeat.svg?react";
import SunIcon from "img/ic_sun.svg?react";
import WarnIcon from "img/ic_warn.svg?react";

import {
  DocsCard,
  DocsCards,
  DocsChangelog,
  DocsChangelogEntry,
  DocsCode,
  DocsRule,
  DocsRules,
  DocsSection,
  DocsSectionInfo,
} from "../DocsLayout";

// Colors page of the design system site (/ui/colors). Every value comes from src/config/colors.ts.

const SECTIONS = {
  text: { id: "colors-text", title: "Text colors", icon: PnlAnalysisIcon },
  palette: { id: "colors-palette", title: "Palette", icon: MoonIcon },
  textRules: { id: "colors-text-rules", title: "Text colors", icon: InfoCircleStrokeIcon },
  contrast: { id: "colors-contrast", title: "Contrast in light mode", icon: SunIcon },
  usage: { id: "colors-usage", title: "Usage", icon: CopyIcon },
  tokens: { id: "colors-tokens", title: "Text tokens", icon: PnlAnalysisIcon },
  beforeAfter: { id: "colors-before-after", title: "Before → after · light mode", icon: RepeatIcon },
} satisfies Record<string, DocsSectionInfo>;

type FlatColor = { name: string; light: string; dark: string; style: CSSProperties };

function isColorValue(value: ColorTree[string]): value is ColorValue {
  return "light" in value && "dark" in value;
}

function toFlat(name: string, value: ColorValue): FlatColor {
  return { name, light: value.light, dark: value.dark, style: { background: `var(--color-${name})` } };
}

function flatten(tree: ColorTree, prefix = ""): FlatColor[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const name = prefix ? `${prefix}-${key}` : key;
    return isColorValue(value) ? [toFlat(name, value)] : flatten(value, name);
  });
}

const PALETTE = Object.entries(colors as ColorTree).map(([group, value]) => ({
  group,
  colors: isColorValue(value) ? [toFlat(group, value)] : flatten(value, group),
}));

function Swatch({ color }: { color: FlatColor }) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div
        className="h-40 rounded-6 shadow-[inset_0_0_0_0.5px_rgb(var(--color-stroke-primary-raw))]"
        style={color.style}
      />
      <div className="text-body-small truncate font-medium">{color.name}</div>
      <div className="truncate font-mono text-12 text-typography-secondary">
        {color.light} · {color.dark}
      </div>
    </div>
  );
}

/**
 * Examples tab: the text colors in their real components, then every color of the palette.
 */
export function ColorsExamples() {
  return (
    <div className="flex flex-col gap-16">
      <DocsSection section={SECTIONS.text} flush>
        <DocsCards>
          <DocsCard label="blue-text">
            <span className="text-body-large font-medium text-blue-text">Read more</span>
          </DocsCard>
          <DocsCard label="green-text">
            <span className="text-body-large inline-flex items-center gap-4 font-medium text-green-text">
              <CheckIcon className="size-16" />
              +$1,240.50
            </span>
          </DocsCard>
          <DocsCard label="red-text">
            <span className="text-body-large font-medium text-red-text">-$312.08</span>
          </DocsCard>
          <DocsCard label="warning-text">
            <span className="text-body-large inline-flex items-center gap-4 text-warning-text">
              <WarnIcon className="size-16" />
              Price impact is high
            </span>
          </DocsCard>
          <DocsCard label="yellow-text">
            <MarketClosedBadge />
          </DocsCard>
          <DocsCard label="warning-text · yellow-text">
            <div className="w-full">
              <AlertInfoCard type="warning" hideClose>
                <div className="flex justify-between gap-4">
                  <div>High swap price impact</div>
                  <div className="font-medium text-yellow-text">-$45,169.43</div>
                </div>
              </AlertInfoCard>
            </div>
          </DocsCard>
          <DocsCard label="button-secondaryText">
            <Button variant="secondary" showExternalLinkArrow={false}>
              Cancel
            </Button>
          </DocsCard>
        </DocsCards>
      </DocsSection>
      <DocsSection section={SECTIONS.palette}>
        <div className="flex flex-col gap-24">
          {PALETTE.map(({ group, colors }) => (
            <div key={group} className="flex flex-col gap-12">
              <div className="text-body-medium uppercase text-typography-secondary">{group}</div>
              <div className="grid grid-cols-2 gap-16 md:grid-cols-4 xl:grid-cols-6">
                {colors.map((color) => (
                  <Swatch key={color.name} color={color} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </DocsSection>
    </div>
  );
}

const TEXT_RULES: DocsRule[] = [
  [
    "blue-text",
    "Links, selected filters and labels, info text, and the icons next to that text. Blue fills, borders and focus rings keep blue-300.",
  ],
  [
    "green-text · red-text",
    "Gains and losses, success and error text, toast and banner messages, and the icons next to that text. Fills, borders, bars and chart lines keep green-500 and red-500.",
  ],
  [
    "warning-text",
    "Warning text and warning icons on plain surfaces: panels, the page, rows, tooltips. Also the warning icon in a yellow box. Orange in light mode, yellow in dark mode, so it is named by its job, not its hue.",
  ],
  ["yellow-text", "Text on a yellow tint: the closed-market sign, the Frozen chip, the value in a yellow warning box."],
  [
    "button-secondaryText",
    "Only the label of the gray (secondary) button. Hovered and pressed labels turn primary. Other secondary text keeps typography-secondary.",
  ],
  [
    "Not for text",
    "blue-100, blue-300, green-100, green-300, green-500, red-100, red-400, red-500, yellow-300 and yellow-500 are for fills, borders and charts. The favorite star stays yellow-300.",
  ],
];

const CONTRAST_ROWS: [string, string, string][] = [
  ["blue-text", "6.21:1 on panels", "5.51:1 on the page, 5.08:1 on a blue tint"],
  ["green-text", "5.91:1 on panels", "5.24:1 on the page, 5.67:1 in a success toast, 4.65:1 on a green pill"],
  ["red-text", "6.18:1 on panels", "5.49:1 on the page, 5.14:1 in an error toast, 4.59:1 on a red pill"],
  ["warning-text", "4.03:1 on panels", "3.80:1 in the Execution details box, 3.44:1 as an icon in a yellow box"],
  ["yellow-text", "5.95:1 on the yellow tint", "4.83:1 on the closed-market sign"],
  ["button-secondaryText", "4.74:1 on the gray button", ""],
];

/**
 * Guidelines tab: which text color goes where, and the measured light-mode contrast.
 */
export function ColorsGuidelines() {
  return (
    <div className="flex flex-col gap-16">
      <DocsSection section={SECTIONS.textRules}>
        <DocsRules rules={TEXT_RULES} />
      </DocsSection>
      <DocsSection section={SECTIONS.contrast}>
        <div className="flex flex-col gap-16">
          <DocsRules
            rules={CONTRAST_ROWS.map(([token, main, other]) => [
              token,
              <Fragment key={token}>
                {main}
                {other && <span className="text-typography-secondary"> · {other}</span>}
              </Fragment>,
            ])}
          />
          <div className="text-body-medium text-typography-secondary">
            Small text aims for 4.5:1 and icons for 3:1. Every text color reaches 4.5:1 in light mode, except
            warning-text, which stays at 4.03:1 on panels by choice, to keep it orange. The dark mode values of these
            tokens are the same as before.
          </div>
        </div>
      </DocsSection>
    </div>
  );
}

const USAGE_CODE = `// Text colors are Tailwind classes
<a className="text-blue-text">Read more</a>
<span className="text-green-text">+$1,240.50</span>
<span className="text-red-text">-$312.08</span>
<span className="text-warning-text">Price impact is high</span>
<span className="rounded-full bg-yellow-300/20 px-6 text-yellow-text">Market closed</span>

// A warning line with its icon on a panel
<AlertInfo type="warning" textColor="text-warning-text">
  Could not refresh open positions
</AlertInfo>

// The same colors in SCSS
.my-warning {
  color: var(--color-warning-text);
}`;

const TEXT_TOKENS = ["blue-text", "green-text", "red-text", "warning-text", "yellow-text", "button-secondaryText"];
const FLAT = PALETTE.flatMap((group) => group.colors);

function TokensTable() {
  return (
    <div className="overflow-x-auto">
      <table className="text-body-large w-full min-w-[640px] border-collapse text-left">
        <thead>
          <tr className="text-body-medium uppercase text-typography-secondary">
            <th className="w-[200px] pb-8 pr-16 font-normal">Token</th>
            <th className="pb-8 pr-16 font-normal">Class · CSS variable</th>
            <th className="w-[110px] pb-8 pr-16 font-normal">Light</th>
            <th className="w-[110px] pb-8 font-normal">Dark</th>
          </tr>
        </thead>
        <tbody>
          {TEXT_TOKENS.map((name) => {
            const color = FLAT.find((item) => item.name === name);
            return (
              <tr key={name} className="border-t-1/2 border-slate-600 align-top">
                <td className="py-10 pr-16 font-mono text-15">{name}</td>
                <td className="py-10 pr-16 font-mono text-15 text-typography-secondary">
                  {name === "button-secondaryText" ? "Button variant=secondary" : `text-${name}`} · --color-{name}
                </td>
                <td className="py-10 pr-16 font-mono text-15">{color?.light}</td>
                <td className="py-10 font-mono text-15">{color?.dark}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Props tab: how to use the text colors, then their values.
 */
export function ColorsPropsReference() {
  return (
    <div className="flex flex-col gap-16">
      <DocsSection section={SECTIONS.usage} flush>
        <DocsCode code={USAGE_CODE} />
      </DocsSection>
      <DocsSection section={SECTIONS.tokens}>
        <TokensTable />
      </DocsSection>
    </div>
  );
}

const CHANGELOG: DocsChangelogEntry[] = [
  {
    id: "colors-v1-0",
    title: "v1.0 · Light mode text contrast",
    icon: CalendarIcon,
    date: "Dec 18, 2026",
    changes: [
      "New blue-text for links, selected labels and info text: 6.2:1 on panels in light mode (was 3.1:1).",
      "New green-text and red-text for text and the icons next to it: 5.9:1 and 6.2:1 on panels, 4.6:1 or more on the page, rows and tints (green was 3.8:1, red 4.2:1).",
      "Error and success toast messages use red-text and green-text: 5.1:1 and 5.7:1 (were 3.5:1 and 3.6:1). In dark mode they turn the standard red and green instead of the soft pink and mint. Red and green banner icons and links use them too, and the Contact support link in error toasts underlines on hover.",
      "Bright accents used as text (blue-100, green-300, red-400, yellow-500) move to blue-text, green-text, red-text and warning-text. They were 1.4:1 to 2.8:1.",
      "New warning-text for warning text on plain surfaces: orange in light mode, 4.0:1 on panels (yellow was 2.2:1).",
      "Values in yellow warning boxes use yellow-text (6.0:1). The warning icon in those boxes is warning-text (3.4:1).",
      "The gray button label has its own color, button-secondaryText: 4.7:1 on the gray button (was 3.8:1).",
      "The liquidation price in the Orders pop-up turns red under 24 hours, as intended. A missing class kept it orange.",
      "Fills, borders and chart colors don't change. In dark mode only the toast messages, the support link hover and the green, red and gold accents change.",
    ],
  },
];

// Light-mode values only: the change is in light mode. Old and new both come from src/config/colors.ts.
const LIGHT_PANEL_STYLE: CSSProperties = { background: colors.slate[900].light };

function lightText(color: string, background?: string): CSSProperties {
  return { color, background };
}

const BEFORE_AFTER: { label: string; before: CSSProperties; after: CSSProperties; sample: ReactNode }[] = [
  {
    label: "Link",
    before: lightText(colors.blue[300].light),
    after: lightText(colors.blue.text.light),
    sample: "Read more",
  },
  {
    label: "Gain",
    before: lightText(colors.green[500].light),
    after: lightText(colors.green.text.light),
    sample: "+$1,240.50",
  },
  {
    label: "Loss",
    before: lightText(colors.red[500].light),
    after: lightText(colors.red.text.light),
    sample: "-$312.08",
  },
  {
    label: "Warning",
    before: lightText(colors.yellow[300].light),
    after: lightText(colors.warning.text.light),
    sample: "Price impact is high",
  },
  {
    label: "Gray button",
    before: lightText(colors.typography.secondary.light, colors.button.secondary.light),
    after: lightText(colors.button.secondaryText.light, colors.button.secondary.light),
    sample: "Cancel",
  },
  {
    label: "Error toast",
    before: lightText(colors.red[100].light, colors.red[900].light),
    after: lightText(colors.red.text.light, colors.red[900].light),
    sample: "Order failed",
  },
];

function LightSample({ textStyle, sample }: { textStyle: CSSProperties; sample: ReactNode }) {
  return (
    <div className="rounded-8 p-8" style={LIGHT_PANEL_STYLE}>
      <span className="text-body-large inline-flex rounded-8 px-12 py-6 font-medium" style={textStyle}>
        {sample}
      </span>
    </div>
  );
}

/**
 * Changelog tab: what changed, then old and new light-mode text side by side.
 */
export function ColorsChangelog() {
  return (
    <div className="flex flex-col gap-16">
      <DocsChangelog entries={CHANGELOG} />
      <DocsSection section={SECTIONS.beforeAfter} flush>
        <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-x-16 gap-y-12 p-24 max-md:p-16">
          <span />
          <span className="text-body-medium text-typography-secondary">Before</span>
          <span className="text-body-medium font-medium text-typography-primary">After</span>
          {BEFORE_AFTER.map(({ label, before, after, sample }) => (
            <Fragment key={label}>
              <span className="text-body-medium text-typography-secondary">{label}</span>
              <LightSample textStyle={before} sample={sample} />
              <LightSample textStyle={after} sample={sample} />
            </Fragment>
          ))}
        </div>
      </DocsSection>
    </div>
  );
}
