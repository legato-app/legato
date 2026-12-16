# Documentation

For people working on the code. What the app does, how each service plays, what leaves your PC and the FAQ are on
the website: https://legato-app.github.io/legato/ (source in `site/`).

| Document | Contents |
|---|---|
| [development.md](development.md) | Developer setup: tools per system, YouTube Music and Spotify sign-in, keychain, where data lives |
| [architecture.md](architecture.md) | How the app is built: crates, shell, interface, and the rules that hold them together |
| [design.md](design.md) | Design direction: palette, type, shapes, motion, and what listeners ask music apps for |
| [playback.md](playback.md) | How each source plays (YouTube, local files, music servers, Apple previews) and why |
| [sync-mode.md](sync-mode.md) | Sync Mode between PCs: files, sealing, the network exchange |
| [plugins.md](plugins.md) | Writing a plugin |
| [themes.md](themes.md) | Writing a theme with code |
| [lmix.md](lmix.md) | Remix files: the YouTube form and the local-file form that carries audio, their checks |
| [performance.md](performance.md) | Start time, RAM and CPU: how they are measured, every full run |
| [licenses.md](licenses.md) | Third-party licenses: audit, what each one asks of us, the check that keeps it clean |

## Working notes

| Note | Contents |
|---|---|
| [notes/handoff.md](notes/handoff.md) | Where the work stands: branches, what isn't tried yet, what comes next. Read it first in a new session |
| [notes/plan-v2.md](notes/plan-v2.md) | Open work, ticked as it lands (what was done before lives in git) |
| [notes/ideas/](notes/ideas/README.md) | The detailed spec behind each line of the plan |
