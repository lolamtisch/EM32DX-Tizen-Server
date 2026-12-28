/*
 * The playlists a panel's schedule shows, as the panel's page lists them:
 * the pictures to come, from where this panel is in the playlist, each with
 * when it comes.
 */
import { COMING_SHOWN, type PanelWithStatus, type Playlist, type RenderOptions, type SchedulerEntry } from './api'
import { layered } from './render-options'
import { inOrder, nextAt, whenOf } from './scheduler-entries'

/** One picture to come. */
export interface ComingPicture {
  /** The playlist's entry. */
  entryId: number
  /** With its options over the scheduler entry's and the panel's; null for none (a url not downloaded yet). */
  picture: { fileId: string; options: RenderOptions } | null
  /** When it comes, in words. */
  when: string
  /** Left out this time: those after it come earlier. */
  skipped: boolean
}

/** The next `count` times (ms) any of the scheduler entries comes after `at`; fewer when they do not come that often. */
export function nextTimes(entries: Pick<SchedulerEntry, 'type' | 'cron'>[], at: number, count: number): number[] {
  const times = new Set<number>()
  for (const entry of entries) {
    let time = nextAt(entry, at)
    for (let i = 0; i < count && time !== null; i++, time = nextAt(entry, time)) times.add(time)
  }
  return [...times].sort((a, b) => a - b).slice(0, count)
}

/** A time to come, in words: "Today 18:00", "Tomorrow 08:00", "Mon 08:00" within a week, else its date. */
export function dayAndTime(time: number, at: number): string {
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  const days = Math.round((midnight(time) - midnight(at)) / 86_400_000)
  const d = new Date(time)
  const day = ['Today', 'Tomorrow'][days] ?? d.toLocaleDateString('en', days < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' })
  return `${day} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

type PanelPlaylist = ReturnType<typeof panelPlaylists>[number]

/**
 * The lists as they are shown: one whose pictures are still being checked
 * keeps the pictures it showed `before`, rather than lose them one by one (and
 * load others in their place) as the checks go on.
 */
export const settledPlaylists = (lists: PanelPlaylist[], before: PanelPlaylist[] = []): PanelPlaylist[] =>
  lists.map((list) => {
    const last = list.checking && before.find((b) => b.id === list.id)
    if (!last) return list.checking ? { ...list, coming: [], more: 0, filtered: 0, noneMatch: false } : list
    const { coming, more, filtered, noneMatch } = last
    return { ...list, coming, more, filtered, noneMatch }
  })

/** How many pictures the filters left out, and of how many: the checks stop once there are enough to show, so it is rarely the whole playlist. */
export const filteredText = ({ filtered, coming, more, size }: Pick<PanelPlaylist, 'filtered' | 'coming' | 'more' | 'size'>): string =>
  `${filtered} of ${more > 0 ? `the next ${filtered + coming.length}` : size} filtered out`

/** Each playlist the panel's schedule picks, once, in the order they come from `at` (ms) on. */
export function panelPlaylists({ panel, status }: PanelWithStatus, playlists: Playlist[], at: number) {
  const picks = inOrder(status.scheduler.entries.filter((e) => e.type === 'playlist'), at)
  return [...new Set(picks.map((e) => e.playlist))].flatMap((id) => {
    const list = playlists.find((l) => l.id === id)
    const position = status.playlists.find((p) => p.id === id)
    if (!list || !position) return []
    const mine = picks.filter((e) => e.playlist === id)
    /** The options under each picture's own: the scheduler entry's over the panel's. */
    const below = layered(panel.options, mine[0]!.options)
    const { order, cursor, filters } = position
    /** Those the panel's filters reject are not shown: they do not come. */
    const filtered = new Set(position.filtered)
    const entries = [...order.slice(cursor), ...order.slice(0, cursor)].flatMap((entryId) => list.entries.find((e) => e.id === entryId) ?? [])
    const passing = entries.filter((e) => !filtered.has(e.id))
    const pictures = passing.slice(0, COMING_SHOWN).map((entry) => {
      // A url's picture is the panel's own download: another panel's may be a different one.
      const fileId = entry.type === 'url' ? status.urlPictures.find((u) => u.url === entry.url)?.fileId : entry.image
      return { entryId: entry.id, picture: fileId ? { fileId, options: layered(below, entry.options) } : null, skipped: position.skipped.includes(entry.id) }
    })
    const times = nextTimes(mine, at, pictures.length).map((t) => dayAndTime(t, at))
    // The playlist is on, and nothing was taken since the panel was moved in it: the first one is taken at its next question.
    const first = pictures.find((p) => !p.skipped)?.picture
    if (position.lastTakenAt === null && status.showing.from === 'entry' && first && status.showing.image.fileId === first.fileId) times.unshift('Next wake')
    return [
      {
        id: list.id,
        name: list.name,
        random: position.random,
        /** When the scheduler entries that pick it come, in words. */
        times: mine.map((e) => `${whenOf(e).time} ${whenOf(e).sub}`).join(', '),
        below,
        coming: pictures.map((p): ComingPicture => ({ ...p, when: p.skipped ? 'Skipped' : (times.shift() ?? 'Later') })),
        /** How many more pictures it has than `coming`; with filters some of them may be left out yet, as no more are checked than are shown. */
        more: passing.length - pictures.length,
        filters,
        /** Its pictures are still being checked against the filters: `coming` is not final. */
        checking: position.checking,
        /** How many pictures the filters leave out, up to the last one of `coming`. */
        filtered: entries.length - passing.length,
        /** How many it has in all. */
        size: entries.length,
        /** It has pictures, but none passes the filters. */
        noneMatch: entries.length > 0 && !passing.length,
        /** The panel took a picture of it, which stays while none passes. */
        taken: position.lastTakenAt !== null,
      },
    ]
  })
}
