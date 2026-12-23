# Changelog

All notable changes to soma_play are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the numbering follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
as adapted below.

## Versioning rules

While the version is `0.x`, the backup format may still change in incompatible
ways. `1.0.0` ships when the `.somaplay` format is frozen with a compatibility
guarantee for import and export.

- **MINOR** (`0.9 → 0.10`) — a change to what the app *does*: a new capability,
  or behaviour that changed or was removed.
- **PATCH** (`0.9.0 → 0.9.1`) — a fix or adjustment to behaviour that already
  existed.

Two rules keep the number honest:

- **Any release that changes a file listed in `SHELL` is at least a PATCH.** Not "editing the
  array" — changing anything the array precaches, which in practice means any change under
  `app/`. The version *is* the cache key, so a new release always means a new cache. The narrow
  reading is how stale files ship: a CSS-only fix without a bump is served from the old cache
  forever. The same goes for changing `sw.js`'s own logic, which is not in `SHELL` but ships
  with it.
- **Changes outside the app do not bump the version** — `docs/`, specs, plans,
  `scripts/`. The number tracks the app, not the repository.

## [Unreleased]

Nothing yet.

## [0.21.1] - 2026-12-23

### Fixed

- **Importing straight from Google Drive on Android no longer freezes before
  the panel opens.** A file picked from a cloud app is an address, and opening
  it means downloading it. 0.21.0 asked for the file's size five times before
  drawing anything, and each time was a download with the page frozen: on a
  failing connection, 80 s of dead screen and 15 attempts for a single pick.
  Each file is now read once, front to back, and its size comes from its own
  header. The same pick makes 4 attempts and never freezes the page.
- **The wait is on screen as soon as the picker closes.** Chrome downloads a
  cloud file before it tells the page that anything was picked. The panel now
  shows up 0.4 s into that silence, with the time running, a way to cancel and,
  from the start instead of after 20 seconds, the way that does not depend on
  the connection: download with the Drive app, import from Downloads. The
  screen stays on from that moment too.
- **A file that never arrived is no longer called "not a Soma_play backup".**
  The panel says that it did not arrive, or where it stopped, or that it came
  empty, and lists the three steps of the way that works. Settings says it
  before the pick.
- The progress bar never goes back. It did when a file failed, and it dropped
  from half to nothing when a big file followed a small one. The waiting bar no
  longer starts over every second, which made a long wait look stuck.
- `livro (1).somaplay`, the name Android gives a second download, takes the
  place of the `livro.somaplay` that had failed instead of counting as one more.

### Changed

- **"Tentar de novo"** reads the same files again once the network is back,
  without another trip through the picker.
- Cancelling a wait and picking another file says what is going on: Android
  does not open the picker while it is still delivering the first one.
- The queue runs the library first and the books last. It was smallest first,
  and knowing the sizes was what cost the downloads.
- A file cut short is found when it ends early, not before the copy. What was
  already copied is kept for the next try.

  Precache: SHELL ~0.91 MB + VENDOR ~4.68 MB = ~5.59 MB.

## [0.21.0] - 2026-12-05

### Added

- **Several `.somaplay` files in one import.** The picker in Settings and on the
  first screen takes many files at once. They run as a queue, smallest first:
  if the 301 MB book is the one that fails, everything else is already in.
- **A full-screen import panel that stays until you close it.** It shows each
  file being read, checked, copied and written, with totals in files and MB.
  While the first byte has not arrived it says so — a file in Google Drive is
  downloaded before the app sees any of it — and after 20 seconds it suggests
  downloading the file with the Drive app and importing it from Downloads. At
  the end it shows what came in (new and updated songs, new books and books
  already here), what failed and why, in words a person can act on. A 2.6 s
  toast used to be the whole feedback of a minutes-long import.
- **Picking a failed file again continues where it stopped.** A blob already on
  this device with the same id and size is not copied again — which also keeps
  a book the tablet already has from being copied a second time.
