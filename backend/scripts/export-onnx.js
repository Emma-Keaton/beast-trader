/**
 * Export the trained logistic regression model to ONNX format.
 *
 * Reads `backend/data/models/direction-v3.json` (produced by `npm run train`)
 * and writes `backend/data/models/direction-v3.onnx` — an ONNX model with a
 * single Gemm + Sigmoid graph that `onnxruntime-node` can load in the
 * serverless bot.
 *
 * Usage:
 *   node scripts/export-onnx.js
 */

import fs from "node:fs";
import path from "node:path";
import { config } from "../src/config.js";

const MODEL_JSON = path.join(config.dataDir, "models", "direction-v3.json");
const MODEL_ONNX = path.join(config.dataDir, "models", "direction-v3.onnx");

const TensorProto_DataType = { FLOAT: 1 };
const AttributeProto_AttributeType = { FLOAT: 1, INT: 2 };

function encodeVarint(n) {
  const out = [];
  while (n > 0x7f) { out.push(0x80 | (n & 0x7f)); n >>>= 7; }
  out.push(n);
  return Buffer.from(out);
}

function fieldTag(fieldNumber, wireType) {
  return encodeVarint((fieldNumber << 3) | wireType);
}

function lengthDelimited(value) {
  const b = Buffer.from(value, "utf8");
  return Buffer.concat([encodeVarint(b.length), b]);
}

function buildOnnxModel(featureCount, weights, bias) {
  const nodes = [];
  nodes.push({
    op_type: "Gemm",
    input: ["X", "A", "B"],
    output: ["Y"],
    attributes: [
      { name: "transA", type: AttributeProto_AttributeType.INT, i: 0 },
      { name: "transB", type: AttributeProto_AttributeType.INT, i: 1 },
      { name: "alpha", type: AttributeProto_AttributeType.FLOAT, f: 1.0 },
      { name: "beta", type: AttributeProto_AttributeType.FLOAT, f: 1.0 },
    ],
  });
  nodes.push({
    op_type: "Sigmoid",
    input: ["Y"],
    output: ["Z"],
    attributes: [],
  });

  let graphBuf = Buffer.alloc(0);
  function append(buf) { graphBuf = Buffer.concat([graphBuf, buf]); }

  append(lengthDelimited("logistic_regression"));

  for (const node of nodes) {
    let nodeBuf = Buffer.alloc(0);
    function nappend(b) { nodeBuf = Buffer.concat([nodeBuf, b]); }
    nappend(fieldTag(1, 2)); nappend(lengthDelimited(node.op_type));
    for (const inp of node.input) {
      nappend(fieldTag(3, 2)); nappend(lengthDelimited(inp));
    }
    for (const out of node.output) {
      nappend(fieldTag(4, 2)); nappend(lengthDelimited(out));
    }
    for (const attr of node.attributes) {
      let attrBuf = Buffer.alloc(0);
      function aappend(b) { attrBuf = Buffer.concat([attrBuf, b]); }
      aappend(fieldTag(1, 2)); aappend(lengthDelimited(attr.name));
      aappend(fieldTag(2, 0)); aappend(encodeVarint(attr.type));
      if (attr.type === AttributeProto_AttributeType.FLOAT) {
        const fbuf = Buffer.alloc(4); fbuf.writeFloatLE(attr.f);
        aappend(fieldTag(4, 5)); aappend(fbuf);
      } else if (attr.type === AttributeProto_AttributeType.INT) {
        aappend(fieldTag(6, 0)); aappend(encodeVarint(attr.i));
      }
      const attrField = fieldTag(5, 2);
      nappend(attrField);
      nappend(encodeVarint(attrBuf.length));
      nappend(attrBuf);
    }
    const nodeField = fieldTag(2, 2);
    append(nodeField);
    append(encodeVarint(nodeBuf.length));
    append(nodeBuf);
  }

  const initializers = [
    { name: "A", dims: [featureCount, 1], data: weights, dataType: TensorProto_DataType.FLOAT },
    { name: "B", dims: [1], data: [bias], dataType: TensorProto_DataType.FLOAT },
  ];
  for (const init of initializers) {
    let initBuf = Buffer.alloc(0);
    function iappend(b) { initBuf = Buffer.concat([initBuf, b]); }
    iappend(fieldTag(1, 2)); iappend(lengthDelimited(init.name));
    for (const d of init.dims) {
      iappend(fieldTag(2, 0)); iappend(encodeVarint(d));
    }
    iappend(fieldTag(3, 0)); iappend(encodeVarint(init.dataType));
    for (const v of init.data) {
      const fbuf = Buffer.alloc(4); fbuf.writeFloatLE(v);
      iappend(fieldTag(5, 5)); iappend(fbuf);
    }
    const initField = fieldTag(11, 2);
    append(initField);
    append(encodeVarint(initBuf.length));
    append(initBuf);
  }

  let inputBuf = Buffer.alloc(0);
  function inappend(b) { inputBuf = Buffer.concat([inputBuf, b]); }
  inappend(fieldTag(1, 2)); inappend(lengthDelimited("X"));
  let typeBuf = Buffer.alloc(0);
  function tappend(b) { typeBuf = Buffer.concat([typeBuf, b]); }
  let tensorTypeBuf = Buffer.alloc(0);
  function ttappend(b) { tensorTypeBuf = Buffer.concat([tensorTypeBuf, b]); }
  ttappend(fieldTag(1, 0)); ttappend(encodeVarint(1));
  let shapeBuf = Buffer.alloc(0);
  shapeBuf = Buffer.concat([shapeBuf, fieldTag(1, 0), encodeVarint(-1)]);
  ttappend(fieldTag(3, 2)); ttappend(encodeVarint(shapeBuf.length)); ttappend(shapeBuf);
  let shapeBuf2 = Buffer.alloc(0);
  shapeBuf2 = Buffer.concat([shapeBuf2, fieldTag(1, 0), encodeVarint(featureCount)]);
  ttappend(fieldTag(3, 2)); ttappend(encodeVarint(shapeBuf2.length)); ttappend(shapeBuf2);
  inappend(fieldTag(2, 2)); inappend(encodeVarint(typeBuf.length)); inappend(typeBuf);
  append(fieldTag(9, 2));
  append(encodeVarint(inputBuf.length));
  append(inputBuf);

  let outputBuf = Buffer.alloc(0);
  function outappend(b) { outputBuf = Buffer.concat([outputBuf, b]); }
  outappend(fieldTag(1, 2)); outappend(lengthDelimited("Z"));
  let outTypeBuf = Buffer.alloc(0);
  function otappend(b) { outTypeBuf = Buffer.concat([outTypeBuf, b]); }
  let outTensorBuf = Buffer.alloc(0);
  function ottappend(b) { outTensorBuf = Buffer.concat([outTensorBuf, b]); }
  ottappend(fieldTag(1, 0)); ottappend(encodeVarint(1));
  let outShapeBuf = Buffer.alloc(0);
  outShapeBuf = Buffer.concat([outShapeBuf, fieldTag(1, 0), encodeVarint(-1)]);
  ottappend(fieldTag(3, 2)); ottappend(encodeVarint(outShapeBuf.length)); ottappend(outShapeBuf);
  let outShapeBuf2 = Buffer.alloc(0);
  outShapeBuf2 = Buffer.concat([outShapeBuf2, fieldTag(1, 0), encodeVarint(1)]);
  ottappend(fieldTag(3, 2)); ottappend(encodeVarint(outShapeBuf2.length)); ottappend(outShapeBuf2);
  otappend(fieldTag(1, 2)); otappend(encodeVarint(outTensorBuf.length)); otappend(outTensorBuf);
  outappend(fieldTag(2, 2)); outappend(encodeVarint(outTypeBuf.length)); outappend(outTypeBuf);
  append(fieldTag(10, 2));
  append(encodeVarint(outputBuf.length));
  append(outputBuf);

  let modelBuf = Buffer.alloc(0);
  function mappend(b) { modelBuf = Buffer.concat([modelBuf, b]); }
  mappend(fieldTag(1, 2)); mappend(lengthDelimited("beast-trader"));
  mappend(fieldTag(2, 0)); mappend(encodeVarint(7));
  mappend(fieldTag(7, 2)); mappend(encodeVarint(graphBuf.length)); mappend(graphBuf);
  let opsetBuf = Buffer.alloc(0);
  function opappend(b) { opsetBuf = Buffer.concat([opsetBuf, b]); }
  opappend(fieldTag(1, 2)); opappend(lengthDelimited(""));
  opappend(fieldTag(2, 0)); opappend(encodeVarint(11));
  mappend(fieldTag(8, 2)); mappend(encodeVarint(opsetBuf.length)); mappend(opsetBuf);

  return modelBuf;
}

