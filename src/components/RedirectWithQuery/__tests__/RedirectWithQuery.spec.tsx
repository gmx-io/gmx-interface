import { describe, expect, it } from "vitest";

import { mergeRedirectToWithSearch } from "../RedirectWithQuery";

describe("mergeRedirectToWithSearch", () => {
  it.each([
    {
      to: "/trade",
      search: "",
      expected: "/trade",
    },
    {
      to: "/trade",
      search: "?chainId=42161&ref=ABC",
      expected: "/trade?chainId=42161&ref=ABC",
    },
    {
      to: "/trade/?ref=GMXSOL&chainId=solana",
      search: "",
      expected: "/trade/?ref=GMXSOL&chainId=solana",
    },
    {
      to: "/trade/?ref=GMXSOL&chainId=solana",
      search: "?utm_source=x&lang=zh",
      expected: "/trade/?utm_source=x&lang=zh&ref=GMXSOL&chainId=solana",
    },
    {
      // Explicit target query params override stale incoming ones of the same name
      to: "/trade/?ref=NEWCODE&chainId=solana",
      search: "?ref=OLDCODE&chainId=42161&utm_medium=social",
      expected: "/trade/?ref=NEWCODE&chainId=solana&utm_medium=social",
    },
    {
      to: "/trade/?ref=GMXSOL&chainId=solana#section",
      search: "?utm_source=tg",
      expected: "/trade/?utm_source=tg&ref=GMXSOL&chainId=solana#section",
    },
  ])("merges '$to' with '$search' -> '$expected'", ({ to, search, expected }) => {
    expect(mergeRedirectToWithSearch(to, search)).toBe(expected);
  });
});
