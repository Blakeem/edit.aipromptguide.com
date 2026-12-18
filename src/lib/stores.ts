import { writable, derived, get } from 'svelte/store';
import type { Readable } from 'svelte/store';

import type { SectionLookup, WordLookup } from './server/wordnet.js';
import { WORD_SECTION_IDS } from './word-sections.js';
import type { RelationSectionId, WordSectionId } from './word-sections.js';

// Tab interface
export interface Tab {
	id: string;
	name: string;
	content: string;
	lastModified: Date;
	wordCount: number;
	characterCount: number;
}

// Create initial tab
const createInitialTab = (): Tab => ({
	id: crypto.randomUUID(),
	name: 'Untitled Document',
	content: '',
	lastModified: new Date(),
	wordCount: 0,
	characterCount: 0
});

// localStorage round-trips Date through JSON, so a stored tab carries lastModified as a string.
type StoredTab = Omit<Tab, 'lastModified'> & { lastModified: string };

const STORAGE_KEY = 'prompt-editor-state';
// Holds a token that changes on every write, so a window can tell that another window
// wrote without parsing the entire state.
const REVISION_KEY = 'prompt-editor-revision';
const SAVE_DEBOUNCE_MS = 1000;
const SAVE_MAX_WAIT_MS = 10000;

// Load state from localStorage or use defaults
const loadStoredState = () => {
	if (typeof window === 'undefined') return null;

	try {
		const stored = localStorage.getItem(STORAGE_KEY);
		return stored ? JSON.parse(stored) : null;
	} catch {
		return null;
	}
};

const readStoredRevision = (): string | null => {
	if (typeof window === 'undefined') return null;

	try {
		return localStorage.getItem(REVISION_KEY);
	} catch {
		return null;
	}
};

const storedState = loadStoredState();

// The revision this window's state is based on. A stored revision that differs means
// another window wrote after this window loaded or last wrote.
let baseRevision = readStoredRevision();

export type SaveIssue = 'conflict' | 'write-failed';

// null while saving works. 'conflict' holds every write until the user picks a version.
export const saveIssue = writable<SaveIssue | null>(null);

// Theme store
export const isDarkMode = writable<boolean>(storedState?.isDarkMode ?? false);

// A store change is what a write over another window's save would cost that window, so
// only it raises a conflict. A view change alone never overwrites another window's save.
let hasUnsavedChanges = false;
let hasUnsavedView = false;
let saveTimeout: ReturnType<typeof setTimeout> | undefined;
let saveDeadline: number | null = null;

// One write lands after the changes stop, instead of one write per keystroke. The deadline
// caps what a crash can lose while the changes never pause.
const scheduleSave = () => {
	const now = Date.now();

	if (typeof window === 'undefined') return;

	hasUnsavedChanges = true;
	saveDeadline ??= now + SAVE_MAX_WAIT_MS;
	clearTimeout(saveTimeout);
	saveTimeout = setTimeout(saveState, Math.min(SAVE_DEBOUNCE_MS, saveDeadline - now));
};

// subscribe() calls back once with the loaded value, which is not a change to save.
const saveOnChange = (store: Readable<unknown>) => {
	let isLoadedValue = true;

	store.subscribe(() => {
		if (isLoadedValue) isLoadedValue = false;
		else scheduleSave();
	});
};

saveOnChange(isDarkMode);

// Word sidebar open or collapsed state (persisted), open by default
export const wordPanelOpen = writable<boolean>(storedState?.wordPanelOpen ?? true);

saveOnChange(wordPanelOpen);

const DEFAULT_OPEN_WORD_SECTIONS: WordSectionId[] = ['dictionary', 'synonyms'];

// localStorage is user-writable, so unknown and repeated ids are dropped instead of trusted.
// A stored list with no known id falls back to the defaults, since an open sidebar with no
// panel shows nothing.
const loadOpenWordSections = (): WordSectionId[] => {
	const stored: unknown = storedState?.openWordSections;
	const storedIds: unknown[] = Array.isArray(stored) ? stored : [];
	const known = storedIds.filter(
		(id, index): id is WordSectionId =>
			WORD_SECTION_IDS.includes(id as WordSectionId) && storedIds.indexOf(id) === index
	);

	return known.length > 0 ? known : [...DEFAULT_OPEN_WORD_SECTIONS];
};

// Sidebar panels that are shown, in display order (persisted)
export const openWordSections = writable<WordSectionId[]>(loadOpenWordSections());

saveOnChange(openWordSections);

