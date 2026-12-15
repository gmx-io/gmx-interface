type TradeEventReference = { id: string };
type GtMintEventReference = { id: string; kind: string; receiverDelta: string };
type InstructionRelationReference = { innerId: string; innerType: string; parentId: string; txHash: string };

function getExecutionKey(txHash: string, parentId: string) {
  return `${txHash}:${parentId}`;
}

export function getGmsolTradeMintedGtAmounts(
  tradeEvents: TradeEventReference[],
  gtUpdates: GtMintEventReference[],
  instructionRelations: InstructionRelationReference[]
): Map<string, bigint | undefined> {
  const relationsByEventId = new Map(instructionRelations.map((relation) => [relation.innerId, relation]));
  const tradeIdsByExecution = new Map<string, string[]>();
  const mintedAmountsByExecution = new Map<string, bigint>();
  const mintedGtAmounts = new Map<string, bigint | undefined>();

  for (const tradeEvent of tradeEvents) {
    mintedGtAmounts.set(tradeEvent.id, undefined);
    const relation = relationsByEventId.get(tradeEvent.id);
    if (!relation || relation.innerType !== "TradeEvent") continue;

    const executionKey = getExecutionKey(relation.txHash, relation.parentId);
    tradeIdsByExecution.set(executionKey, [...(tradeIdsByExecution.get(executionKey) ?? []), tradeEvent.id]);
  }

  for (const gtUpdate of gtUpdates) {
    if (gtUpdate.kind !== "Mint") continue;
    const relation = relationsByEventId.get(gtUpdate.id);
    // Without the execution relation the mint cannot be attributed to any row in this batch.
    if (!relation || relation.innerType !== "GtUpdated") return mintedGtAmounts;

    const executionKey = getExecutionKey(relation.txHash, relation.parentId);
    mintedAmountsByExecution.set(
      executionKey,
      (mintedAmountsByExecution.get(executionKey) ?? 0n) + BigInt(gtUpdate.receiverDelta)
    );
  }

  for (const [executionKey, tradeIds] of tradeIdsByExecution) {
    if (tradeIds.length !== 1) continue;
    mintedGtAmounts.set(tradeIds[0], mintedAmountsByExecution.get(executionKey) ?? 0n);
  }

  return mintedGtAmounts;
}
