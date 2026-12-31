declare module "sql.js" {
  export function initSqlJs(opts?: { locateFile?: (filename: string) => string }): Promise<{
    Database: new (data?: Uint8Array | string) => {
      exec(sql: string): void;
      prepare(sql: string): { get(params?: any[]): any | null; run(params?: any[]): any; free(): void; };
      export(): Uint8Array;
    };
  }>;
}

declare module "onnxruntime-node" {
  export function createInferenceSession(modelPath: string): Promise<{
    inputNames: string[];
    outputNames: string[];
    run(feeds: Record<string, any>): Promise<Record<string, any>>;
  }>;
  export class Tensor {
    constructor(type: string, data: Float32Array | number[], dims: number[]);
    data: Float32Array;
  }
}

declare module "technicalindicators" {
  export class EMA { static calculate(opts: any): number[]; }
  export class RSI { static calculate(opts: any): number[]; }
  export class SMA { static calculate(opts: any): number[]; }
}

declare module "ccxt" {
  const _default: any;
  export default _default;
}

declare module "viem" {
  export function createWalletClient(opts: any): any;
  export function http(opts?: any): any;
}

declare module "viem/accounts" {
  export function privateKeyToAccount(key: string): any;
}

declare module "@solana/web3.js" {
  export function createSolanaRpc(opts: any): any;
}

declare var process: { env: Record<string, string | undefined>; };
declare var console: { log(...args: any[]): void; error(...args: any[]): void; warn(...args: any[]): void; };