// A shown panel is appended below the others. Closing the last one collapses the sidebar,
// as the sidebar holds nothing else.
export const toggleWordSection = (sectionId: WordSectionId) => {
	let remainingOpen = 0;

	openWordSections.update((openIds) => {
		const next = openIds.includes(sectionId)
			? openIds.filter((id) => id !== sectionId)
			: [...openIds, sectionId];
		remainingOpen = next.length;
		return next;
	});

	if (remainingOpen === 0) wordPanelOpen.set(false);
};

// toIndex is the panel's index in the reordered list, after its removal from its old slot.
export const moveWordSection = (sectionId: WordSectionId, toIndex: number) => {
	openWordSections.update((openIds) => {
		const fromIndex = openIds.indexOf(sectionId);
		const reordered = [...openIds];

		if (fromIndex === -1 || fromIndex === toIndex) return openIds;

		reordered.splice(fromIndex, 1);
		reordered.splice(toIndex, 0, sectionId);
		return reordered;
	});
};

type WordSectionHeights = Partial<Record<WordSectionId, number>>;

// Only finite positive numbers under known ids survive, since localStorage is user-writable.
const loadWordSectionHeights = (): WordSectionHeights => {
	const stored: unknown = storedState?.wordSectionHeights;
	const heights: WordSectionHeights = {};

	if (typeof stored !== 'object' || stored === null) return heights;

	for (const id of WORD_SECTION_IDS) {
		const height = (stored as Record<string, unknown>)[id];
		if (typeof height === 'number' && Number.isFinite(height) && height > 0) heights[id] = height;
	}
	return heights;
};

// Heights the user dragged a panel to, in px (persisted). A panel absent here sizes to its
// content, up to a share of the sidebar.
export const wordSectionHeights = writable<WordSectionHeights>(loadWordSectionHeights());

saveOnChange(wordSectionHeights);

// null returns the panel to sizing by its content.
export const setWordSectionHeight = (sectionId: WordSectionId, height: number | null) => {
	wordSectionHeights.update((heights) => {
		const next = { ...heights };

		if (height === null) delete next[sectionId];
		else next[sectionId] = Math.round(height);
		return next;
	});
};

// Whether the chip row that shows and hides panels is expanded (persisted)
export const sectionPickerOpen = writable<boolean>(storedState?.sectionPickerOpen === true);

saveOnChange(sectionPickerOpen);

// A sidebar reopened after its last panel closed would show an empty stack.
export const expandWordPanel = () => {
	openWordSections.update((openIds) => (openIds.length > 0 ? openIds : ['dictionary']));
	wordPanelOpen.set(true);
};

// localStorage is user- and extension-writable, so the persisted tabs may be absent, empty,
// or not an array at all; every one of those falls back to a single fresh tab.
const loadStoredTabs = (): Tab[] => {
	if (!Array.isArray(storedState?.tabs) || storedState.tabs.length === 0) {
		return [createInitialTab()];
	}

	try {
		return storedState.tabs.map((tab: StoredTab) => ({
			...tab,
			lastModified: new Date(tab.lastModified)
		}));
	} catch {
		return [createInitialTab()];
	}
};

// Tabs store
export const tabs = writable<Tab[]>(loadStoredTabs());

saveOnChange(tabs);

// Active tab store
export const activeTabId = writable<string>(storedState?.activeTabId ?? '');

// Reconcile activeTabId with the loaded tabs: an empty or unknown stored id would leave the
// tab bar with nothing highlighted (one-shot: run the callback once, then unsubscribe)
const unsubTabsInit = tabs.subscribe(($tabs) => {
	let storedActiveId = '';
	activeTabId.subscribe((value) => (storedActiveId = value))();

	if ($tabs.length > 0 && !$tabs.some((tab) => tab.id === storedActiveId)) {
		activeTabId.set($tabs[0].id);
	}
});
unsubTabsInit();

// Subscribed after the reconcile above, which repeats on every load and needs no write.
saveOnChange(activeTabId);

// Where the editor last showed a tab: its selection and its scroll position. The scroll is
// the share of the text's height above the editor's top edge, from 0 to 1. A pixel offset
// would point at other text once the editor's width, and so its line wrapping, changes.
export interface TabViewState {
	selectionStart: number;
	selectionEnd: number;
	scrollFraction: number;
}

const DEFAULT_TAB_VIEW_STATE: TabViewState = {
	selectionStart: 0,
	selectionEnd: 0,
	scrollFraction: 0
};

const isOffset = (value: unknown): value is number =>
	typeof value === 'number' && Number.isFinite(value) && value >= 0;

