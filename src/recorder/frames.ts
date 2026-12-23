/**
 * Reads a frame posted by a Channel's AudioWorklet over its MessagePort as 16-bit samples.
 * The worklet posts Int16Array copies (MessagePortMain delivers transferred ArrayBuffers as
 * null); anything that isn't whole 16-bit samples is dropped.
 */
export function toSamples(data: unknown): Int16Array | undefined {
  if (data instanceof Int16Array) return data
  if (ArrayBuffer.isView(data)) {
    if (data.byteLength % 2 !== 0) return undefined
    // Copied, so the samples start on a 2-byte boundary whatever the view's offset.
    return new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
  }
  if (data instanceof ArrayBuffer && data.byteLength % 2 === 0) return new Int16Array(data)
  return undefined
}
