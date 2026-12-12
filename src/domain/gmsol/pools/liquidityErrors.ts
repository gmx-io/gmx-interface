export class GmsolLiquidityError extends Error {
  constructor(
    readonly code: "insufficientToken" | "failed" | "expired" | "session" | "unavailable",
    message: string
  ) {
    super(message);
    this.name = "GmsolLiquidityError";
  }
}
