import type { RenderValues } from '../render/index.js'

/** What a filter tests: a picture as uploaded, for a screen of `size`, with the values it is rendered with. */
export interface FilterInput {
  source: Uint8Array
  size: { width: number; height: number }
  values: RenderValues
}

/** One filter; each is in a file of its own (fills.ts), listed in filters.ts. */
export interface Filter {
  /** The values the test goes by: with the same ones a picture is not tested again. */
  reads(values: RenderValues): unknown
  test(input: FilterInput): Promise<boolean>
}
