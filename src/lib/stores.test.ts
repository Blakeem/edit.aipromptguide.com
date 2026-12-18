// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';

// Regression test for the leaked `tabs.subscribe` in the activeTabId
// initialization (issue src-lib-p1-2): the init subscription must be a
// one-shot, otherwise every later `tabs` mutation snaps the editor back
// to the first tab.

const makeTab = (id: string, name: string) => ({
	id,
	name,
	content: '',
	lastModified: new Date().toISOString(),
	wordCount: 0,
	characterCount: 0
});

// The store module reads browser globals as it initializes, so the node environment has to
// carry stand-ins. globalThis is not typed with them, hence the widened view.
const browserGlobals = globalThis as unknown as Record<string, unknown>;

const STORAGE_KEY = 'prompt-editor-state';
const REVISION_KEY = 'prompt-editor-revision';

// Returns the map behind the localStorage stand-in, so a test can read what was written.
function installBrowserGlobals(seed: unknown) {
	const backing = new Map<string, string>();
	backing.set(STORAGE_KEY, JSON.stringify(seed));
	browserGlobals.localStorage = {
		getItem: (k: string) => backing.get(k) ?? null,
		setItem: (k: string, v: string) => backing.set(k, v),
		removeItem: (k: string) => backing.delete(k)
	};
	// window aliases globalThis, so dispatchEvent lands on the same object either way.
	browserGlobals.window = globalThis;
	browserGlobals.dispatchEvent = () => true;
	browserGlobals.CustomEvent = class {
		constructor(
			public type: string,
			public init?: unknown
		) {}
	};
	return backing;
}

describe('activeTabId initialization', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	it('does not reset the active tab when a non-first tab is edited', async () => {
		installBrowserGlobals({
			tabs: [makeTab('tab-0', 'A'), makeTab('tab-1', 'B')],
			activeTabId: '', // empty -> triggers the init branch
			isDarkMode: false
		});

		const stores = await import('./stores');

		// The one-shot init selects the first tab.
		expect(get(stores.activeTabId)).toBe('tab-0');

		// User switches to the second tab and edits it.
		stores.activeTabId.set('tab-1');
		stores.updateTabContent('tab-1', 'hello world');

		// The active tab must stay put (the leaked subscription would snap
		// it back to 'tab-0').
		expect(get(stores.activeTabId)).toBe('tab-1');
	});
});

// Regression test for unvalidated persisted state (issue root-p1-2): localStorage is
// user- and extension-writable, so corrupted state must degrade to a usable editor
// instead of throwing during module init or leaving no active tab.
describe('persisted state normalization', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	it('falls back to one fresh tab when stored tabs is not an array', async () => {
		installBrowserGlobals({
			tabs: { 'tab-0': makeTab('tab-0', 'A') },
			activeTabId: 'tab-0',
			isDarkMode: false
		});

		const stores = await import('./stores');

		const loaded = get(stores.tabs);
		expect(loaded).toHaveLength(1);
		expect(get(stores.activeTabId)).toBe(loaded[0].id);
	});

	it('falls back to one fresh tab when stored tabs is empty', async () => {
		installBrowserGlobals({ tabs: [], activeTabId: '', isDarkMode: false });

		const stores = await import('./stores');

		const loaded = get(stores.tabs);
		expect(loaded).toHaveLength(1);
		expect(get(stores.activeTabId)).toBe(loaded[0].id);
		expect(get(stores.activeTab)).toBe(loaded[0]);
	});

	it('reconciles a stored activeTabId that matches no loaded tab', async () => {
		installBrowserGlobals({
			tabs: [makeTab('tab-0', 'A'), makeTab('tab-1', 'B')],
			activeTabId: 'tab-removed-elsewhere',
			isDarkMode: false
		});

		const stores = await import('./stores');

		expect(get(stores.activeTabId)).toBe('tab-0');
	});
});

