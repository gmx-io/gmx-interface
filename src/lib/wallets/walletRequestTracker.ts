class WalletRequestTracker {
  pendingCount = 0;

  hasPending() {
    return this.pendingCount > 0;
  }

  async track<T>(request: () => Promise<T>): Promise<T> {
    this.pendingCount += 1;

    try {
      return await request();
    } finally {
      this.pendingCount -= 1;
    }
  }
}

export const walletRequestTracker = new WalletRequestTracker();
