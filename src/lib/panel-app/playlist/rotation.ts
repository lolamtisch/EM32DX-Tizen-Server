import type { Clock } from '../../clock.js'
import type { FilterChecks } from '../filters/checks.js'
import { COMING_SHOWN, type FilterKey } from '../filters/model.js'
import type { RenderSpec, ScreenSize } from '../pictures/render-specs.js'
import type { RenderOptions } from '../render/index.js'
import type { Downloads } from '../scheduler/timeline.js'
import type { PlaylistRepo } from '../store/playlist-repo.js'
import type { PictureLibrary } from '../pictures/library.js'
import { activePosition, nextPosition, type Playlist, type PlaylistCursor, type PlaylistEntry } from './model.js'

/*
 * A playlist as a panel shows it, from where that panel is in it (its cursor:
 * other panels showing the playlist have their own): a playlist entry in the
 * scheduler picks a playlist — it advances when that entry itself comes
 * around (its cron), on the next question whether that is a wake or a poll,
 * and other entries show in between, so the playlist pauses and picks up
 * where it left off. The url pictures it needs are dueDownloads' sibling:
 * `due` lists the one the next take will need, so the panel app fetches it
 * before answering.
 *
 * The filters a panel has on a playlist go by how a picture looks there (a
 * PlaylistLook, given by who asks; without one nothing is filtered). A
 * picture they reject is passed over. Everything here but the check… methods
 * goes by the verdicts there are, and takes a picture not checked yet for one
 * that passes, so what matters is checked ahead: the next picture before the
 * panel's question is answered (AppConversation.fetchDue), and those the web
 * UI shows once its status asks for them (PanelStatus).
 */

/** How a panel shows a playlist's pictures: its screen, and the options under a picture's own (the panel's, the scheduler entry's). */
export interface PlaylistLook {
  size: ScreenSize
  layers: RenderOptions[]
}

export class PlaylistRotation {
  constructor(
    private readonly repo: PlaylistRepo,
    private readonly pictures: PictureLibrary,
    private readonly clock: Clock,
    private readonly checks: FilterChecks,
  ) {}

  /** The playlists, oldest first (what the screen resolves a playlist entry's pick to). */
  list(): Playlist[] {
    return this.repo.list()
  }

  /**
   * Where the panel is in a playlist: the order it shows the entries in
   * (their ids), its cursor and the entry it shows (positions in it; null
   * when empty, or when its filters let none through). `filtered`: the
   * entries (ids) its filters reject, as far as the web UI shows it.
   */
  position(
    panelId: string,
    playlistId: number,
    downloads: Downloads = new Map(),
    look: PlaylistLook | null = null,
  ): Omit<Required<PlaylistCursor>, 'seed'> & { random: boolean; order: number[]; active: number | null; filtered: number[] } {
    const { seed, ...at } = this.repo.cursor(panelId, playlistId)
    const order = this.repo.entries(playlistId, panelId).map((e) => e.id)
    const { filtered } = this.coming(panelId, playlistId, downloads, look)
    const none = at.lastTakenAt === null && filtered.length === order.length
    return { ...at, random: seed !== null, order, active: none ? null : activePosition({ ...at, skipped: [...at.skipped, ...filtered] }, order), filtered }
  }

  /** The picture an entry brings right now: a stored one (image), or the url's last download; null when there is none. */
  pictureOf(panelId: string, entry: PlaylistEntry, downloads: Downloads): string | null {
    if (entry.type === 'image') return entry.image && this.pictures.get(panelId, entry.image) ? entry.image : null
    return entry.url ? (downloads.get(entry.url)?.fileId ?? null) : null
  }

  /**
   * The picture the panel shows for the playlist right now (every question
   * asks for this; a new one is taken when the playlist entry comes around,
   * not on waking alone — pictures/panel-screen.ts): the one taken last, or
   * the first when none was taken yet (nothing taken since the last save),
   * with its entry's options (over the scheduler entry's). Null for an empty
   * playlist, or when its picture is not there.
   */
  peek(panelId: string, playlistId: number, downloads: Downloads): { picture: string; options: RenderOptions } | null {
    const entries = this.repo.entries(playlistId, panelId)
    if (entries.length === 0) return null
    const entry = entries[activePosition(this.repo.cursor(panelId, playlistId), entries.map((e) => e.id))!]!
    const picture = this.pictureOf(panelId, entry, downloads)
    return picture === null ? null : { picture, options: entry.options }
  }

