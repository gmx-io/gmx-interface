// @vitest-shared-worker
import { describe, expect, it } from "vitest";

import type { EventData } from "config/events";
import type { UiFlags } from "domain/synthetics/uiFlags/useUiFlagsRequest";

import { getEventSortDate, getEventStartDate, isEventActiveByFlag, parseEventDate } from "./announcementsHelpers";

const flagEvent: EventData = {
  id: "test",
  type: "listing",
  title: "Test",
  description: "Body",
  endDate: "10 May 2026, 12:00",
  flagId: "f",
};

function flags(createdAt: string, enabled = true): UiFlags {
  return { f: { enabled, createdAt, updatedAt: createdAt } };
}

describe("getEventStartDate", () => {
  it("uses an explicit startDate over the flag createdAt", () => {
    const event = { ...flagEvent, startDate: "01 May 2026, 12:00" };
    expect(getEventStartDate(event, flags("2026-05-05T00:00:00.000Z"))).toEqual(parseEventDate("01 May 2026, 12:00"));
  });

  it("uses the flag createdAt when there is no explicit startDate", () => {
    expect(getEventStartDate(flagEvent, flags("2026-05-05T00:00:00.000Z"))).toEqual(
      new Date("2026-05-05T00:00:00.000Z")
    );
  });

  it("returns undefined when there is neither a startDate nor a flag createdAt", () => {
    expect(getEventStartDate(flagEvent, undefined)).toBeUndefined();
    expect(getEventStartDate(flagEvent, {})).toBeUndefined();
  });
});

describe("getEventSortDate", () => {
  it("returns the flag go-live date, not the endDate", () => {
    expect(getEventSortDate(flagEvent, flags("2026-05-05T00:00:00.000Z"))).toEqual(
      new Date("2026-05-05T00:00:00.000Z")
    );
  });

  it("falls back to endDate only when no start is resolvable", () => {
    expect(getEventSortDate(flagEvent, undefined)).toEqual(parseEventDate("10 May 2026, 12:00"));
  });

  it("uses an explicit startDate over the flag createdAt and endDate", () => {
    const event = { ...flagEvent, startDate: "01 May 2026, 12:00" };
    expect(getEventSortDate(event, flags("2026-05-05T00:00:00.000Z"))).toEqual(parseEventDate("01 May 2026, 12:00"));
  });
});

describe("isEventActiveByFlag", () => {
  it("is true only when the flag is enabled", () => {
    expect(isEventActiveByFlag(flagEvent, flags("x", true))).toBe(true);
    expect(isEventActiveByFlag(flagEvent, flags("x", false))).toBe(false);
    expect(isEventActiveByFlag(flagEvent, {})).toBe(false);
  });

  it("honors isActive for non-flag events", () => {
    const event = { ...flagEvent, flagId: undefined, startDate: "01 May 2026, 12:00" };
    expect(isEventActiveByFlag({ ...event, isActive: true }, undefined)).toBe(true);
    expect(isEventActiveByFlag({ ...event, isActive: false }, undefined)).toBe(false);
  });
});
