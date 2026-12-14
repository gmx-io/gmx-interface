import { getBase58Decoder, getBase58Encoder } from "@solana/kit";

import fixtures from "./__fixtures__/order-event-fixtures.json";

const encoder = getBase58Encoder();
const decoder = getBase58Decoder();

type FixtureCase = (typeof fixtures.cases)[number];
type FixtureEventLocation = Pick<FixtureCase["expectedEvents"][number], "outerIndex" | "innerIndex">;
type RecordedReceipt = FixtureCase["report"]["receipt"];
type RecordedInstruction = RecordedReceipt["meta"]["innerInstructions"][number]["instructions"][number];
type FixtureInstruction = Omit<RecordedInstruction, "accounts" | "programIdIndex"> & {
  accounts: number[];
  programIdIndex: number;
};
export type FixtureReceipt = Omit<RecordedReceipt, "slot" | "version" | "meta"> & {
  slot: bigint;
  version: number;
  meta: Omit<RecordedReceipt["meta"], "innerInstructions"> & {
    innerInstructions: { index: number; instructions: FixtureInstruction[] }[];
  };
};

export function readFixtureReceipt(index: number): FixtureReceipt {
  const stored = fixtures.cases[index].report.receipt;
  const { innerInstructions, ...meta } = stored.meta;
  return {
    ...stored,
    version: 0,
    slot: BigInt(stored.slot),
    transaction: structuredClone(stored.transaction),
    meta: {
      ...structuredClone(meta),
      innerInstructions: innerInstructions.map((group) => ({
        ...group,
        index: Number(group.index),
        instructions: group.instructions.map((ix) => ({
          ...ix,
          programIdIndex: Number(ix.programIdIndex),
          accounts: ix.accounts.map(Number),
        })),
      })),
    },
  };
}

export function readFixtureOrderCreation(index: number) {
  const { report, expectedEvents } = fixtures.cases[index];
  const { owner, order } = expectedEvents[0].decoded;
  return {
    signature: report.signature,
    slot: BigInt(report.receipt.slot),
    owner: owner!,
    orderAddresses: [order],
    receipt: readFixtureReceipt(index),
  };
}

export function getFixtureEventInstruction(receipt: FixtureReceipt, event: FixtureEventLocation) {
  const group = receipt.meta.innerInstructions.find(({ index }) => index === Number(event.outerIndex))!;
  return group.instructions[event.innerIndex];
}

export function mutateFixtureEvent({
  receipt,
  event,
  mutate,
}: {
  receipt: FixtureReceipt;
  event: FixtureEventLocation;
  mutate: (bytes: Uint8Array) => Uint8Array;
}) {
  const instruction = getFixtureEventInstruction(receipt, event);
  instruction.data = decoder.decode(mutate(encoder.encode(instruction.data).slice()));
}
