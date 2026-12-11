import type { ContractFunctionReturnType } from "viem";

import { PendingPositionUpdate } from "context/SyntheticsEvents";
import type SyntheticsReader from "sdk/abis/SyntheticsReader";
import type SyntheticsReaderV2_2_1 from "sdk/abis/SyntheticsReaderV2_2_1";
import { Position as BasePosition, PositionInfo as BasePositionInfo } from "sdk/utils/positions/types";

export * from "sdk/utils/positions/types";

export type Position = BasePosition & {
  pendingUpdate?: PendingPositionUpdate;
};

export type PositionInfo = BasePositionInfo & {
  pendingUpdate?: PendingPositionUpdate;
  lastSrcChainId?: bigint;
};

export type PositionsInfoData = {
  [positionKey: string]: PositionInfo;
};

export type ContractPositionInfo =
  | ContractFunctionReturnType<typeof SyntheticsReader, "view", "getPositionInfo">
  | ContractFunctionReturnType<typeof SyntheticsReaderV2_2_1, "view", "getPositionInfo">;
