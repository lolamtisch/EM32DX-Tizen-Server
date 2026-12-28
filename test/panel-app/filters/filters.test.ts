import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { systemClock } from '../../../src/lib/clock.js'
import type { Context } from '../../../src/lib/context.js'
import { FILTERS } from '../../../src/lib/panel-app/filters/filters.js'
import { SCREEN } from '../../../src/lib/panel-app/pictures/render-specs.js'
import { toReport } from '../../../src/lib/panel-app/protocol/report.js'
import { layoutOf, render, type RenderOptions, resolveValues } from '../../../src/lib/panel-app/render/index.js'
import type { Panel } from '../../../src/lib/panels/registry.js'
import { BATTERY, matIn, picture, pictureIn, setup } from '../../helpers/panel-app.js'
import { at } from '../../helpers/time.js'

let ctx: Context
let panel: Panel
let cleanup: () => void
let download: (url: string) => Promise<Uint8Array>
let now: number
let colour = 0
beforeEach(() => {
  now = at('2026-10-28T07:30')
  download = () => Promise.reject(new Error('no downloads here'))
  ;({ ctx, panel, cleanup } = setup({ download: (url) => download(url), clock: { ...systemClock, now: () => now } }))
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
})

/** A new picture each time: one that fills a landscape screen, or a square one (matted). */
const wide = () => picture(64, 36, `#${(++colour + 0x100000).toString(16)}`)
const square = () => picture(40, 40, `#${(++colour + 0x100000).toString(16)}`)

/** A playlist of these pictures, on the panel every hour; its entries' ids. */
async function playlist(pictures: Promise<Buffer>[], options: RenderOptions[] = []) {
  const { id } = ctx.playlists.create('Art')
  const data = await Promise.all(pictures)
  ctx.playlists.replace(id, { name: 'Art', entries: data.map((_, upload) => ({ type: 'image', upload, options: options[upload] })) }, data.map((d) => ({ data: d })))
  ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '0 * * * *', playlist: id }] })
  return { id, entries: ctx.playlists.entries({ id }) }
}

/** The panel asks, as its route has it: the file id of the picture it gets. */
async function ask(local: string) {
  now = at(local)
  await ctx.conversation.fetchDue(panel.id, { fresh: true })
  return pictureIn(ctx.conversation.answer(panel, BATTERY))
}

/** The status once its pictures are checked. */
async function settled(id: number) {
  ctx.status.playlist(panel, id)
  await vi.waitFor(() => {
    const look = ctx.screen.playlistLook(panel, ctx.states.get(panel.id), ctx.schedulers.get(panel.id), id, now)!
    expect(ctx.playlistRotation.comingChecked(panel.id, id, ctx.downloads.downloaded(panel.id), look)).toBe(true)
  })
  return ctx.status.playlist(panel, id)
}

describe('layoutOf', () => {
  it('says what render() does', async () => {
    // The corner of a matted picture is the white board; the picture itself is green.
    const framed = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#000' } })
      .composite([{ input: await picture(160, 90, '#3a6'), left: 20, top: 55 }])
      .png()
      .toBuffer()
    const cases: [Buffer, RenderOptions, keyof typeof SCREEN, string][] = [
      [await picture(160, 90), {}, 'landscape', 'fill'],
      [await picture(160, 90), {}, 'portrait', 'mat'],
      [await picture(100, 100), {}, 'landscape', 'mat'],
      [await picture(100, 100), { layout: { cropShare: 50 } }, 'landscape', 'fill'],
      [await picture(100, 100), { layout: { type: 'fill' } }, 'landscape', 'fill'],
      [await picture(160, 90), { layout: { type: 'mat' } }, 'landscape', 'mat'],
      [framed, {}, 'landscape', 'mat'],
      [framed, { border: { remove: true, keep: 20 } }, 'landscape', 'fill'],
    ]
    for (const [source, options, way, expected] of cases) {
      const values = resolveValues('view', { layout: { mat: { colour: 'white' } } }, options)
      expect(await layoutOf(source, SCREEN[way], values)).toBe(expected)
      const small = { width: SCREEN[way].width / 8, height: SCREEN[way].height / 8 }
      if (source === framed && expected === 'fill') continue
      const { data } = await sharp(await render(source, 'view', small, values)).raw().toBuffer({ resolveWithObject: true })
      expect(data[0]! > 240).toBe((await layoutOf(source, small, values)) === 'mat')
    }
  })
})

