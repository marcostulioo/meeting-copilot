// Rewrites an ONNX model so ONNX Runtime maps its weights from disk instead of copying them into
// memory. Self-contained (Node built-ins only), so the embedding process can import it straight
// from TypeScript in tests.
//
// An ONNX file is a protobuf ModelProto whose graph holds every weight inline (TensorProto
// `raw_data`). ONNX Runtime copies inline weights into its own buffers, so a 118 MB model costs
// ~300 MB of memory. Weights stored as *external data* (a location, an offset and a length in
// another file) are memory-mapped instead: clean, file-backed pages the OS can drop at any time,
// which macOS does not count in a process's footprint. The trick here: the bytes of each inline
// weight already sit, contiguous, inside the model file itself, so a small copy of the graph
// whose weights point back into the original file needs no second copy of the weights on disk.
import { closeSync, fstatSync, openSync, readSync, renameSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'

/** Protobuf wire types used by ONNX. */
const VARINT = 0
const FIXED64 = 1
const LENGTH_DELIMITED = 2
const FIXED32 = 5

/** ModelProto.graph, GraphProto.initializer and the TensorProto fields involved. */
const MODEL_GRAPH = 7
const GRAPH_INITIALIZER = 5
const TENSOR_RAW_DATA = 9
const TENSOR_EXTERNAL_DATA = 13
const TENSOR_DATA_LOCATION = 14
const DATA_LOCATION_EXTERNAL = 1

/** Reads a file at any offset through a small window, so a large model is never read whole. */
class FileWindow {
  private window = Buffer.alloc(0)
  private windowStart = 0
  private readonly fd: number
  readonly size: number
  private readonly windowBytes: number

  // Plain fields, not parameter properties: Node's type stripping runs this file in tests.
  constructor(fd: number, size: number, windowBytes = 64 * 1024) {
    this.fd = fd
    this.size = size
    this.windowBytes = windowBytes
  }

  /** `length` bytes from `position` (a copy only when they cross the window). */
  read(position: number, length: number): Buffer {
    if (position < 0 || position + length > this.size) {
      throw new Error('The ONNX model is truncated or not a valid ONNX file')
    }
    const end = this.windowStart + this.window.length
    if (position >= this.windowStart && position + length <= end) {
      return this.window.subarray(position - this.windowStart, position - this.windowStart + length)
    }
    const bytes = Math.min(Math.max(length, this.windowBytes), this.size - position)
    const buffer = Buffer.alloc(bytes)
    readSync(this.fd, buffer, 0, bytes, position)
    this.window = buffer
    this.windowStart = position
    return buffer.subarray(0, length)
  }

  /** A varint at `position`, and where the next field starts. */
  varint(position: number): { value: number; next: number } {
    let value = 0
    let shift = 1
    for (let i = 0; i < 10; i++) {
      const byte = this.read(position + i, 1)[0]
      value += (byte & 0x7f) * shift
      shift *= 128
      if ((byte & 0x80) === 0) return { value, next: position + i + 1 }
    }
    throw new Error('The ONNX model has a malformed varint')
  }
}

/** One protobuf field: its number, and where its tag, its payload and its end are. */
interface Field {
  number: number
  wireType: number
  /** Where the tag starts (the whole field is `start`..`end`). */
  start: number
  /** Where the payload starts (after the length, for a length-delimited field). */
  payload: number
  end: number
}

/** The fields of the message at `start`..`end`, in order. */
function* fields(file: FileWindow, start: number, end: number): Generator<Field> {
  let position = start
  while (position < end) {
    const tag = file.varint(position)
    const number = Math.floor(tag.value / 8)
    const wireType = tag.value % 8
    let payload = tag.next
    let fieldEnd: number
    if (wireType === VARINT) fieldEnd = file.varint(payload).next
    else if (wireType === FIXED64) fieldEnd = payload + 8
    else if (wireType === FIXED32) fieldEnd = payload + 4
    else if (wireType === LENGTH_DELIMITED) {
      const length = file.varint(payload)
      payload = length.next
      fieldEnd = payload + length.value
    } else throw new Error(`The ONNX model uses an unsupported protobuf wire type (${wireType})`)
    if (fieldEnd > end) throw new Error('The ONNX model is truncated or not a valid ONNX file')
    yield { number, wireType, start: position, payload, end: fieldEnd }
    position = fieldEnd
  }
}

function encodeVarint(value: number): Buffer {
  const bytes: number[] = []
  let rest = value
  while (rest >= 128) {
    bytes.push((rest % 128) | 0x80)
    rest = Math.floor(rest / 128)
  }
  bytes.push(rest)
  return Buffer.from(bytes)
}

const lengthDelimited = (number: number, payload: Buffer): Buffer =>
  Buffer.concat([
    encodeVarint(number * 8 + LENGTH_DELIMITED),
    encodeVarint(payload.length),
    payload
  ])

const varintField = (number: number, value: number): Buffer =>
  Buffer.concat([encodeVarint(number * 8 + VARINT), encodeVarint(value)])

/** A StringStringEntryProto of TensorProto.external_data. */
const externalDataEntry = (key: string, value: string): Buffer =>
  lengthDelimited(
    TENSOR_EXTERNAL_DATA,
    Buffer.concat([lengthDelimited(1, Buffer.from(key)), lengthDelimited(2, Buffer.from(value))])
  )

const copy = (file: FileWindow, field: Field): Buffer =>
  Buffer.from(file.read(field.start, field.end - field.start))

export interface ExternalDataOptions {
  /** Weights smaller than this stay inline (scales, zero points, biases). Default 1 KiB. */
  minBytes?: number
}

/** What the rewrite did: how many weights now point into the model file, and their bytes. */
export interface ExternalDataSummary {
  externalTensors: number
  externalBytes: number
}

/**
 * Writes to `graphPath` (in the same folder as `modelPath`) the model's graph with every weight of
 * at least `minBytes` turned into external data that points at its bytes inside `modelPath`.
 * ONNX Runtime opened on `graphPath` then memory-maps those weights from `modelPath`. The file is
 * written under a temporary name and renamed, so a crash never leaves half a graph behind.
 */
export function writeExternalDataGraph(
  modelPath: string,
  graphPath: string,
  { minBytes = 1024 }: ExternalDataOptions = {}
): ExternalDataSummary {
  const fd = openSync(modelPath, 'r')
  try {
    const file = new FileWindow(fd, fstatSync(fd).size)
    const location = basename(modelPath)
    const summary: ExternalDataSummary = { externalTensors: 0, externalBytes: 0 }

    const tensor = (field: Field): Buffer => {
      const parts: Buffer[] = []
      let raw: Field | undefined
      for (const inner of fields(file, field.payload, field.end)) {
        if (inner.number === TENSOR_RAW_DATA && inner.wireType === LENGTH_DELIMITED) raw = inner
        else parts.push(copy(file, inner))
      }
      if (!raw || raw.end - raw.payload < minBytes) return copy(file, field)
      summary.externalTensors++
      summary.externalBytes += raw.end - raw.payload
      parts.push(
        externalDataEntry('location', location),
        externalDataEntry('offset', String(raw.payload)),
        externalDataEntry('length', String(raw.end - raw.payload)),
        varintField(TENSOR_DATA_LOCATION, DATA_LOCATION_EXTERNAL)
      )
      return lengthDelimited(GRAPH_INITIALIZER, Buffer.concat(parts))
    }

    const graph = (field: Field): Buffer => {
      const parts: Buffer[] = []
      for (const inner of fields(file, field.payload, field.end)) {
        parts.push(
          inner.number === GRAPH_INITIALIZER && inner.wireType === LENGTH_DELIMITED
            ? tensor(inner)
            : copy(file, inner)
        )
      }
      return lengthDelimited(MODEL_GRAPH, Buffer.concat(parts))
    }

    const parts: Buffer[] = []
    let sawGraph = false
    for (const field of fields(file, 0, file.size)) {
      if (field.number === MODEL_GRAPH && field.wireType === LENGTH_DELIMITED) {
        sawGraph = true
        parts.push(graph(field))
      } else parts.push(copy(file, field))
    }
    if (!sawGraph) throw new Error('The ONNX model has no graph')

    const partial = `${graphPath}.${process.pid}.part`
    writeFileSync(partial, Buffer.concat(parts))
    renameSync(partial, graphPath)
    return summary
  } finally {
    closeSync(fd)
  }
}
