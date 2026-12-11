import { decodeErrorResult, isHex, parseAbi } from "viem";

import type { ErrorLike } from "./parseError";
import { extractErrorDataFromViemError, parseError } from "./parseError";
import { extractDataFromError } from "./transactionsErrors";

const IGNORED_ESTIMATE_GAS_CONTRACT_ERRORS = ["InsufficientMultichainBalance"];
const IGNORED_ESTIMATE_GAS_TOKEN_ERRORS_ABI = parseAbi([
  "error InsufficientFunds()",
  "error InsufficientAllowance()",
  "error ErrorNotEnoughAllowance()",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
]);
const IGNORED_ESTIMATE_GAS_MESSAGE_PATTERNS = [
  "ERC20: transfer amount exceeds balance",
  "ERC20: transfer amount exceeds allowance",
  "ERC20: insufficient allowance",
  "BaseToken: transfer amount exceeds allowance",
];

function getIsIgnoredTokenError(error: ErrorLike): boolean {
  if (!error || typeof error !== "object") return false;

  const errorData = extractErrorDataFromViemError(error) ?? extractDataFromError(error.message);

  if (!errorData || !isHex(errorData)) return false;

  try {
    const { errorName } = decodeErrorResult({ abi: IGNORED_ESTIMATE_GAS_TOKEN_ERRORS_ABI, data: errorData });
    return IGNORED_ESTIMATE_GAS_TOKEN_ERRORS_ABI.some((item) => item.name === errorName);
  } catch {
    return false;
  }
}

export function isIgnoredEstimateGasError(error: ErrorLike): boolean {
  const parsed = parseError(error);
  if (!parsed) return false;

  if (parsed.contractError && IGNORED_ESTIMATE_GAS_CONTRACT_ERRORS.includes(parsed.contractError)) {
    return true;
  }

  if (getIsIgnoredTokenError(error)) {
    return true;
  }

  if (
    parsed.errorMessage &&
    IGNORED_ESTIMATE_GAS_MESSAGE_PATTERNS.some((pattern) => parsed.errorMessage!.includes(pattern))
  ) {
    return true;
  }

  return false;
}
