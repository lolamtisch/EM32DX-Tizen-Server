import { clamp01, oklab, oklabToLinear, type Rgb, smoothstep, u8ToLinear } from '../render/colour.js'
import { hullPlanes, insideHull } from '../render/gamut.js'
import { pictureOf } from '../render/index.js'
import { EM32DX, perceivedLinear } from '../render/inks.js'
import { upright } from '../render/resample.js'
import { LIFT_MOST, liftForLux } from '../render/room-light.js'
import type { Filter } from './filter.js'

/*
 * How well a picture suits the panel: a score, 0 to 1, after Frame's
 * (library/colors.py, analyse). Half of it is how much of its colour the inks
 * can mix, the rest is contrast and a brightness that is neither dark nor
 * pale: the panel has little range, and no light of its own.
 *
 * Two things are not Frame's. It counts the pixels the inks cannot mix,
 * however little they miss by, which rejects pictures that look the same on
 * the panel; here it is the colour lost that counts. And in a dim room dark
 * tones look like one black, also once lifted (render/tasks/lift.ts), so
 * there a picture loses for them.
 */

/** The least score that passes: what Frame puts in its playlist "best on e-paper" (library/seed.py). */
const LEAST = 0.72
/** The longer side of the small copy that is scored, in pixels. */
const SIZE = 64
/** The spread of lightness (OKLab L) that counts as full contrast. */
const FULL_CONTRAST = 0.2
/** The best mean lightness, and how far from it nothing is left of the brightness. */
const BRIGHTNESS = { best: 0.65, reach: 0.45 }
const WEIGHTS = { colours: 0.5, contrast: 0.3, brightness: 0.2 }
/** The mean loss of chroma (OKLab) that leaves nothing of the colours' part. */
const COLOUR_LOST = 0.03
/** What a picture all in dark tones loses in the darkest room, and what is dark: all of it below the first lightness, none above the second. Set by reckoning, not by eye. */
const DIM = { most: 0.5, dark: 0.2, light: 0.5 }
/** Halvings in the search for the chroma the inks still reach: to a thousandth of the picture's own. */
const STEPS = 10

/** The lightness of the panel's black and of its white. */
const BLACK = oklab(...perceivedLinear('black'))[0]
const WHITE = oklab(...perceivedLinear('white'))[0]
/** The inks, and a black without the blue the panel's has: a picture's black is shown as the panel's all the same. */
const HULL = hullPlanes([...EM32DX.map((ink) => perceivedLinear(ink.name)), oklabToLinear(BLACK, 0, 0)])

/** How much chroma a colour (OKLab) loses on the panel: what is beyond the inks at its lightness and hue. */
function chromaLost(lightness: number, a: number, b: number): number {
  const shown: Rgb = [0, 0, 0]
  const reached = (share: number) => insideHull(oklabToLinear(lightness, a * share, b * share, shown), HULL)
  if (reached(1)) return 0
  let kept = 0
  let beyond = 1
  for (let i = 0; i < STEPS; i++) {
    const share = (kept + beyond) / 2
    if (reached(share)) kept = share
    else beyond = share
  }
  return (1 - kept) * Math.hypot(a, b)
}

/** The score of a picture's pixels (sRGB bytes, 3 a pixel) in a room that asks for this `lift` (liftForLux; 0: a bright room, or none said). */
export function epaperScore(pixels: Uint8Array, lift = 0): number {
  const linear = u8ToLinear(pixels)
  const count = linear.length / 3
  const lab: Rgb = [0, 0, 0]
  let lost = 0
  let dark = 0
  let sum = 0
  let squares = 0
  for (let i = 0; i < linear.length; i += 3) {
    const [l, a, b] = oklab(linear[i]!, linear[i + 1]!, linear[i + 2]!, lab)
    sum += l
    squares += l * l
    dark += 1 - smoothstep(DIM.dark, DIM.light, l)
    // The panel's range is from its black to its white: the colour is looked for at the lightness it gets there.
    lost += chromaLost(BLACK + (WHITE - BLACK) * clamp01(l), a, b)
  }
  const mean = sum / count
  const spread = Math.sqrt(Math.max(0, squares / count - mean * mean))
  const contrast = Math.min(1, spread / FULL_CONTRAST)
  const brightness = 1 - Math.min(1, Math.abs(mean - BRIGHTNESS.best) / BRIGHTNESS.reach)
  const colours = 1 - Math.min(1, lost / count / COLOUR_LOST)
  const dim = DIM.most * (lift / LIFT_MOST) * (dark / count)
  return Math.max(0, WEIGHTS.colours * colours + WEIGHTS.contrast * contrast + WEIGHTS.brightness * brightness - dim)
}

/** Works well on e-paper: the whole picture, once its border is off, scores enough. */
export const epaper: Filter = {
  // The layout too: with a crop chosen by hand the border stays.
  reads: ({ border, layout, lift }) => ({ border, layout, lift: liftForLux(lift.roomLux) }),
  test: async ({ source, size, values }) => {
    const pixels = await upright(await pictureOf(source, size, values))
      .resize(SIZE, SIZE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .removeAlpha()
      .raw()
      .toBuffer()
    return epaperScore(pixels, liftForLux(values.lift.roomLux)) >= LEAST
  },
}
