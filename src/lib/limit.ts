/** Work at most `max` at a time: the rest waits its turn, in order. Used for the renders, each of which takes a lot of memory. */
export class Limit {
  private running = 0
  private readonly waiting: (() => void)[] = []

  constructor(private readonly max: number) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.running < this.max) this.running++
    else await new Promise<void>((go) => this.waiting.push(go))
    try {
      return await work()
    } finally {
      // The next one takes over this one's place.
      const next = this.waiting.shift()
      if (next) next()
      else this.running--
    }
  }
}