async function main() {
  if (!fs.existsSync(MODEL_JSON)) {
    console.error(`[export-onnx] model not found: ${MODEL_JSON}`);
    console.error("[export-onnx] run `npm run train` first to produce direction-v3.json");
    process.exitCode = 1;
    return;
  }

  const trained = JSON.parse(fs.readFileSync(MODEL_JSON, "utf8"));
  if (!trained.weights || !Array.isArray(trained.weights)) {
    console.error("[export-onnx] model has no weights array — cannot export");
    process.exitCode = 1;
    return;
  }

  const weights = trained.weights.map(Number);
  const bias = Number(trained.bias ?? 0);
  const featureCount = trained.features ? trained.features.length : weights.length;

  if (weights.length !== featureCount) {
    console.error(
      `[export-onnx] weight count (${weights.length}) != feature count (${featureCount})`,
    );
    process.exitCode = 1;
    return;
  }

  const onnxBytes = buildOnnxModel(featureCount, weights, bias);
  fs.mkdirSync(path.dirname(MODEL_ONNX), { recursive: true });
  fs.writeFileSync(MODEL_ONNX, onnxBytes);

  const sizeKB = (onnxBytes.length / 1024).toFixed(1);
  console.log(`[export-onnx] wrote ${MODEL_ONNX} (${sizeKB} KB, ${featureCount} features)`);
  console.log("[export-onnx] model ready for onnxruntime-node inference");
}

main().catch((e) => {
  console.error("[export-onnx] failed:", e);
  process.exitCode = 1;
});
