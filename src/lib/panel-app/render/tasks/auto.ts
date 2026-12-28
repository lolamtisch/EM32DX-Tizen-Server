import { z } from 'zod'
import { option } from '../options.js'
import type { Render } from '../pipeline.js'
import { uprightSize } from '../resample.js'
import { matWindow } from './mat.js'

/*
 * The layout's `auto` (choose.ts): no picture of its own, but the two shares
 * it lives by, and the pick it makes per picture — fill when fill's crop
 * would keep nearly all of the picture, mat otherwise; and fill again when
 * the mat's window would be too small to be worth a board. Frame has no
 * such choice; the shares are set here, in percent.
 */

/** Auto's options: the two shares, in percent of the picture (crop) or of the screen (mat window). The panel's — how auto picks for every picture it draws — not the picture's. */
export const AUTO_SHARES = {
  cropShare: option({
    label: 'Fill crop',
    description: 'Fill the screen when the crop of fill would show at least this share of the picture; below it, the picture is matted',
    schema: z.number().min(0).max(100),
    default: 85,
    levels: ['panel'],
    ui: 'advanced',
    unit: '%',
    when: { key: 'layout.type', is: 'auto' },
  }),
  matShare: option({
    label: 'Mat window',
    description: 'Fill the screen when the window of the mat would cover less than this share of the screen',
    schema: z.number().min(0).max(100),
    default: 20,
    levels: ['panel'],
    ui: 'advanced',
    unit: '%',
    when: { key: 'layout.type', is: 'auto' },
  }),
}

/**
 * The share of the picture fill's crop shows: cover cuts only the aspect
 * that differs, so it is the short side over the long one of the picture's
 * and the screen's shapes.
 */
export function fillCropShare(picture: { width: number; height: number }, screen: { width: number; height: number }): number {
  const a = picture.width / picture.height
  const s = screen.width / screen.height
  return Math.min(a, s) / Math.max(a, s)
}

/**
 * Which layout the picture gets: fill when its crop keeps at least
 * `cropShare` percent of the picture, or when the mat's window would take
 * less than `matShare` percent of the screen (a board around almost nothing);
 * mat otherwise.
 */
export function autoLayout(
  picture: { width: number; height: number },
  screen: { width: number; height: number },
  { marginMm, cropShare, matShare }: { marginMm: number; cropShare: number; matShare: number },
): 'fill' | 'mat' {
  if (fillCropShare(picture, screen) * 100 >= cropShare) return 'fill'
  const win = matWindow(picture, screen, marginMm)
  return (win.w * win.h) / (screen.width * screen.height) * 100 < matShare ? 'fill' : 'mat'
}

/** Auto's pick: which variant the layout task applies to the picture. */
export const autoPick = async (render: Render, values: { mat: { margin: number }; cropShare: number; matShare: number }): Promise<'fill' | 'mat'> =>
  autoLayout(render.part ?? (await uprightSize(render.source)), render, { marginMm: values.mat.margin, cropShare: values.cropShare, matShare: values.matShare })
