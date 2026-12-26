import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { writeExternalDataGraph } from '../../src/engine/onnx-external-data'
import { embeddingModelFiles } from '../support/models'

// A minimal protobuf encoder and decoder, written from the wire format spec, so the test checks
// the rewrite against bytes it builds itself rather than against the code under test.
const varint = (value: number): number[] => {
  const bytes: number[] = []
  while (value >= 128) {
    bytes.push((value % 128) | 128)
    value = Math.floor(value / 128)
  }
  return [...bytes, value]
}
const bytesField = (field: number, payload: Uint8Array | string): Buffer => {
  const data = typeof payload === 'string' ? Buffer.from(payload) : Buffer.from(payload)
  return Buffer.concat([Buffer.from([...varint(field * 8 + 2), ...varint(data.length)]), data])
}
const numberField = (field: number, value: number): Buffer =>
  Buffer.from([...varint(field * 8), ...varint(value)])

interface Decoded {
  field: number
  value: number | Buffer
}
function decode(buffer: Buffer): Decoded[] {
  const out: Decoded[] = []
  let at = 0
  const read = (): number => {
    let value = 0
    let shift = 1
    for (;;) {
      const byte = buffer[at++]
      value += (byte & 127) * shift
      shift *= 128
      if (byte < 128) return value
    }
  }
  while (at < buffer.length) {
    const tag = read()
    if (tag % 8 === 0) out.push({ field: Math.floor(tag / 8), value: read() })
    else {
      const length = read()
      out.push({ field: Math.floor(tag / 8), value: buffer.subarray(at, at + length) })
      at += length
    }
  }
  return out
}
const sub = (decoded: Decoded[], field: number): Buffer[] =>
  decoded.filter((d) => d.field === field).map((d) => d.value as Buffer)

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'onnx-external-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('mapping an ONNX model’s weights from its own file', () => {
  const weights = Buffer.alloc(2_000, 7)
  const scale = Buffer.from([1, 2, 3, 4])
  const model = Buffer.concat([
    numberField(1, 8), // ir_version
    bytesField(
      7, // graph
      Buffer.concat([
        bytesField(1, 'a node'),
        bytesField(
          5, // a large initializer
          Buffer.concat([
            numberField(1, 2000), // dims
            numberField(2, 2), // uint8
            bytesField(8, 'weights'),
            bytesField(9, weights)
          ])
        ),
        bytesField(5, Buffer.concat([bytesField(8, 'scale'), bytesField(9, scale)])),
        bytesField(2, 'graph name')
      ])
    ),
    bytesField(8, 'opset')
  ])

  test('points each large weight at its bytes inside the model and keeps everything else', async () => {
    const modelPath = join(dir, 'model.onnx')
    const graphPath = join(dir, 'model.graph.onnx')
    await writeFile(modelPath, model)

    const summary = writeExternalDataGraph(modelPath, graphPath)

    expect(summary).toEqual({ externalTensors: 1, externalBytes: 2_000 })
    const top = decode(await readFile(graphPath))
    expect(top.map((d) => d.field)).toEqual([1, 7, 8])
    expect(top[0].value).toBe(8)
    expect(sub(top, 8)[0].toString()).toBe('opset')

    const graph = decode(sub(top, 7)[0])
    expect(graph.map((d) => d.field)).toEqual([1, 5, 5, 2])
    expect(sub(graph, 1)[0].toString()).toBe('a node')
    const [large, small] = sub(graph, 5).map(decode)

    expect(large.find((d) => d.field === 9)).toBeUndefined()
    expect(sub(large, 8)[0].toString()).toBe('weights')
    expect(large.find((d) => d.field === 14)?.value).toBe(1) // data_location: EXTERNAL
    const external = Object.fromEntries(
      sub(large, 13).map((entry) => {
        const [key, value] = sub(decode(entry), 1).concat(sub(decode(entry), 2))
        return [key.toString(), value.toString()]
      })
    )
    expect(external.location).toBe('model.onnx')
    const offset = Number(external.offset)
    expect(Number(external.length)).toBe(2_000)
    expect(model.subarray(offset, offset + 2_000)).toEqual(weights)

    expect(sub(small, 9)[0]).toEqual(scale)
    expect(small.find((d) => d.field === 13)).toBeUndefined()
  })

  test('leaves no partial file behind and refuses a file that is not an ONNX model', async () => {
    const notModel = join(dir, 'notes.onnx')
    await writeFile(notModel, Buffer.concat([numberField(1, 8), bytesField(8, 'no graph')]))
    expect(() => writeExternalDataGraph(notModel, join(dir, 'out.onnx'))).toThrow(/no graph/)

    const truncated = join(dir, 'truncated.onnx')
    await writeFile(truncated, model.subarray(0, 100))
    expect(() => writeExternalDataGraph(truncated, join(dir, 'out.onnx'))).toThrow(/truncated/)

    expect((await readdir(dir)).sort()).toEqual(['notes.onnx', 'truncated.onnx'])
  })

  const files = embeddingModelFiles()
  test.skipIf(!files)(
    'gives ONNX Runtime the same model: the same outputs from the rewritten graph',
    async () => {
      const graphPath = join(dir, 'graph.onnx')
      // The graph must sit next to the model it points into.
      const modelPath = join(dir, 'model.onnx')
      await writeFile(modelPath, await readFile(files!.modelPath))
      writeExternalDataGraph(modelPath, graphPath)

      const feeds = {
        input_ids: new ort.Tensor('int64', BigInt64Array.from([0n, 9_000n, 1_234n, 2n]), [1, 4]),
        attention_mask: new ort.Tensor('int64', BigInt64Array.from([1n, 1n, 1n, 1n]), [1, 4]),
        token_type_ids: new ort.Tensor('int64', new BigInt64Array(4), [1, 4])
      }
      const outputs = []
      for (const path of [modelPath, graphPath]) {
        const session = await ort.InferenceSession.create(path)
        outputs.push((await session.run(feeds)).last_hidden_state.data)
        await session.release()
      }
      expect(outputs[1]).toEqual(outputs[0])
    }
  )
})
