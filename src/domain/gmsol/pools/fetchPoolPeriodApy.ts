import { GMSOL_GRAPHQL_URL } from "config/indexers";
import type { PoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import { HttpClient } from "sdk/utils/http/http";
import type { IHttp } from "sdk/utils/http/types";
import { numberToBigint } from "sdk/utils/numbers";

const DAY = 86400;
const BATCH_SIZE = 32;
function formatUtc(seconds: number) {
  return new Date(seconds * 1000).toISOString();
}

type Baseline = { timestamp: string; updateTime: string; fees: string; price: string };
type Current = { id: string; timestamp: string; fees: string };

export async function fetchGmsolPoolPeriodApy(
  {
    markets,
    glvs,
    period,
    now,
  }: {
    markets: readonly string[];
    glvs: readonly string[];
    period: Exclude<PoolsTimeRange, "7d">;
    now: number;
  },
  api: Pick<IHttp, "postJson"> = new HttpClient(GMSOL_GRAPHQL_URL)
): Promise<Record<string, bigint>> {
  const rates = await Promise.all([
    fetchRates(markets, false, period, now, api),
    fetchRates(glvs, true, period, now, api),
  ]);
  return Object.assign({}, ...rates);
}

async function fetchRates(
  mints: readonly string[],
  isGlv: boolean,
  period: Exclude<PoolsTimeRange, "7d">,
  now: number,
  api: Pick<IHttp, "postJson">
) {
  const rates: Record<string, bigint> = {};
  const days = period === "total" ? undefined : Number.parseInt(period, 10);
  const today = Math.floor(now / DAY) * DAY;
  const baselineDay = days === undefined ? undefined : today - days * DAY;
  const entity = isGlv ? "glvInfo" : "marketGmInfo";
  const token = isGlv ? "glvToken" : "marketToken";
  const fees = isGlv ? "feesPerGlv" : "feesPerGmForApy";
  const price = isGlv ? "glvPrice7d" : "gmPrice7d";
  for (let offset = 0; offset < mints.length; offset += BATCH_SIZE) {
    const batch = mints.slice(offset, offset + BATCH_SIZE);
    const mintVariables = batch.map((_, index) => `$mint${index}: String!`);
    const baselineFilter = baselineDay === undefined ? "" : ", timestamp_gte: $day, timestamp_lt: $nextDay";
    const baselineFields = batch.map(
      (_, index) => `b${index}: ${entity}Dailies(
        where: {${token}_eq: $mint${index}, ${price}_isNull: false, ${price}_not_eq: "0"${baselineFilter}},
        orderBy: [timestamp_ASC, id_ASC], limit: 1
      ) { timestamp updateTime fees: ${fees} price: ${price} }`
    );
    const declarations = ["$mints: [String!]!", ...mintVariables];
    if (baselineDay !== undefined) declarations.push("$day: DateTime!", "$nextDay: DateTime!");
    const result = await api.postJson<{
      data?: { current: Current[] } & Record<`b${number}`, Baseline[]>;
      errors?: unknown[];
    }>("", {
      query: `query PoolPeriodApy(${declarations.join(", ")}) {
        current: ${entity}s(where: {id_in: $mints}, limit: ${BATCH_SIZE}) { id timestamp fees: ${fees} }
        ${baselineFields.join("\n")}
      }`,
      variables: {
        mints: batch,
        ...Object.fromEntries(batch.map((mint, index) => [`mint${index}`, mint])),
        ...(baselineDay === undefined ? {} : { day: formatUtc(baselineDay), nextDay: formatUtc(baselineDay + DAY) }),
      },
    });
    const data = result.data;
    if (result.errors?.length || !Array.isArray(data?.current))
      throw new Error("Solana pool period APY is unavailable");
    for (const [index, mint] of batch.entries()) {
      const baselines = data[`b${index}`];
      if (!Array.isArray(baselines)) throw new Error("Solana pool fee baseline is unavailable");
      const current = data.current.find((row) => row.id === mint);
      const baseline = baselines[0];
      if (!current || !baseline) continue;
      const currentTime = Date.parse(current.timestamp) / 1000;
      const baselineTime = Date.parse(baseline.updateTime) / 1000;
      const baselineDate = Date.parse(baseline.timestamp) / 1000;
      if (
        ![currentTime, baselineTime, baselineDate].every(Number.isFinite) ||
        currentTime > now ||
        now - currentTime > 3600 ||
        baselineTime < baselineDate ||
        baselineTime >= baselineDate + DAY ||
        (baselineDay !== undefined && baselineDate !== baselineDay) ||
        baselineTime >= currentTime ||
        ![baseline.fees, current.fees, baseline.price].every((value) => /^\d+$/.test(value))
      )
        continue;
      const delta = BigInt(current.fees) - BigInt(baseline.fees);
      const denominator = BigInt(baseline.price);
      if (delta < 0n || denominator <= 0n) continue;
      const elapsedDays = (currentTime - baselineTime) / DAY;
      if (elapsedDays < (days === undefined ? 1 : days - 1)) continue;
      // Match GMTrade's compounding of the interval return. Only convert the dimensionless rate.
      const rate = Math.expm1((Math.log1p(Number(delta) / Number(denominator)) * 365) / elapsedDays);
      if (Number.isFinite(rate)) rates[mint] = numberToBigint(rate, 30);
    }
  }
  return rates;
}
