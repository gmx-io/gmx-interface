import chunk from "lodash/chunk";
import { Hash } from "viem";

import { getIndexerUrl } from "config/indexers";
import { REFERRAL_SUPPORTED_CHAIN_IDS } from "lib/indexers";
import graphqlFetcher from "sdk/utils/graphqlFetcher";
import { decodeReferralCode } from "sdk/utils/referrals";

import type { CodeOwnershipInfo } from "../types";

type CodeOwnersGraphqlResponse = {
  ReferralCodeOwner: Array<{ owner: string; code: string }>;
};

// Envio returns at most 1000 rows per query
const MAX_CODES_PER_QUERY = 1000;

const CODE_OWNERS_GQL = /* GraphQL */ `
  query allCodes($chainId: Int!, $codes: [String!]!, $limit: Int!) {
    ReferralCodeOwner(limit: $limit, where: { chainId: { _eq: $chainId }, code: { _in: $codes } }) {
      owner
      code
    }
  }
`;

export async function getCodeOwnersData(
  chainId: number,
  account: string | null | undefined,
  codes: string[] = []
): Promise<CodeOwnershipInfo[] | undefined> {
  if (codes.length === 0 || !account || !chainId) {
    return undefined;
  }

  // referral codes are only checked on the chains the referrals subgraph covered
  const envioUrl = REFERRAL_SUPPORTED_CHAIN_IDS.includes(chainId) ? getIndexerUrl(chainId, "envio") : undefined;
  if (!envioUrl) return undefined;

  const responses = await Promise.all(
    chunk(codes, MAX_CODES_PER_QUERY).map((codesChunk) =>
      graphqlFetcher<CodeOwnersGraphqlResponse>(envioUrl, CODE_OWNERS_GQL, {
        chainId,
        codes: codesChunk,
        limit: codesChunk.length,
      })
    )
  );

  const codeOwners: Record<string, string> = {};
  for (const res of responses) {
    if (!res) return undefined;

    for (const referralCode of res.ReferralCodeOwner) {
      codeOwners[referralCode.code] = referralCode.owner;
    }
  }

  return codes.map((code) => {
    const owner = codeOwners[code];
    return {
      code,
      codeString: decodeReferralCode(code as Hash),
      owner,
      isTaken: Boolean(owner),
      isTakenByCurrentUser: owner ? owner.toLowerCase() === account.toLowerCase() : false,
    };
  });
}
