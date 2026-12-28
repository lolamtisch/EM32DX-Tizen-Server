import type { Rgb } from './colour.js'

/*
 * The colours a panel can show (Frame's imaging/gamut.py). Its dither mixes
 * the inks in light, so they are what lies between the inks as they look on
 * the panel: their convex hull in linear RGB.
 */

/** One face of the hull: a colour is on its inner side when normal · colour <= offset. */
interface Plane {
  normal: Rgb
  offset: number
}

const EPS = 1e-6
/** How far outside a face a colour still counts as inside. */
const TOLERANCE = 1e-4

const minus = (a: Rgb, b: Rgb): Rgb => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Rgb, b: Rgb) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Rgb, b: Rgb): Rgb => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** The faces of the hull of a few colours: every three of them with all the others on one side. */
export function hullPlanes(colours: readonly Rgb[]): Plane[] {
  const planes: Plane[] = []
  for (let i = 0; i < colours.length; i++)
    for (let j = i + 1; j < colours.length; j++)
      for (let k = j + 1; k < colours.length; k++) {
        const across = cross(minus(colours[j]!, colours[i]!), minus(colours[k]!, colours[i]!))
        const length = Math.hypot(...across)
        if (length < EPS) continue
        const normal = across.map((v) => v / length) as Rgb
        const offset = dot(normal, colours[i]!)
        const sides = colours.map((c) => dot(normal, c) - offset)
        if (sides.every((s) => s <= EPS)) planes.push({ normal, offset })
        else if (sides.every((s) => s >= -EPS)) planes.push({ normal: normal.map((v) => -v) as Rgb, offset: -offset })
      }
  return planes
}

/** Whether a linear colour is one of those between the inks. */
export const insideHull = (colour: Rgb, planes: readonly Plane[]): boolean =>
  planes.every(({ normal, offset }) => dot(normal, colour) <= offset + TOLERANCE)
