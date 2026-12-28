import type { ApiParameterPeriod } from "utils/rates/types";

export type PerformanceAnnualized = {
  address: string;
  entity: string;
  longTokenPerformance: string;
  shortTokenPerformance: string;
  uniswapV2Performance: string;
};

export type PerformanceSnapshot = {
  // unix seconds
  snapshotTimestamp: string;
  uniswapV2Performance: string;
};

export type PerformanceSnapshots = {
  address: string;
  entity: string;
  snapshots: PerformanceSnapshot[];
};

export type PerformanceParams = {
  period?: ApiParameterPeriod;
  address?: string;
};
