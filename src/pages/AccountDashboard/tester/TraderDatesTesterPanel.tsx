// Tester for the DES-93 design review (trader profile period buttons). Local only, never merged.
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { useHistory } from "react-router-dom";

import { useTheme } from "context/ThemeContext/ThemeContext";
import { dynamicActivate, locales, type Locale } from "lib/i18n";

import Button from "components/Button/Button";

import {
  TRADER_DATES_TESTER_PLACEHOLDER,
  isTraderDatesTesterAllowed,
  setTraderDatesTester,
  useTraderDatesTester,
  type TraderDatesTesterPosition,
  type TraderDatesTesterScenario,
} from "./traderDatesTester";

const SCENARIOS: TraderDatesTesterScenario[] = ["sample", "big", "empty", "loading", "live"];

const PRESETS: Record<TraderDatesTesterScenario, { label: string; hint: string }> = {
  sample: { label: "Sample data", hint: "A placeholder trader with a year and a half of sample trades" },
  big: { label: "Big numbers", hint: "The same trades at 25,000x: long volumes and PnL in every period" },
  empty: { label: "No trades", hint: "A trader with no trades yet: zeros in every period, empty chart" },
  loading: { label: "Loading", hint: "The data is still loading" },
  live: { label: "Live", hint: "Real data for the address in the link" },
};

const DEFAULT_POSITION_CLASSNAME = "bottom-16 right-16";
const EDGE = 8;
const CLICK_THRESHOLD = 4;

function clamp(position: TraderDatesTesterPosition, element: HTMLElement): TraderDatesTesterPosition {
  const maxX = Math.max(EDGE, window.innerWidth - element.offsetWidth - EDGE);
  const maxY = Math.max(EDGE, window.innerHeight - element.offsetHeight - EDGE);
  return { x: Math.min(Math.max(position.x, EDGE), maxX), y: Math.min(Math.max(position.y, EDGE), maxY) };
}

// Drag the Tester by its header or pill. onPointerUp returns true when the gesture was a click, not a drag.
function useDraggable(savedPosition: TraderDatesTesterPosition | undefined) {
  const elementRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{ pointerX: number; pointerY: number; startX: number; startY: number; moved: boolean }>();
  const [livePosition, setLivePosition] = useState<TraderDatesTesterPosition>();
  const position = livePosition ?? savedPosition;

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element || !savedPosition) return;
    const keepInView = () => {
      const next = clamp(savedPosition, element);
      if (next.x !== savedPosition.x || next.y !== savedPosition.y) setTraderDatesTester({ position: next });
    };
    keepInView();
    window.addEventListener("resize", keepInView);
    return () => window.removeEventListener("resize", keepInView);
  });

  const onPointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    const element = elementRef.current;
    if (!element || event.button !== 0) return;
    if ((event.target as HTMLElement).closest("[data-no-drag]")) return;
    const rect = element.getBoundingClientRect();
    dragRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      startX: rect.left,
      startY: rect.top,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }, []);

  const onPointerMove = useCallback((event: PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    const element = elementRef.current;
    if (!drag || !element) return;
    const dx = event.clientX - drag.pointerX;
    const dy = event.clientY - drag.pointerY;
    if (!drag.moved && Math.hypot(dx, dy) < CLICK_THRESHOLD) return;
    drag.moved = true;
    setLivePosition(clamp({ x: drag.startX + dx, y: drag.startY + dy }, element));
  }, []);

  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      dragRef.current = undefined;
      if (event.currentTarget.hasPointerCapture(event.pointerId))
        event.currentTarget.releasePointerCapture(event.pointerId);
      if (!drag) return false;
      if (drag.moved && livePosition) {
        setTraderDatesTester({ position: livePosition });
        setLivePosition(undefined);
      }
      return !drag.moved;
    },
    [livePosition]
  );

  const style: CSSProperties | undefined = position ? { left: position.x, top: position.y } : undefined;
  return {
    elementRef,
    style,
    positionClassName: position ? "" : DEFAULT_POSITION_CLASSNAME,
    isDragging: Boolean(livePosition),
    onPointerDown,
    onPointerMove,
    onPointerUp,
  };
}

