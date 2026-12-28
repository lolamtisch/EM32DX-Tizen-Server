import sharp from 'sharp'

/*
 * Finds the border round a picture: a frame, a scan's paper, black bars. Not
 * with sharp's trim(), which knows one colour for all sides and cuts drawings
 * on a plain background down to the drawing.
 *
 * Worked out on a small copy. Each side has a colour of its own; lines that
 * keep to it are its border, up to where the picture starts all along the
 * line. A soft change (a sky, a drawing fading out) is not an edge, so
 * nothing is cut there; neither is a border the picture reaches out into.
 * A border inside the border (a white rim in a black one) goes in a further
 * round.
 */

/** A part of the picture, upright, in shares of its width and height. */
export interface Part {
  x: number
  y: number
  w: number
  h: number
}

export interface BorderSettings {
  /** How far a border's pixels may be from its colour, per channel of 255; a noisy border is given up to NOISY times this. */
  tolerance: number
  /** The widest border of a side, as a share of the picture. */
  widest: number
  /** The least share of the picture that must be left: less, and it is no border. */
  keep: number
  /** Whether a small drawing on one plain colour is cut closer. */
  space: boolean
}

/** The small copy's longer side, in pixels. */
const SIZE = 500
/** A picture (or what is left of it) with a shorter side than this has too few pixels to tell. */
const SMALLEST = 20
const ROUNDS = 3
const NOISY = 2.5
/** The share of a line that must be of the border's colour (dust and scratches are not)… */
const LINE = 0.97
/** …and the most that may still be, where the picture starts. */
const PICTURE = 0.25
/** How uneven or soft the border's edge may be, as a share of the picture. */
const EDGE = 0.025
/** Fewer sides than this are part of the picture: a floor, a wall. */
const FEWEST_SIDES = 2
/** A border narrower than this, in pixels of the copy, is not checked for the picture reaching into it. */
const REACH_FROM = 8
/** The picture reaches into a border when it covers this much of its width. */
const REACH = 0.4
/** A side's colour follows its shading over this many pixels each way, this far at most. */
const SHADING = { around: 15, most: 25 }
/** Empty space: the drawing takes less than `most` of the picture, and keeps `margin` of its longer side round it. */
const SPACE = { most: 0.5, margin: 0.06, specks: 0.002 }

const SIDES = ['left', 'top', 'right', 'bottom'] as const
type Side = (typeof SIDES)[number]
type Widths = Record<Side, number>

/** A side's own colour, pixel by pixel along it from `from`, and how far its border may be from it. */
interface Edge {
  from: number
  colour: Float32Array
  tolerance: number
}

const none = (): Widths => ({ left: 0, top: 0, right: 0, bottom: 0 })
const across = (side: Side) => side === 'left' || side === 'right'
const median = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1]!