- **An import cut short by a closed app is reported** the next time the app
  opens, with what got in and what is missing.

### Changed

- **Exporting with Books checked writes one file per book.** The library goes
  in one file and each book in a file of its own, with the name "Exportar
  livro" already gives it (`somaplay-livro-<title>-<date>.somaplay`). The
  single file of hundreds of MB is exactly what a tablet fails to read from
  Google Drive; the set imports in one go, in either mode. The Books checkbox
  says so before the click, and the browser asks once to allow several
  downloads.

- **"Substituir tudo" no longer deletes before it writes.** The chosen files
  count as one backup: everything is copied first, and the library is swapped
  in a single IndexedDB transaction only when every file has arrived. On any
  failure the old library stays exactly as it was. What the set does not bring
  is asked at the moment of the swap, with everything copied and nothing
  deleted.
- Before anything of a file is written, the app checks that the file is whole
  (a download or upload that stopped early leaves it shorter than its own
  header says) and that there is room for the bytes still missing.
- Blobs are copied as a stream, so a 300 MB book shows progress and can be
  cancelled mid-copy; a merge writes each file in one transaction instead of
  one per song.
- The screen stays on during an import, and leaving the page asks first.

### Fixed

- With every source unchecked and Books checked, Export wrote the whole library
  while its button promised only the books. It now writes only the books.

  Precache: SHELL ~0.90 MB + VENDOR ~4.68 MB = ~5.58 MB.

## [0.20.0] - 2026-09-12

### Added

- **A first screen for someone who has never opened the app.** While the library
  holds no song and no book, the home says what the app is and offers the three
  actions one tap away: add a song, add a PDF book, open a `.somaplay` a friend
  sent. The old empty state named a menu item inside Settings and stopped there.
- **A demo that loads with one tap.** "Carregar demo" fetches a real `.somaplay`
  file — Groove de teste with four channels and lyrics, so it covers chart,
  mixer and karaoke — and imports it through the ordinary merge path. It comes
  in under the source "Demo" and leaves the way any source leaves. The file
  itself is deliberately outside the precache: it is fetched on demand and
  cached by the Service Worker on first use, so installing the app does not
  carry it.
- **A "Comece por aqui" card** while the demo is in the library, with a way out.
- **An install button**, where the browser offers to install.

### Changed

- The import flow is one function now, called by Settings, by the home and by
  the demo loader, instead of living inside the change listener of an input that
  only Settings renders.
- Settings: "Importar exemplos" is now "Carregar a demo", and loads the same file
  the home does. The example song is no longer built in code.

  Precache: SHELL ~0.84 MB + VENDOR ~4.68 MB = ~5.51 MB.

## [0.19.0] - 2026-09-01

### Changed

- **A book now opens showing the whole page, and the zoom goes where you send it.**
  The reader measured zoom against the width of the screen, so 100% meant "as wide
  as the screen" — and a portrait page, always taller than wide, opened with its
  bottom already cut off. Zooming out did not rescue it either: the floor was 40% of
  the *width*, while the page was limited by its *height*, so on a laptop the whole
  page needed something near 28% and was simply unreachable. 100% now means the whole
  page fits, the way Acrobat's "fit page" does, which is also the state a book opens
  in. Below it the page gets smaller than the screen; above it you lean in.
- The zoom range for books is its own — 50% to 500%, no longer the chart screen's
  40%–400% — and the − / + buttons step *proportionally* (×1.25) instead of adding a
  fixed 0.2, which used to take 23 taps to cross the range. The chart screen keeps
  exactly the range and step it had.
- **Tapping the percentage puts the whole page back.** The way out of having zoomed
  in and lost the page, without another button on a HUD meant to stay out of the way.

### Fixed

