import {
  AddressLike,
  BrowserProvider,
  AbstractSigner as EthersSigner,
  JsonRpcProvider,
  TransactionRequest,
} from "ethers";
import {
  Account,
  Chain,
  Client,
  PrivateKeyAccount,
  PublicActions,
  StateOverride,
  Transport,
  WalletActions,
  WalletRpcSchema,
  PublicClient as ViemPublicClient,
  formatTransactionRequest,
  isAddress,
  isHex,
  numberToHex,
  type Address,
  type ReplacementReason,
  type Hex,
  zeroAddress,
} from "viem";
import { sendTransaction } from "viem/actions";

import { mustNeverExist } from "lib/types";
import { SignatureDomain, SignatureTypes } from "lib/wallets/signing";
import { getViemChain } from "sdk/configs/chains";
import { toBigInt } from "sdk/utils/numbers";

type ISignerTransactionParams = Pick<
  TransactionRequest,
  | "chainId"
  | "to"
  | "data"
  | "value"
  | "gasLimit"
  | "gasPrice"
  | "nonce"
  | "from"
  | "maxFeePerGas"
  | "maxPriorityFeePerGas"
>;

// the receipt of a replacement is returned for the original hash: only a sped-up copy carries the same call, a wallet
// cancel or another transaction at that nonce did not do what was sent
export function getIsReplacementExecuted(replacement: ReplacementReason | undefined) {
  return replacement === undefined || replacement === "repriced";
}

export type ISignerSendTransactionParams = ISignerTransactionParams & { chainId: number };

export type ISignerEstimateGasParams = ISignerTransactionParams & {
  stateOverride?: StateOverride;
};

export type ISignerSendTransactionResult = {
  hash: string | undefined;
  wait: () => Promise<
    | {
        blockNumber: number;
        status: number | null;
      }
    | undefined
    | null
  >;
};

type ViemSigner = Client<
  Transport,
  Chain,
  Account,
  WalletRpcSchema,
  WalletActions<Chain, Account> & PublicActions<Transport, Chain, Account>
>;

function toHexData(data: ISignerSendTransactionParams["data"] | undefined): Hex | undefined {
  if (data === undefined || data === null) {
    return undefined;
  }

  if (!isHex(data)) {
    throw new Error("Invalid transaction data");
  }

  return data;
}

/**
 * Abstraction above ethers and viem signers
 */
interface ISignerInterface {
  address: string;
  sendTransaction: (params: ISignerSendTransactionParams) => Promise<ISignerSendTransactionResult>;
  estimateGas: (params: ISignerEstimateGasParams) => Promise<bigint>;
  provider: this;
}

export class ISigner implements ISignerInterface {
  private readonly type: "ethers" | "viem" | "viemPublicClient" | "privateKeyAccount";
  private readonly signer: EthersSigner | ViemSigner | ViemPublicClient | PrivateKeyAccount;

  private _address: string;
  private _initializationLock: Promise<void>;

  get address() {
    return this._address;
  }

  getAddress() {
    return this._address;
  }

  private constructor({
    ethersSigner,
    viemSigner,
    viemPublicClient,
    privateKeyAccount,
  }: {
    ethersSigner?: EthersSigner;
    viemSigner?: ViemSigner;
    viemPublicClient?: ViemPublicClient;
    privateKeyAccount?: PrivateKeyAccount;
  }) {
    if (ethersSigner) {
      this.type = "ethers";
      this.signer = ethersSigner;

      this._initializationLock = ethersSigner.getAddress().then((address) => {
        this._address = address;
      });
    } else if (viemSigner) {
      this.type = "viem";
      this.signer = viemSigner;
      this._address = viemSigner.account.address;
      this._initializationLock = Promise.resolve();
    } else if (viemPublicClient) {
      this.type = "viemPublicClient";
      this.signer = viemPublicClient;
      this._address = zeroAddress;
      this._initializationLock = Promise.resolve();
    } else if (privateKeyAccount) {
      this.type = "privateKeyAccount";
      this.signer = privateKeyAccount;
      this._address = privateKeyAccount.address;
      this._initializationLock = Promise.resolve();
    }
  }

  static async from({
    ethersSigner,
    viemSigner,
    viemPublicClient,
    privateKeyAccount,
  }: {
    ethersSigner?: EthersSigner;
    viemSigner?: ViemSigner;
    viemPublicClient?: ViemPublicClient;
    privateKeyAccount?: PrivateKeyAccount;
  }) {
    const gmxSigner = new ISigner({ ethersSigner, viemSigner, viemPublicClient, privateKeyAccount });
    await gmxSigner._initializationLock;
    return gmxSigner;
  }

  static fromPrivateKeyAccount(privateKeyAccount: PrivateKeyAccount): ISigner {
    const gmxSigner = new ISigner({ privateKeyAccount });
    return gmxSigner;
  }

