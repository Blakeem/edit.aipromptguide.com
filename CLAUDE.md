### AI Prompt Guide Editor

A SvelteKit text editor for writing AI prompts, deployed at `edit.aipromptguide.com`. Clicking a word shows its definitions, pronunciations, synonyms, and relations in a side panel.

### Layout

- `src/routes/+page.svelte`: the single page, holding the top bar (tab strip plus theme toggle), editor, and collapsible word panel. It flushes pending state on `pagehide`, hidden `visibilitychange`, and window `blur`, and it checks for another window's save on window `focus` and visible `visibilitychange`
- `src/lib/stores.ts`: tabs, theme, panel state, selection, and per-tab view states (caret plus scroll), persisted to localStorage under `prompt-editor-state`
- `src/lib/word-lookup.ts`: the only caller of `/api/word`. Selecting a word fetches nothing. Each open sidebar panel loads its own section, race guarded by a module-scope request id
- `src/lib/word-sections.ts`: section ids and the WordNet relations each section shows, shared by server and client
- `src/lib/word-section-view.ts`: turns a section payload into the groups a panel renders
- `src/lib/reorder-drag.ts`: pointer drag reordering inside a scroll container, shared by the tab strip and the sidebar cards
- `src/lib/components/`: TabBar (an ARIA tablist with manual activation), TextEditor, WordSidebar (section picker plus reorderable, resizable cards), DictionaryPanel, RelationPanel, WordChip, ThemeToggle, AutoSaveStatus, ModalDialog (a native `<dialog>` shared by the close confirmation and the save conflict)
- `src/lib/server/wordnet.ts`: every SQL statement plus word-form resolution
- `src/routes/api/word/+server.ts`: thin wrapper over `lookupWord`, the dictionary section
- `src/routes/api/word/[section]/+server.ts`: thin wrapper over `lookupSection`, one relation section
- `scripts/fetch-wordnet-db.mjs`: database fetcher, plain Node with no dependencies

### Saving

- `saveState` writes only when `hasUnsavedChanges` is set. A store change sets it and starts a 1 s debounce, capped at 10 s after the first unsaved change.
- A caret or scroll move sets the flag through `setTabViewState` and starts no timer, so it is written by the next scheduled save or by the exit flush.
- The showing tab's caret and scroll exist only in the textarea. `TextEditor.svelte` registers `recordView` through `setLiveViewRecorder`, and `saveState` calls it before each write.
- `TextEditor.svelte` also calls `recordView` in the `$:` block that detects a tab switch. That block runs before the DOM update, so the textarea still holds the outgoing tab.
- A view stores the scroll as `scrollFraction`, which is `scrollTop / scrollHeight`. A pixel offset points at other text once the editor width changes the line wrapping.
- The stored blob only gains fields. A blob without `tabViewStates` loads with every tab at its start.
- A failed write sets the `saveIssue` store to `'write-failed'`, which `AutoSaveStatus.svelte` shows. The unsaved flags stay set, so the next change or exit signal retries.

### Two windows

- Every write also stores a new token under `prompt-editor-revision`. A stored token that differs from the window's `baseRevision` means another window wrote.
- `saveState` never writes over another window's save. With unsaved store changes it sets `saveIssue` to `'conflict'`, and `+page.svelte` shows a dialog with two choices. One calls `overwriteOtherWindowSave`. The other reloads the page, which is how a window takes the stored state, since the stores load once per page.
- A view change alone raises no conflict and is dropped.
- `checkOtherWindowSave` runs when a window regains focus. A window with no unsaved store changes reloads to take the other window's save, so the dialog only appears when a real change is at stake.

### Word data

The prebuilt Open English WordNet 2026 SQLite database (github.com/x-englishwordnet/sqlite).

- `pnpm db:fetch` installs it to `data/wordnet.sqlite`, gitignored, 150 MB. `DATABASE_URL` in `.env` points at it.
- There is NO local import pipeline. To upgrade editions, change `SOURCE_URL` in `scripts/fetch-wordnet-db.mjs`.
- `wordnet.ts` opens one readonly better-sqlite3 connection lazily on the first lookup, so a missing database surfaces in the API route's 500 `details` instead of crashing at import.
- Schema gotchas: `senses` has no pos column, so join `synsets`. `sensenum` is per-lexfile and non-unique per (word, pos), so order with the tagcount tiebreaker. `domains.domain` is the short label ('animal') and `domainname` the long one ('noun.animal').
- Filtering `semrelations` by a constant `relationid` makes SQLite pick the relationid index and scan every hypernym row. `relationIdIs` in `wordnet.ts` prefixes the column with a unary plus to keep the planner on `synset1id`.

### Checks

`pnpm test` runs vitest over `src/**/*.test.ts`. Tests that read the database self-skip when it is absent, and `wordnet.test.ts` imports the module dynamically to keep that skip clean.

`pnpm lint` runs Prettier then ESLint. Both must stay green.

- `no-useless-assignment` is off in `eslint.config.js`. It fires on variables declared at function start with a default, which is this project's convention, and on Svelte reactive statements whose assignment is read on the next run.
- Three inline suppressions exist, each with its reason above it. Two are in `TextEditor.svelte` for `svelte/infinite-reactive-loop`, which cannot see the `lastPlacedTabId` guard. One is in `DictionaryPanel.svelte` for `svelte/prefer-svelte-reactivity` over a local `Set` inside a pure function.
- One `svelte-ignore` sits on the card resize handle in `WordSidebar.svelte`. ARIA treats a focusable `role="separator"` as a widget, but Svelte's a11y role table lists it as static.

### Known debt

The components are written in Svelte 4 idiom (`$:` statements, `<slot />`) running on Svelte 5. Converting to runes is a separate pass.

### Packaging

pnpm 11 gates native build scripts behind the `allowBuilds` map in `pnpm-workspace.yaml`. Do not remove it, or better-sqlite3 loses its binding.

`svelte.config.js` must use `@sveltejs/adapter-node`. `adapter-auto` produces no `build/index.js` for a plain Node host.

### Deploying

Never transfer `node_modules`. Two independent reasons, either of which alone yields a 500.

1. `better-sqlite3/build/Release/better_sqlite3.node` is a per-platform native addon. It has to be built on the machine that runs it.
2. pnpm's `node_modules` is symlink based and does not survive copying. Both WinSCP and `scp -r` dereference symlinks, and better-sqlite3's `bindings` dependency exists only inside `.pnpm/`, so the copy fails with `Cannot find module 'bindings'`. This breaks Linux to Linux copies too.

The same holds for `.svelte-kit/` and `build/`, which are regenerated on the server, and for `data/wordnet.sqlite`, which is fetched there.

`pnpm deploy:pack` runs `git archive` over HEAD into `deploy.tar.gz`, so it carries exactly the tracked files. Untracked paths cannot leak in, and `.gitattributes` forces LF inside the archive. Install, test, and build on the server.

### Local-only paths

`docs/`, `.serena/`, `.claude/settings.local.json`, and `*.local.md` are gitignored. `docs/` holds a vendored SvelteKit, Svelte 5, and Vite doc set for offline reference. `DEPLOYMENT.local.md` holds the host-specific deploy runbook, which stays out of the public repo.