  /** The entry the panel takes next, with the picture it brings right now (what the web UI shows of a playlist entry); null when empty, or when its filters let none through. */
  upcoming(panelId: string, playlistId: number, downloads: Downloads, look: PlaylistLook | null = null): (PlaylistEntry & { picture: string | null }) | null {
    const verdict = this.verdicts(panelId, playlistId, downloads, look)
    const next = this.ahead(panelId, playlistId).find(({ entry }) => verdict(entry) !== false)
    return next ? { ...next.entry, picture: this.pictureOf(panelId, next.entry, downloads) } : null
  }

  /**
   * The url pictures needed before the next question is answered: the next
   * entry's, when it is a url entry whose picture is not there — or was
   * downloaded before the playlist last came around to it (each time it comes
   * around, its picture is downloaded anew, as a scheduler url entry's is).
   * It needs no occurrence: the cursor's entry is what the next take gives
   * (next()), whenever its occurrence comes, and a download after the last
   * take was not shown yet — so once per time around, ahead of the take
   * (AppConversation.fetchDue runs before every answer). A download that
   * failed leaves the entry without a picture: next() skips it.
   *
   * With filters, the entries they reject are gone past to the first that may
   * be shown; a url whose picture is rejected may bring a better one, so it
   * is downloaded again for each occurrence of the scheduler entry (`came`:
   * its latest). `except`: urls tried already.
   */
  due(
    panelId: string,
    playlistId: number,
    downloads: Downloads,
    now: number,
    { look = null, came = -Infinity, except }: { look?: PlaylistLook | null; came?: number; except?: ReadonlySet<string> } = {},
  ): { url: string; forAt: number }[] {
    const { lastTakenAt, filters } = this.repo.cursor(panelId, playlistId)
    const filtering = look !== null && filters.length > 0
    const verdict = this.verdicts(panelId, playlistId, downloads, look)
    for (const { entry } of this.ahead(panelId, playlistId)) {
      const rejected = verdict(entry) === false
      const { url } = entry
      if (entry.type === 'url' && url && !except?.has(url)) {
        const have = downloads.get(url)
        const old = !have || (lastTakenAt !== null && have.forAt < Date.parse(lastTakenAt)) || (rejected && have.forAt < came)
        // In the early window the occurrence is still to come: the download is for that one.
        if (old) return [{ url, forAt: filtering ? Math.max(now, came) : now }]
      }
      if (!filtering || (!rejected && this.pictureOf(panelId, entry, downloads) !== null)) return []
    }
    return []
  }

  /**
   * The picture an occurrence of a playlist entry at `at` brings, without
   * taking it: the next picture when that occurrence was not taken yet (it
   * came after the last take, or nothing was taken since the last save), else
   * the one taken last (peek). What the timeline shows for the entry
   * (scheduler/timeline.ts), so it compares and names the picture the panel
   * will get. `take`: what store() keeps when the panel's question shows it
   * (null when the occurrence was taken already). When the panel's filters let
   * no picture through, the one taken last stays, and nothing is taken.
   */
  pictureFor(panelId: string, playlistId: number, at: number, downloads: Downloads, look: PlaylistLook | null = null): { picture: string; options: RenderOptions; take: PlaylistTake | null } | null {
    const cursor = this.repo.cursor(panelId, playlistId)
    const next = taken(cursor, at) ? null : this.next(panelId, playlistId, downloads, look)
    if (!next) {
      const shown = cursor.lastTakenAt === null ? null : this.peek(panelId, playlistId, downloads)
      return shown && { ...shown, take: null }
    }
    return { picture: next.picture, options: next.entry.options, take: { panelId, playlistId, at, cursor: next.cursor } }
  }

  /**
   * Keeps a take (pictureFor's): the cursor moves past the picture shown and
   * the take is stamped with its occurrence, so the next picture waits for
   * the next occurrence. Only the panel's own question stores one
   * (AppConversation.answer, with the panel's state); a take of an
   * occurrence taken already (a second question at once) changes nothing.
   */
  store(take: PlaylistTake): boolean {
    if (!this.repo.get(take.playlistId) || taken(this.repo.cursor(take.panelId, take.playlistId), take.at)) return false
    this.repo.advance(take.panelId, take.playlistId, take.cursor, take.at)
    return true
  }