- **The left edge of a zoomed page is reachable again.** Zoomed past the width of the
  screen, the page was centred by the layout, which pushed the overflow out both
  sides at once and left the left edge with nothing to scroll to. It now pins to the
  edge when it overflows and stays centred when it fits.
- **Rotating the tablet redraws the page.** Nothing in the app listened for a resize;
  it barely showed while zoom was measured against the width, but "the whole page
  fits" changes meaning the moment the screen does.

  Precache: SHELL ~0.82 MB + VENDOR ~4.68 MB = ~5.50 MB.

## [0.18.2] - 2026-08-25

### Added

- Chord dictionary: five more voicings — `Em7(9)`, `A7(4/9)`, `C#7(b9)`, `A7(9)`
  and `F#7(13)`. These are the names *Marina* needs that its printed diagram grid
  could not give: those boxes come out badly bounded at every threshold, so the
  dictionary covers them instead. Same method as the 0.14.3 batch — picked by
  search and validated against the chord name, with `A7(4/9)` treated as sus4
  (no third), which the stacked `⁷₄` of the songbook calls for.

  Precache is unchanged in substance: SHELL ~0.81 MB + VENDOR ~4.68 MB = ~5.49 MB.

## [0.18.1] - 2026-08-25

### Fixed

- **A chord whose tension is stacked three high no longer takes its whole line down.**
  The Chediak songbooks print the tension inside the parenthesis, stacked; at three
  levels — `C#7(#9/#11/b13)` — the name overran the parser's 7-character limit, and
  because a chord line must be made *entirely* of chords, the line stopped being a
  chord line. Its other chords silently left the "Chords in this song" grid, lost
  their diagram and popover, and no longer wrapped together with the lyric. Measured
  across every chart in the library: two songs were affected — *A Nível De…* (João
  Bosco) recovers six chord lines and *Fotografia* (Tom Jobim) one; nothing else
  changes.

  Precache is unchanged in substance: SHELL ~0.81 MB + VENDOR ~4.68 MB = ~5.49 MB.

## [0.18.0] - 2026-08-24

### Added

- **A "Books" checkbox on the export screen.** The shelf is now something you choose
  to send, alongside Charts, Audio, My lists and My favorites — checked by default,
  with the shelf's count beside it. Unchecking it produces a backup you can actually
  file away; leaving only it checked produces a file of nothing but books.

### Changed

- **Books no longer ride along by a hidden rule.** Until now they travelled only when
  an export restricted nothing at all — pick one source, uncheck one box, and the
  shelf silently stayed behind. The checkbox replaces that heuristic, which also means
  a source-filtered export *does* carry the books when the box is checked.
