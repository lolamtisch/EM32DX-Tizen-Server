/*
 * The filters a panel may put on a playlist: each picture it comes to has to
 * pass all of those set, or it is passed over. What each one tests is in a
 * file of its own (filters.ts lists them); here what they are called. No Node
 * imports: the web UI makes its form from these.
 */

export const FILTER_KEYS = ['fills', 'epaper'] as const
export type FilterKey = (typeof FILTER_KEYS)[number]

export const FILTER_INFO: Record<FilterKey, { label: string; description: string }> = {
  fills: { label: 'Fills the screen', description: 'Only pictures that fill the screen, none in a passe-partout' },
  epaper: { label: 'Works well on e-paper', description: 'Only pictures in colours the panel can show, with contrast, and neither dark nor pale; stricter on dark ones when the light at the panel is set to a dim room' },
}

/** The most pictures to come of one playlist the web UI shows: no more are looked for ahead. */
export const COMING_SHOWN = 12
