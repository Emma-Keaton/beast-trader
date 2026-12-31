/**
 * ONNX Runtime inference loader.
 *
 * Loads quantized LightGBM / NLinear models exported from Python CI training.
 * Runs in <10ms per inference. Model file is <15MB (FP16/INT8 quantized).
 */

let createInferenceSession: any = null;
let OnnxTensor: any = null;

try {
  const ort = require("onnxruntime-node");
  createInferenceSession = ort.createInferenceSession;
  OnnxTensor = ort.Tensor;
} catch {
  // ONNX Runtime not available — inference will fall back to rules-based.
  console.log("[onnx] onnxruntime-node not available — ONNX inference disabled (fallback active)");
}

let session: any = null;
let modelPath: string | null = null;
let inputNames: string[] = [];
let outputNames: string[] = [];

export interface InferenceInput {
  features: number[][];
}

export interface InferenceOutput {
  probabilities: number[][];
  predictions: number[];
}

/** Load the ONNX model from disk. Call once at startup. */
export async function loadModel(modelFilePath: string) {
  if (!createInferenceSession) {
    throw new Error("onnxruntime-node not available — cannot load ONNX model");
  }
  if (session && modelPath === modelFilePath) return session;
  session = await createInferenceSession(modelFilePath);
  modelPath = modelFilePath;
  inputNames = session.inputNames.map((n: string) => n);
  outputNames = session.outputNames.map((n: string) => n);
  console.log(`[onnx] model loaded: ${modelFilePath} (inputs: ${inputNames.join(",")}, outputs: ${outputNames.join(",")})`);
  return session;
}

/** Run inference on a batch of feature vectors. */
export async function infer(inputs: number[][]): Promise<InferenceOutput> {
  if (!session) throw new Error("ONNX model not loaded. Call loadModel() first.");

  const inputTensor = new OnnxTensor(
    "float32",
    Float32Array.from(inputs.flat()),
    [inputs.length, inputs[0]?.length ?? 0],
  );

  const feeds: Record<string, any> = {};
  feeds[inputNames[0]] = inputTensor;

  const results = await session.run(feeds);
  const outputName = outputNames[0];
  const outputTensor = results[outputName];
  const data = outputTensor.data as Float32Array;

  // Assume output shape: [batch, num_classes] or [batch]
  const batchSize = inputs.length;
  const numClasses = data.length / batchSize;

  const probabilities: number[][] = [];
  const predictions: number[] = [];

  for (let i = 0; i < batchSize; i++) {
    const row: number[] = [];
    let maxProb = -Infinity;
    let maxIdx = 0;
    for (let c = 0; c < numClasses; c++) {
      const p = data[i * numClasses + c];
      row.push(p);
      if (p > maxProb) {
        maxProb = p;
        maxIdx = c;
      }
    }
    probabilities.push(row);
    predictions.push(maxIdx);
  }

  return { probabilities, predictions };
}

/** Single inference: returns P(up) for a feature vector. */
export async function predictUp(features: number[]): Promise<number> {
  const result = await infer([features]);
  // Assume class 1 = up, class 0 = down
  return result.probabilities[0]?.[1] ?? result.probabilities[0]?.[0] ?? 0.5;
}

export function isModelLoaded(): boolean {
  return session !== null;
}