describe('closeTab activation', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	it('activates the previous tab when the active tab is not first', async () => {
		installBrowserGlobals({
			tabs: [makeTab('tab-0', 'A'), makeTab('tab-1', 'B'), makeTab('tab-2', 'C')],
			activeTabId: 'tab-2',
			isDarkMode: false
		});

		const stores = await import('./stores');

		stores.closeTab('tab-2');

		expect(get(stores.tabs).map((tab) => tab.id)).toEqual(['tab-0', 'tab-1']);
		expect(get(stores.activeTabId)).toBe('tab-1');
	});

	it('activates the new first tab when the active first tab is closed', async () => {
		installBrowserGlobals({
			tabs: [makeTab('tab-0', 'A'), makeTab('tab-1', 'B'), makeTab('tab-2', 'C')],
			activeTabId: 'tab-0',
			isDarkMode: false
		});

		const stores = await import('./stores');

		stores.closeTab('tab-0');

		expect(get(stores.tabs).map((tab) => tab.id)).toEqual(['tab-1', 'tab-2']);
		expect(get(stores.activeTabId)).toBe('tab-1');
	});

	it('leaves the active tab alone when an inactive tab is closed', async () => {
		installBrowserGlobals({
			tabs: [makeTab('tab-0', 'A'), makeTab('tab-1', 'B'), makeTab('tab-2', 'C')],
			activeTabId: 'tab-1',
			isDarkMode: false
		});

		const stores = await import('./stores');

		stores.closeTab('tab-0');

		expect(get(stores.tabs).map((tab) => tab.id)).toEqual(['tab-1', 'tab-2']);
		expect(get(stores.activeTabId)).toBe('tab-1');
	});

	it('creates and activates a fresh tab when the sole tab is closed', async () => {
		installBrowserGlobals({
			tabs: [makeTab('tab-0', 'A')],
			activeTabId: 'tab-0',
			isDarkMode: false
		});

		const stores = await import('./stores');

		stores.closeTab('tab-0');

		const remaining = get(stores.tabs);
		expect(remaining).toHaveLength(1);
		expect(remaining[0].id).not.toBe('tab-0');
		expect(get(stores.activeTabId)).toBe(remaining[0].id);
	});
});

describe('moveTab reordering', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	const seedThreeTabs = () =>
		installBrowserGlobals({
			tabs: [makeTab('tab-0', 'A'), makeTab('tab-1', 'B'), makeTab('tab-2', 'C')],
			activeTabId: 'tab-0',
			isDarkMode: false
		});

	it('moves a tab rightward to the given final index', async () => {
		seedThreeTabs();
		const stores = await import('./stores');

		stores.moveTab('tab-0', 2);

		expect(get(stores.tabs).map((tab) => tab.id)).toEqual(['tab-1', 'tab-2', 'tab-0']);
	});

	it('moves a tab leftward to the given final index', async () => {
		seedThreeTabs();
		const stores = await import('./stores');

		stores.moveTab('tab-2', 0);

		expect(get(stores.tabs).map((tab) => tab.id)).toEqual(['tab-2', 'tab-0', 'tab-1']);
	});

	it('keeps the same array when the index is unchanged or the id is unknown', async () => {
		seedThreeTabs();
		const stores = await import('./stores');
		const before = get(stores.tabs);

		stores.moveTab('tab-1', 1);
		stores.moveTab('tab-missing', 0);

		expect(get(stores.tabs)).toBe(before);
	});
});

describe('word section visibility', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	it('drops unknown and repeated stored section ids and keeps stored order', async () => {
		installBrowserGlobals({
			tabs: [makeTab('tab-0', 'A')],
			openWordSections: ['parts', 'bogus', 'dictionary', 'parts']
		});

		const stores = await import('./stores');

		expect(get(stores.openWordSections)).toEqual(['parts', 'dictionary']);
	});

	it('collapses the panel when the last open section closes', async () => {
		installBrowserGlobals({ tabs: [makeTab('tab-0', 'A')], openWordSections: ['synonyms'] });

		const stores = await import('./stores');

		stores.toggleWordSection('synonyms');

		expect(get(stores.openWordSections)).toEqual([]);
		expect(get(stores.wordPanelOpen)).toBe(false);
	});

	it('reopens the sidebar with the dictionary when no panel was left open', async () => {
		installBrowserGlobals({ tabs: [makeTab('tab-0', 'A')], openWordSections: ['synonyms'] });

		const stores = await import('./stores');

		stores.toggleWordSection('synonyms');
		stores.expandWordPanel();

		expect(get(stores.openWordSections)).toEqual(['dictionary']);
		expect(get(stores.wordPanelOpen)).toBe(true);
	});
});

