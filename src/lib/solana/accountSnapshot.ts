import type { SolanaAccountReadOptions } from "./rpc";

export type SolanaAccountSnapshot<T> = { data: T; minSlot: bigint; maxSlot: bigint };

// Each read scope keeps its own monotonic watermark. Confirmed execution supplies
// an additional floor; a response that was in flight before that fact cannot undo it.
export class SolanaAccountSnapshotTracker {
  private slots = new Map<string, bigint>();

  async read<T>({
    key,
    getMinimumSlot,
    read,
  }: {
    key: string;
    getMinimumSlot: () => bigint;
    read: (options: SolanaAccountReadOptions) => Promise<T>;
  }): Promise<SolanaAccountSnapshot<T>> {
    const minimum = () => {
      const required = getMinimumSlot();
      const accepted = this.slots.get(key) ?? 0n;
      return required > accepted ? required : accepted;
    };
    let minSlot: bigint | undefined;
    let maxSlot = 0n;
    const data = await read({
      minContextSlot: minimum(),
      onContext: (range) => {
        minSlot = minSlot === undefined || range.minSlot < minSlot ? range.minSlot : minSlot;
        if (range.maxSlot > maxSlot) maxSlot = range.maxSlot;
      },
    });
    if (minSlot === undefined || minSlot < minimum() || maxSlot < minSlot)
      throw new Error("Solana account snapshot has not reached the required slot");
    this.slots.set(key, maxSlot);
    return { data, minSlot, maxSlot };
  }

  isCurrent<T>(key: string, snapshot: SolanaAccountSnapshot<T> | undefined, minimumSlot: bigint) {
    return snapshot !== undefined && snapshot.minSlot >= minimumSlot && snapshot.maxSlot === this.slots.get(key);
  }
}
