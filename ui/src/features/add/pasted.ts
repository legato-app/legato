const TRACK = /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/g

/** How many songs Spotify's desktop app copied as track links (Ctrl+A, Ctrl+C in a list), each once: two or more go to
 * their own import, which reads the links alone (src-tauri spotify_paste.rs). */
export const spotifyTracks = (text: string) => new Set(Array.from(text.matchAll(TRACK), (link) => link[1])).size
