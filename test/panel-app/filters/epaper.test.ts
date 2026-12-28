import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { epaper, epaperScore } from '../../../src/lib/panel-app/filters/epaper.js'
import { SCREEN } from '../../../src/lib/panel-app/pictures/render-specs.js'
import type { Rgb } from '../../../src/lib/panel-app/render/colour.js'
import { hullPlanes, insideHull } from '../../../src/lib/panel-app/render/gamut.js'
import { type RenderOptions, resolveValues } from '../../../src/lib/panel-app/render/index.js'
import { EM32DX, perceivedLinear } from '../../../src/lib/panel-app/render/inks.js'
import { liftForLux } from '../../../src/lib/panel-app/render/room-light.js'
import { picture } from '../../helpers/panel-app.js'

const pixels = (...colours: Rgb[]) => Uint8Array.from(colours.flat())
const BLACK: Rgb = [0, 0, 0]
const WHITE: Rgb = [255, 255, 255]

/** A picture of `size`, in the one colour with a part of the other in it. */
const two = async (width: number, height: number, ground: string, part: { width: number; height: number; colour: string }) =>
  sharp({ create: { width, height, channels: 3, background: ground } })
    .composite([{ input: await picture(part.width, part.height, part.colour) }])
    .png()
    .toBuffer()

const passes = (source: Uint8Array, options: RenderOptions = {}) => epaper.test({ source, size: SCREEN.landscape, values: resolveValues('panel', options) })

describe('the colours the inks can mix', () => {
  const inks = EM32DX.map((ink) => perceivedLinear(ink.name))
  const planes = hullPlanes(inks)

  it('are those between them', () => {
    for (const ink of inks) expect(insideHull(ink, planes)).toBe(true)
    expect(insideHull([0, 1, 2].map((c) => inks.reduce((sum, ink) => sum + ink[c]! / inks.length, 0)) as Rgb, planes)).toBe(true)
    for (const beyond of [[1, 1, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1]] as Rgb[]) expect(insideHull(beyond, planes)).toBe(false)
  })
})

describe('the e-paper score', () => {
  it('adds up', () => {
    // Colours 0.5, contrast 0.3, brightness 0.2 x (1 - |mean lightness - 0.65| / 0.45).
    expect(epaperScore(pixels(BLACK, WHITE))).toBeCloseTo(0.5 + 0.3 + 0.2 * (1 - 0.15 / 0.45), 3)
    expect(epaperScore(pixels(WHITE))).toBeCloseTo(0.5 + 0.2 * (1 - 0.35 / 0.45), 3)
    expect(epaperScore(pixels(BLACK))).toBeCloseTo(0.5, 3)
  })

  it('is lower for colours the inks cannot mix', () => {
    const muted = epaperScore(pixels([150, 120, 90], [60, 70, 80], WHITE))
    const neon = epaperScore(pixels([255, 0, 255], [0, 255, 0], [0, 255, 255]))
    expect(muted).toBeGreaterThan(0.72)
    expect(neon).toBeLessThan(0.51)
  })

  it('goes by how much colour is lost, not by how many pixels lose some', () => {
    // An olive just beyond the inks, all over the picture: hardly another colour on the panel.
    const olive = epaperScore(pixels([116, 134, 92], [116, 134, 92], BLACK, WHITE))
    expect(olive).toBeGreaterThan(0.8)
    expect(epaperScore(pixels([0, 0, 255], [0, 0, 255], BLACK, WHITE))).toBeLessThan(olive - 0.3)
  })

  it('takes off for dark tones, the more the dimmer the room, and nothing for light ones', () => {
    const dark = pixels([30, 28, 26], [40, 36, 30], [20, 20, 20], WHITE)
    const scores = [null, 500, 200, 28, 5].map((lux) => epaperScore(dark, liftForLux(lux)))
    expect(scores[1]).toBe(scores[0])
    for (let i = 2; i < scores.length; i++) expect(scores[i]).toBeLessThan(scores[i - 1]!)
    const light = pixels([200, 200, 200], WHITE)
    expect(epaperScore(light, liftForLux(5))).toBe(epaperScore(light))
  })
})

describe('the e-paper filter', () => {
  it('passes contrast in colours of the inks, not plain or neon pictures', async () => {
    expect(await passes(await two(160, 90, '#fff', { width: 80, height: 90, colour: '#000' }))).toBe(true)
    expect(await passes(await picture(160, 90, '#808080'))).toBe(false)
    expect(await passes(await two(160, 90, '#f0f', { width: 80, height: 90, colour: '#0f0' }))).toBe(false)
  })

  it('rejects a dark picture in a dim room only', async () => {
    const dark = await two(160, 90, '#28241e', { width: 40, height: 90, colour: '#eee' })
    const at = (roomLux: number | null) => passes(dark, { lift: { roomLux } })
    expect([await at(null), await at(1000), await at(10)]).toEqual([true, true, false])
  })

  it('takes a transparent picture on white, as it is rendered', async () => {
    const drawing = await sharp({ create: { width: 160, height: 90, channels: 4, background: '#0000' } })
      .composite([{ input: await picture(80, 90, '#000') }])
      .png()
      .toBuffer()
    expect(await passes(drawing)).toBe(true)
  })

  it("does not count a border that is taken off: a black one is no contrast of the picture's own", async () => {
    const framed = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#000' } })
      .composite([{ input: await picture(160, 90, '#808080'), left: 20, top: 55 }])
      .png()
      .toBuffer()
    expect(await passes(framed)).toBe(true)
    expect(await passes(framed, { border: { remove: true, keep: 20 } })).toBe(false)
  })
})