describe('replaceEditorWord', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	const seedText = (content: string) =>
		installBrowserGlobals({
			tabs: [{ ...makeTab('tab-0', 'A'), content }],
			activeTabId: 'tab-0'
		});

	it('carries capitalization and all caps over to the replacement', async () => {
		seedText('');
		const { matchCase } = await import('./stores');

		expect(matchCase('big', 'large')).toBe('large');
		expect(matchCase('Big', 'large')).toBe('Large');
		expect(matchCase('BIG', 'large')).toBe('LARGE');
		expect(matchCase('A', 'one')).toBe('One');
	});

	it('replaces the recorded span and moves the span onto the replacement', async () => {
		seedText('A Big dog barks.');
		const stores = await import('./stores');

		stores.editorWordRange.set({ tabId: 'tab-0', start: 2, end: 5, word: 'Big' });

		expect(stores.replaceEditorWord('large')).toBe(true);
		expect(get(stores.tabs)[0].content).toBe('A Large dog barks.');
		expect(get(stores.editorWordRange)).toEqual({
			tabId: 'tab-0',
			start: 2,
			end: 7,
			word: 'Large'
		});
	});

	it('refuses when the span no longer holds the recorded word', async () => {
		seedText('A small dog barks.');
		const stores = await import('./stores');

		stores.editorWordRange.set({ tabId: 'tab-0', start: 2, end: 5, word: 'Big' });

		expect(stores.replaceEditorWord('large')).toBe(false);
		expect(get(stores.tabs)[0].content).toBe('A small dog barks.');
	});
});

describe('stored sidebar panels', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	it('falls back to the default panels when no stored id is known', async () => {
		installBrowserGlobals({ tabs: [makeTab('tab-0', 'A')], openWordSections: ['meanings'] });

		const stores = await import('./stores');

		expect(get(stores.openWordSections)).toEqual(['dictionary', 'synonyms']);
	});
});

describe('sidebar panel order and size', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	it('appends a shown panel below the others', async () => {
		installBrowserGlobals({ tabs: [makeTab('tab-0', 'A')], openWordSections: ['synonyms'] });

		const stores = await import('./stores');

		stores.toggleWordSection('dictionary');

		expect(get(stores.openWordSections)).toEqual(['synonyms', 'dictionary']);
	});

	it('moves a panel to the given final index', async () => {
		installBrowserGlobals({
			tabs: [makeTab('tab-0', 'A')],
			openWordSections: ['dictionary', 'synonyms', 'similar']
		});

		const stores = await import('./stores');

		stores.moveWordSection('dictionary', 2);

		expect(get(stores.openWordSections)).toEqual(['synonyms', 'similar', 'dictionary']);
	});

	it('keeps only valid stored heights and clears one back to content sizing', async () => {
		installBrowserGlobals({
			tabs: [makeTab('tab-0', 'A')],
			wordSectionHeights: { dictionary: 320, synonyms: 'tall', bogus: 200, similar: -5 }
		});

		const stores = await import('./stores');

		expect(get(stores.wordSectionHeights)).toEqual({ dictionary: 320 });

		stores.setWordSectionHeight('synonyms', 210.6);
		stores.setWordSectionHeight('dictionary', null);

		expect(get(stores.wordSectionHeights)).toEqual({ synonyms: 211 });
	});

	it('keeps the section picker closed unless it was stored open', async () => {
		installBrowserGlobals({ tabs: [makeTab('tab-0', 'A')] });

		const stores = await import('./stores');

		expect(get(stores.sectionPickerOpen)).toBe(false);
	});
});

const seedTwoTabs = (extra: Record<string, unknown> = {}) =>
	installBrowserGlobals({
		tabs: [makeTab('tab-0', 'A'), makeTab('tab-1', 'B')],
		activeTabId: 'tab-0',
		...extra
	});

const readSaved = (backing: Map<string, string>) => JSON.parse(backing.get(STORAGE_KEY) ?? '{}');

// Each save also writes the revision key, so only writes of the state itself are counted.
function countStateWrites() {
	const storage = browserGlobals.localStorage as { setItem: (k: string, v: string) => void };
	const setItem = vi.spyOn(storage, 'setItem');

	return () => setItem.mock.calls.filter(([key]) => key === STORAGE_KEY).length;
}

// Stands in for a second window that writes its own state and revision.
function saveFromOtherWindow(backing: Map<string, string>, content: string) {
	backing.set(
		STORAGE_KEY,
		JSON.stringify({ tabs: [{ ...makeTab('tab-0', 'A'), content }], activeTabId: 'tab-0' })
	);
	backing.set(REVISION_KEY, `other-window-${content}`);
}

