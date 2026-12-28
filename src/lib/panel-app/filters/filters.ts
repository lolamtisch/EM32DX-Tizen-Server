import { epaper } from './epaper.js'
import { fills } from './fills.js'
import type { Filter } from './filter.js'
import type { FilterKey } from './model.js'

/** Every filter, by its key: a new one gets a file of its own, a line here, and its name in model.ts. */
export const FILTERS: Record<FilterKey, Filter> = { fills, epaper }
