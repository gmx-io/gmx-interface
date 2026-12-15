import { createClient, custom, type Account, type Chain, type Client, type Transport } from "viem";

import { getErrorText } from "lib/errors";

type WalletRequestError = Error & { code?: unknown; data?: unknown };

const EMPTY_ERROR_MESSAGE_ACCESS_REGEXPS = [
  /^(?:null|undefined) is not an object \(evaluating '[^']+\.message'\)$/,
  /^Cannot read properties of (?:null|undefined) \(reading 'message'\)$/,
  /^can't access property "message", .+ is (?:null|undefined)$/,
];

function getWalletErrorText(value: unknown) {
  const text = getErrorText(value);

  return text !== undefined && EMPTY_ERROR_MESSAGE_ACCESS_REGEXPS.some((regexp) => regexp.test(text))
    ? undefined
    : text;
}

export function normalizeWalletRequestError(error: unknown): unknown {
  if (typeof error !== "object" || error === null) {
    return new Error(getWalletErrorText(error) ?? "Unknown error");
  }

  const { message, code, data } = error as { message?: unknown; code?: unknown; data?: { message?: unknown } };

  if (getWalletErrorText(message) !== undefined || getErrorText(data?.message) !== undefined) {
    return error;
  }

  const normalized: WalletRequestError = new Error("Unknown error");
  normalized.code = code;
  normalized.data = data;

  return normalized;
}

export function withNormalizedWalletRequestErrors(client: Client<Transport, Chain | undefined, Account | undefined>) {
  return createClient({
    account: client.account,
    chain: client.chain,
    transport: custom(
      {
        request: async (args) => {
          try {
            return await client.transport.request(args);
          } catch (error) {
            throw normalizeWalletRequestError(error);
          }
        },
      },
      { retryCount: 0 }
    ),
  });
}
