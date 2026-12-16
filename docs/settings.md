# Settings: where things live

The owner, 2026-11-13: Settings is "messy". One table places every row: `ui/src/features/settings/catalog.ts`
(pages = `CATEGORIES`, titled blocks = `GROUPS`, rows = `SETTINGS`). Moving a group is a line there; the JSX stays in
whatever file holds it. The search, the phone's folds and the Lite cuts all read the same ids, which never change
(Sync Mode and links use them): a row is renamed with `label`, a moved one keeps its old group in `was`.

## The pages (2026-12-16, decided alone, easiest to undo: the catalog lines)

| Page | What it holds |
| --- | --- |
| General | language, profiles, starting and closing, updates, notifications |
| Playback | volume and output, fades, up next, Auto-DJ, clicks, YouTube videos, sound processing, song details |
| Appearance | theme, accent, font, covers, density, text and interface size, lists and navigation, mixes, list columns |
| Player | the player's look (its group shows as "General"), the visualizer, the immersive player, Hi-Fi extras |
| Features | pages and modes, sharing, search bar, voice and recognition, alarm |
| Devices | casting and pairing, headphones and calls, phone remote, streaming overlay, screen |
| Library and storage, Accounts, Sync Mode | unchanged |
| Privacy | the ad blocker (was its own page, Shield) and the hosts list |
| Shortcuts, About | unchanged |

Rules followed:
- A page is about one thing a user would look for: Appearance had 13 groups, half about the player.
- What moves with the music (moving cover, visualizer) is a look, not sound processing: its own group on Player.
  Sound processing keeps what changes the sound (Adaptive Sound, levelling, YouTube's sound).
- A page that is gone answers through `validScreen`'s `moved` map (`shield` → `privacy`), so a screen saved by an
  older version reopens. A new page is saved as the page an older version knew (`storedView`: Player as Appearance,
  the real page beside it), so a switch back to Stable never opens a page it doesn't have.
- A text that named a place ("Appearance › Player") says the new one, in the 19 languages.

## Descriptions (the "less text" rule, the owner, 2026-12-16)
A row's line under its title is dropped when it repeats the title; privacy mentions, warnings and confirmations stay,
shortened when they can be. Removing only, or a shorter rewrite in the 19 languages.
