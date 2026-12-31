/**
 * Models as ONNX files.
 *
 * The app's own models are written as ONNX, and any ONNX model trained elsewhere
 * (scikit-learn, LightGBM, PyTorch) can be loaded next to them with
 * `npm run model:import`. Both run through the same runtime.
 *
 * The runtime is the WebAssembly build: one file on every platform, small enough
 * for a serverless function.
 */

/* ── writing: the few protobuf messages a linear model needs ──────────────── */

const varint = (n) => {
  const out = [];
  let v = BigInt(n);
  while (v > 127n) {
    out.push(Number(v & 127n) | 128);
    v >>= 7n;
  }
  return Buffer.from([...out, Number(v)]);
};
const int = (field, n) => Buffer.concat([varint(field << 3), varint(n)]);
const bytes = (field, b) => Buffer.concat([varint((field << 3) | 2), varint(b.length), b]);
const str = (field, s) => bytes(field, Buffer.from(s, "utf8"));
const msg = (...parts) => Buffer.concat(parts);

const FLOAT = 1;
const tensor = (name, dims, values) =>
  msg(...dims.map((d) => int(1, d)), int(2, FLOAT), str(8, name), bytes(9, Buffer.from(Float32Array.from(values).buffer)));
const node = (op, inputs, output) => msg(...inputs.map((i) => str(1, i)), str(2, output), str(4, op));
/** `N` rows (named, so any batch size works) by `cols`. */
const valueInfo = (name, cols) => {
  const shape = msg(bytes(1, str(2, "N")), bytes(1, int(1, cols)));
  return msg(str(1, name), bytes(2, bytes(1, msg(int(1, FLOAT), bytes(2, shape)))));
};

/** P(win) = sigmoid(calibrated(weights · standardised(x) + bias)), as one ONNX graph. */
export function toOnnx(model) {
  const d = model.weights.length;
  const { a = 1, c = 0, zMean = 0, zStd = 1 } = model.calib ?? {};
  const scale = zStd ? a / zStd : a;
  const graph = msg(
    bytes(1, node("Sub", ["x", "mean"], "centred")),
    bytes(1, node("Div", ["centred", "std"], "scaled")),
    bytes(1, node("MatMul", ["scaled", "weights"], "sum")),
    bytes(1, node("Add", ["sum", "bias"], "logit")),
    bytes(1, node("Sigmoid", ["logit"], "p")),
    str(2, "strategy"),
    bytes(5, tensor("mean", [d], model.scaler.mean)),
    bytes(5, tensor("std", [d], model.scaler.std)),
    bytes(5, tensor("weights", [d, 1], model.weights.map((w) => w * scale))),
    bytes(5, tensor("bias", [1], [(model.bias - (zStd ? zMean : 0)) * scale + c])),
    bytes(11, valueInfo("x", d)),
    bytes(12, valueInfo("p", 1)),
  );
  return msg(int(1, 8), str(2, "beast-trader"), bytes(7, graph), bytes(8, int(2, 13)));
}

/* ── running ──────────────────────────────────────────────────────────────── */

let runtime = null;
async function ort() {
  runtime ??= import("onnxruntime-web").then((m) => {
    const o = m.default ?? m;
    o.env.wasm.numThreads = 1;
    o.env.logLevel = "error";
    return o;
  });
  try {
    return await runtime;
  } catch (err) {
    runtime = null;
    throw err;
  }
}

const sessions = new Map();
async function sessionFor(key, base64) {
  if (!sessions.has(key)) {
    if (sessions.size > 32) sessions.clear();
    sessions.set(key, ort().then((o) => o.InferenceSession.create(Buffer.from(base64, "base64"), { executionProviders: ["wasm"] })));
  }
  try {
    return await sessions.get(key);
  } catch (err) {
    sessions.delete(key);
    throw err;
  }
}

/**
 * P(win) for each row.
 * Reads the output named like a probability, else the first. A two-column output
 * is [lose, win], which is how scikit-learn and LightGBM export classifiers.
 */
export async function runOnnx(key, base64, rows) {
  const o = await ort();
  const s = await sessionFor(key, base64);
  const d = rows[0].length;
  const input = new o.Tensor("float32", Float32Array.from(rows.flat()), [rows.length, d]);
  const result = await s.run({ [s.inputNames[0]]: input });
  const name = s.outputNames.find((n) => /prob/i.test(n)) ?? s.outputNames[0];
  const { data } = result[name];
  const cols = data.length / rows.length;
  if (cols !== 1 && cols !== 2) throw new Error(`expected one or two outputs per row, got ${cols}`);
  const out = rows.map((_, i) => Number(data[i * cols + cols - 1]));
  if (out.some((p) => !(p >= 0 && p <= 1))) throw new Error("the model did not return probabilities");
  return out;
}
