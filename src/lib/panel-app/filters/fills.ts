import { layoutOf } from '../render/index.js'
import type { Filter } from './filter.js'

/** Fills the screen: laid out by `fill`, or by `auto` where it picks fill, once the picture's border is off. */
export const fills: Filter = {
  reads: ({ border, layout }) => ({ border, layout }),
  test: async ({ source, size, values }) => (await layoutOf(source, size, values)) === 'fill',
}
