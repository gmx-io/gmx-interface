/**
 * Reads Borsh-encoded instruction data sequentially. Shared by the gmsol transaction checks and the
 * Lighthouse assertion decoding, which both parse fields in the order the program expects them.
 */
export class InstructionReader {
  offset = 0;
  constructor(readonly bytes: Uint8Array) {}

  read(length: number) {
    if (this.offset + length > this.bytes.length) throw new Error("Truncated instruction data");
    const value = this.bytes.slice(this.offset, this.offset + length);
    this.offset += length;
    return value;
  }

  uint(length: number): bigint {
    return this.read(length).reduceRight((value, byte) => (value << 8n) + BigInt(byte), 0n);
  }

  boolean() {
    const value = this.uint(1);
    if (value !== 0n && value !== 1n) throw new Error("Invalid instruction boolean");
    return value === 1n;
  }

  option<T>(read: () => T): T | undefined {
    return this.boolean() ? read() : undefined;
  }

  end() {
    if (this.offset !== this.bytes.length) throw new Error("Unexpected trailing instruction data");
  }
}

export { InstructionReader as SolanaInstructionReader };
