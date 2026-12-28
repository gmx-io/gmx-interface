export default [
  {
    inputs: [
      {
        internalType: "bytes32",
        name: "key",
        type: "bytes32",
      },
    ],
    name: "AutoCancelNotUpdatableWithOrderChange",
    type: "error",
  },
  {
    inputs: [],
    name: "EmptyOrderChangeDelay",
    type: "error",
  },
  {
    inputs: [
      {
        internalType: "bytes32",
        name: "key",
        type: "bytes32",
      },
      {
        internalType: "uint256",
        name: "permissionlessTime",
        type: "uint256",
      },
    ],
    name: "OrderChangeCompletableByKeeperOnly",
    type: "error",
  },
  {
    inputs: [
      {
        internalType: "uint256",
        name: "delay",
        type: "uint256",
      },
      {
        internalType: "uint256",
        name: "maxDelay",
        type: "uint256",
      },
    ],
    name: "OrderChangeDelayExceedsMax",
    type: "error",
  },
  {
    inputs: [
      {
        internalType: "bytes32",
        name: "key",
        type: "bytes32",
      },
      {
        internalType: "uint256",
        name: "effectiveTime",
        type: "uint256",
      },
    ],
    name: "OrderChangeNotInEffect",
    type: "error",
  },
  {
    inputs: [
      {
        internalType: "bytes32",
        name: "key",
        type: "bytes32",
      },
      {
        internalType: "uint256",
        name: "effectiveTime",
        type: "uint256",
      },
    ],
    name: "OrderChangePending",
    type: "error",
  },
  {
    inputs: [
      {
        internalType: "bytes32",
        name: "key",
        type: "bytes32",
      },
    ],
    name: "OrderOfPendingChangeExists",
    type: "error",
  },
  {
    inputs: [
      {
        internalType: "bytes32",
        name: "key",
        type: "bytes32",
      },
      {
        internalType: "uint256",
        name: "kind",
        type: "uint256",
      },
    ],
    name: "UnexpectedPendingOrderChange",
    type: "error",
  },
  {
    inputs: [
      {
        internalType: "uint256",
        name: "orderType",
        type: "uint256",
      },
    ],
    name: "UnsupportedOrderTypeForOrderChange",
    type: "error",
  },
] as const;
