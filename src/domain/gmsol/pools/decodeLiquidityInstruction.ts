import abi from "./liquidityAbi.json";

export class LiquidityInstructionReader {
  offset = 0;
  constructor(readonly bytes: Uint8Array) {}
  read(length: number) {
    if (this.offset + length > this.bytes.length) throw new Error("Truncated Solana liquidity instruction");
    const result = this.bytes.slice(this.offset, this.offset + length);
    this.offset += length;
    return result;
  }
  uint(length: number) {
    return this.read(length).reduceRight((value, byte) => (value << 8n) + BigInt(byte), 0n);
  }
  boolean() {
    const byte = this.uint(1);
    if (byte !== 0n && byte !== 1n) throw new Error("Invalid Solana liquidity boolean");
    return byte === 1n;
  }
  option<T>(read: () => T): T | undefined {
    return this.boolean() ? read() : undefined;
  }
  end() {
    if (this.offset !== this.bytes.length) throw new Error("Unexpected Solana liquidity instruction data");
  }
}

// Pinned store IDL at 7fe4008292ff; only direct liquidity requests are decoded here.
export function decodeGmsolLiquidityInstruction(data: Uint8Array, accounts: string[]) {
  const reader = new LiquidityInstructionReader(data);
  const discriminator = reader.read(8);
  const name = (Object.keys(abi) as (keyof typeof abi)[]).find((key) =>
    abi[key].discriminator.every((byte, index) => byte === discriminator[index])
  );
  if (!name || abi[name].accounts.length !== accounts.length)
    throw new Error("Unexpected Solana liquidity instruction");
  return { name, reader, accounts: Object.fromEntries(abi[name].accounts.map((key, index) => [key, accounts[index]])) };
}