  static fromViemSigner(viemSigner: ViemSigner): ISigner {
    const gmxSigner = new ISigner({ viemSigner });
    return gmxSigner;
  }

  async sendTransaction(params: ISignerSendTransactionParams): Promise<ISignerSendTransactionResult> {
    if (!Number.isSafeInteger(params.chainId) || params.chainId <= 0) {
      throw new Error("Transaction chainId is required");
    }

    return this.match<ISignerSendTransactionResult>({
      viem: async (signer: ViemSigner) => {
        const chain = getViemChain(params.chainId);
        if (!chain) {
          throw new Error(`Unsupported transaction chainId: ${params.chainId}`);
        }

        const format = chain.formatters?.transactionRequest?.format ?? formatTransactionRequest;
        const client: ViemSigner = {
          ...signer,
          chain: {
            ...chain,
            formatters: {
              ...chain.formatters,
              transactionRequest: {
                type: "transactionRequest" as const,
                // Viem's default formatter drops chainId from eth_sendTransaction.
                format: (request: Parameters<typeof formatTransactionRequest>[0], action?: string) => ({
                  ...format(request, action),
                  chainId: numberToHex(params.chainId),
                }),
              },
            },
          },
        };

        return sendTransaction(client, {
          to: await toAddress(params.to),
          data: toHexData(params.data),
          value: toBigInt(params.value),
          gas: toBigInt(params.gasLimit),
          gasPrice: toBigInt(params.gasPrice),
          maxFeePerGas: toBigInt(params.maxFeePerGas) as undefined,
          maxPriorityFeePerGas: toBigInt(params.maxPriorityFeePerGas) as undefined,
          nonce: params.nonce !== undefined ? Number(params.nonce) : undefined,
        }).then((hash) => ({
          hash,
          wait: async () => {
            let replacement: ReplacementReason | undefined;
            const receipt = await signer.waitForTransactionReceipt({
              hash,
              onReplaced: ({ reason }) => {
                replacement = reason;
              },
            });
            return {
              blockNumber: Number(receipt.blockNumber),
              status: receipt.status === "success" && getIsReplacementExecuted(replacement) ? 1 : 0,
            };
          },
        }));
      },
      ethers: (signer: EthersSigner) =>
        signer
          .sendTransaction({
            chainId: params.chainId,
            to: params.to,
            data: params.data,
            value: params.value,
            gasLimit: params.gasLimit,
            gasPrice: params.gasPrice,
            maxFeePerGas: params.maxFeePerGas,
            maxPriorityFeePerGas: params.maxPriorityFeePerGas,
            nonce: params.nonce !== undefined ? Number(params.nonce) : undefined,
          })
          .then(({ hash, wait }) => ({
            hash,
            wait: () =>
              wait().then((receipt) =>
                receipt
                  ? {
                      blockNumber: Number(receipt.blockNumber),
                      status: receipt.status === 1 ? 1 : 0,
                    }
                  : undefined
              ),
          })),
    });
  }

  async estimateGas(params: ISignerEstimateGasParams): Promise<bigint> {
    return this.match<bigint>({
      viem: async (signer: ViemSigner) =>
        signer.estimateGas({
          to: await toAddress(params.to),
          data: toHexData(params.data),
          value: toBigInt(params.value),
          account: await toAddress(params.from),
          gas: toBigInt(params.gasLimit),
          gasPrice: toBigInt(params.gasPrice),
          maxFeePerGas: toBigInt(params.maxFeePerGas) as undefined,
          maxPriorityFeePerGas: toBigInt(params.maxPriorityFeePerGas) as undefined,
          nonce: params.nonce !== undefined ? Number(params.nonce) : undefined,
          stateOverride: params.stateOverride,
        }),
      ethers: (signer: EthersSigner) => {
        if (params.stateOverride?.length) {
          throw new Error("State override is not supported for ethers signer");
        }
        return signer.estimateGas({
          to: params.to,
          data: params.data,
          value: params.value,
          gasLimit: params.gasLimit,
          gasPrice: params.gasPrice,
          maxFeePerGas: params.maxFeePerGas,
          maxPriorityFeePerGas: params.maxPriorityFeePerGas,
          from: params.from,
        });
      },
    });
  }

