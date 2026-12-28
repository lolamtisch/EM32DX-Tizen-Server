import { canonical } from '../../canonical.js'
import { Limit } from '../../limit.js'
import { type RenderSpec, valuesOf } from '../pictures/render-specs.js'
import { FILTERS } from './filters.js'
import type { FilterKey } from './model.js'

/*
 * Which pictures pass which filter. Testing one reads the picture, so it is
 * done ahead (check) and what came out is kept in memory; what a panel shows
 * is worked out from that alone (verdict), at once. A picture is tested again
 * when anything the filter goes by changed: the screen's way up, an option.
 */

/** The most verdicts kept; the oldest go first. */
const MOST_KEPT = 50_000
/** The most sets of options whose read values are kept. */
const MOST_READ = 1_000

export class FilterChecks {
  private readonly verdicts = new Map<string, boolean>()
  /** What a filter reads of a set of options, as text: resolving them for every picture each time is slow. */
  private readonly read = new Map<string, string>()
  private readonly oneAtATime = new Limit(1)

  constructor(
    /** A picture as uploaded; null when it is not there. */
    private readonly source: (panelId: string, fileId: string) => Uint8Array | null,
    private readonly log: (panelId: string, message: string) => void,
  ) {}

  /** Whether the picture passes all of the filters; undefined while that is not known (check). */
  verdict(filters: readonly FilterKey[], spec: RenderSpec): boolean | undefined {
    const verdicts = filters.map((filter) => this.verdicts.get(this.keyOf(filter, spec)))
    if (verdicts.includes(false)) return false
    return verdicts.includes(undefined) ? undefined : true
  }

  /** Tests the picture, as far as its verdict needs it. Never throws: a picture that cannot be tested passes. */
  async check(panelId: string, filters: readonly FilterKey[], spec: RenderSpec): Promise<void> {
    await this.oneAtATime.run(async () => {
      for (const filter of filters) {
        if (this.verdict(filters, spec) !== undefined) return
        const key = this.keyOf(filter, spec)
        if (this.verdicts.has(key)) continue
        this.keep(key, await this.test(panelId, filter, spec))
      }
    })
  }

  private async test(panelId: string, filter: FilterKey, spec: RenderSpec): Promise<boolean> {
    try {
      const source = this.source(panelId, spec.fileId)
      if (!source) throw new Error('it is not there')
      return await FILTERS[filter].test({ source, size: spec.size, values: valuesOf(spec, 'panel') })
    } catch (err) {
      this.log(panelId, `the picture ${spec.fileId} could not be checked for the filter ${filter}, so it passes: ${(err as Error).message}`)
      return true
    }
  }

  private keep(key: string, passes: boolean): void {
    if (this.verdicts.size >= MOST_KEPT) this.verdicts.delete(this.verdicts.keys().next().value!)
    this.verdicts.set(key, passes)
  }

  private keyOf(filter: FilterKey, spec: RenderSpec): string {
    const options = `${filter} ${JSON.stringify(spec.layers)}`
    let read = this.read.get(options)
    if (read === undefined) {
      read = canonical(FILTERS[filter].reads(valuesOf(spec, 'panel')))
      if (this.read.size >= MOST_READ) this.read.clear()
      this.read.set(options, read)
    }
    return `${filter} ${spec.fileId} ${spec.size.width}x${spec.size.height} ${read}`
  }
}
