import { describe, expect, it } from 'vitest'
import type { PanelWithStatus, Playlist } from '../../web/src/api.js'
import { dayAndTime, filteredText, nextTimes, panelPlaylists, settledPlaylists } from '../../web/src/panel-playlists.js'

const image = (id: number) => ({ id, type: 'image' as const, image: `picture-${id}`, url: null, options: {}, picture: `picture-${id}` })
const url = { id: 9, type: 'url' as const, image: null, url: 'http://example.com/a.jpg', options: {}, picture: 'of-another-panel' }
const list = (id: number, name: string, entries: Playlist['entries']): Playlist => ({ id, name, orientation: 'landscape', entries })
const entry = (id: number, cron: string, playlist: number | null, options = {}) => ({ id, type: 'playlist', cron, playlist, options })
const position = (id: number, cursor: number, lastTakenAt: string | null = '2026-12-25T07:00:00Z') => ({ id, active: 0, cursor, lastTakenAt, skipped: [] as number[], random: false, order: [1, 2, 3, 4], next: null, filters: [] as string[], filtered: [] as number[], checking: false })
const panel = (entries: object[], playlists: object[], { urlPictures = [] as object[], shows = 'other' } = {}) =>
  ({
    panel: { options: { lift: { roomLux: 30 } } },
    status: { scheduler: { entries }, playlists, urlPictures, showing: { from: 'entry', image: { fileId: shows } } },
  }) as unknown as PanelWithStatus

/** A Friday. */
const at = new Date('2026-12-25T08:30:00').getTime()

