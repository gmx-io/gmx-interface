import {
  address,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  generateKeyPairSigner,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransaction,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import { expect, it } from "vitest";

import { validateSolanaSignedTransfer } from "../transfer";
import { computeBudgetInstructions, systemTransferInstruction } from "../transferInstructions";

const recipient = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";
const hash = blockhash("EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N");

async function signTransfer({
  owner,
  signer,
  instructions,
}: {
  owner: string;
  signer: KeyPairSigner;
  instructions: Instruction[];
}) {
  const compiled = compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (tx) => setTransactionMessageFeePayer(address(owner), tx),
      (tx) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: hash, lastValidBlockHeight: 10n }, tx),
      (tx) => appendTransactionMessageInstructions(instructions, tx)
    )
  );
  const bytes = Uint8Array.from(getTransactionEncoder().encode(compiled) as ArrayLike<number>);
  const signed = await signTransaction([signer.keyPair], compiled);
  return { bytes, signedBytes: Uint8Array.from(getTransactionEncoder().encode(signed) as ArrayLike<number>) };
}

it("signs only the reviewed transfer, without wallet-added instructions TRD-213", async () => {
  const signer = await generateKeyPairSigner();
  const owner = signer.address;
  const transfer = systemTransferInstruction({ owner, recipient, lamports: 1_000_000n });
  const budget = computeBudgetInstructions({ units: 1_000, microLamportsPerUnit: 50_000n });

  const reviewed = await signTransfer({ owner, signer, instructions: [...budget, transfer] });
  expect(() =>
    validateSolanaSignedTransfer({ originalBytes: reviewed.bytes, signedBytes: reviewed.signedBytes, owner })
  ).not.toThrow();

  // A wallet that inserts its own compute budget into the reviewed message.
  const withExtraBudget = await signTransfer({
    owner,
    signer,
    instructions: [...budget, ...budget, transfer],
  });
  expect(() =>
    validateSolanaSignedTransfer({
      originalBytes: reviewed.bytes,
      signedBytes: withExtraBudget.signedBytes,
      owner,
    })
  ).toThrow(/Wallet returned a different transaction message/);
});
