// The optimal one-to-one mapping between two sets of voices, for DER and Segment-label scoring.

/**
 * Pairs rows with columns, each at most once, so the paired weights add up to the most
 * (the assignment problem), using the Hungarian algorithm in O(n³). Pairs of weight 0 are left
 * out: they add nothing. Returns [row, column] pairs.
 */
export function maximumWeightMatching(weights: number[][]): [number, number][] {
  const rows = weights.length
  const columns = weights[0]?.length ?? 0
  const n = Math.max(rows, columns)
  if (n === 0) return []
  // A square cost matrix to minimize: missing rows or columns cost as much as a zero weight.
  const heaviest = Math.max(0, ...weights.flat())
  const cost = (r: number, c: number): number => heaviest - (weights[r]?.[c] ?? 0)

  // Potentials u (rows) and v (columns), 1-based with 0 as a sentinel; rowOf[c] is the row
  // matched to column c.
  const u = new Array<number>(n + 1).fill(0)
  const v = new Array<number>(n + 1).fill(0)
  const rowOf = new Array<number>(n + 1).fill(0)
  const way = new Array<number>(n + 1).fill(0)
  for (let row = 1; row <= n; row++) {
    rowOf[0] = row
    let column = 0
    const slack = new Array<number>(n + 1).fill(Infinity)
    const visited = new Array<boolean>(n + 1).fill(false)
    do {
      visited[column] = true
      const r = rowOf[column]
      let delta = Infinity
      let next = 0
      for (let c = 1; c <= n; c++) {
        if (visited[c]) continue
        const reduced = cost(r - 1, c - 1) - u[r] - v[c]
        if (reduced < slack[c]) {
          slack[c] = reduced
          way[c] = column
        }
        if (slack[c] < delta) {
          delta = slack[c]
          next = c
        }
      }
      for (let c = 0; c <= n; c++) {
        if (visited[c]) {
          u[rowOf[c]] += delta
          v[c] -= delta
        } else {
          slack[c] -= delta
        }
      }
      column = next
    } while (rowOf[column] !== 0)
    // Flip the augmenting path back to the start.
    do {
      const previous = way[column]
      rowOf[column] = rowOf[previous]
      column = previous
    } while (column !== 0)
  }

  const pairs: [number, number][] = []
  for (let c = 1; c <= n; c++) {
    const r = rowOf[c] - 1
    if (r < rows && c - 1 < columns && weights[r][c - 1] > 0) pairs.push([r, c - 1])
  }
  return pairs.sort((a, b) => a[0] - b[0])
}
