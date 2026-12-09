/* eslint-disable no-console */
import { execFileSync } from "child_process";
import { beforeAll, describe, expect, it } from "vitest";

import { bigMath } from "sdk/utils/bigmath";
import type { MarketInfo } from "sdk/utils/markets/types";
import { expandDecimals, USD_DECIMALS } from "sdk/utils/numbers";

import { getRevertName, LIVE_STATE, loadParityContext, ParityContext, Scenario } from "./context";

export type ParityInput<Case> = { ctx: ParityContext; market: MarketInfo; testCase: Case };

type Value = bigint | boolean | undefined;

type KnownIssues<Case> = {
  reasons: string[];
  explain: (input: ParityInput<Case>) => { withAllFixes: Value; withNoFixes: Value; reasons: string[] };
};

/**
 * A field's known issues as a model of the field where each issue can be fixed. A differing case is explained when the
 * model with every fix matches the contract, the model with no fix matches the app, and the issue's fix changes the
 * model. A differing case explained by no issue fails the field, and an issue that explains no case fails as fixed
 */
export function knownIssues<Case, Fix extends string>(
  issues: { fix: Fix; reason: string }[],
  model: (input: ParityInput<Case>, isFixed: (fix: Fix) => boolean) => Value
): KnownIssues<Case> {
  return {
    reasons: issues.map((issue) => issue.reason),
    explain: (input) => {
      const withAllFixes = model(input, () => true);
      const withNoFixes = model(input, () => false);
      const reasons = issues
        .filter((issue) => model(input, (fix) => fix !== issue.fix) !== withAllFixes)
        .map((issue) => issue.reason);

      return { withAllFixes, withNoFixes, reasons };
    },
  };
}

type Field<Case> = {
  /** What a bigint difference is measured against, the contract value by default */
  bpsOf?: (input: ParityInput<Case>) => bigint;
  /** The bigint difference allowed, 0.001 bps by default */
  toleranceBps?: number | ((input: ParityInput<Case>) => number);
  /** A bigint difference allowed in the field's own units: the size of the rounding steps only the contract makes */
  toleranceUnits?: bigint | ((input: ParityInput<Case>) => bigint);
  /** Why the field differs from the contract, only in the cases the issues explain */
  knownIssues?: KnownIssues<Case>;
};

type ParitySpec<Case extends { label: string }, Out extends Record<string, Value>> = {
  markets: (market: MarketInfo) => boolean;
  cases: (market: MarketInfo, ctx: ParityContext) => Case[] | Promise<Case[]>;
  app: (input: ParityInput<Case>) => Out | Promise<Out>;
  contract: (input: ParityInput<Case>) => Promise<Out>;
  /** Two bigints compare by their difference in bps, anything else must be equal */
  fields: { [K in keyof Out]: Field<Case> };
  /**
   * Situations the chain state or a scenario must produce at least once. The cases only aim at them, so without this
   * a pair would pass silently when, say, no deposit on this block has positive impact or a scenario didn't apply
   */
  requiredCases?: {
    name: string;
    when: (input: ParityInput<Case>, app: Out) => boolean;
    /** Only cases in this scenario count, so live rows cannot stand in for a scenario that did not apply */
    scenario?: Scenario;
  }[];
  /** The pair runs on the live state and once more inside each scenario */
  scenarios?: Scenario[];
};

// The code a run measures, "-dirty" when it has uncommitted changes
const codeVersion = execFileSync("git", ["describe", "--always", "--dirty"], { encoding: "utf8" }).trim();

type Row = {
  state: string;
  market: string;
  case: string;
  field: string;
  diffBps: number;
  failure?: string;
  /** The reasons of the known issues that explain the failure */
  knownIssues?: string[];
};

const DEFAULT_TOLERANCE_BPS = 0.001;

export const usd = (value: number) => expandDecimals(value, USD_DECIMALS);

export function toBps(delta: bigint, base: bigint) {
  if (base === 0n) {
    return delta === 0n ? 0 : Infinity;
  }

  return Number((delta * 10n ** 8n) / bigMath.abs(base)) / 10_000;
}