describe("a panel's playlists", () => {
  it('come once each, the one to come first on top; not those of no entry', () => {
    const p = panel([entry(1, '0 7 * * *', 1), entry(2, '0 9 * * *', 2), entry(3, '0 18 * * *', 1), entry(4, '0 8 * * *', null)], [position(1, 0), position(2, 0), position(3, 0)])
    const lists = panelPlaylists(p, [list(1, 'Art', [image(1)]), list(2, 'Family', [image(2)]), list(3, 'Unused', [image(3)])], at)
    expect(lists.map((l) => [l.name, l.times])).toEqual([['Family', '09:00 every day'], ['Art', '18:00 every day, 07:00 every day']])
  })

  it('go on from the cursor, wrapping around, with the times of all their entries', () => {
    const p = panel([entry(1, '0 8 * * *', 1, { layout: { type: 'fill' } }), entry(2, '0 18 * * *', 1)], [position(1, 2)])
    const [art] = panelPlaylists(p, [list(1, 'Art', [image(1), image(2), image(3)])], at)
    expect(art!.coming.map((c) => [c.entryId, c.when])).toEqual([[3, 'Today 18:00'], [1, 'Tomorrow 08:00'], [2, 'Tomorrow 18:00']])
    expect(art!.coming[0]!.picture).toMatchObject({ fileId: 'picture-3', options: { lift: { roomLux: 30 } } })
  })

  it("follow the panel's own order", () => {
    const p = panel([entry(1, '0 8 * * *', 1)], [{ ...position(1, 1), random: true, order: [3, 1, 2] }])
    const [art] = panelPlaylists(p, [list(1, 'Art', [image(1), image(2), image(3)])], at)
    expect(art).toMatchObject({ random: true, coming: [{ entryId: 1 }, { entryId: 2 }, { entryId: 3 }] })
  })

  it('start at the next wake when the playlist is on and the panel was moved in it', () => {
    const p = panel([entry(1, '0 8 * * *', 1)], [position(1, 1, null)], { shows: 'picture-2' })
    expect(panelPlaylists(p, [list(1, 'Art', [image(1), image(2)])], at)[0]!.coming.map((c) => c.when)).toEqual(['Next wake', 'Tomorrow 08:00'])
  })

  it('keep a skipped picture in its place, those after it coming earlier', () => {
    const p = panel([entry(1, '0 8 * * *', 1)], [{ ...position(1, 0), skipped: [1, 3] }])
    const [art] = panelPlaylists(p, [list(1, 'Art', [image(1), image(2), image(3), image(4)])], at)
    expect(art!.coming.map((c) => [c.entryId, c.when])).toEqual([[1, 'Skipped'], [2, 'Tomorrow 08:00'], [3, 'Skipped'], [4, 'Sun 08:00']])
  })

  it('leave out what the filters reject, the others coming earlier', () => {
    const of = (filtered: number[]) =>
      panelPlaylists(panel([entry(1, '0 8 * * *', 1)], [{ ...position(1, 0), filters: ['fills'], filtered }]), [list(1, 'Art', [image(1), image(2), image(3)])], at)[0]!
    const some = of([1, 3])
    expect(some.coming.map((c) => [c.entryId, c.when])).toEqual([[2, 'Tomorrow 08:00']])
    expect(some).toMatchObject({ filters: ['fills'], filtered: 2, size: 3, more: 0, noneMatch: false })
    expect(of([1, 2, 3])).toMatchObject({ coming: [], noneMatch: true, taken: true })
    expect(filteredText(some)).toBe('2 of 3 filtered out')
    // Enough found before the end of the playlist: only those up to there were checked.
    expect(filteredText({ filtered: 67, coming: Array.from({ length: 12 }, () => some.coming[0]!), more: 175, size: 254 })).toBe('67 of the next 79 filtered out')
  })

  it('keep the pictures they showed while others are checked, and show none before', () => {
    const of = (checking: boolean, filtered: number[]) =>
      panelPlaylists(panel([entry(1, '0 8 * * *', 1)], [{ ...position(1, 0), filters: checking || filtered.length ? ['fills'] : [], filtered, checking }]), [list(1, 'Art', [image(1), image(2), image(3)])], at)
    const ids = (lists: ReturnType<typeof of>) => lists[0]!.coming.map((c) => c.entryId)
    const before = settledPlaylists(of(false, []))
    const during = settledPlaylists(of(true, [1]), before)
    expect(during[0]).toMatchObject({ checking: true, filters: ['fills'], filtered: 0 })
    expect(ids(during)).toEqual([1, 2, 3])
    expect(ids(settledPlaylists(of(false, [1, 3]), during))).toEqual([2])
    expect(settledPlaylists(of(true, [1]))[0]).toMatchObject({ checking: true, coming: [], noneMatch: false })
  })

  it("take a url's picture from this panel's downloads only, and stop at twelve", () => {
    const first = (p: PanelWithStatus) => panelPlaylists(p, [list(1, 'Cam', [url])], at)[0]!.coming[0]!.picture
    expect(first(panel([entry(1, '0 7 * * *', 1)], [{ ...position(1, 0), order: [9] }]))).toBeNull()
    expect(first(panel([entry(1, '0 7 * * *', 1)], [{ ...position(1, 0), order: [9] }], { urlPictures: [{ url: url.url, fileId: 'own' }] }))).toMatchObject({ fileId: 'own' })
    const long = list(1, 'Long', Array.from({ length: 15 }, (_, i) => image(i + 1)))
    expect(panelPlaylists(panel([entry(1, '0 7 * * *', 1)], [{ ...position(1, 0), order: long.entries.map((e) => e.id) }]), [long], at)[0]).toMatchObject({ more: 3, coming: { length: 12 } })
  })

  it('names times by day, and finds none for a cron that never comes', () => {
    expect(dayAndTime(new Date('2026-12-28T08:00:00').getTime(), at)).toBe('Mon 08:00')
    expect(dayAndTime(new Date('2027-01-05T08:00:00').getTime(), at)).toBe('Jan 5 08:00')
    expect(nextTimes([{ type: 'playlist', cron: '0 0 31 2 *' }], at, 3)).toEqual([])
  })
})
