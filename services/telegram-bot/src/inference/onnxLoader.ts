/**
 * ONNX Runtime inference loader.
 *
 * In the Telegram serverless deployment, ONNX inference runs on the Vercel Worker.
 * This module proxies inference requests to the Vercel Worker endpoint.
 */

export interface InferenceInput {
  features: number[][];
}

export interface InferenceOutput {
  probabilities: number[][];
  predictions: number[];
}

let modelPath: string | null = null;

/** Load the ONNX model from disk. In serverless, this is a no-op (inference is proxied to Vercel). */
export async function loadModel(modelFilePath: string) {
  modelPath = modelFilePath;
  console.log(`[onnx] model path recorded: ${modelFilePath} (inference proxied to Vercel)`);
  return null;
}

/** Run inference via Vercel Worker endpoint. */
export async function infer(inputs: number[][]): Promise<InferenceOutput> {
  const baseUrl = process.env.VERCEL_WORKER_URL;
  if (!baseUrl) {
    throw new Error("VERCEL_WORKER_URL not configured — cannot run inference");
  }

  const res = await fetch(`${baseUrl}/api/infer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Vercel-Health-Key": process.env.VERCEL_WORKER_KEY ?? "",
    },
    body: JSON.stringify({ features: inputs }),
  });
  if (!res.ok) throw new Error(`Inference failed: ${res.status}`);
  return (await res.json()) as InferenceOutput;
}

/** Single inference: returns P(up) for a feature vector. */
export async function predictUp(features: number[]): Promise<number> {
  const result = await infer([features]);
  return result.probabilities[0]?.[1] ?? result.probabilities[0]?.[0] ?? 0.5;
}

export function isModelLoaded(): boolean {
  return modelPath !== null;
}