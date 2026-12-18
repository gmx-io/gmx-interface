import { ErrorLike } from "lib/errors";
import { StatusCode } from "sdk/utils/express";

export type TransactionWaiterResult = {
  relayStatus?:
    | {
        taskId: string;
        statusCode: StatusCode;
        message?: string;
        revertData?: string;
      }
    | undefined;
  transactionHash: string | undefined;
  blockNumber: number | undefined;
  status: "success" | "failed";
};

export enum TxnEventName {
  Submitted = "Submitted",
  Simulated = "Simulated",
  Sending = "Sending",
  Sent = "Sent",
  Confirmed = "Confirmed",
  Error = "Error",
}

export type TxnSentParams = { type: "wallet"; transactionHash: string } | { type: "relay"; relayTaskId: string };

export type TxnCallback<TParams, TSent = TxnSentParams, TConfirmed = Record<never, never>> = (
  event: TxnEvent<TParams, TSent, TConfirmed>
) => void;
export type TxnEvent<TParams, TSent = TxnSentParams, TConfirmed = Record<never, never>> = ReturnType<
  TxnEventBuilder<TParams, TSent, TConfirmed>[TxnEventName]
>;

export class TxnEventBuilder<TParams, TSent = TxnSentParams, TConfirmed = Record<never, never>> {
  constructor(public ctx: TParams) {}

  _build<TName extends TxnEventName, TData>(name: TName, eventData: TData) {
    return {
      event: name,
      data: {
        ...this.ctx,
        ...eventData,
      },
    };
  }

  extend<TExtend>(event: TxnEvent<TExtend, TSent, TConfirmed>) {
    return {
      event: event.event,
      data: {
        ...this.ctx,
        ...event.data,
      },
    } as TxnEvent<TExtend & TParams, TSent, TConfirmed>;
  }

  Error(error: ErrorLike) {
    return this._build(TxnEventName.Error, { error });
  }

  Submitted() {
    return this._build(TxnEventName.Submitted, {});
  }

  Simulated() {
    return this._build(TxnEventName.Simulated, {});
  }

  Sending() {
    return this._build(TxnEventName.Sending, {});
  }

  Sent(params: TSent) {
    return this._build(TxnEventName.Sent, params);
  }

  Confirmed(params: TConfirmed) {
    return this._build(TxnEventName.Confirmed, params);
  }
}
