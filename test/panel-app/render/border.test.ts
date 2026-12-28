import sharp, { type Sharp } from 'sharp'
import { describe, expect, it } from 'vitest'
import { type BorderSettings, type Part, withoutBorder } from '../../../src/lib/panel-app/render/borders.js'
import type { RenderOptions } from '../../../src/lib/panel-app/render/index.js'
import { FILL, matIn } from '../../helpers/panel-app.js'
import { renderWith } from '../../helpers/render.js'

type Rgb = [number, number, number]
type Paint = (x: number, y: number) => Rgb

const SETTINGS: BorderSettings = { tolerance: 16, widest: 0.3, keep: 0.5, space: true }
const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]

/** Something busy everywhere, never close to a plain colour for long. */
const busy: Paint = (x, y) => [60 + ((x * 7 + y * 3) % 120), 60 + ((x * 5 + y * 11) % 120), 60 + ((x * 3 + y * 13) % 120)]

function painted(width: number, height: number, paint: Paint) {
  const data = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 3)
  return sharp(data, { raw: { width, height, channels: 3 } })
}

/** `busy` with a border of `left`, `top`, `right`, `bottom` pixels, painted by `border`. */
const framed = (width: number, height: number, [l, t, r, b]: [number, number, number, number], border: Paint) =>
  painted(width, height, (x, y) => (x < l || y < t || x >= width - r || y >= height - b ? border(x, y) : busy(x, y)))

const find = async (picture: Sharp, settings: Partial<BorderSettings> = {}) => withoutBorder(await picture.png().toBuffer(), { ...SETTINGS, ...settings })

/** That `part` is what lies within the border, none of it left over and at most `most` pixels of the picture gone with it. */
function expectInside(part: Part | null, width: number, height: number, [l, t, r, b]: number[], most = 6) {
  expect(part).not.toBeNull()
  const cut = [part!.x * width, part!.y * height, (1 - part!.x - part!.w) * width, (1 - part!.y - part!.h) * height]
  ;[l!, t!, r!, b!].forEach((border, i) => {
    expect(cut[i]).toBeGreaterThanOrEqual(border - 1e-6)
    expect(cut[i]).toBeLessThanOrEqual(border + most)
  })
}

describe('a border', () => {
  it('is found all round, each side as wide as it is', async () => {
    const border: [number, number, number, number] = [30, 20, 45, 60]
    expectInside(await find(framed(400, 300, border, () => WHITE)), 400, 300, border)
  })

  it('is found in a large picture too, from its small copy', async () => {
    const border: [number, number, number, number] = [120, 90, 120, 90]
    expectInside(await find(framed(2000, 1500, border, () => [240, 235, 220])), 2000, 1500, border, 20)
  })

  it('may have a colour of its own on each side', async () => {
    const border: [number, number, number, number] = [30, 30, 30, 30]
    const colours: Paint = (x, y) => (y < 30 ? [20, 20, 90] : y >= 270 ? [230, 220, 200] : x < 30 ? [250, 250, 250] : [10, 10, 10])
    expectInside(await find(framed(400, 300, border, colours)), 400, 300, border)
  })

  it('may be bars on two sides', async () => {
    expectInside(await find(framed(400, 300, [0, 40, 0, 40], () => BLACK)), 400, 300, [0, 40, 0, 40])
  })

  it('may have another inside it', async () => {
    const rims: Paint = (x, y) => (x < 20 || y < 20 || x >= 380 || y >= 280 ? BLACK : WHITE)
    expectInside(await find(framed(400, 300, [35, 35, 35, 35], rims)), 400, 300, [35, 35, 35, 35])
  })

  it('may be noisy, and have an uneven edge', async () => {
    const edge = (at: number) => 30 + Math.round(3 * Math.sin(at / 9))
    const rough = painted(400, 300, (x, y) => {
      const inside = x >= edge(y) && y >= edge(x) && x < 400 - edge(y) && y < 300 - edge(x)
      const paper = 225 + ((x * 31 + y * 17) % 13)
      return inside ? busy(x, y) : [paper, paper, paper - 10]
    })
    expectInside(await find(rough), 400, 300, [30, 30, 30, 30], 9)
  })
})

describe('no border', () => {
  it('is found where there is none', async () => {
    expect(await find(painted(400, 300, busy))).toBeNull()
    expect(await find(painted(400, 300, () => WHITE))).toBeNull()
  })

  it('is one plain side: a floor, a wall', async () => {
    expect(await find(framed(400, 300, [0, 0, 0, 50], () => [120, 90, 60]))).toBeNull()
  })

  it('is a colour that fades into the picture', async () => {
    const sky: Paint = (x, y) => [120 + Math.round(y * 0.4), 160 + Math.round(y * 0.25), 230]
    expect(await find(painted(400, 300, sky))).toBeNull()
  })

  it('is the plain background of a large drawing', async () => {
    const circle: Paint = (x, y) => ((x - 200) ** 2 + (y - 150) ** 2 < 140 ** 2 ? busy(x, y) : WHITE)
    expect(await find(painted(400, 300, circle))).toBeNull()
  })

  it('is what the picture reaches out into', async () => {
    const border: [number, number, number, number] = [40, 40, 40, 40]
    const hat = (width: number): Paint => (x, y) => (x >= 200 && x < 200 + width && y >= 8 && y < 40 ? [200, 30, 30] : WHITE)
    expectInside(await find(framed(400, 300, border, () => WHITE)), 400, 300, border)
    // A thin one, which a line of the border could pass over as dust: nothing is cut.
    expect(await find(framed(400, 300, border, hat(8)))).toBeNull()
    // A wide one: that side is no border, the others are.
    expectInside(await find(framed(400, 300, border, hat(40))), 400, 300, [40, 0, 40, 40])
    expect((await find(framed(400, 300, border, hat(40))))!.y).toBe(0)
  })

  it('is found in a tiny picture', async () => {
    for (const [w, h] of [[1, 1], [8, 8], [400, 6], [30, 30]] as const) await expect(find(painted(w, h, () => WHITE))).resolves.toBeNull()
  })
})