const formatValue = (value: Value) => (value === undefined ? "none" : String(value));

const formatRow = (row: Row) => `${row.market} / ${row.case}: ${row.failure}`;

function compareField<Case>(field: Field<Case>, input: ParityInput<Case>, app: Value, contract: Value) {
  if (typeof app === "bigint" && typeof contract === "bigint") {
    const base = field.bpsOf ? field.bpsOf(input) : contract;
    const diffBps = toBps(app - contract, base);
    const toleranceBps =
      typeof field.toleranceBps === "function"
        ? field.toleranceBps(input)
        : field.toleranceBps ?? DEFAULT_TOLERANCE_BPS;

    const toleranceUnits =
      typeof field.toleranceUnits === "function" ? field.toleranceUnits(input) : field.toleranceUnits ?? 0n;
    const isWithinTolerance = Math.abs(diffBps) <= toleranceBps || bigMath.abs(app - contract) <= toleranceUnits;

    return isWithinTolerance ? { diffBps } : { diffBps, failure: `${diffBps} bps` };
  }

  if (app === contract) {
    return { diffBps: 0 };
  }

  return { diffBps: Infinity, failure: `the app says ${formatValue(app)}, the contract says ${formatValue(contract)}` };
}

function getExplainingIssues<Case>(
  field: Field<Case>,
  knownIssues: KnownIssues<Case>,
  input: ParityInput<Case>,
  app: Value,
  contract: Value
) {
  const { withAllFixes, withNoFixes, reasons } = knownIssues.explain(input);
  const fixedMatchesContract = !compareField(field, input, withAllFixes, contract).failure;
  const appMatchesUnfixed = !compareField(field, input, app, withNoFixes).failure;

  return fixedMatchesContract && appMatchesUnfixed ? reasons : [];
}

async function compareCase<Case extends { label: string }, Out extends Record<string, Value>>(
  spec: ParitySpec<Case, Out>,
  input: ParityInput<Case>
): Promise<{ app: Out; rows: Row[]; revert?: string }> {
  const row = { state: input.ctx.state, market: input.market.name, case: input.testCase.label };
  const fieldNames = Object.keys(spec.fields);
  const app = await spec.app(input);

  try {
    const contract = await spec.contract(input);
    const rows = fieldNames.map((field) => {
      const config = spec.fields[field];
      const comparison = compareField(config, input, app[field], contract[field]);
      const knownIssues =
        comparison.failure && config.knownIssues
          ? getExplainingIssues(config, config.knownIssues, input, app[field], contract[field])
          : undefined;

      return { ...row, field, ...comparison, knownIssues };
    });

    return { app, rows };
  } catch (error) {
    const revert = getRevertName(error);

    if (revert === undefined) {
      throw error;
    }

    // no rows: a revert is never a known difference
    return { app, rows: [], revert: `${row.state} / ${row.market} / ${row.case}: contract reverts with ${revert}` };
  }
}

async function loadInputs<Case extends { label: string }, Out extends Record<string, Value>>(
  spec: ParitySpec<Case, Out>,
  scenario: Scenario | undefined
) {
  const ctx = await loadParityContext(scenario);
  const markets = Object.values(ctx.marketsInfoData).filter(spec.markets);
  const inputsByMarket = await Promise.all(
    markets.map(async (market) => {
      const cases = await spec.cases(market, ctx);

      return cases.map((testCase) => ({ ctx, market, testCase }));
    })
  );

  return { ctx, markets, inputs: inputsByMarket.flat() };
}

