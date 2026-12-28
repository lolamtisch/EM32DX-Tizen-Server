import { afterEach, describe, expect, it } from 'vitest'
import { renderName, type RenderSpec, SCREEN, specOf } from '../../../src/lib/panel-app/pictures/render-specs.js'
import { BATTERY, FILL, fresh, inRoom, JPEG, matIn, picture, PNG, setup } from '../../helpers/panel-app.js'
import { at } from '../../helpers/time.js'

const FILE = '3f2a9c0d1e4b5a6c'
const mat = matIn
const dim = { options: inRoom(28) }
const unsaid = { options: {} }
const name = (spec: RenderSpec, target: 'panel' | 'view' = 'panel') => renderName(spec, target)

describe('render names', () => {
  it('are the picture, the screen size and a hash of the values', () => {
    expect(name(specOf(unsaid, FILE, mat('white'), SCREEN.landscape))).toMatch(/^3f2a9c0d1e4b5a6c-2560x1440-[0-9a-f]{8}$/)
    expect(name(specOf(unsaid, FILE, mat('white'), SCREEN.portrait))).toMatch(/^3f2a9c0d1e4b5a6c-1440x2560-[0-9a-f]{8}$/)
  })

  it('change with anything the panel would see differently', () => {
    const plain = name(specOf(unsaid, FILE, mat('white'), SCREEN.landscape))
    const others = [
      specOf(unsaid, FILE, mat('cream'), SCREEN.landscape),
      specOf(unsaid, FILE, mat('white', 21), SCREEN.landscape),
      specOf(unsaid, FILE, FILL, SCREEN.landscape),
      specOf(unsaid, FILE, { layout: { type: 'auto', cropShare: 50 } }, SCREEN.landscape),
      specOf(dim, FILE, mat('white'), SCREEN.landscape),
      { ...specOf(unsaid, FILE, mat('white'), SCREEN.landscape), layers: [{ sharpen: { amount: 1 } }] },
      { ...specOf(unsaid, FILE, mat('white'), SCREEN.landscape), layers: [{ jpeg: { quality: 90 } }] },
    ].map((s) => name(s))
    expect(new Set([plain, ...others]).size).toBe(others.length + 1)
  })

  it('stay when only what the target does not read differs', () => {
    // The default presentation said or not; the room's light for the view; a variant not chosen.
    expect(name({ fileId: FILE, size: SCREEN.landscape, layers: [] })).toBe(name(specOf(unsaid, FILE, { layout: { type: 'auto' } }, SCREEN.landscape)))
    expect(name(specOf(dim, FILE, mat('white'), SCREEN.landscape), 'view')).toBe(name(specOf(unsaid, FILE, mat('white'), SCREEN.landscape), 'view'))
    expect(name({ fileId: FILE, size: SCREEN.landscape, layers: [{ layout: { type: 'fill', mat: { colour: 'black' } } }] })).toBe(
      name(specOf(unsaid, FILE, FILL, SCREEN.landscape)),
    )
  })

  it('stay while borders are not removed, and with a crop by hand', () => {
    const named = (border: object, layout: object = { type: 'auto' }) => name({ fileId: FILE, size: SCREEN.landscape, layers: [{ border, layout }] })
    const byHand = { type: 'fill', fill: { strategy: 'manual', area: { x: 0, y: 0, w: 1, h: 1 } } }
    // As named before borders could be removed: no panel draws its pictures again for it.
    expect(named({})).toBe('3f2a9c0d1e4b5a6c-2560x1440-b0f14cdb')
    expect(named({ remove: false, tolerance: 40 })).toBe(named({}))
    expect(named({ remove: true }, byHand)).toBe(named({}, byHand))
    expect(named({ remove: true })).not.toBe(named({}))
    expect(named({ remove: true, tolerance: 40 })).not.toBe(named({ remove: true }))
  })

  it('keep the default picture as it is when the panel removes borders', () => {
    expect(name(specOf({ options: { border: { remove: true } } }, FILE, FILL, SCREEN.landscape))).toBe(name(specOf(unsaid, FILE, { layout: { type: 'fill' } }, SCREEN.landscape)))
  })

  it('differ between the panel’s copy and the view', () => {
    const spec = specOf(unsaid, FILE, mat('white'), SCREEN.landscape)
    expect(name(spec, 'panel')).not.toBe(name(spec, 'view'))
  })
})

describe('the renders a panel may be given', () => {
  let cleanup = () => {}
  afterEach(() => cleanup())

  it('hold every name an answer gives, for both screens, until the panel follows another scheduler', () => {
    const test = setup()
    cleanup = test.cleanup
    const { ctx } = test
    const panel = ctx.panels.update(test.panel.id, { name: 'P', host: '127.0.0.1', options: inRoom(28) })
    const ask = (local: string, screen = '2560x1440@1') => ctx.conversation.answer(panel, { ...BATTERY, screen }, at(local)).file_id
    const found = (name: string) => ctx.renderSpecs.find(panel.id, name) !== null

    const defaults = [ask('2026-10-28T06:00'), ask('2026-10-28T06:00', '1440x2560@1')]
    ctx.schedulers.replace(
      panel.id,
      { standby: 'wifi', entries: [fresh('0 7 * * *', 0), { ...fresh('0 19 * * *', 1), options: FILL }] },
      [{ data: PNG }, { data: JPEG }],
    )
    const given = [...defaults, ask('2026-10-28T12:00'), ask('2026-10-28T20:00'), ask('2026-10-28T20:00', '1440x2560@1')]
    expect(new Set(given).size).toBe(given.length)
    for (const name of given) expect(found(name)).toBe(true)

    // Changed: the evening picture is still followed until the panel asks again, then it is not given any more.
    ctx.schedulers.replace(panel.id, { standby: 'wifi', entries: [{ type: 'image', cron: '0 7 * * *', image: ctx.pictures.list(panel.id)[0]!.fileId }] })
    expect(found(given[3]!)).toBe(true)
    ask('2026-10-28T20:05')
    expect(found(given[3]!)).toBe(false)
    expect(found(given[2]!)).toBe(true)
  })

  it("hold a playlist's pictures with the options of the schedule entry that shows it, under their own", async () => {
    const test = setup()
    cleanup = test.cleanup
    const { ctx, panel } = test
    const list = ctx.playlists.create('One')
    ctx.playlists.replace(list.id, { name: 'One', entries: [{ type: 'image', upload: 0, options: { caption: { text: 'monet' } } }] }, [{ data: await picture(64, 32, '#3a6') }])
    // The same playlist twice, shown differently: each has its own render.
    const entries = [
      { type: 'playlist' as const, cron: '0 9 * * *', playlist: list.id, options: FILL },
      { type: 'playlist' as const, cron: '0 11 * * *', playlist: list.id, options: mat('cream') },
      { type: 'playlist' as const, cron: '0 13 * * *', playlist: list.id },
    ]
    ctx.schedulers.replace(panel.id, { standby: 'deep', entries })
    const given = ['2026-10-28T09:01', '2026-10-28T11:01', '2026-10-28T13:01'].map((t) => ctx.conversation.answer(panel, BATTERY, at(t)).file_id)
    expect(new Set(given).size).toBe(3)
    for (const name of given) expect(await ctx.renders.rendered(panel.id, name)).not.toBeNull()
    // Kept, too: pruning leaves the files.
    const files = new Set(ctx.renderSpecs.inUse(panel.id).flatMap((spec) => ctx.renders.filesOf(spec)))
    for (const name of given) expect(files.has(`${name}.jpg`)).toBe(true)
  })
})