describe('saving', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	it('writes nothing while nothing has changed', async () => {
		seedTwoTabs();
		const stateWrites = countStateWrites();
		const stores = await import('./stores');

		vi.advanceTimersByTime(60_000);
		stores.saveState();

		expect(stateWrites()).toBe(0);
	});

	it('writes once after a burst of edits, then stays quiet', async () => {
		const backing = seedTwoTabs();
		const stateWrites = countStateWrites();
		const stores = await import('./stores');

		stores.updateTabContent('tab-0', 'one');
		vi.advanceTimersByTime(500);
		stores.updateTabContent('tab-0', 'one two');
		vi.advanceTimersByTime(999);
		expect(stateWrites()).toBe(0);

		vi.advanceTimersByTime(1);
		expect(stateWrites()).toBe(1);
		expect(readSaved(backing).tabs[0].content).toBe('one two');

		vi.advanceTimersByTime(60_000);
		stores.saveState();
		expect(stateWrites()).toBe(1);
	});

	it('writes within the maximum wait while edits never pause', async () => {
		const backing = seedTwoTabs();
		const stateWrites = countStateWrites();
		const stores = await import('./stores');

		for (let edit = 0; edit < 20; edit++) {
			stores.updateTabContent('tab-0', `edit ${edit}`);
			vi.advanceTimersByTime(500);
		}

		expect(stateWrites()).toBe(1);
		expect(readSaved(backing).tabs[0].content).toBe('edit 19');
	});

	it('saves a switch to another tab', async () => {
		const backing = seedTwoTabs();
		const stores = await import('./stores');

		stores.activeTabId.set('tab-1');
		vi.advanceTimersByTime(1000);

		expect(readSaved(backing).activeTabId).toBe('tab-1');
	});

	it('drops a pending timer when a flush already wrote the change', async () => {
		seedTwoTabs();
		const stateWrites = countStateWrites();
		const stores = await import('./stores');

		stores.updateTabContent('tab-0', 'text');
		stores.saveState();
		vi.advanceTimersByTime(60_000);

		expect(stateWrites()).toBe(1);
	});
});

describe('failed write', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	it('reports a refused write, keeps the change, and clears the report once a write lands', async () => {
		const backing = seedTwoTabs();
		const storage = browserGlobals.localStorage as { setItem: (k: string, v: string) => void };
		const workingSetItem = storage.setItem;
		const stores = await import('./stores');

		storage.setItem = () => {
			throw new Error('QuotaExceededError');
		};
		stores.updateTabContent('tab-0', 'kept text');
		vi.advanceTimersByTime(1000);

		expect(get(stores.saveIssue)).toBe('write-failed');
		expect(readSaved(backing).tabs[0].content).toBe('');

		storage.setItem = workingSetItem;
		stores.saveState();

		expect(get(stores.saveIssue)).toBeNull();
		expect(readSaved(backing).tabs[0].content).toBe('kept text');
	});
});

describe('two windows', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	it('raises no conflict against its own writes', async () => {
		const backing = seedTwoTabs();
		const stores = await import('./stores');

		stores.updateTabContent('tab-0', 'first');
		vi.advanceTimersByTime(1000);
		stores.updateTabContent('tab-0', 'second');
		vi.advanceTimersByTime(1000);

		expect(get(stores.saveIssue)).toBeNull();
		expect(readSaved(backing).tabs[0].content).toBe('second');
	});

	it('holds the write and raises a conflict when another window saved first', async () => {
		const backing = seedTwoTabs();
		const stores = await import('./stores');

		saveFromOtherWindow(backing, 'from the other window');
		stores.updateTabContent('tab-0', 'from this window');
		vi.advanceTimersByTime(1000);

		expect(get(stores.saveIssue)).toBe('conflict');
		expect(readSaved(backing).tabs[0].content).toBe('from the other window');

		// Exit signals and later edits keep holding the write.
		stores.saveState();
		stores.updateTabContent('tab-0', 'from this window, again');
		vi.advanceTimersByTime(10_000);
		expect(readSaved(backing).tabs[0].content).toBe('from the other window');
	});

	it("writes this window's state once the user chooses it", async () => {
		const backing = seedTwoTabs();
		const stores = await import('./stores');

		saveFromOtherWindow(backing, 'from the other window');
		stores.updateTabContent('tab-0', 'from this window');
		vi.advanceTimersByTime(1000);
		stores.overwriteOtherWindowSave();

		expect(get(stores.saveIssue)).toBeNull();
		expect(readSaved(backing).tabs[0].content).toBe('from this window');

		stores.updateTabContent('tab-0', 'a later edit');
		vi.advanceTimersByTime(1000);
		expect(get(stores.saveIssue)).toBeNull();
		expect(readSaved(backing).tabs[0].content).toBe('a later edit');
	});

	it("never writes a caret move over another window's save", async () => {
		const backing = seedTwoTabs();
		const stores = await import('./stores');

		saveFromOtherWindow(backing, 'from the other window');
		stores.setTabViewState('tab-0', { selectionStart: 2, selectionEnd: 2, scrollFraction: 0 });
		stores.saveState();

		expect(get(stores.saveIssue)).toBeNull();
		expect(readSaved(backing).tabs[0].content).toBe('from the other window');
	});

	it('asks for a reload on return only when no change would be lost', async () => {
		const backing = seedTwoTabs();
		const stores = await import('./stores');

		expect(stores.checkOtherWindowSave()).toBe(false);

		saveFromOtherWindow(backing, 'from the other window');
		expect(stores.checkOtherWindowSave()).toBe(true);
		expect(get(stores.saveIssue)).toBeNull();

		stores.updateTabContent('tab-0', 'from this window');
		expect(stores.checkOtherWindowSave()).toBe(false);
		expect(get(stores.saveIssue)).toBe('conflict');
	});
});