  async call(params: ISignerTransactionParams): Promise<string> {
    return this.match<string>({
      viem: async (signer: ViemSigner) =>
        await signer
          .call({
            to: await toAddress(params.to),
            data: toHexData(params.data),
            value: toBigInt(params.value),
            account: await toAddress(params.from),
            gas: toBigInt(params.gasLimit),
            gasPrice: toBigInt(params.gasPrice),
            maxFeePerGas: toBigInt(params.maxFeePerGas) as undefined,
            maxPriorityFeePerGas: toBigInt(params.maxPriorityFeePerGas) as undefined,
            nonce: params.nonce !== undefined ? Number(params.nonce) : undefined,
          })
          .then(({ data }) => data ?? "0x"),
      ethers: (signer: EthersSigner) =>
        signer.call({
          to: params.to,
          data: params.data,
          value: params.value,
          gasLimit: params.gasLimit,
          gasPrice: params.gasPrice,
          maxFeePerGas: params.maxFeePerGas,
          maxPriorityFeePerGas: params.maxPriorityFeePerGas,
          from: params.from,
          nonce: params.nonce !== undefined ? Number(params.nonce) : undefined,
        }),
    });
  }

  async signTypedData(domain: SignatureDomain, types: SignatureTypes, value: Record<string, any>): Promise<string> {
    return this.match<string>({
      viem: async (signer: ViemSigner) =>
        // TODO: check if primaryType is correct
        signer.signTypedData({ domain, types, message: value, primaryType: Object.keys(types)[0] }),
      ethers: (signer: EthersSigner) => signer.signTypedData(domain, types, value),
      privateKeyAccount: (signer: PrivateKeyAccount) =>
        signer.signTypedData({ domain, types, message: value, primaryType: Object.keys(types)[0] }),
    });
  }

  async send(method: "eth_signTypedData_v4", params: any[]): Promise<string> {
    return this.match<string>({
      viem: async (signer: ViemSigner) => signer.request({ method, params: params as any }),
      ethers: (signer: EthersSigner) => (signer.provider as BrowserProvider | JsonRpcProvider).send(method, params),
    });
  }

  async getBlockNumber(): Promise<number> {
    return this.match<number>({
      viem: async (signer: ViemSigner) => signer.getBlockNumber().then(Number),
      ethers: (signer: EthersSigner) => signer.provider!.getBlockNumber(),
    });
  }

  async getTransaction(hash: string): Promise<ISignerTransactionParams | undefined> {
    return this.match<ISignerTransactionParams | undefined>({
      viem: async (signer: ViemSigner) =>
        signer
          .getTransaction({
            hash: toHexData(hash)!,
          })
          .then((tx): ISignerTransactionParams | undefined => ({
            chainId: tx.chainId,
            to: tx.to,
            data: tx.input,
            value: tx.value,
            gasLimit: tx.gas,
            gasPrice: tx.gasPrice,
            maxFeePerGas: tx.maxFeePerGas,
            maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
            from: tx.from,
            nonce: tx.nonce,
          })),
      ethers: (signer: EthersSigner) =>
        signer.provider!.getTransaction(hash).then((tx): ISignerTransactionParams | undefined =>
          !tx
            ? undefined
            : {
                chainId: tx.chainId,
                to: tx.to,
                data: tx.data,
                value: tx.value,
                gasLimit: tx.gasLimit,
                gasPrice: tx.gasPrice,
                maxFeePerGas: tx.maxFeePerGas,
                maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
                from: tx.from,
                nonce: tx.nonce,
              }
        ),
    });
  }

  get provider() {
    return this;
  }

  private async match<T>(branches: {
    viem: (signer: ViemSigner) => T | Promise<T>;
    ethers: (signer: EthersSigner) => T | Promise<T>;
    viemPublicClient?: (signer: ViemPublicClient) => T | Promise<T>;
    privateKeyAccount?: (signer: PrivateKeyAccount) => T | Promise<T>;
  }): Promise<T> {
    switch (this.type) {
      case "ethers":
        return await branches.ethers(this.signer as EthersSigner);
      case "viem":
        return await branches.viem(this.signer as ViemSigner);
      case "viemPublicClient":
        return branches.viemPublicClient
          ? await branches.viemPublicClient(this.signer as ViemPublicClient)
          : await branches.viem(this.signer as ViemSigner);
      case "privateKeyAccount": {
        if (!branches.privateKeyAccount) {
          throw new Error("Private key account branch is not defined");
        }
        return await branches.privateKeyAccount(this.signer as PrivateKeyAccount);
      }
      default: {
        return mustNeverExist(this.type);
      }
    }
  }
}

export async function toAddress(address: AddressLike | undefined | null): Promise<Address | undefined> {
  if (address === undefined) {
    return undefined;
  }
  if (typeof address === "string") {
    if (!isAddress(address)) {
      throw new Error("Invalid address");
    }

    return address;
  }
  const awaitedAddress = await address;
  if (!awaitedAddress) {
    return undefined;
  }
  if (typeof awaitedAddress === "string") {
    if (!isAddress(awaitedAddress)) {
      throw new Error("Invalid address");
    }

    return awaitedAddress;
  }
  const resolvedAddress = await awaitedAddress.getAddress();

  if (!isAddress(resolvedAddress)) {
    throw new Error("Invalid address");
  }

  return resolvedAddress;
}