describe('a filtered playlist', () => {
  it('gives the panel only pictures that fill the screen, wrapping around', async () => {
    const { id, entries } = await playlist([square(), wide(), square(), wide()])
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    expect(await ask('2026-10-28T08:00')).toBe(entries[1]!.image)
    expect(await ask('2026-10-28T08:10')).toBe(entries[1]!.image)
    expect(await ask('2026-10-28T09:00')).toBe(entries[3]!.image)
    expect(await ask('2026-10-28T10:00')).toBe(entries[1]!.image)
    expect(await settled(id)).toMatchObject({ filters: ['fills'], filtered: [entries[2]!.id, entries[0]!.id], active: 1, next: { id: entries[3]!.id } })
    ctx.playlists.setFilters(panel.id, id, [])
    expect(await ask('2026-10-28T11:00')).toBe(entries[2]!.image)
  })

  it("goes by the picture's, the scheduler entry's and the panel's options, and the way up the screen is", async () => {
    const { id, entries } = await playlist([wide(), square()], [matIn('white'), { layout: { type: 'fill' } }])
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    expect((await settled(id)).filtered).toEqual([entries[0]!.id])
    ctx.playlists.changeEntry(id, entries[0]!.id, { type: 'image', image: entries[0]!.image })
    expect((await settled(id)).filtered).toEqual([])
    panel = { ...panel, rotation: 90 }
    expect((await settled(id)).filtered).toEqual([entries[0]!.id])
    panel = { ...panel, options: { layout: { cropShare: 10 } } }
    expect((await settled(id)).filtered).toEqual([])
  })

  it('leaves out skipped pictures too, but a skipped one comes before a rejected one', async () => {
    const { id, entries } = await playlist([wide(), square(), wide()])
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    ctx.playlists.skip(panel.id, id, entries[0]!.id, true)
    expect(await ask('2026-10-28T08:00')).toBe(entries[2]!.image)
    ctx.playlists.skip(panel.id, id, entries[0]!.id, true)
    ctx.playlists.skip(panel.id, id, entries[2]!.id, true)
    expect(await ask('2026-10-28T09:00')).toBe(entries[0]!.image)
  })

  it('takes only pictures that pass all of its filters', async () => {
    /** Black and white halves: contrast, in colours the inks have. */
    const halves = async (width: number, height: number) =>
      sharp(await picture(width, height, '#fff')).composite([{ input: await picture(width / 2, height, '#000') }]).png().toBuffer()
    const { id, entries } = await playlist([wide(), halves(40, 40), halves(64, 36)])
    ctx.playlists.setFilters(panel.id, id, ['epaper'])
    expect((await settled(id)).filtered).toEqual([entries[0]!.id])
    ctx.playlists.setFilters(panel.id, id, ['fills', 'epaper'])
    expect((await settled(id)).filtered).toEqual([entries[0]!.id, entries[1]!.id])
    expect(await ask('2026-10-28T08:00')).toBe(entries[2]!.image)
  })

  it('works in a random order', async () => {
    const { id, entries } = await playlist([square(), wide(), square(), wide(), wide()])
    ctx.playlists.setRandom(panel.id, id, true)
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    const seen = [await ask('2026-10-28T08:00'), await ask('2026-10-28T09:00'), await ask('2026-10-28T10:00')]
    expect(new Set(seen)).toEqual(new Set([1, 3, 4].map((i) => entries[i]!.image)))
  })

  it('keeps the picture taken last when none passes, and shows nothing of its own when there was none', async () => {
    const { id, entries } = await playlist([square(), square()])
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    await ask('2026-10-28T08:00')
    expect(ctx.status.of(panel).showing.from).toBe('default')
    expect(await settled(id)).toMatchObject({ active: null, next: null, filtered: entries.map((e) => e.id) })
    ctx.playlists.setFilters(panel.id, id, [])
    expect(await ask('2026-10-28T09:00')).toBe(entries[0]!.image)
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    expect(await ask('2026-10-28T10:00')).toBe(entries[0]!.image)
    expect(await ask('2026-10-28T11:00')).toBe(entries[0]!.image)
  })

  it('is passed through by the next button and by a step', async () => {
    const { id, entries } = await playlist([wide(), square(), wide(), square()])
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    expect(await ask('2026-10-28T08:00')).toBe(entries[0]!.image)
    now += 60_000
    await ctx.conversation.report(panel.id, toReport({ event: 'key', type: 'keydown', key: 'ArrowRight', key_code: 39 }))
    expect(ctx.playlistRotation.position(panel.id, id).active).toBe(2)
    const look = ctx.screen.playlistLook(panel, ctx.states.get(panel.id), ctx.schedulers.get(panel.id), id, now)!
    const step = async (by: 1 | -1) => {
      ctx.playlists.step(panel.id, id, by, await ctx.playlistRotation.leftOut(panel.id, id, by, new Map(), look))
      return ctx.status.playlist(panel, id).active
    }
    expect(await step(1)).toBe(0)
    expect(await step(1)).toBe(2)
    expect(await step(-1)).toBe(0)
  })

  it('checks no more pictures than it needs', async () => {
    const test = vi.spyOn(FILTERS.fills, 'test')
    const { id } = await playlist(Array.from({ length: 40 }, wide))
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    await ctx.conversation.fetchDue(panel.id)
    expect(test).toHaveBeenCalledTimes(1)
    await settled(id)
    expect(test).toHaveBeenCalledTimes(12)
    await settled(id)
    expect(test).toHaveBeenCalledTimes(12)
  })

  it('lets a picture through that cannot be checked', async () => {
    const { id, entries } = await playlist([Promise.resolve(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]))])
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    expect((await settled(id)).next).toMatchObject({ id: entries[0]!.id })
  })

  it('says when its pictures are checked', async () => {
    const { id } = await playlist([square(), wide()])
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    const checked = new Promise((resolve) => ctx.events.on('filtersChecked', resolve))
    expect(ctx.status.playlist(panel, id).checking).toBe(true)
    expect(await checked).toMatchObject({ panelId: panel.id })
    expect(ctx.status.playlist(panel, id).checking).toBe(false)
  })

  it('goes on to the next url when a download is rejected, and downloads it again when the entry comes around', async () => {
    const asked: string[] = []
    let good = false
    download = async (url) => {
      asked.push(url.slice(-1))
      return new Uint8Array(await (url.endsWith('b') || good ? wide() : square()))
    }
    const url = (name: string) => ({ type: 'url' as const, url: `https://pictures.example/${name}` })
    const { id } = await playlist([])
    ctx.playlists.setFilters(panel.id, id, ['fills'])
    ctx.playlists.replace(id, { name: 'Art', entries: [url('a'), url('b')] })
    const first = await ask('2026-10-28T08:00')
    expect(first).toBe(ctx.downloads.downloaded(panel.id).get('https://pictures.example/b')!.fileId)
    expect(new Set(asked)).toEqual(new Set(['a', 'b']))

    // Alone in the playlist: rejected until it brings one that passes, tried once for each occurrence.
    const { id: single } = ctx.playlists.create('Single')
    ctx.playlists.replace(single, { name: 'Single', entries: [url('c')] })
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'playlist', cron: '0 * * * *', playlist: single }] })
    ctx.playlists.setFilters(panel.id, single, ['fills'])
    await ask('2026-10-28T09:00')
    const before = asked.length
    await ask('2026-10-28T09:10')
    await ask('2026-10-28T09:20')
    expect(asked).toHaveLength(before)
    expect(ctx.status.of(panel).showing.from).toBe('default')
    good = true
    await ask('2026-10-28T09:59')
    expect(asked).toHaveLength(before + 1)
    expect(ctx.status.of(panel, at('2026-10-28T10:00')).showing.from).toBe('entry')
  })
})
