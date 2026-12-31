import { createInferenceSession, Tensor } from "onnxruntime-node";

let session: any = null;
let inputNames: string[] = [];
let outputNames: string[] = [];

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Verify API key
  const apiKey = req.headers["x-vercel-health-key"];
  if (apiKey !== process.env.VERCEL_WORKER_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const { features } = req.body as { features: number[][] };
    if (!Array.isArray(features)) {
      return res.status(400).json({ error: "features array required" });
    }

    if (!session) {
      // Load model from disk
      const modelPath = process.env.MODEL_PATH ?? "/tmp/beast-trader/models/direction-v3.onnx";
      session = await createInferenceSession(modelPath);
      inputNames = session.inputNames.map((n: string) => n);
      outputNames = session.outputNames.map((n: string) => n);
    }

    const inputTensor = new Tensor(
      "float32",
      Float32Array.from(features.flat()),
      [features.length, features[0]?.length ?? 0]
    );

    const feeds: Record<string, Tensor> = {};
    feeds[inputNames[0]] = inputTensor;

    const results = await session.run(feeds);
    const outputName = outputNames[0];
    const outputTensor = results[outputName] as Tensor;
    const data = outputTensor.data as Float32Array;

    const batchSize = features.length;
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

    res.json({ probabilities, predictions });
  } catch (err: any) {
    console.error("Inference error:", err.message);
    res.status(500).json({ error: err.message });
  }
}