// Only complete views of loaded tabs survive, since localStorage is user-writable.
const loadTabViewStates = (loadedTabs: Tab[]): Map<string, TabViewState> => {
	const stored: unknown = storedState?.tabViewStates;
	const viewStates = new Map<string, TabViewState>();

	if (typeof stored !== 'object' || stored === null) return viewStates;

	for (const tab of loadedTabs) {
		const view = (stored as Record<string, Record<string, unknown> | null | undefined>)[tab.id];
		const selectionStart = view?.selectionStart;
		const selectionEnd = view?.selectionEnd;
		const scrollFraction = view?.scrollFraction;

		if (
			isOffset(selectionStart) &&
			isOffset(selectionEnd) &&
			isOffset(scrollFraction) &&
			scrollFraction <= 1
		) {
			viewStates.set(tab.id, { selectionStart, selectionEnd, scrollFraction });
		}
	}
	return viewStates;
};

// A plain Map, not a store, since nothing renders from it.
const tabViewStates = loadTabViewStates(get(tabs));

// A tab with no recorded view opens at its start. That covers new tabs and tabs saved
// before views were recorded.
export const getTabViewState = (tabId: string): TabViewState =>
	tabViewStates.get(tabId) ?? DEFAULT_TAB_VIEW_STATE;

// A moved caret or scroll starts no save timer. It marks the state unsaved, so the next
// scheduled save or the flush on page exit writes it.
export const setTabViewState = (tabId: string, view: TabViewState) => {
	const previous = getTabViewState(tabId);
	const isKnownTab = get(tabs).some((tab) => tab.id === tabId);
	const isUnchanged =
		previous.selectionStart === view.selectionStart &&
		previous.selectionEnd === view.selectionEnd &&
		previous.scrollFraction === view.scrollFraction;

	if (!isKnownTab || isUnchanged) return;

	tabViewStates.set(tabId, view);
	hasUnsavedView = true;
};

// The showing tab's caret and scroll live only in the editor's DOM, so the editor registers
// a function that records them before each write.
let recordLiveView: (() => void) | null = null;

export const setLiveViewRecorder = (recorder: (() => void) | null) => {
	recordLiveView = recorder;
};

// Derived store for the active tab
export const activeTab = derived(
	[tabs, activeTabId],
	([$tabs, $activeTabId]) => $tabs.find((tab) => tab.id === $activeTabId) || $tabs[0]
);

// The word every sidebar panel describes
export const selectedWord = writable<string | null>(null);

export type SectionLoadState<Result> =
	{ status: 'loading' } | { status: 'ready'; result: Result } | { status: 'error' };

export type WordSectionStates = { dictionary?: SectionLoadState<WordLookup> } & {
	[Id in RelationSectionId]?: SectionLoadState<SectionLookup>;
};

// Load state of each panel's data for the selected word. A panel absent here has not been
// opened since the word was selected, so nothing was fetched for it.
export const wordSectionStates = writable<WordSectionStates>({});

// The span of the editor word the panel was opened from. Replacing a word writes into this
// span, so any typing clears it rather than leaving it pointing at shifted text.
export interface EditorWordRange {
	tabId: string;
	start: number;
	end: number;
	word: string;
}

export const editorWordRange = writable<EditorWordRange | null>(null);

// The span belongs to one tab, so replacing is offered only while that tab is showing.
export const replaceTarget = derived([editorWordRange, activeTabId], ([$range, $activeTabId]) =>
	$range && $range.tabId === $activeTabId ? $range.word : null
);

// Carries the original's capitalization over: 'Big' -> 'Large', 'BIG' -> 'LARGE'.
export const matchCase = (original: string, replacement: string): string => {
	const isAllCaps =
		original.length > 1 &&
		original === original.toUpperCase() &&
		original !== original.toLowerCase();
	const isCapitalized = original[0] !== undefined && original[0] !== original[0].toLowerCase();

	if (isAllCaps) return replacement.toUpperCase();
	if (isCapitalized) return replacement.charAt(0).toUpperCase() + replacement.slice(1);
	return replacement;
};

export const replaceEditorWord = (replacement: string): boolean => {
	// Input collection
	const range = get(editorWordRange);
	const tab = get(tabs).find((candidate) => candidate.id === range?.tabId);
	let casedReplacement = '';

	// Validation: the span must still hold the word it was recorded with
	if (!range || !tab || tab.content.slice(range.start, range.end) !== range.word) return false;

	// Processing
	casedReplacement = matchCase(range.word, replacement);
	updateTabContent(
		tab.id,
		tab.content.slice(0, range.start) + casedReplacement + tab.content.slice(range.end)
	);

	// Output construction
	editorWordRange.set({
		tabId: tab.id,
		start: range.start,
		end: range.start + casedReplacement.length,
		word: casedReplacement
	});
	return true;
};

