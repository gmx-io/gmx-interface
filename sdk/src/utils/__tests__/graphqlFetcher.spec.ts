import { beforeEach, describe, expect, it, vi } from "vitest";

import graphqlFetcher from "utils/graphqlFetcher";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock("cross-fetch", () => ({ default: mocks.fetch }));

function respond(status: number, body: unknown) {
  mocks.fetch.mockResolvedValue({ ok: status >= 200 && status < 300, status, json: async () => body });
}

describe("graphqlFetcher", () => {
  beforeEach(() => {
    mocks.fetch.mockReset();
  });

  it("returns the data", async () => {
    respond(200, { data: { item: { id: "1" } } });

    await expect(graphqlFetcher("https://indexer/graphql", "{ item { id } }")).resolves.toEqual({ item: { id: "1" } });
  });

  it("rejects a query the server answered with errors and no data", async () => {
    respond(200, { errors: [{ message: "field 'missing' not found in type: 'query_root'" }] });

    await expect(graphqlFetcher("https://indexer/graphql", "{ missing }")).rejects.toThrow(
      "field 'missing' not found in type: 'query_root'"
    );
  });

  it("returns partial data that comes with errors", async () => {
    respond(200, { data: { item: null }, errors: [{ message: "resolver failed" }] });

    await expect(graphqlFetcher("https://indexer/graphql", "{ item { id } }")).resolves.toEqual({ item: null });
  });

  it("rejects an HTTP error", async () => {
    respond(400, { errors: [{ message: "bad request" }] });

    await expect(graphqlFetcher("https://indexer/graphql", "{ item { id } }")).rejects.toThrow("HTTP error: 400");
  });
});