export function TraderDatesTesterPanel() {
  const { scenario, isCollapsed, position } = useTraderDatesTester();
  const drag = useDraggable(position);
  const { setThemeMode } = useTheme();
  const history = useHistory();

  if (!isTraderDatesTesterAllowed) return null;

  const dragHandlers = { onPointerDown: drag.onPointerDown, onPointerMove: drag.onPointerMove };

  if (isCollapsed) {
    return createPortal(
      <button
        ref={(element) => {
          drag.elementRef.current = element;
        }}
        type="button"
        style={drag.style}
        className={`fixed z-[1100] flex touch-none select-none items-center gap-6 rounded-full border-1/2 border-slate-600 bg-slate-900 px-12 py-6 text-13 font-medium text-typography-primary hover:border-blue-300 ${drag.positionClassName} ${drag.isDragging ? "cursor-grabbing" : "cursor-grab"}`}
        title="Click to open, drag to move the local tester"
        {...dragHandlers}
        onPointerUp={(event) => {
          if (drag.onPointerUp(event)) setTraderDatesTester({ isCollapsed: false });
        }}
        onClick={(event) => {
          if (event.detail === 0) setTraderDatesTester({ isCollapsed: false });
        }}
      >
        Tester
        <span className="text-blue-300">· {PRESETS[scenario].label}</span>
      </button>,
      document.body
    );
  }

  return createPortal(
    <section
      ref={(element) => {
        drag.elementRef.current = element;
      }}
      style={drag.style}
      className={`fixed z-[1100] flex max-h-[70dvh] w-[320px] max-w-[calc(100vw-32px)] flex-col overflow-y-auto rounded-8 border-1/2 border-slate-600 bg-slate-900 text-13 shadow-lg ${drag.positionClassName}`}
      aria-label="Tester"
    >
      <div
        className={`flex touch-none select-none items-center justify-between gap-8 border-b border-slate-600 p-12 ${drag.isDragging ? "cursor-grabbing" : "cursor-grab"}`}
        title="Drag to move. Double-click to put it back in the corner."
        {...dragHandlers}
        onPointerUp={drag.onPointerUp}
        onDoubleClick={() => setTraderDatesTester({ position: undefined })}
      >
        <div className="min-w-0">
          <div className="text-14 font-medium text-typography-primary">Tester</div>
          <div className="truncate text-12 text-blue-300">{PRESETS[scenario].label}</div>
        </div>
        <div data-no-drag>
          <Button variant="ghost" size="small" onClick={() => setTraderDatesTester({ isCollapsed: true })}>
            Hide
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-12 p-12">
        <div className="flex flex-col gap-8">
          <div className="text-12 font-medium uppercase text-typography-secondary">Trader profile data</div>
          <div className="flex flex-wrap gap-6">
            {SCENARIOS.map((option) => (
              <Button
                key={option}
                variant={option === scenario ? "primary" : "secondary"}
                size="small"
                title={PRESETS[option].hint}
                onClick={() => setTraderDatesTester({ scenario: option })}
              >
                {PRESETS[option].label}
              </Button>
            ))}
          </div>
          <div className="text-12 text-typography-secondary">{PRESETS[scenario].hint}.</div>
          <button
            type="button"
            className="self-start text-12 text-blue-300 hover:text-typography-primary"
            onClick={() => history.push(`/traders/${TRADER_DATES_TESTER_PLACEHOLDER}?network=arbitrum&v=2`)}
          >
            Open the placeholder trader
          </button>
        </div>

        <div className="flex flex-col gap-8">
          <div className="text-12 font-medium uppercase text-typography-secondary">Theme</div>
          <div className="flex flex-wrap gap-6">
            <Button variant="secondary" size="small" onClick={() => setThemeMode("dark")}>
              Dark
            </Button>
            <Button variant="secondary" size="small" onClick={() => setThemeMode("light")}>
              Light
            </Button>
          </div>
        </div>

        <div className="flex flex-col gap-8">
          <div className="text-12 font-medium uppercase text-typography-secondary">Language</div>
          <div className="flex flex-wrap gap-6">
            {(Object.keys(locales) as Locale[])
              .filter((locale) => locale !== "pseudo")
              .map((locale) => (
                <Button key={locale} variant="secondary" size="small" onClick={() => dynamicActivate(locale)}>
                  {locales[locale]}
                </Button>
              ))}
          </div>
        </div>
      </div>
    </section>,
    document.body
  );
}
