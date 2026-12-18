import { Trans } from "@lingui/macro";
import cx from "classnames";
import type { ReactNode } from "react";

import type { StatsPageChartState } from "domain/stats/statsPage/useStatsPageChart";

import ErrorBoundary from "components/Errors/ErrorBoundary";
import Loader from "components/Loader/Loader";

/**
 * Data state of a card or figure, from the documents it reads (useStatsPageChart).
 * - "ready": the data is shown.
 * - "loading": until its documents have answered. Figures show a dash and charts, tables and maps show the loader.
 * - "empty": a document failed or isn't published yet. Figures show a dash and charts say "No data available".
 */
export type StatsDataState = StatsPageChartState;

/** Shown instead of a figure until its data is ready. */
export const NO_VALUE = "—";

/** Shown instead of a chart, table or map until its data is ready. */
export function StatsStatus({ state, className }: { state: StatsDataState; className?: string }) {
  return (
    <div
      role="status"
      className={cx("text-body-medium flex items-center justify-center text-typography-secondary", className)}
    >
      {state === "loading" ? (
        <>
          <Loader />
          <span className="sr-only">
            <Trans>Loading...</Trans>
          </span>
        </>
      ) : (
        <Trans>No data available</Trans>
      )}
    </div>
  );
}

/**
 * One card's error boundary: a card that breaks shows the app's error block in its place, the rest of the page stays.
 * className goes on the error block only (grid placement, the same as the card's own).
 */
export function CardBoundary({
  id,
  wide,
  className,
  children,
}: {
  id: string;
  wide?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <ErrorBoundary
      id={`Stats-${id}`}
      variant="block"
      wrapperClassName={cx("rounded-8", { "lg:col-span-2": wide }, className)}
    >
      {children}
    </ErrorBoundary>
  );
}