- The export button names both counts when the file carries both ("Export 40 songs and
  3 books"), and a books-only file is named `somaplay-backup-books-<date>.somaplay` —
  before, it was indistinguishable from a full backup in the Downloads folder.

  Precache is unchanged in substance: SHELL ~0.80 MB + VENDOR ~4.68 MB = ~5.48 MB.

## [0.17.1] - 2026-08-23

### Fixed

- **A measure bar falls on its syllable again when the line wraps.** A chord line
  carrying only bars — the Chediak songbooks do not repeat the chord name while the
  harmony holds — was not paired with its lyric line, so the two wrapped at different
  points on screen. Only the `/` bar qualifies: a line of `|` is ASCII chord-box art
  and is left alone.

  Precache is unchanged in substance: SHELL ~0.80 MB + VENDOR ~4.68 MB = ~5.48 MB.

## [0.17.0] - 2026-08-23

### Added

- **Books.** A songbook PDF now goes into the library whole: a Books tab with covers,
  page-by-page reading, pinch zoom that redraws the page instead of stretching it, a
  thumbnail grid to jump across hundreds of pages, and the page you stopped on.
- Books travel in `.somaplay` — in a full backup, or shared one at a time.

### Changed

- pdf.js v6.2.108 is vendored under `app/js/vendor/` — the project's first third-party
  dependency. The precache goes from ~0.80 MB (`SHELL`) to ~5.48 MB (`SHELL` ~0.80 MB +
  `VENDOR` ~4.68 MB, measured on disk); there is still no build step and no package
  manager. The vendored module itself is loaded lazily, on first book open, so a user
  who never opens a book never pays the ~95 ms / ~40 MB of parsing and executing it.
- `PARTES_TODAS` gained `livros`; `todasAsPartes()` now measures `PARTES_DE_MUSICA`, so
  every `.somaplay` written before this release still restores untouched.
## [0.16.0] - 2026-08-19

### Added

- Song annotations: a per-song "Anotações" text section, below the chord grid,
  with a rich-text editor offering bold, italic, underline, strikethrough,
  highlight, heading styles, bulleted and numbered lists, block quotes, links,
  monospace blocks, and undo/redo.
- Annotation content is stored as HTML, restricted to a 14-tag allowlist. Pasting
  from Word, Google Docs, or WhatsApp preserves structure (headings, lists,
  emphasis) while dropping foreign fonts, colors, and images — keeping pasted
  text legible in both light and dark themes.
- Annotations travel as their own part in a shared `.somaplay` file, selected by
  checkbox in the share sheet. Correcting a chart and resending it will not
  overwrite annotations the recipient wrote.
- On import, annotations are filtered before anything is written. In merge mode
  the app asks before replacing annotations you already have; in replace mode it
  warns that yours will be lost. Backups written by earlier versions restore
  whole, preserving backward compatibility.

## [0.15.0] - 2026-08-17

### Added

- Navigate between songs from inside a song. A drawer lists the songs of the
  context you came from — artist, style, list, or the search results — with the
  current one marked and scrolled into view, and previous/next arrows ride the
  same show-and-fade cycle as the autoscroll control.
- The chart header now says where you are: `3 of 24 in Djavan`.

### Fixed

- Switching songs while already on the play screen left the previous song's
  transport running, its scroll and control timers alive, and its media loaded.
  Only duplicate-in-key reached that path before; the drawer makes it routine.
- With the chord-shape editor open, switching songs left it pointing at the
  previous song. A save then wrote the fingering into that song's dictionary,
  silently, while the screen showed the new one. Every other screen transition
  already cleared the editor — opening a song was the one door that did not.

## [0.14.3] - 2026-08-17

### Added

- Chord dictionary: 31 new voicings, covering the names the Chediak songbook
  repertoire needs — inverted-bass shapes (`G6/B`, `Dm/F`, `E7/G#`, `A7/C#`,
  `A/G`, `Bb(add9)/D`…) and common extensions (`D7(9)`, `E7(b9)`, `A7(13)`,
  `C7M(9)`, `C6(9)`, `Cm7(b5)`, `Db7M(9)`, `Am(7M)`…). Before this the catalog
  had 80 shapes and 31 names in the imported songs opened an empty diagram in
  the chord popover. Each shape was picked by search and validated against the
  chord name: required notes present, no foreign note, root (or the named bass)
  in the bass, at most a 4-fret span, no muted string in the middle.

### Fixed

- `toBr` was not idempotent for names whose alteration is already parenthesized:
  `D7(b9)` became `D7((b9))`, and one more pair of parentheses on every pass.
  The alteration matched inside its own parentheses. Now the parenthesized forms
  are matched first and map to themselves, keeping the single-pass design and
  avoiding lookbehind, which Safari only supports from 16.4. The idempotency test
  sweeps the catalog, so the defect only surfaced once `D7(b9)` was added to it.

## [0.14.2] - 2026-08-17

### Changed

- **A column of the Songs grid is a reading width, not a fitting width.** The
  minimum column goes from 340px to 480px. Subtract from a column the play
  glyph, the source badge, the two buttons and the gaps between them — 248px
  that do not shrink — and what is left is the title's. At 340px that was about
  120px: two words, then an ellipsis. At 480px it is around 230px, and since
  the grid divides the leftover among the columns, in practice the title gets
  more. A 1912px screen goes from five columns to three, 600px each.
- **Every break now asks for a bigger screen.** The second column arrives at
  about 1044px of window, the third at 1552px, the fourth at 2060px. A tablet
  in portrait stays on a single column on purpose — one wide row reads better
  than two clipped ones, and the songs a screen holds was never the number that
  mattered. Below 480px of window the column follows the window instead, so a
  phone never scrolls sideways.

  *(0.14.1 carried a first pass at this — a 400px column above 1400px of window
  only. It was superseded before release and its numbers are not in any build.)*

## [0.14.0] - 2026-08-16

### Added

- **Key transposition.** Tapping the key pill in a text chart opens a popover
  with half-step buttons, a twelve-key grid and a reset — the shape musicians
  already know from CifraClub. Chords are re-placed in their original character
  columns, so a chord stays over its syllable even when `C` becomes `C#`.
- A song with no key recorded now shows one **guessed from the last chord of the
  chart**, marked with `?` until the field is filled in on the edit screen.
- **Duplicate in this key** saves a transposed chart as a new song named
  `Title (Key)` — an identical copy, audio included, with its own bytes.

### Notes

- Transposition is ephemeral: it resets when you leave the song, and no field is
  added to the song record. The `.somaplay` format is unchanged.
- Audio and tablature do not follow the transposition, and the app says so while
  you are away from the original key. Image charts are out of scope.

## [0.13.0] - 2026-08-16

### Changed

- A text chart now has a **maximum reading measure of 96 columns**. A songbook
  system runs 127 to 132 columns; on a wide screen that fits on one line, and
  fitting it was the complaint — the eye cannot follow a chord to its syllable
  across 132 columns. Past 96 the line now breaks even though it would fit, and
  because the break hunts for the phrase, it lands at the end of one. The cap
  applies to the wrap measure only, not to the box: capping the box would make
  the fit-to-width step below see a smaller box and shrink the font for no
  reason.
- A text chart now **shrinks to fit before it breaks**. The width of a system is
  the width the songbook printed — 127 to 132 columns across the Caetano Veloso
  vol. 1 songs measured so far — and splitting one in two undoes the phrasing
  the book itself wrote. The chart font now steps down until the widest system
  fits the column, and only below a legible floor (15px) does a system wrap. On
  a wide screen nothing wraps at all; the zoom setting stays the ceiling, so the
  adjustment only ever shrinks.
- When a system does have to wrap, **it breaks where the song breathes**. The
  printed chart encodes a phrase as a wide gap — where the music breathes, the
  book leaves several spaces. The old cut stopped at the first usable space, so
  a single space between two words counted as much as a gap of nine: across the
  Caetano vol. 1 library, 54 of 72 breaks landed mid-phrase, splitting things
  like `Visão   do | espaço`. The cut now looks back up to a quarter of the line
  for the widest gap common to both the chord and the lyric row. Same corpus at
  72 columns: 35 mid-phrase instead of 54, and 19 breaks on a real breath
  instead of 4.

## [0.12.1] - 2026-08-15

### Changed

- The Artists and Styles grids are denser. The number of columns now follows the
  window width instead of a fixed four, and each card is a compact row — thumb,
  name, count — rather than a tall stack. A wide monitor fits around eight
  columns where it used to fit four, and a card is roughly half as tall. With a
  library past 200 artists, the old grid spent most of the screen on padding.
- An artist or style thumb now shows two initials when the name has two words:
  Gilberto Gil is **GG**, Banda Mel is **BM**, Rock Nacional is **RN**. Articles
  and prepositions don't count as words, so A Turma do Seu Lobato is **TS**. A
  single-word name keeps its single letter. Twenty artists whose names start
  with A no longer render as twenty identical blocks.

## [0.12.0] - 2026-08-15

### Added

- A `.somaplay` file now declares which **parts** it carries — `cifra`, `audio`,
  `pessoal` — and sharing can leave parts out. You can send a repertoire as
  charts only, small enough for WhatsApp, and send the audio afterwards as a
  separate pack that finds its own songs.

  New: **Compartilhar** in the ⋯ of a list and of an artist, with the size of
  each option shown before you choose; and four checkboxes in Settings — Charts,
  Audio, My lists, My favourites and settings — that are the same vocabulary,
  so a backup can be narrowed the same way.

  A song that arrives from a share is dated the day it arrives, so it lands at
  the top of **Recém-adicionadas** for whoever received it. A complete backup
  still restores the original date.

- **Compartilhar** hands the file to the system share sheet where the browser
  offers one, so on Android it reaches WhatsApp in a single tap instead of going
  through Downloads. **Exportar** in Settings still downloads — a backup is a
  file you keep, not something you send.

- **Substituir tudo** now says what a partial file will cost before it does it.
  A file that carries no audio, no charts, no favourites and settings, or no
  lists gets a line of its own in the confirmation, one per missing piece.

  This matters most for the two pieces that do *not* change the file name: an
  export with **Minhas favoritas e ajustes** and **Minhas listas** unchecked is
  named exactly like a complete backup, so months later there is nothing in the
  Downloads folder to tell them apart. Replacing with the wrong one rewrites the
  library with no favourites, no dates, no settings and no playlists. The
  warning is the only thing that says so. The lists warning is skipped when the
  device has no lists to lose.

### Fixed

- Importing a file no longer overwrites what the receiving device did with those
  songs. The merge now only touches the fields of the parts the file actually
  declares, so a shared repertoire stops wiping the recipient's favourites, and
  a chart-only file stops deleting audio that is already there. Absence in a
  file is no longer read as an instruction to delete.

## [0.11.0] - 2026-08-15

### Added

- Chord charts can now use a whole chord as the bass — `Dm7/G7`, `C/Bb7M`,
  `Am7/D9`. The slash after a chord already accepted a bass *note* (`D/F#`) and
  a CifraClub-style extension (`A7/13`), but not a bass *chord*.

  This was not cosmetic. A token the parser does not recognise drops the whole
  line, because a chord line requires every token to be a chord or a mark — so
  the chart was demoted to lyrics and the song opened **with no chords at all**,
  without any error. Almir Chediak prints `Dm7/G7` twenty-two times in *Beleza
  pura* alone, so that whole song was unreadable.

## [0.10.0] - 2026-08-14

### Changed

- The source filter is now a strip of pills that is always visible, in the same row
  as the tabs, instead of a dropdown behind a tag icon. The filter state and every
  source's song count are readable without a click.
- Sources combine: the first click on a source isolates it, further clicks add and
  remove. Removing the last one — or selecting every source — returns to **All**.
- The selection persists between sessions. On startup it is pruned against the
  sources the library actually has, so a source deleted or missing from a restored
  backup cannot leave the library looking empty with nothing on screen to explain it.
- Each source carries a fixed colour, derived from its name so it stays the same
  across devices.

### Removed

- The source dropdown and its tag button in the top bar.

## [0.9.0] - 2026-08-14

First numbered release. The app was already in production and in use on stage;
this is where it starts carrying a version you can read.

What it does today: chord charts as image or text, play-along with per-stem
volume on a shared transport clock, karaoke, songs organised by artist, style
and list, `.somaplay` backup with a merge mode that upserts by id, a chord
dictionary with custom fingerings, Brazilian and international chord spelling,
PT/EN interface, and full offline operation as an installable PWA.

### Added

- Version number in Settings, under **About**.
- This changelog.

### Changed

- The service worker cache key is now the product version (`somaplay-0.9.0`)
  instead of an ad-hoc counter (`somaplay-v39`). One number, one meaning: a
  release cannot ship without a new cache.
