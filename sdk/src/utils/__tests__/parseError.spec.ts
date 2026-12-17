import {
  CallExecutionError,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  InvalidInputRpcError,
  RpcRequestError,
  InsufficientFundsError,
  encodeErrorResult,
} from "viem";
import { describe, expect, it } from "vitest";

import { abis } from "abis";
import { CustomError, decodeSimulationErrorFromViemError, ErrorLike, extendError, parseError } from "utils/errors";
import { TxErrorType } from "utils/errors/transactionsErrors";

describe("parseError", () => {
  describe("general errors", () => {
    it("should handle basic Error objects", () => {
      const error = new Error("Something went wrong");
      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "Something went wrong",
          errorName: "Error",
          errorGroup: "Something went wrong",
          errorStack: error.stack,
          errorStackHash: expect.any(String),
          errorDepth: 0,
        })
      );
    });

    it("should handle string errors", () => {
      const result = parseError("API request failed");

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "API request failed",
          errorGroup: "API request failed",
          errorStackGroup: "Unknown stack group",
          errorDepth: 0,
        })
      );
    });

    it("should handle nested errors with context", () => {
      const error = {
        message: "Order execution failed",
        errorContext: "simulation" as const,
        info: {
          error: {
            message: "Price impact too high",
            name: "ValidationError",
          },
        },
      };

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "Price impact too high",
          errorName: "ValidationError",
          errorContext: "simulation",
          errorDepth: 0,
        })
      );
    });

    it.each([
      ["undefined", undefined],
      ["null", null as unknown as undefined],
      ["empty message", new Error("")],
      [
        "wallet error without text wrapped by ethers",
        Object.assign(new Error('could not coalesce error (error={ "message": "null" }, code=UNKNOWN_ERROR)'), {
          code: "UNKNOWN_ERROR",
          error: { message: "null" },
        }),
      ],
    ])("reports an error without text as Unknown error TRD-33: %s", (_, error) => {
      expect(parseError(error)).toEqual(
        expect.objectContaining({
          errorMessage: "Unknown error",
          errorGroup: "Unknown error",
          errorDepth: 0,
        })
      );
    });

    describe("error masking", () => {
      it("should mask URLs in error groups", () => {
        const error = new Error("Failed to fetch data from https://api.example.com:8080/v1/data?param=123");
        const result = parseError(error);

        expect(result).toEqual(
          expect.objectContaining({
            errorMessage: "Failed to fetch data from https://api.example.com:8080/v1/data?param=123",
            errorGroup: "Failed to fetch data from https://api.example.com:",
            errorDepth: 0,
          })
        );
      });

      it("should mask numbers in error groups", () => {
        const error = new Error("Transaction failed with gas 123456 at block 789012");
        const result = parseError(error);

        expect(result).toEqual(
          expect.objectContaining({
            errorMessage: "Transaction failed with gas 123456 at block 789012",
            errorGroup: "Transaction failed with gas XXX at block XXX",
            errorDepth: 0,
          })
        );
      });

      it("should mask both URLs and numbers in error groups", () => {
        const error = new Error("Failed  https://api.example.com/v1/tx/123456 with status 404 and error code E123");
        const result = parseError(error);

        expect(result).toEqual(
          expect.objectContaining({
            errorMessage: "Failed  https://api.example.com/v1/tx/123456 with status 404 and error code E123",
            errorGroup: "Failed  https://api.example.com with status XXX an",
            errorDepth: 0,
          })
        );
      });

      it("should mask URLs in stack traces", () => {
        const error = new Error("Processing failed");
        // Simulate a stack trace with URLs
        error.stack = `Error: Processing failed
            at processData (https://app.example.com/static/js/main.123456.js:12:34)
            at handleRequest (https://app.example.com/static/js/vendor.789012.js:56:78)`;

        const result = parseError(error);

        expect(result?.errorStackGroup).toBe(`Error: Processing failed
            at processData (https://app.example.com)
            at handleRequest (https://app.example.com)`);
      });

      it("should group errors that differ only by their addresses", () => {
        const parse = (accounts: string) => {
          const error = new Error(`Invalid account ${accounts}`);
          error.stack = `Error: Invalid account ${accounts}\n    at check (https://app.gmx.io/assets/index-a1.js:1:2)`;
          return parseError(error);
        };
        const glued = parse("0x9f3A2b6C4D5e6F708192A3b4C5d6E7f8091a2B3c0X1111111111111111111111111111111111111abc");

        expect(glued?.errorGroup).toBe("Invalid account <hex><hex>");
        expect(glued?.errorStackGroup).toBe("Error: Invalid account <hex><hex>\n    at check (https://app.gmx.io)");
        expect(glued?.errorStackHash).toBe(
          parse("0x22222222222222222222222222222222222222220x3333333333333333333333333333333333333333")?.errorStackHash
        );
        expect(glued?.errorStackHash).not.toBe(parse("0x2222222222222222222222222222222222222222")?.errorStackHash);
      });
    });
  });

  describe("transaction errors", () => {
    it("should handle ethers v6 user rejected error", () => {
      const error: ErrorLike = {
        info: {
          error: {
            code: "ACTION_REJECTED",
            message: "User denied transaction signature",
          },
        },
      };

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "User denied transaction signature",
          txErrorType: TxErrorType.UserDenied,
          isUserError: true,
          isUserRejectedError: true,
          errorGroup: "Txn Error: USER_DENIED",
        })
      );
    });

    it.each([
      ["The user rejected the request"],
      ["Request rejected"],
      ["MetaMask Typed Message Signature: User denied message signature."],
    ])("should treat EIP-1193 code 4001 as a user rejection: %s", (message) => {
      // ethers v6 ACTION_REJECTED keeps the wallet error in info.error
      const error: ErrorLike = {
        code: "ACTION_REJECTED",
        message: "user rejected action",
        info: { error: { code: 4001, message } },
      };

      expect(parseError(error)).toEqual(
        expect.objectContaining({
          txErrorType: TxErrorType.UserDenied,
          isUserError: true,
          isUserRejectedError: true,
        })
      );
    });

    it("should trust the ethers ACTION_REJECTED code when the wallet error has another code", () => {
      const error: ErrorLike = {
        code: "ACTION_REJECTED",
        message: "user rejected action",
        info: { error: { code: -32603, message: "User denied message signature" } },
      };

      expect(parseError(error)).toEqual(
        expect.objectContaining({
          errorMessage: "User denied message signature",
          txErrorType: TxErrorType.UserDenied,
          isUserRejectedError: true,
          errorGroup: "Txn Error: USER_DENIED",
        })
      );
    });

    it.each([
      ["EIP-1193", 4001],
      ["WalletConnect CAIP-25", 5000],
    ])("should treat a raw %s rejection code with an unknown message as a user rejection", (_standard, code) => {
      const error: ErrorLike = { code, message: "Request rejected" };

      expect(parseError(error)).toEqual(
        expect.objectContaining({ txErrorType: TxErrorType.UserDenied, isUserRejectedError: true })
      );
    });

    it("should keep message patterns ahead of code 4001", () => {
      const error: ErrorLike = { code: 4001, message: "Request expired" };

      expect(parseError(error)).toEqual(
        expect.objectContaining({ txErrorType: TxErrorType.Expired, isUserRejectedError: false })
      );
    });

    it("should not treat other EIP-1193 provider codes as a user rejection", () => {
      const error: ErrorLike = {
        code: 4100,
        message: "The requested account and/or method has not been authorized by the user.",
      };

      expect(parseError(error)).toEqual(expect.objectContaining({ isUserRejectedError: false }));
    });

    it("should handle ethers v6 insufficient funds error", () => {
      const error: ErrorLike = {
        info: {
          error: {
            message: "insufficient funds for gas",
          },
        },
      };

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "insufficient funds for gas",
          txErrorType: TxErrorType.NotEnoughFunds,
          isUserError: true,
          isUserRejectedError: false,
          errorGroup: "Txn Error: NOT_ENOUGH_FUNDS",
        })
      );
    });

    it("should handle RPC errors with code", () => {
      const error: ErrorLike = {
        info: {
          error: {
            code: -32603,
            message: "Internal JSON-RPC error",
          },
        },
      };

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "Internal JSON-RPC error",
          txErrorType: TxErrorType.RpcError,
          isUserError: false,
          isUserRejectedError: false,
          errorGroup: "Txn Error: RPC_ERROR",
        })
      );
    });

    it("should handle nested error in error.body", () => {
      const error: ErrorLike = {
        info: {
          error: {
            message: JSON.stringify({
              error: {
                code: -32000,
                message: "Invalid input parameters",
              },
            }),
          },
        },
      };

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: JSON.stringify({
            error: {
              code: -32000,
              message: "Invalid input parameters",
            },
          }),
          errorGroup: '{"error":{"code":-XXX,"message":"Invalid input par',
          errorStackGroup: "Unknown stack group",
          errorDepth: 0,
          isUserError: false,
          isUserRejectedError: false,
        })
      );
    });

    it("should handle contract errors with data", () => {
      const error: ErrorLike = {
        message: "execution reverted",
        data: "0x08c379a00000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000001a4f726465724e6f7446756c66696c6c61626c6541744c696d697400000000000000",
      };

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "execution reverted",
          errorGroup: "execution reverted",
          errorStackGroup: "Unknown stack group",
          txErrorData:
            "0x08c379a00000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000001a4f726465724e6f7446756c66696c6c61626c6541744c696d697400000000000000",
          isUserError: false,
          isUserRejectedError: false,
        })
      );
    });

    it("should handle parent errors", () => {
      const error: ErrorLike = {
        message: "Failed to execute transaction",
        parentError: {
          message: "User denied transaction signature",
          info: {
            error: {
              code: "ACTION_REJECTED",
            },
          },
        },
      };

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "Failed to execute transaction",
          errorGroup: "Failed to execute transaction",
          errorStackGroup: "Unknown stack group",
          isUserError: false,
          isUserRejectedError: false,
          parentError: expect.objectContaining({
            errorMessage: undefined,
            errorGroup: "Unknown group",
            errorStackGroup: "Unknown stack group",
            errorDepth: 1,
            isUserError: false,
            isUserRejectedError: false,
          }),
        })
      );
    });

    it("should handle slippage errors", () => {
      const error: ErrorLike = {
        message: "Router: mark price lower than limit",
      };

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "Router: mark price lower than limit",
          txErrorType: TxErrorType.Slippage,
          isUserError: false,
          errorGroup: "Txn Error: SLIPPAGE",
        })
      );
    });

    it("should handle network change errors", () => {
      const error: ErrorLike = {
        message: "network changed",
      };

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "network changed",
          txErrorType: TxErrorType.NetworkChanged,
          isUserError: true,
          errorGroup: "Txn Error: NETWORK_CHANGED",
        })
      );
    });

    it("should handle additional validation info", () => {
      const error: ErrorLike = {
        message: "Transaction failed",
        errorSource: "getCallStaticError",
        isAdditionalValidationPassed: false,
        additionalValidationType: "tryCallStatic",
      };

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          errorMessage: "Transaction failed",
          errorSource: "getCallStaticError",
          isAdditionalValidationPassed: false,
          additionalValidationType: "tryCallStatic",
        })
      );
    });
  });

  describe("viem errors", () => {
    it("should handle viem ContractFunctionExecutionError", () => {
      const error = new ContractFunctionExecutionError(
        new ContractFunctionRevertedError({
          abi: [],
          functionName: "test_function",
          data: "0x4e48dcda",
          message: "test message",
        }),
        {
          abi: [],
          functionName: "test_function",
        }
      );

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          contractError: "EndOfOracleSimulation",
        })
      );
    });

    it("should handle viem InsufficientFundsError", () => {
      const error = new ContractFunctionExecutionError(
        new CallExecutionError(
          new InsufficientFundsError({
            cause: new InvalidInputRpcError(
              new InvalidInputRpcError(
                new RpcRequestError({
                  error: {
                    message:
                      "err: insufficient funds for gas * price + value: address 0x6f9f3106F0209dc560A53C6808f8BF32E38468C3 have 4174472651641805 want 10000000000000000000 (supplied gas 1100000000)",
                    code: -32000,
                  },
                  body: {},
                  url: "https://example.com",
                })
              )
            ),
          }),
          {}
        ),
        {
          abi: [],
          functionName: "test_function",
        }
      );

      const result = parseError(error);

      expect(result).toEqual(
        expect.objectContaining({
          txErrorType: TxErrorType.NotEnoughFunds,
          isUserError: true,
          isUserRejectedError: false,
          errorGroup: "Txn Error: NOT_ENOUGH_FUNDS",
        })
      );
    });
  });

  describe("custom errors", () => {
    it("reads the contract error that the order simulation rethrows as a CustomError", () => {
      const args = { estimatedRemainingCollateralUsd: 90n };
      const error = extendError(new CustomError({ name: "UnableToWithdrawCollateral", message: "{}", args }), {
        errorContext: "simulation",
      });

      expect(parseError(error)).toEqual(
        expect.objectContaining({
          contractError: "UnableToWithdrawCollateral",
          contractErrorArgs: args,
          errorContext: "simulation",
        })
      );
    });
  });
});

describe("decodeSimulationErrorFromViemError", () => {
  it("decodes the nested SimulationRouter sentinel from ExternalCallFailed", () => {
    const nestedData = encodeErrorResult({
      abi: abis.CustomErrors,
      errorName: "EndOfOracleSimulation",
    });
    const outerData = encodeErrorResult({
      abi: abis.CustomErrors,
      errorName: "ExternalCallFailed",
      args: [nestedData],
    });
    const error = {
      walk(callback: (value: unknown) => boolean) {
        callback({ data: outerData });
      },
    };

    expect(decodeSimulationErrorFromViemError(error)).toEqual({
      name: "EndOfOracleSimulation",
      args: undefined,
    });
  });
});
