let latestTransactionId: string | undefined;

export function setLatestTransactionId(id: string) {
  latestTransactionId = id;
}

export function getLatestTransactionId() {
  return latestTransactionId;
}