  /**
   * Takes the next picture for the occurrence at `at` at once (pictureFor
   * and store in one): the picture, or null when the playlist has no picture
   * at all or that occurrence was taken already.
   */
  take(panelId: string, playlistId: number, downloads: Downloads, at = this.clock.now(), look: PlaylistLook | null = null): { entry: PlaylistEntry; picture: string } | null {
    const next = this.next(panelId, playlistId, downloads, look)
    if (!next || !this.store({ panelId, playlistId, at, cursor: next.cursor })) return null
    return { entry: next.entry, picture: next.picture }
  }

  /**
   * The next picture at once, by hand (the frame's "next" button), in place of
   * the one the occurrence at `shownAt` brought: that one counts as taken, so
   * the playlist moves on again when its entry next comes around, not before
   * (`shownAt` may be a little ahead: the early window, scheduler/timeline.ts).
   * False when the playlist has no picture, or none that passes the filters.
   */
  forward(panelId: string, playlistId: number, downloads: Downloads, shownAt: number, now = this.clock.now(), look: PlaylistLook | null = null): boolean {
    const next = this.next(panelId, playlistId, downloads, look)
    if (next) this.repo.advance(panelId, playlistId, next.cursor, Math.max(shownAt, now))
    return next !== null
  }

  /**
   * Checks the pictures the next take may give against the panel's filters,
   * one after another, until one passes. False: there was nothing to check.
   */
  checkNext(panelId: string, playlistId: number, downloads: Downloads, look: PlaylistLook): Promise<boolean> {
    return this.check(panelId, playlistId, look, () => {
      const verdict = this.verdicts(panelId, playlistId, downloads, look)
      for (const { entry } of this.ahead(panelId, playlistId)) {
        const picture = this.pictureOf(panelId, entry, downloads)
        if (picture === null || verdict(entry) === false) continue
        return verdict(entry) === undefined ? { entry, picture } : null
      }
      return null
    })
  }

  /** Whether the pictures the web UI shows of the playlist are all checked (checkComing). */
  comingChecked(panelId: string, playlistId: number, downloads: Downloads, look: PlaylistLook): boolean {
    return this.coming(panelId, playlistId, downloads, look).unchecked === null
  }

  /** Checks the pictures the web UI shows of the playlist, until it has enough that pass. */
  async checkComing(panelId: string, playlistId: number, downloads: Downloads, look: PlaylistLook): Promise<void> {
    await this.check(panelId, playlistId, look, () => this.coming(panelId, playlistId, downloads, look).unchecked)
  }

  /**
   * The entries (ids) the panel's filters reject on its way from the one it
   * shows to the one before (-1) or after (1) it, checked now: what a step by
   * hand passes over (PlaylistEditor.step).
   */
  async leftOut(panelId: string, playlistId: number, by: -1 | 1, downloads: Downloads, look: PlaylistLook): Promise<Set<number>> {
    const out = new Set<number>()
    const at = this.repo.cursor(panelId, playlistId)
    const entries = this.repo.entries(playlistId, panelId)
    if (!at.filters.length || !entries.length) return out
    /** The first position from `from` on, `step` by `step`, whose picture passes. */
    const find = async (from: number, step: -1 | 1): Promise<number | null> => {
      for (let i = 0; i < entries.length; i++) {
        const position = (from + step * i + entries.length * 2) % entries.length
        const entry = entries[position]!
        const picture = this.pictureOf(panelId, entry, downloads)
        if (picture === null) return position
        const spec = specOf(entry, picture, look)
        await this.checks.check(panelId, at.filters, spec)
        if (this.checks.verdict(at.filters, spec) !== false) return position
        out.add(entry.id)
      }
      return null
    }
    // With nothing taken the panel shows the first that passes, else the one it took.
    const ids = entries.map((e) => e.id)
    const from = at.lastTakenAt === null ? await find(nextPosition(ids, at.cursor, at.skipped), 1) : activePosition(at, ids)
    if (from !== null) await find((from + by + entries.length) % entries.length, by)
    return out
  }

  /** Checks what `unchecked` gives, until it gives nothing more; whether there was any. */
  private async check(panelId: string, playlistId: number, look: PlaylistLook, unchecked: () => Picked | null): Promise<boolean> {
    let any = false
    for (let pick = unchecked(); pick; pick = unchecked()) {
      any = true
      await this.checks.check(panelId, this.repo.cursor(panelId, playlistId).filters, specOf(pick.entry, pick.picture, look))
    }
    return any
  }

