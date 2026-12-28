import { cleanup, render, waitFor } from "@testing-library/react";
import { print } from "graphql";
import { getAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { encodeReferralCode } from "sdk/utils/referrals";

import { useAffiliateCodes } from "../index";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  isSolanaSelected: false,
}));

vi.mock("lib/indexers", () => ({
  getEvmEnvioGraphClient: () => (mocks.isSolanaSelected ? null : { query: mocks.query }),
  REFERRAL_SUPPORTED_CHAIN_IDS: [42161],
}));

type HookResult = ReturnType<typeof useAffiliateCodes>;

function Harness({
  account,
  enabled,
  onResult,
}: {
  account: string;
  enabled: boolean;
  onResult: (result: HookResult) => void;
}) {
  onResult(useAffiliateCodes(ARBITRUM, account, enabled));
  return null;
}

function setup(enabled = true, account = "0x1640e916e10610Ba39aAC5Cd8a08acF3cCae1A4c") {
  let result!: HookResult;
  render(<Harness account={account} enabled={enabled} onResult={(nextResult) => (result = nextResult)} />);
  return () => result;
}

describe("useAffiliateCodes", () => {
  beforeEach(() => {
    mocks.query.mockReset();
    mocks.isSolanaSelected = false;
  });

  afterEach(cleanup);

  it("does not query while sharing is closed", () => {
    const getResult = setup(false);

    expect(mocks.query).not.toHaveBeenCalled();
    expect(getResult()).toEqual({ code: null, success: false, isLoading: false, isError: false });
  });

  it("does not query the EVM indexer while Solana is selected", () => {
    mocks.isSolanaSelected = true;
    const getResult = setup();

    expect(mocks.query).not.toHaveBeenCalled();
    expect(getResult()).toEqual({ code: null, success: false, isLoading: false, isError: false });
  });

  it("does not query or throw for a Solana account", () => {
    const getResult = setup(true, "7QUkPkUeA4fBy2nTsBkX9gb7aMq1hZL3VhXX1ikMTiJF");

    expect(mocks.query).not.toHaveBeenCalled();
    expect(getResult()).toEqual({ code: null, success: false, isLoading: false, isError: false });
  });

  it("matches the affiliate lowercase and the code owner in either spelling", async () => {
    const account = "0x1640e916e10610ba39aac5cd8a08acf3ccae1a4c";
    const ownedCode = encodeReferralCode("H4X");
    mocks.query.mockResolvedValue({
      data: {
        affiliateStats: [{ referralCode: ownedCode }],
        referralCodes: [{ code: ownedCode }],
      },
    });

    const getResult = setup(true, account);

    await waitFor(() => expect(getResult()).toEqual({ code: "H4X", success: true, isLoading: false, isError: false }));

    const queryOptions = mocks.query.mock.calls[0][0];
    const queryText = print(queryOptions.query);
    expect(queryText).toContain("affiliate: {_eq: $account}");
    expect(queryText).toContain("owner: {_in: $accountSpellings}");
    expect(queryOptions.variables).toEqual({
      chainId: ARBITRUM,
      account,
      accountSpellings: [account, getAddress(account)],
    });
  });

  it("selects the highest-volume code the user still owns", async () => {
    const transferredCode = encodeReferralCode("sonicash");
    const ownedCode = encodeReferralCode("test_12");
    mocks.query.mockResolvedValue({
      data: {
        affiliateStats: [{ referralCode: transferredCode }, { referralCode: ownedCode }],
        referralCodes: [{ code: ownedCode }],
      },
    });

    const getResult = setup();

    await waitFor(() =>
      expect(getResult()).toEqual({ code: "test_12", success: true, isLoading: false, isError: false })
    );
  });

  it("returns an owned code that has no historical volume", async () => {
    const ownedCode = encodeReferralCode("new_code");
    mocks.query.mockResolvedValue({
      data: {
        affiliateStats: [],
        referralCodes: [{ code: ownedCode }],
      },
    });

    const getResult = setup();

    await waitFor(() =>
      expect(getResult()).toEqual({ code: "new_code", success: true, isLoading: false, isError: false })
    );
  });

  it("confirms that the user owns no code even when historical stats exist", async () => {
    mocks.query.mockResolvedValue({
      data: {
        affiliateStats: [{ referralCode: encodeReferralCode("old_code") }],
        referralCodes: [],
      },
    });

    const getResult = setup();

    await waitFor(() => expect(getResult()).toEqual({ code: null, success: true, isLoading: false, isError: false }));
  });
});
