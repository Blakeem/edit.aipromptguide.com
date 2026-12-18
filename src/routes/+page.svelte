<script lang="ts">
	import { onMount } from 'svelte';
	import {
		checkOtherWindowSave,
		expandWordPanel,
		isDarkMode,
		overwriteOtherWindowSave,
		saveIssue,
		saveState,
		wordPanelOpen
	} from '../lib/stores.js';
	import TabBar from '../lib/components/TabBar.svelte';
	import ThemeToggle from '../lib/components/ThemeToggle.svelte';
	import TextEditor from '../lib/components/TextEditor.svelte';
	import WordSidebar from '../lib/components/WordSidebar.svelte';
	import AutoSaveStatus from '../lib/components/AutoSaveStatus.svelte';
	import ModalDialog from '../lib/components/ModalDialog.svelte';
	import type { DialogAction } from '../lib/components/ModalDialog.svelte';

	// The stores load once per page, so a reload is how this window takes the stored state.
	// The reload writes nothing, because saveState never writes over another window's save.
	const conflictActions: DialogAction[] = [
		{ label: 'Keep the saved version', run: () => window.location.reload() },
		{ label: "Keep this window's version", run: overwriteOtherWindowSave }
	];

	// Changes save themselves after a pause. The exit signals flush what is still pending,
	// plus the caret and scroll, when the page may be about to go away. The return signals
	// take a save another window made while this window was away.
	onMount(() => {
		const takeOtherWindowSave = () => {
			if (checkOtherWindowSave()) window.location.reload();
		};
		const handleVisibilityChange = () => {
			if (document.visibilityState === 'hidden') saveState();
			else takeOtherWindowSave();
		};

		window.addEventListener('pagehide', saveState);
		document.addEventListener('visibilitychange', handleVisibilityChange);
		window.addEventListener('blur', saveState);
		window.addEventListener('focus', takeOtherWindowSave);

		return () => {
			window.removeEventListener('pagehide', saveState);
			document.removeEventListener('visibilitychange', handleVisibilityChange);
			window.removeEventListener('blur', saveState);
			window.removeEventListener('focus', takeOtherWindowSave);
		};
	});
</script>

<svelte:head>
	<title>AI Prompt Guide Editor</title>
</svelte:head>

<div class="app" class:dark={$isDarkMode}>
	<header class="top-bar">
		<TabBar />
		<ThemeToggle />
	</header>

	<main class="app-main" class:panel-collapsed={!$wordPanelOpen}>
		<div class="editor-section">
			<TextEditor />
		</div>

		<div class="sidebar-section">
			{#if $wordPanelOpen}
				<WordSidebar />
			{:else}
				<button
					class="sidebar-rail"
					onclick={expandWordPanel}
					title="Expand sidebar"
					aria-label="Expand sidebar"
				>
					<svg
						width="16"
						height="16"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
					>
						<polyline points="15 18 9 12 15 6" />
					</svg>
					<span class="rail-icon">📖</span>
				</button>
			{/if}
		</div>
	</main>

	<AutoSaveStatus />

	{#if $saveIssue === 'conflict'}
		<ModalDialog
			title="This window is out of date"
			message="Another window saved changes after this window loaded. Choose which version to keep. The other version is lost."
			actions={conflictActions}
		/>
	{/if}
</div>

<style>
	:global(:root) {
		/* Light theme variables */
		--bg-primary: #ffffff;
		--bg-secondary: #f8f9fa;
		--bg-hover: #f1f3f4;
		--text-primary: #202124;
		--text-secondary: #5f6368;
		--text-tertiary: #9aa0a6;
		--border: #dadce0;
		--border-strong: #b4b8be;
		--accent: #1a73e8;
		--accent-hover: #1557b0;
		--accent-bg: #e8f0fe;
		--success: #137333;
		--success-bg: #e6f4ea;
		--warning: #ea8600;
		--warning-bg: #fef7e0;
		--danger: #d93025;
		--danger-bg: #fce8e6;

		/* Academic typography */
		--font-family: 'Charter', 'Georgia', 'Times New Roman', serif;
		--font-family-mono: 'SF Mono', 'Monaco', 'Inconsolata', monospace;
		--font-family-sans: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
	}

	:global(body) {
		margin: 0;
		padding: 0;
		font-family: var(--font-family-sans);
		background: var(--bg-secondary);
		color: var(--text-primary);
		transition:
			background-color 0.2s ease,
			color 0.2s ease;
	}

	.app {
		height: 100vh;
		display: flex;
		flex-direction: column;
		background: var(--bg-secondary);
	}

	/* Dark theme */
	.app.dark {
		--bg-primary: #1f1f1f;
		--bg-secondary: #2d2d2d;
		--bg-hover: #3c3c3c;
		--text-primary: #e8eaed;
		--text-secondary: #9aa0a6;
		--text-tertiary: #5f6368;
		--border: #5f6368;
		--border-strong: #757a80;
		--accent: #8ab4f8;
		--accent-hover: #aecbfa;
		--accent-bg: #1e3a8a;
		--success: #81c995;
		--success-bg: #0d5016;
		--warning: #fdd663;
		--warning-bg: #3d2914;
		--danger: #f28b82;
		--danger-bg: #5d1a1a;
	}

	.top-bar {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 40px;
		padding: 0 1rem;
		background: var(--bg-secondary);
		border-bottom: 1px solid var(--border);
	}

	.app-main {
		flex: 1;
		display: grid;
		grid-template-columns: 1fr 400px;
		gap: 1rem;
		padding: 1rem;
		overflow: hidden;
	}

	/* Collapsed: editor takes the freed width, sidebar becomes a slim rail.
       Two-class selector so it wins over the responsive .app-main overrides. */
	.app-main.panel-collapsed {
		grid-template-columns: 1fr 40px;
	}

	.editor-section {
		display: flex;
		flex-direction: column;
	}

	.sidebar-section {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	/* Slim collapsed rail with a clear expand affordance */
	.sidebar-rail {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
		width: 100%;
		height: 100%;
		padding: 0.75rem 0;
		background: var(--bg-primary);
		border: 1px solid var(--border);
		border-radius: 8px;
		color: var(--text-secondary);
		cursor: pointer;
		transition: all 0.2s ease;
	}

	.sidebar-rail:hover {
		background: var(--bg-hover);
		color: var(--accent);
		border-color: var(--accent);
	}

	.rail-icon {
		font-size: 1.1rem;
		line-height: 1;
	}

	@media (max-width: 1200px) {
		.app-main {
			grid-template-columns: 1fr 350px;
		}
	}

	@media (max-width: 768px) {
		.top-bar {
			padding: 0 0.5rem;
		}

		.app-main {
			grid-template-columns: 1fr;
			grid-template-rows: 1fr auto;
			gap: 0.5rem;
			padding: 0.5rem;
		}

		.sidebar-section {
			grid-row: 2;
			max-height: 300px;
		}

		/* Collapsed on mobile: keep the rail as a slim right column */
		.app-main.panel-collapsed {
			grid-template-columns: 1fr 40px;
			grid-template-rows: 1fr;
		}

		.app-main.panel-collapsed .sidebar-section {
			grid-row: auto;
			max-height: none;
		}
	}
</style>
