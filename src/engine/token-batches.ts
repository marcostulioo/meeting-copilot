/**
 * Splits texts into batches for the embedding model by their length in tokens. Every text in a
 * batch is padded to the batch's longest, and the model's working memory grows with batch size
 * times that length, so texts are sorted by length and packed while `count × longest` stays within
 * `budget` (a longer text goes alone). Returns indexes into `lengths`, shortest texts first.
 */
export function tokenBatches(lengths: number[], budget: number): number[][] {
  const order = lengths.map((_, index) => index).sort((a, b) => lengths[a] - lengths[b])
  const batches: number[][] = []
  let batch: number[] = []
  for (const index of order) {
    if (batch.length > 0 && (batch.length + 1) * lengths[index] > budget) {
      batches.push(batch)
      batch = []
    }
    batch.push(index)
  }
  if (batch.length > 0) batches.push(batch)
  return batches
}