describe('the settings of the search', () => {
  it('tolerance: how uneven the border may be', async () => {
    // Blotches on a fifth of the border, 60 off its colour.
    const blotched: Paint = (x, y) => ((Math.floor(x / 5) + Math.floor(y / 5)) % 5 ? [220, 220, 220] : [160, 160, 160])
    const picture = framed(400, 300, [30, 30, 30, 30], blotched)
    expect(await find(picture.clone())).toBeNull()
    expectInside(await find(picture.clone(), { tolerance: 40 }), 400, 300, [30, 30, 30, 30])
  })

  it('widest: the most taken off a side', async () => {
    const border: [number, number, number, number] = [60, 0, 60, 0]
    expectInside(await find(framed(400, 300, border, () => BLACK)), 400, 300, border)
    expect(await find(framed(400, 300, border, () => BLACK), { widest: 0.1 })).toBeNull()
  })

  it('keep: the least that must be left', async () => {
    // 200 x 150 of 400 x 300: a quarter.
    const border: [number, number, number, number] = [100, 75, 100, 75]
    expect(await find(framed(400, 300, border, () => BLACK), { space: false })).toBeNull()
    expectInside(await find(framed(400, 300, border, () => BLACK), { space: false, keep: 0.2 }), 400, 300, border)
  })

  it('space: a small drawing cut closer, with space left round it', async () => {
    const drawing: Paint = (x, y) => ((x - 200) ** 2 + (y - 150) ** 2 < 60 ** 2 ? busy(x, y) : WHITE)
    const part = await find(painted(400, 300, drawing))
    expect(part!.x * 400).toBeLessThan(140)
    expect(part!.x * 400).toBeGreaterThan(125)
    expect(part!.w * 400).toBeLessThan(150)
    expect(await find(painted(400, 300, drawing), { space: false })).toBeNull()
  })
})

describe('a picture rendered without its border', () => {
  const REMOVE: RenderOptions = { border: { remove: true } }
  const isWhite = (jpeg: Buffer, left: number, top: number) =>
    sharp(jpeg).extract({ left, top, width: 4, height: 4 }).removeAlpha().raw().toBuffer().then((d) => d.every((v) => v > 240))

  it('covers the screen with what is left', async () => {
    const photo = await framed(640, 360, [40, 40, 40, 40], () => WHITE).png().toBuffer()
    expect(await isWhite(await renderWith(photo, FILL, 640, 360), 2, 2)).toBe(true)
    expect(await isWhite(await renderWith(photo, { ...FILL, ...REMOVE }, 640, 360), 2, 2)).toBe(false)
  }, 30_000)

  it('is the same as the picture cut beforehand, in either layout', async () => {
    const photo = framed(400, 300, [40, 40, 40, 40], () => WHITE)
    const [left, top, width, height] = [41, 41, 318, 218]
    const cut = await sharp(await photo.clone().png().toBuffer()).extract({ left, top, width, height }).png().toBuffer()
    const source = await photo.png().toBuffer()
    const part = (await withoutBorder(source, SETTINGS))!
    expect([part.x * 400, part.y * 300, part.w * 400, part.h * 300].map(Math.round)).toEqual([left, top, width, height])
    for (const options of [FILL, matIn('self'), matIn('white')])
      expect(await renderWith(source, { ...options, ...REMOVE }, 320, 180)).toEqual(await renderWith(cut, options, 320, 180))
  }, 30_000)

  it('lets auto go by the shape that is left', async () => {
    // Square with its bars, 16:9 without them.
    const source = await framed(400, 400, [0, 88, 0, 88], () => BLACK).png().toBuffer()
    const auto: RenderOptions = { layout: { type: 'auto' } }
    expect(await renderWith(source, auto, 960, 540)).toEqual(await renderWith(source, matIn('self'), 960, 540))
    expect(await renderWith(source, { ...auto, ...REMOVE }, 960, 540)).toEqual(await renderWith(source, { ...FILL, ...REMOVE }, 960, 540))
  }, 30_000)

  it('is cut as it is seen, turned by its EXIF', async () => {
    const seen = await framed(300, 400, [20, 60, 30, 40], () => WHITE).png().toBuffer()
    // Stored on its side, with the turn that puts it upright (6: a quarter to the right).
    const stored = await sharp(await sharp(seen).rotate(-90).png().toBuffer()).withMetadata({ orientation: 6 }).png().toBuffer()
    for (const options of [FILL, matIn('white')])
      expect(await renderWith(stored, { ...options, ...REMOVE }, 180, 320)).toEqual(await renderWith(seen, { ...options, ...REMOVE }, 180, 320))
  }, 30_000)

  it('is left whole when the crop is chosen by hand', async () => {
    const source = await framed(400, 300, [50, 50, 50, 50], () => WHITE).png().toBuffer()
    const byHand: RenderOptions = { layout: { type: 'fill', fill: { strategy: 'manual', area: { x: 0, y: 0, w: 1, h: 0.75 } } } }
    expect(await renderWith(source, { ...byHand, ...REMOVE }, 320, 180)).toEqual(await renderWith(source, byHand, 320, 180))
  }, 30_000)
})
