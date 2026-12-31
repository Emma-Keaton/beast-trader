declare module "ccxt" {
  const _default: any;
  export default _default;
  export { _default as ccxt };
}

declare module "onnxruntime-node" {
  export function createInferenceSession(modelPath: string): Promise<any>;
  export class Tensor {
    constructor(type: string, data: TypedArray, dims: number[]);
    data: Float32Array | Int64Array | BigInt64Array | BigUint64Array | Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array;
    dims: number[];
    type: string;
  }
}

declare module "technicalindicators" {
  export const RSI: { calculate: (opts: { period: number; values: number[] }) => number[] };
  export const SMA: { calculate: (opts: { period: number; values: number[] }) => number[] };
  export const EMA: { calculate: (opts: { period: number; values: number[] }) => number[] };
}