  /** Whether an entry's picture passes the panel's filters: undefined while it is not checked; true without filters, or without a picture. */
  private verdicts(panelId: string, playlistId: number, downloads: Downloads, look: PlaylistLook | null): (entry: PlaylistEntry) => boolean | undefined {
    const filters: FilterKey[] = look ? this.repo.cursor(panelId, playlistId).filters : []
    if (!look || !filters.length) return () => true
    return (entry) => {
      const picture = this.pictureOf(panelId, entry, downloads)
      return picture === null || this.checks.verdict(filters, specOf(entry, picture, look))
    }
  }

  /**
   * The playlist as the web UI shows it from the cursor on, up to
   * COMING_SHOWN pictures: the entries the filters reject on the way there,
   * and the first one not checked yet.
   */
  private coming(panelId: string, playlistId: number, downloads: Downloads, look: PlaylistLook | null): { filtered: number[]; unchecked: Picked | null } {
    const filtered: number[] = []
    let unchecked: Picked | null = null
    if (!look || !this.repo.cursor(panelId, playlistId).filters.length) return { filtered, unchecked }
    const { cursor } = this.repo.cursor(panelId, playlistId)
    const entries = this.repo.entries(playlistId, panelId)
    const verdict = this.verdicts(panelId, playlistId, downloads, look)
    for (let i = 0, shown = 0; i < entries.length && shown < COMING_SHOWN; i++) {
      const entry = entries[(cursor + i) % entries.length]!
      const passes = verdict(entry)
      if (passes === false) filtered.push(entry.id)
      else shown++
      if (passes === undefined) unchecked ??= { entry, picture: this.pictureOf(panelId, entry, downloads)! }
    }
    return { filtered, unchecked }
  }

  /** The entries in the order the next take tries them: from the cursor on (wrapping around), those skipped by hand after all others. */
  private ahead(panelId: string, playlistId: number): { entry: PlaylistEntry; position: number }[] {
    const { cursor, skipped } = this.repo.cursor(panelId, playlistId)
    const entries = this.repo.entries(playlistId, panelId)
    const all = entries.map((_, i) => {
      const position = (cursor + i) % entries.length
      return { entry: entries[position]!, position }
    })
    const isSkipped = ({ entry }: { entry: PlaylistEntry }) => skipped.includes(entry.id)
    return [...all.filter((e) => !isSkipped(e)), ...all.filter(isSkipped)]
  }

  /**
   * The picture the next take gives, and where the cursor goes after it: the
   * entry at the cursor, or the first after it with a picture — an entry
   * whose picture is gone (a stored one deleted, a url not downloaded) is
   * passed over, and its place comes around again. Those skipped by hand are
   * left out, unless no other has a picture; those the panel's filters reject
   * always are.
   */
  private next(panelId: string, playlistId: number, downloads: Downloads, look: PlaylistLook | null): (Picked & { cursor: number }) | null {
    const entries = this.ahead(panelId, playlistId)
    const verdict = this.verdicts(panelId, playlistId, downloads, look)
    for (const { entry, position } of entries) {
      const picture = this.pictureOf(panelId, entry, downloads)
      if (picture !== null && verdict(entry) !== false) return { entry, picture, cursor: (position + 1) % entries.length }
    }
    return null
  }
}

/** An entry and the picture it brings right now. */
interface Picked {
  entry: PlaylistEntry
  picture: string
}

/** An entry's picture as the panel shows it: what the filters go by. */
const specOf = (entry: PlaylistEntry, picture: string, look: PlaylistLook): RenderSpec => ({ fileId: picture, size: look.size, layers: [...look.layers, entry.options] })

/** A panel's move in a playlist, for one occurrence of a playlist entry: where its cursor goes. */
export interface PlaylistTake {
  panelId: string
  playlistId: number
  /** The occurrence it is for (the take's stamp). */
  at: number
  cursor: number
}

/** Whether the occurrence at `at` was taken already: at or before the last take (none since the last save: not). */
function taken({ lastTakenAt }: PlaylistCursor, at: number): boolean {
  return lastTakenAt !== null && at <= Date.parse(lastTakenAt)
}