describe('tab view state', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
		delete browserGlobals.window;
		delete browserGlobals.localStorage;
		delete browserGlobals.CustomEvent;
	});

	const START_OF_TAB = { selectionStart: 0, selectionEnd: 0, scrollFraction: 0 };

	it('opens a tab saved before views were recorded at its start, with its text intact', async () => {
		installBrowserGlobals({
			tabs: [{ ...makeTab('tab-0', 'A'), content: 'an older note' }],
			activeTabId: 'tab-0',
			isDarkMode: true
		});

		const stores = await import('./stores');

		expect(get(stores.tabs)[0].content).toBe('an older note');
		expect(stores.getTabViewState('tab-0')).toEqual(START_OF_TAB);
	});

	it('loads stored views and drops malformed ones and ones for unknown tabs', async () => {
		seedTwoTabs({
			tabViewStates: {
				'tab-0': { selectionStart: 4, selectionEnd: 9, scrollFraction: 0.25 },
				'tab-1': { selectionStart: 3, selectionEnd: 3, scrollFraction: 1.5 },
				'tab-closed': { selectionStart: 1, selectionEnd: 1, scrollFraction: 1 }
			}
		});

		const stores = await import('./stores');

		expect(stores.getTabViewState('tab-0')).toEqual({
			selectionStart: 4,
			selectionEnd: 9,
			scrollFraction: 0.25
		});
		expect(stores.getTabViewState('tab-1')).toEqual(START_OF_TAB);
		expect(stores.getTabViewState('tab-closed')).toEqual(START_OF_TAB);
	});

	it('survives a stored tabViewStates that is not an object', async () => {
		seedTwoTabs({ tabViewStates: 'corrupt' });

		const stores = await import('./stores');

		expect(stores.getTabViewState('tab-0')).toEqual(START_OF_TAB);
	});

	it('starts no timer for a moved caret, and writes it on the next flush', async () => {
		const backing = seedTwoTabs();
		const stores = await import('./stores');
		const view = { selectionStart: 3, selectionEnd: 3, scrollFraction: 0.4 };

		stores.setTabViewState('tab-1', view);
		vi.advanceTimersByTime(60_000);
		expect(readSaved(backing).tabViewStates).toBeUndefined();

		stores.saveState();
		expect(readSaved(backing).tabViewStates).toEqual({ 'tab-1': view });
	});

	it('asks the editor for its live view before each write', async () => {
		const backing = seedTwoTabs();
		const stores = await import('./stores');
		const view = { selectionStart: 7, selectionEnd: 7, scrollFraction: 0 };

		stores.setLiveViewRecorder(() => stores.setTabViewState('tab-0', view));
		stores.saveState();

		expect(readSaved(backing).tabViewStates).toEqual({ 'tab-0': view });
	});

	it('ignores a view for a tab that is not open, and forgets a closed tab', async () => {
		const backing = seedTwoTabs();
		const stores = await import('./stores');
		const view = { selectionStart: 2, selectionEnd: 2, scrollFraction: 0.5 };

		stores.setTabViewState('tab-missing', view);
		stores.setTabViewState('tab-1', view);
		stores.closeTab('tab-1');
		stores.saveState();

		expect(readSaved(backing).tabViewStates).toEqual({});
	});
});
