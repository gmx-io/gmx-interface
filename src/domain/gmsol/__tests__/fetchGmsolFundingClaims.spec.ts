import { afterEach, expect, it, vi } from "vitest";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";

import { fetchGmsolFundingClaims } from "../fetchGmsolFundingClaims";

const { postJson } = vi.hoisted(() => ({ postJson: vi.fn() }));
vi.mock("sdk/utils/http/http", () => ({
  HttpClient: class {
    postJson = postJson;
  },
}));
vi.mock("lib/metrics/reportHandledRejection", () => ({ reportHandledRejection: vi.fn(() => vi.fn()) }));

afterEach(() => postJson.mockReset());

it("keeps an indexed claim when only the signature lookup fails", async () => {
  const marketToken = GMSOL_MARKETS[0].marketTokenAddress;
  const event = { id: "event-1", marketToken };
  const unavailable = new Error("Signature index unavailable");
  postJson
    .mockResolvedValueOnce({ data: { tradeEvents: [event] } })
    .mockRejectedValueOnce(unavailable)
    .mockResolvedValueOnce({ data: { tradeEvents: [event] } })
    .mockResolvedValueOnce({ data: { instructionRelations: [{ innerId: event.id, txHash: "signature" }] } });

  const params = { owner: "wallet", limit: 10, markets: [marketToken, "outside-trade-scope"] };
  await expect(fetchGmsolFundingClaims(params)).resolves.toEqual([event]);
  expect(postJson.mock.calls[0][1].variables.markets).toEqual([marketToken]);
  expect(vi.mocked(reportHandledRejection).mock.results[0].value).toHaveBeenCalledWith(unavailable);
  await expect(fetchGmsolFundingClaims(params)).resolves.toEqual([{ ...event, signature: "signature" }]);
});
