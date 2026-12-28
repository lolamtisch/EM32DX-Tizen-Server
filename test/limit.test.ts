import { describe, expect, it } from 'vitest'
import { Limit } from '../src/lib/limit.js'

describe('Limit', () => {
  it('runs at most so many at a time, the rest in order, also after one failed', async () => {
    const limit = new Limit(2)
    const started: number[] = []
    let running = 0
    let most = 0
    const runs = [0, 1, 2, 3, 4, 5].map((i) =>
      limit.run(async () => {
        started.push(i)
        most = Math.max(most, ++running)
        await new Promise((resolve) => setTimeout(resolve, 1))
        running--
        if (i === 1) throw new Error('failed')
        return i
      }),
    )
    const ended = await Promise.allSettled(runs)
    expect(most).toBe(2)
    expect(started).toEqual([0, 1, 2, 3, 4, 5])
    expect(ended.map((r) => (r.status === 'fulfilled' ? r.value : 'failed'))).toEqual([0, 'failed', 2, 3, 4, 5])
    expect(await limit.run(async () => 'free')).toBe('free')
  })
})