const otherWindowSaved = () => readStoredRevision() !== baseRevision;

const writeState = () => {
	const revision = crypto.randomUUID();
	const state = {
		tabs: get(tabs),
		activeTabId: get(activeTabId),
		isDarkMode: get(isDarkMode),
		wordPanelOpen: get(wordPanelOpen),
		openWordSections: get(openWordSections),
		wordSectionHeights: get(wordSectionHeights),
		sectionPickerOpen: get(sectionPickerOpen),
		tabViewStates: Object.fromEntries(tabViewStates),
		lastSaved: new Date().toISOString()
	};

	try {
		// The state goes first. A revision without its state would make this window read
		// its own failed write as another window's save.
		localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
		localStorage.setItem(REVISION_KEY, revision);
		baseRevision = revision;
		hasUnsavedChanges = false;
		hasUnsavedView = false;
		saveIssue.set(null);
		window.dispatchEvent(new CustomEvent('autosave'));
	} catch (error) {
		// The unsaved flags stay set, so the next change or page exit signal retries.
		console.warn('Failed to save state to localStorage:', error);
		saveIssue.set('write-failed');
	}
};

// Writes only when something changed since the last write, so every page exit signal can
// call it. It never writes over another window's save.
export const saveState = () => {
	if (typeof window === 'undefined') return;

	clearTimeout(saveTimeout);
	saveDeadline = null;
	recordLiveView?.();

	if (!hasUnsavedChanges && !hasUnsavedView) return;

	if (otherWindowSaved()) {
		if (hasUnsavedChanges) saveIssue.set('conflict');
		return;
	}

	writeState();
};

// The user chose this window's state over the other window's save. Taking the stored
// revision as the base keeps a failed write from raising the same conflict again.
export const overwriteOtherWindowSave = () => {
	baseRevision = readStoredRevision();
	writeState();
};

// Run when this window regains focus. True means another window saved and this window
// holds no change a reload would lose, so the caller reloads the page to take that save.
// A window with unsaved changes gets the conflict raised instead.
export const checkOtherWindowSave = (): boolean => {
	if (typeof window === 'undefined' || !otherWindowSaved()) return false;
	if (!hasUnsavedChanges) return true;

	saveIssue.set('conflict');
	return false;
};

// Tab management functions
export const createNewTab = () => {
	const newTab = createInitialTab();
	tabs.update((currentTabs) => [...currentTabs, newTab]);
	activeTabId.set(newTab.id);
	return newTab;
};

export const closeTab = (tabId: string) => {
	tabs.update((currentTabs) => {
		const closedIndex = currentTabs.findIndex((tab) => tab.id === tabId);
		const filtered = currentTabs.filter((tab) => tab.id !== tabId);
		let currentActiveId = '';

		activeTabId.subscribe((value) => (currentActiveId = value))();

		if (filtered.length === 0) {
			// Create a new tab if we're closing the last one
			const newTab = createInitialTab();
			activeTabId.set(newTab.id);
			return [newTab];
		}

		// Closing the active tab activates the tab that sat immediately before it.
		// Removal at closedIndex leaves earlier entries in place, so filtered[closedIndex - 1]
		// is the previous tab; index 0 falls back to the new first tab.
		if (currentActiveId === tabId) {
			activeTabId.set(filtered[Math.max(0, closedIndex - 1)].id);
		}

		return filtered;
	});
	tabViewStates.delete(tabId);
};

// toIndex is the tab's index in the reordered array, after its removal from fromIndex.
export const moveTab = (tabId: string, toIndex: number) => {
	tabs.update((currentTabs) => {
		const fromIndex = currentTabs.findIndex((tab) => tab.id === tabId);
		const reordered = [...currentTabs];

		if (fromIndex === -1 || fromIndex === toIndex) return currentTabs;

		const [movedTab] = reordered.splice(fromIndex, 1);
		reordered.splice(toIndex, 0, movedTab);
		return reordered;
	});
};

export const renameTab = (tabId: string, newName: string) => {
	tabs.update((currentTabs) =>
		currentTabs.map((tab) =>
			tab.id === tabId
				? { ...tab, name: newName.trim() || 'Untitled Document', lastModified: new Date() }
				: tab
		)
	);
};

export const updateTabContent = (tabId: string, content: string) => {
	tabs.update((currentTabs) =>
		currentTabs.map((tab) =>
			tab.id === tabId
				? {
						...tab,
						content,
						lastModified: new Date(),
						wordCount: content
							.trim()
							.split(/\s+/)
							.filter((w) => w.length > 0).length,
						characterCount: content.length
					}
				: tab
		)
	);
};
