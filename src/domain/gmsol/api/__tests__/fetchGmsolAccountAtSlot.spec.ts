// @vitest-shared-worker
import { expect, it } from "vitest";

import { getAcceptedGmsolSnapshot } from "../GmsolAccountSlotTracker";

const olderThanRequested = "Solana response slot is older than the requested context slot";
const missingSlotHeader = "Missing or invalid X-Solana-Slot response header";

it.each`
  scenario                                      | requestedSlot | floor        | responseSlot | result        | message
  ${"first slotted snapshot"}                   | ${undefined}  | ${undefined} | ${0}         | ${"accepted"} | ${undefined}
  ${"same slot refresh"}                        | ${2}          | ${2}         | ${2}         | ${"accepted"} | ${undefined}
  ${"newer slot"}                               | ${2}          | ${2}         | ${3}         | ${"accepted"} | ${undefined}
  ${"older than its own request"}               | ${2}          | ${2}         | ${1}         | ${"rejected"} | ${olderThanRequested}
  ${"overtaken in flight"}                      | ${2}          | ${5}         | ${3}         | ${"outdated"} | ${undefined}
  ${"first read overtaken in flight"}           | ${undefined}  | ${5}         | ${3}         | ${"outdated"} | ${undefined}
  ${"overtaken and older than its own request"} | ${2}          | ${5}         | ${1}         | ${"rejected"} | ${olderThanRequested}
  ${"reaching a floor that rose in flight"}     | ${2}          | ${5}         | ${5}         | ${"accepted"} | ${undefined}
  ${"header missing after a slot"}              | ${2}          | ${2}         | ${undefined} | ${"rejected"} | ${missingSlotHeader}
  ${"header missing on first read"}             | ${undefined}  | ${undefined} | ${undefined} | ${"rejected"} | ${missingSlotHeader}
`("requires a verified Solana slot: $scenario", ({ requestedSlot, floor, responseSlot, result, message }) => {
  const commit = () => getAcceptedGmsolSnapshot({ requestedSlot, floor, responseSlot, response: "body" });
  if (result === "rejected") {
    expect(commit).toThrow(message);
  } else {
    expect(commit()).toEqual(result === "accepted" ? { data: "body", slot: responseSlot } : undefined);
  }
});