async function runPair<Case extends { label: string }, Out extends Record<string, Value>>(
  name: string,
  spec: ParitySpec<Case, Out>,
  states: string[]
) {
  const runs = [];

  for (const scenario of [undefined, ...(spec.scenarios ?? [])]) {
    runs.push(await loadInputs(spec, scenario));
  }

  const inputs = runs.flatMap((run) => run.inputs);
  const results = await Promise.all(inputs.map((input) => compareCase(spec, input)));
  const rows = results.flatMap((result) => result.rows);
  const reverts = results.flatMap((result) => (result.revert ? [result.revert] : []));
  const requiredCases = (spec.requiredCases ?? []).map((requiredCase) => ({
    name: requiredCase.name,
    count: inputs.filter(
      (input, i) =>
        (requiredCase.scenario === undefined || input.ctx.state === requiredCase.scenario.name) &&
        requiredCase.when(input, results[i].app)
    ).length,
  }));
  const casesByState = Object.fromEntries(runs.map((run) => [run.ctx.state, run.inputs.length]));

  runs.forEach(({ ctx, markets, inputs }) =>
    console.log(
      `${name}, ${ctx.state}: code ${codeVersion}, block ${ctx.blockNumber}, ${markets.length} markets, ${inputs.length} cases`
    )
  );
  states.forEach((state) =>
    Object.entries(spec.fields).forEach(([field, config]) => {
      const failures = rows.filter((row) => row.state === state && row.field === field && row.failure);
      const maxBps = Math.max(0, ...failures.map((row) => Math.abs(row.diffBps)));

      if (failures.length > 0) {
        console.log(
          `${state} / ${field}: ${failures.length} of ${casesByState[state]} cases differ, max ${maxBps} bps`
        );
      }

      config.knownIssues?.reasons.forEach((reason) => {
        const count = failures.filter((row) => row.knownIssues?.includes(reason)).length;

        console.log(`${state} / ${field}: known issue in ${count} cases: ${reason}`);
      });
    })
  );
  reverts.forEach((revert) => console.log(revert));
  requiredCases.forEach((requiredCase) => console.log(`cases matching ${requiredCase.name}: ${requiredCase.count}`));
  console.table(
    [...rows]
      .sort((a, b) => Math.abs(b.diffBps) - Math.abs(a.diffBps))
      .slice(0, 20)
      .map(({ knownIssues, ...row }) => ({ ...row, knownIssues: knownIssues?.length }))
  );

  return { rows, reverts, requiredCases, casesByState };
}

export function parity<Case extends { label: string }, Out extends Record<string, Value>>(
  name: string,
  spec: ParitySpec<Case, Out>
) {
  const states = [LIVE_STATE, ...(spec.scenarios ?? []).map((scenario) => scenario.name)];

  describe(name, () => {
    let result: Awaited<ReturnType<typeof runPair>>;

    // a load or RPC error fails the whole pair, so an expected failure below can only come from a difference
    beforeAll(async () => {
      result = await runPair(name, spec, states);
    });

    states.forEach((state) =>
      Object.entries(spec.fields).forEach(([field, config]) => {
        const getFailures = () =>
          result.rows.filter((row) => row.state === state && row.field === field && row.failure);

        if (!config.knownIssues) {
          it(`${state} / ${field} matches the contract`, () => expect(getFailures().map(formatRow)).toEqual([]));
        } else {
          it(`${state} / ${field} matches the contract apart from its known issues`, () => {
            const unexplained = getFailures().filter((row) => row.knownIssues!.length === 0);

            expect(unexplained.map(formatRow)).toEqual([]);
          });
        }
      })
    );

    // in any state and field: an issue may show only in a scenario, or flip one field only near a threshold
    const reasons = new Set(Object.values(spec.fields).flatMap((config) => config.knownIssues?.reasons ?? []));
    reasons.forEach((reason) =>
      it(`still has the known issue: ${reason}`, () => {
        const explained = result.rows.filter((row) => row.knownIssues?.includes(reason));

        expect(explained.length).toBeGreaterThan(0);
      })
    );

    it("the contract reverts on no case", () => expect(result.reverts).toEqual([]));

    it("reaches every required case", () => {
      const emptyStates = states.filter((state) => !result.casesByState[state]).map((state) => `no cases: ${state}`);
      const missingCases = result.requiredCases
        .filter((requiredCase) => requiredCase.count === 0)
        .map((requiredCase) => `no case matches: ${requiredCase.name}`);

      expect([...emptyStates, ...missingCases]).toEqual([]);
    });
  });
}