/** The picture without its border; null when it has none. */
export async function withoutBorder(source: Uint8Array, settings: BorderSettings): Promise<Part | null> {
  const { data, info } = await sharp(source)
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize(SIZE, SIZE, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return new Copy(data, info.width, info.height, settings).find()
}

class Copy {
  /** What is found so far, cut off each side. */
  private readonly cut = none()

  constructor(
    private readonly data: Buffer,
    private readonly width: number,
    private readonly height: number,
    private readonly settings: BorderSettings,
  ) {}

  find(): Part | null {
    for (let round = 0; round < ROUNDS; round++) {
      const { left, top, right, bottom } = this.cut
      if (Math.min(this.width - left - right, this.height - top - bottom) < SMALLEST) break
      const edges = Object.fromEntries(SIDES.map((side) => [side, this.edge(side)])) as Record<Side, Edge>
      const plain = none()
      for (const side of SIDES) plain[side] = this.plainLines(side, edges[side])
      const border = none()
      for (const side of SIDES) if (plain[side]) border[side] = this.pictureStart(side, edges[side], plain)
      if (SIDES.some((side) => border[side] && plain[side] >= REACH_FROM && this.reachedInto(side, plain[side], edges[side], border))) return null
      if (!SIDES.some((side) => border[side])) break
      // One more line: the edge itself is a mix of both.
      for (const side of SIDES) if (border[side]) this.cut[side] += border[side] + 1
    }
    return this.border() ?? (this.settings.space ? this.closer() : null)
  }

  private border(): Part | null {
    const { left, top, right, bottom } = this.cut
    const w = this.width - left - right
    const h = this.height - top - bottom
    if (SIDES.filter((side) => this.cut[side]).length < FEWEST_SIDES || w < 1 || h < 1) return null
    if (w * h < this.width * this.height * this.settings.keep) return null
    return { x: left / this.width, y: top / this.height, w: w / this.width, h: h / this.height }
  }

  /** The pixel `line` lines in from what is cut off `side`, `at` along it: its place in the data. */
  private pixel(side: Side, line: number, at: number): number {
    const x = side === 'left' ? this.cut.left + line : side === 'right' ? this.width - 1 - this.cut.right - line : at
    const y = side === 'top' ? this.cut.top + line : side === 'bottom' ? this.height - 1 - this.cut.bottom - line : at
    return (y * this.width + x) * 3
  }

  /** From where to where a side's lines run, between the sides next to it (`less` more cut off these). */
  private span(side: Side, less: Widths = none()): [number, number] {
    const { left, top, right, bottom } = this.cut
    return across(side) ? [top + less.top, this.height - bottom - less.bottom] : [left + less.left, this.width - right - less.right]
  }

  private edge(side: Side): Edge {
    const [from, to] = this.span(side)
    /** The two outermost lines' values of a channel, from `a` up to `b`. */
    const outermost = (channel: number, a: number, b: number, step = 1) => {
      const values: number[] = []
      for (let i = a; i < b; i += step) values.push(this.data[this.pixel(side, 0, i) + channel]!, this.data[this.pixel(side, 1, i) + channel]!)
      return values
    }
    const colour = new Float32Array((to - from) * 3)
    for (let c = 0; c < 3; c++) {
      const whole = median(outermost(c, from, to))
      for (let i = from; i < to; i++) {
        const here = median(outermost(c, Math.max(from, i - SHADING.around), Math.min(to, i + SHADING.around + 1), 3))
        colour[(i - from) * 3 + c] = Math.abs(here - whole) <= SHADING.most ? here : whole
      }
    }
    const edge = { from, colour, tolerance: 0 }
    const noise: number[] = []
    for (let i = from; i < to; i++) for (let line = 0; line < 2; line++) noise.push(this.distance(edge, this.pixel(side, line, i), i))
    noise.sort((a, b) => a - b)
    const { tolerance } = this.settings
    edge.tolerance = Math.min(tolerance * NOISY, Math.max(tolerance, noise[Math.floor(noise.length * 0.9)]! * 1.5))
    return edge
  }

  /** How far a pixel is from the side's colour at `at`: its furthest channel. */
  private distance({ from, colour }: Edge, pixel: number, at: number): number {
    const own = (at - from) * 3
    return Math.max(
      Math.abs(this.data[pixel]! - colour[own]!),
      Math.abs(this.data[pixel + 1]! - colour[own + 1]!),
      Math.abs(this.data[pixel + 2]! - colour[own + 2]!),
    )
  }

  /** The share of a line that is of the side's colour. */
  private share(side: Side, line: number, edge: Edge, [from, to]: [number, number]): number {
    let same = 0
    for (let i = from; i < to; i++) if (this.distance(edge, this.pixel(side, line, i), i) <= edge.tolerance) same++
    return same / (to - from)
  }

  /** How many lines from the side in are of its colour; 0 when it is more than a border may be. */
  private plainLines(side: Side, edge: Edge): number {
    const most = Math.floor((across(side) ? this.width : this.height) * this.settings.widest)
    const span = this.span(side)
    let lines = 0
    while (lines <= most && this.share(side, lines, edge, span) >= LINE) lines++
    return lines > most ? 0 : lines
  }

  /** The line the picture starts at, all along the side, soon after the plain ones; 0 when it does not. */
  private pictureStart(side: Side, edge: Edge, plain: Widths): number {
    const less = none()
    for (const s of SIDES) less[s] = plain[s] ? plain[s] + 2 : 0
    const span = this.span(side, less)
    if (span[1] - span[0] < SMALLEST) return 0
    const soft = Math.max(3, Math.ceil((across(side) ? this.width : this.height) * EDGE))
    for (let line = plain[side]; line <= plain[side] + soft; line++) if (this.share(side, line, edge, span) <= PICTURE) return line
    return 0
  }

  /** Whether part of the picture (a hat, a hand) reaches out into the border: pixels not of its colour, joined from the inside out. */
  private reachedInto(side: Side, lines: number, edge: Edge, border: Widths): boolean {
    const less = none()
    for (const s of SIDES) less[s] = border[s] ? border[s] + 3 : 0
    const [from, to] = this.span(side, less)
    const n = to - from
    if (n < SMALLEST) return false
    const seen = new Uint8Array(lines * n)
    const open: [line: number, at: number][] = []
    const visit = (line: number, at: number) => {
      if (line < 0 || line >= lines || at < 0 || at >= n || seen[line * n + at]) return
      if (this.distance(edge, this.pixel(side, line, from + at), from + at) <= edge.tolerance) return
      seen[line * n + at] = 1
      open.push([line, at])
    }
    for (let at = 0; at < n; at++) visit(lines - 1, at)
    for (let next = open.pop(); next; next = open.pop()) {
      const [line, at] = next
      if (line <= lines * (1 - REACH)) return true
      for (let l = -1; l <= 1; l++) for (let a = -1; a <= 1; a++) visit(line + l, at + a)
    }
    return false
  }

  /** A small drawing on one plain colour all round: closer to it, with some of its space left. */
  private closer(): Part | null {
    const { data, width, height } = this
    const rim: number[] = []
    for (let x = 0; x < width; x++) rim.push(x * 3, ((height - 1) * width + x) * 3)
    for (let y = 0; y < height; y++) rim.push(y * width * 3, (y * width + width - 1) * 3)
    const colour = [0, 1, 2].map((c) => median(rim.map((p) => data[p + c]!)))
    const drawn = (p: number) => colour.some((v, c) => Math.abs(data[p + c]! - v) > this.settings.tolerance)
    if (rim.filter(drawn).length > rim.length * SPACE.specks) return null
    let [x0, y0, x1, y1] = [width, height, -1, -1]
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!drawn((y * width + x) * 3)) continue
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
      }
    }
    if (x1 <= x0 || y1 <= y0 || (x1 - x0) * (y1 - y0) >= width * height * SPACE.most) return null
    const margin = Math.max(x1 - x0, y1 - y0) * SPACE.margin
    const left = Math.max(0, x0 - margin)
    const top = Math.max(0, y0 - margin)
    const right = Math.min(width, x1 + 1 + margin)
    const bottom = Math.min(height, y1 + 1 + margin)
    return { x: left / width, y: top / height, w: (right - left) / width, h: (bottom - top) / height }
  }
}
