/**
 * Online learning layer — River-style incremental updates.
 *
 * Updates a per-chat or global linear model on every settled trade.
 * State is tiny (<500KB), saved per cycle. Used as an adjustment to the
 * ONNX model's P(up) output.
 */

export interface OnlineModelState {
  weights: number[];
  bias: number;
  learningRate: number;
  nUpdates: number;
  version: string;
}

const DEFAULT_STATE: OnlineModelState = {
  weights: [],
  bias: 0,
  learningRate: 0.01,
  nUpdates: 0,
  version: "v1",
};

export function predictOnline(state: OnlineModelState, features: number[]): number {
  if (!state.weights || state.weights.length !== features.length) return 0.5;
  let z = state.bias;
  for (let i = 0; i < features.length; i++) {
    z += state.weights[i] * features[i];
  }
  return 1 / (1 + Math.exp(-z));
}

export function updateOnline(
  state: OnlineModelState,
  features: number[],
  label: number,
): OnlineModelState {
  const prediction = predictOnline(state, features);
  const error = label - prediction;
  const lr = state.learningRate;

  const newWeights = [...state.weights];
  for (let i = 0; i < features.length; i++) {
    newWeights[i] += lr * error * features[i];
  }

  return {
    ...state,
    weights: newWeights,
    bias: state.bias + lr * error,
    nUpdates: state.nUpdates + 1,
  };
}

export function initOnlineModel(featureWidth: number): OnlineModelState {
  return {
    ...DEFAULT_STATE,
    weights: Array(featureWidth).fill(0),
    bias: 0,
    nUpdates: 0,
  };
}