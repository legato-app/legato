/**
 * Video or cover on Now Playing's stage. Pure.
 * The PC keeps the saved Show setting (Auto, Video, Cover). The phone is always Auto (the owner's ask 2026-12-05: the
 * switch sat in More, out of reach): a still-image upload shows its cover, a real video plays; one tap in its top bar
 * flips the song in front of it, the next song is Auto again. Nothing saved, so a pick on the phone never reaches the PC.
 */
export type Show = 'auto' | 'video' | 'cover'

/** The song's pick on the phone, kept with the song it was made for. */
export type SongPick = { song: string; show: Show }

/** What the stage is set to: the saved setting on the PC, the phone's pick for this song or Auto. A file or a preview
 *  (no video of its own) is Auto or Cover: Video there means its YouTube version, played. */
export function stageShow({ phone, saved, pick, song, video }: { phone: boolean; saved: Show; pick?: SongPick; song: string | null; video: boolean }): Show {
  const chosen = phone ? (pick && pick.song === song ? pick.show : 'auto') : saved
  return video ? chosen : chosen === 'cover' ? 'cover' : 'auto'
}

/** The cover takes the stage: picked, or Auto on a video found to be a still image (unknown yet = the video). */
export const showsCover = (show: Show, still: boolean | undefined) => show === 'cover' || (show === 'auto' && still === true)

/** The phone's one tap: from what shows now to the other one. */
export const flipped = (coverShown: boolean): Show => (coverShown ? 'video' : 'cover')
