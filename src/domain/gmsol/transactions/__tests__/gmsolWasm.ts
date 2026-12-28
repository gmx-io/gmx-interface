import type * as Sdk from "@gmsol-labs/gmsol-sdk";
import * as wasm from "@gmsol-labs/gmsol-sdk/index_bg.js";
import { createKeyPairFromBytes, getTransactionDecoder, getTransactionEncoder, signTransaction } from "@solana/kit";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "vitest";

import { GMSOL_SDK_WASM_SHA256 } from "config/gmsol/sdk";
import { copySolanaBytes } from "lib/solana/bytes";

export const sdk = wasm as unknown as typeof Sdk;
export let owner: string;
export let signingKey: CryptoKeyPair;
export let other: string;

export async function initializeGmsolWasm() {
  const bytes = readFileSync("node_modules/@gmsol-labs/gmsol-sdk/index_bg.wasm");
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(GMSOL_SDK_WASM_SHA256);
  const { instance } = await WebAssembly.instantiate(bytes, { "./index_bg.js": wasm });
  wasm.__wbg_set_wasm(instance.exports);
  const start = instance.exports.__wbindgen_start;
  if (typeof start !== "function") throw new Error("Missing WASM start");
  start();
  const wallet = new sdk.Keypair();
  owner = wallet.pubkey().toString();
  signingKey = await createKeyPairFromBytes(wallet.toBytes());
  wallet.free();
  other = new sdk.Keypair().pubkey().toString();
}

export async function signTransactionBytes(bytes: Uint8Array) {
  return copySolanaBytes(
    getTransactionEncoder().encode(await signTransaction([signingKey], getTransactionDecoder().decode(bytes)))
  );
}
