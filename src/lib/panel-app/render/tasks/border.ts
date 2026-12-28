import { z } from 'zod'
import { withoutBorder } from '../borders.js'
import { option } from '../options.js'
import { task } from '../pipeline.js'
import { areaPixels, uprightSize } from '../resample.js'

const WHEN_ON = { key: 'border.remove', is: true }

/**
 * Takes the picture's own border off (borders.ts) before the layout sees it:
 * auto, fill and mat all go by what is left. Idle with a crop chosen by
 * hand, whose area is of the whole picture.
 */
export const border = task({
  name: 'border',
  targets: ['panel', 'view'],
  options: {
    remove: option({
      label: 'Remove borders',
      description: 'Cut off a border the picture has itself: a frame, black bars, the paper round a scan. Not with a crop chosen by hand',
      schema: z.boolean(),
      default: false,
      levels: ['panel', 'entry'],
      ui: 'main',
    }),
    tolerance: option({
      label: 'Border colour tolerance',
      description: 'How uneven the colour of a border may be (of 255). Higher finds stained or noisy borders, but may take plain parts of the picture for one',
      schema: z.number().min(1).max(60),
      default: 16,
      levels: ['panel', 'entry'],
      ui: 'advanced',
      when: WHEN_ON,
    }),
    widest: option({
      label: 'Widest border',
      description: 'The most that is taken off a side, as a share of the picture; a wider plain part is left alone',
      schema: z.number().min(1).max(45),
      default: 30,
      levels: ['panel', 'entry'],
      ui: 'advanced',
      unit: '%',
      when: WHEN_ON,
    }),
    keep: option({
      label: 'Least picture left',
      description: 'When less than this share of the picture would be left, its border stays',
      schema: z.number().min(5).max(100),
      default: 50,
      levels: ['panel', 'entry'],
      ui: 'advanced',
      unit: '%',
      when: WHEN_ON,
    }),
    space: option({
      label: 'Trim empty space',
      description: 'Cut a small drawing on a plain background closer, with some space left round it',
      schema: z.boolean(),
      default: true,
      levels: ['panel', 'entry'],
      ui: 'advanced',
      when: WHEN_ON,
    }),
  },
  idle: ({ border, layout }) => !border.remove || (layout.type === 'fill' && layout.fill.strategy === 'manual'),
  apply: async (render, { tolerance, widest, keep, space }) => {
    const part = await withoutBorder(render.source, { tolerance, widest: widest / 100, keep: keep / 100, space })
    if (part) render.part = areaPixels(part, await uprightSize(render.source))
  },
})
