<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { tabs, activeTabId, createNewTab, closeTab, moveTab, renameTab } from '../stores.js';
	import type { Tab } from '../stores.js';
	import { reorderTransform, startReorderDrag } from '../reorder-drag.js';
	import type { ReorderDrag, ReorderState } from '../reorder-drag.js';
	import ModalDialog from './ModalDialog.svelte';

	interface TabDrag {
		tabId: string;
		pointerId: number;
		controller: ReorderDrag;
		tabOrder: string;
	}

	interface TabPress {
		tabId: string;
		pointerId: number;
		element: HTMLElement;
		startX: number;
		startY: number;
		timer: ReturnType<typeof setTimeout>;
	}

	const LONG_PRESS_MS = 350;
	const PRESS_MOVE_TOLERANCE_PX = 6;
	const TOOLTIP_DELAY_MS = 500;
	const TOOLTIP_GAP_PX = 6;
	const TOOLTIP_VIEWPORT_MARGIN_PX = 8;

	let editingTabId: string | null = null;
	let editingName = '';
	let confirmCloseTabId: string | null = null;

	// Tab strip overflow scrolling
	let tabsContainer: HTMLDivElement;
	let newTabButton: HTMLButtonElement;
	let canScrollLeft = false;
	let canScrollRight = false;
	let resizeObserver: ResizeObserver | null = null;

	// Tab drag reordering
	let press: TabPress | null = null;
	let drag: TabDrag | null = null;
	let dragState: ReorderState | null = null;

	// Tab name tooltip. Armed means the hover delay has passed, so every tab the pointer
	// enters shows its name at once until the pointer leaves the bar.
	let hoveredTabId: string | null = null;
	let tooltipArmed = false;
	let tooltipTimer: ReturnType<typeof setTimeout> | null = null;
	let tooltipElement: HTMLDivElement | null = null;
	let tooltipLeft = 0;
	let tooltipTop = 0;

	// Overflow exists when the strip can scroll in either direction
	$: hasOverflow = canScrollLeft || canScrollRight;

	$: tooltipTab =
		tooltipArmed && !drag && hoveredTabId !== editingTabId
			? ($tabs.find((tab) => tab.id === hoveredTabId) ?? null)
			: null;

	const tabElementOf = (tabId: string | null) =>
		Array.from(tabsContainer?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? []).find(
			(element) => element.dataset.tabId === tabId
		);

	function updateScrollButtons() {
		if (!tabsContainer) return;
		const { scrollLeft, scrollWidth, clientWidth } = tabsContainer;
		canScrollLeft = scrollLeft > 0;
		// 1px tolerance for sub-pixel rounding at the far edge
		canScrollRight = Math.ceil(scrollLeft + clientWidth) < scrollWidth;
	}

	function scrollTabs(direction: number) {
		if (!tabsContainer) return;
		tabsContainer.scrollBy({
			left: direction * Math.round(tabsContainer.clientWidth * 0.75),
			behavior: 'smooth'
		});
	}

	// Scrolls the strip the shortest distance that brings the active tab fully into it.
	function revealActiveTab() {
		// Input collection
		const tabElement = tabElementOf($activeTabId);
		let stripLeft = 0;
		let stripRight = 0;
		let tabLeft = 0;
		let revealRight = 0;
		let scrollDelta = 0;

		// Edge case: a drag positions the held tab itself and measures the others in place
		if (!tabElement || drag) return;

		// Processing: the new-tab button follows the last tab, so the last tab brings it along
		({ left: stripLeft, right: stripRight } = tabsContainer.getBoundingClientRect());
		({ left: tabLeft, right: revealRight } = tabElement.getBoundingClientRect());
		if (tabElement.nextElementSibling === null) {
			revealRight = newTabButton.getBoundingClientRect().right;
		}

		if (tabLeft < stripLeft) {
			scrollDelta = tabLeft - stripLeft;
		} else if (revealRight > stripRight) {
			// Capped so a tab wider than the strip keeps its left edge showing
			scrollDelta = Math.min(revealRight - stripRight, tabLeft - stripLeft);
		}

		// Output construction
		if (scrollDelta !== 0) tabsContainer.scrollLeft += scrollDelta;
	}

	// The scroll buttons take width from the strip when they appear, so they are settled
	// before the active tab is measured against the strip.
	async function syncStrip() {
		updateScrollButtons();
		await tick();
		revealActiveTab();
	}

	// Typing replaces $tabs on every keystroke, so the strip is keyed on what changes its layout.
	$: stripLayoutKey = $tabs.map((tab) => `${tab.id}\n${tab.name}`).join('\n');

	$: if (stripLayoutKey && $activeTabId) {
		tick().then(syncStrip);
	}

	// A tab opened, closed, or moved mid-drag invalidates the measured slots. A closed tab also
	// takes its pointer capture with it, so its drag would never receive pointerup.
	$: dropStaleDrag($tabs);

	const tabOrderOf = (currentTabs: Tab[]) => currentTabs.map((tab) => tab.id).join();

	function dropStaleDrag(currentTabs: Tab[]) {
		if (drag && tabOrderOf(currentTabs) !== drag.tabOrder) endDrag(false);
	}

	onMount(() => {
		resizeObserver = new ResizeObserver(syncStrip);
		resizeObserver.observe(tabsContainer);
		// Svelte registers ontouchmove as passive, and only a non-passive listener can stop
		// a touch drag from panning the strip.
		tabsContainer.addEventListener('touchmove', blockTouchPanWhileDragging, { passive: false });
		return () => {
			resizeObserver?.disconnect();
			resizeObserver = null;
			tabsContainer.removeEventListener('touchmove', blockTouchPanWhileDragging);
			cancelPress();
			endDrag(false);
			disarmTooltip();
		};
	});

	function blockTouchPanWhileDragging(event: TouchEvent) {
		if (drag) event.preventDefault();
	}

	function handleTabPointerDown(event: PointerEvent, tab: Tab) {
		// Input collection
		const element = event.currentTarget as HTMLElement;
		const onCloseButton = (event.target as HTMLElement).closest('.close-btn') !== null;

		// Edge cases: secondary buttons, the close button, and the rename input keep their
		// own behavior
		if (event.button !== 0 || onCloseButton || editingTabId === tab.id || drag) return;

		// Processing
		cancelPress();
		press = {
			tabId: tab.id,
			pointerId: event.pointerId,
			element,
			startX: event.clientX,
			startY: event.clientY,
			timer: setTimeout(beginDrag, LONG_PRESS_MS)
		};
	}

	function cancelPress() {
		if (!press) return;
		clearTimeout(press.timer);
		press = null;
	}

	function beginDrag() {
		// Input collection
		const currentPress = press;
		const tabElements = Array.from(tabsContainer.querySelectorAll<HTMLElement>('[data-tab-id]'));
		let fromIndex = -1;

		// Edge case: the press was cancelled between the timer firing and this call
		if (!currentPress) return;
		press = null;

		// Processing
		fromIndex = tabElements.indexOf(currentPress.element);
		if (fromIndex === -1) return;

		// Output construction
		drag = {
			tabId: currentPress.tabId,
			pointerId: currentPress.pointerId,
			controller: startReorderDrag({
				axis: 'x',
				container: tabsContainer,
				items: tabElements,
				fromIndex,
				pointerId: currentPress.pointerId,
				captureElement: currentPress.element,
				grabClientPosition: currentPress.startX,
				onChange: (state) => (dragState = state)
			}),
			tabOrder: tabOrderOf($tabs)
		};
		$activeTabId = currentPress.tabId;
		// The drop would otherwise show the name of whichever tab ends up under the pointer.
		disarmTooltip();
	}

	function handleTabPointerMove(event: PointerEvent) {
		// Input collection
		let distance = 0;

		// Processing: a press that moves before the long press fires is a click or a pan
		if (press && event.pointerId === press.pointerId) {
			distance = Math.hypot(event.clientX - press.startX, event.clientY - press.startY);
			if (distance > PRESS_MOVE_TOLERANCE_PX) cancelPress();
			return;
		}

		if (!drag || event.pointerId !== drag.pointerId) return;
		drag.controller.move(event.clientX);
	}

	function endDrag(commit: boolean) {
		// Input collection
		const finishedDrag = drag;
		let targetIndex: number | null = null;

		if (!finishedDrag) return;

		// Processing
		targetIndex = finishedDrag.controller.end(commit);

		// Output construction
		drag = null;
		dragState = null;
		if (targetIndex !== null) moveTab(finishedDrag.tabId, targetIndex);
		// The reveal skipped while the drag ran, and a drag that moves nothing changes no store.
		tick().then(syncStrip);
	}

	// A mouse released outside the tab sends it no pointerup, so the long press would later
	// start a drag with no button held. Touch keeps an implicit capture and never leaves early.
	function handleTabPointerLeave(event: PointerEvent, tabId: string) {
		if (press && event.pointerId === press.pointerId) cancelPress();
		if (hoveredTabId === tabId) hoveredTabId = null;
	}

	// Touch has no hover, and its pointerenter arrives with the tap.
	function handleTabPointerEnter(event: PointerEvent, tabId: string) {
		if (event.pointerType === 'touch') return;

		hoveredTabId = tabId;
		if (tooltipArmed) placeTooltip();
		else if (tooltipTimer === null) tooltipTimer = setTimeout(armTooltip, TOOLTIP_DELAY_MS);
	}

	function armTooltip() {
		tooltipTimer = null;
		tooltipArmed = true;
		placeTooltip();
	}

	function disarmTooltip() {
		if (tooltipTimer !== null) clearTimeout(tooltipTimer);
		tooltipTimer = null;
		tooltipArmed = false;
	}

	// A press hides the name of the tab under the pointer and leaves the tooltip armed, so
	// the next tab the pointer enters still shows its name at once.
	function hideTooltip() {
		hoveredTabId = null;
	}

	// The tooltip is fixed to the viewport because the strip clips anything it contains.
	async function placeTooltip() {
		// Input collection
		const tabElement = tabElementOf(hoveredTabId);
		let tabLeft = 0;
		let tabBottom = 0;
		let maxLeft = 0;

		if (!tabElement) return;

		// Processing
		({ left: tabLeft, bottom: tabBottom } = tabElement.getBoundingClientRect());
		tooltipTop = tabBottom + TOOLTIP_GAP_PX;
		tooltipLeft = tabLeft;

		// The tooltip's width is only known once it has rendered the hovered tab's name.
		await tick();
		if (!tooltipElement) return;

		// Output construction
		maxLeft = window.innerWidth - tooltipElement.offsetWidth - TOOLTIP_VIEWPORT_MARGIN_PX;
		tooltipLeft = Math.max(TOOLTIP_VIEWPORT_MARGIN_PX, Math.min(tabLeft, maxLeft));
	}

	function handleStripScroll() {
		updateScrollButtons();
		if (tooltipTab) placeTooltip();
	}

	function handleTabPointerEnd(event: PointerEvent) {
		cancelPress();
		if (drag && event.pointerId === drag.pointerId) endDrag(event.type === 'pointerup');
	}

	// lostpointercapture bubbles, and a child's implicit touch capture is lost on purpose when
	// the drag captures the tab itself.
	function handleTabLostCapture(event: PointerEvent) {
		if (event.target === event.currentTarget) handleTabPointerEnd(event);
	}

	function startEditing(tab: Tab) {
		editingTabId = tab.id;
		editingName = tab.name;
	}

	function finishEditing() {
		if (editingTabId && editingName.trim()) {
			renameTab(editingTabId, editingName.trim());
		}
		editingTabId = null;
		editingName = '';
	}

	function focusAndSelect(input: HTMLInputElement) {
		input.focus();
		input.select();
	}

	async function handleRenameKeydown(event: KeyboardEvent, tabId: string) {
		if (event.key !== 'Enter' && event.key !== 'Escape') return;

		if (event.key === 'Enter') {
			finishEditing();
		} else {
			editingTabId = null;
			editingName = '';
		}

		// The input held focus and is gone, so focus returns to its tab instead of the page.
		await tick();
		tabElementOf(tabId)?.focus();
	}

	// A double click in the rename input selects a word, and one on the close button is two
	// presses of that button.
	function handleTabDoubleClick(event: MouseEvent, tab: Tab) {
		const onCloseButton = (event.target as HTMLElement).closest('.close-btn') !== null;

		if (editingTabId === tab.id || onCloseButton) return;
		startEditing(tab);
	}

	// Follows the ARIA tabs pattern with manual activation. The arrow keys only move focus,
	// because showing a tab hands focus to the editor.
	function handleTabKeydown(event: KeyboardEvent, tab: Tab, index: number) {
		// Input collection
		const tabCount = $tabs.length;
		const focusIndexes: Record<string, number> = {
			ArrowLeft: (index - 1 + tabCount) % tabCount,
			ArrowRight: (index + 1) % tabCount,
			Home: 0,
			End: tabCount - 1
		};
		const focusIndex = focusIndexes[event.key];

		// Edge cases: keys pressed in the rename input or on the close button are theirs
		if (event.target !== event.currentTarget || drag) return;

		// Processing / output construction
		if (focusIndex !== undefined) {
			event.preventDefault();
			tabElementOf($tabs[focusIndex].id)?.focus();
		} else if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			$activeTabId = tab.id;
		} else if (event.key === 'F2') {
			event.preventDefault();
			startEditing(tab);
		} else if (event.key === 'Delete' && tabCount > 1) {
			event.preventDefault();
			handleTabClose(event, tab.id);
		}
	}

	// A middle click closes the tab, as it does on a browser tab. A middle click in the
	// rename input belongs to the input.
	function handleTabAuxClick(event: MouseEvent, tab: Tab) {
		if (event.button !== 1 || editingTabId === tab.id || $tabs.length < 2) return;
		handleTabClose(event, tab.id);
	}

	// The default action of a middle press starts autoscroll in a strip that overflows.
	function blockMiddlePressAutoscroll(event: MouseEvent) {
		if (event.button === 1) event.preventDefault();
	}

	function handleTabClose(event: Event, tabId: string) {
		event.stopPropagation();
		const tab = $tabs.find((t) => t.id === tabId);
		if (tab && tab.content.trim().length > 0) {
			confirmCloseTabId = tabId;
		} else {
			closeAndRefocus(tabId);
		}
	}

	function confirmClose() {
		if (confirmCloseTabId) {
			closeAndRefocus(confirmCloseTabId);
			confirmCloseTabId = null;
		}
	}

	function cancelClose() {
		confirmCloseTabId = null;
	}

	// A close can remove the element that held focus, which drops focus to the page. Focus
	// then moves to a neighboring tab. The editor takes focus itself when the showing tab
	// changes, and a middle click leaves focus where it was.
	async function closeAndRefocus(tabId: string) {
		// Input collection
		const closedIndex = $tabs.findIndex((tab) => tab.id === tabId);
		const wasShowing = $activeTabId === tabId;
		let neighbor: Tab | undefined;

		// Processing
		closeTab(tabId);
		if (wasShowing) return;

		// Output construction
		await tick();
		if (document.activeElement !== document.body) return;
		neighbor = $tabs[Math.min(closedIndex, $tabs.length - 1)];
		tabElementOf(neighbor?.id ?? null)?.focus();
	}
</script>

<!-- A window that loses focus with the pointer over the bar sends the bar no pointerleave. -->
<svelte:window onblur={disarmTooltip} />

<!-- The handlers only drive the hover tooltip, so the bar itself stays out of the a11y tree. -->
<div class="tab-bar" role="presentation" onpointerleave={disarmTooltip} onpointerdown={hideTooltip}>
	{#if hasOverflow}
		<button
			class="scroll-arrow"
			onclick={() => scrollTabs(-1)}
			disabled={!canScrollLeft}
			title="Scroll tabs left"
			aria-label="Scroll tabs left"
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
		</button>
	{/if}
	<div
		class="tabs-container"
		class:dragging={drag !== null}
		bind:this={tabsContainer}
		onscroll={handleStripScroll}
	>
		<!-- display: contents keeps each tab a flex item of the strip. The new-tab button
		     sits outside this element because a tablist may only own tabs. -->
		<div class="tab-list" role="tablist" aria-label="Documents">
			{#each $tabs as tab, index (tab.id)}
				<div
					class="tab"
					class:active={$activeTabId === tab.id}
					class:dragging={drag?.tabId === tab.id}
					role="tab"
					aria-selected={$activeTabId === tab.id}
					tabindex={$activeTabId === tab.id ? 0 : -1}
					data-tab-id={tab.id}
					style:transform={reorderTransform(index, dragState)}
					onclick={() => ($activeTabId = tab.id)}
					onauxclick={(event) => handleTabAuxClick(event, tab)}
					onmousedown={blockMiddlePressAutoscroll}
					ondblclick={(event) => handleTabDoubleClick(event, tab)}
					onkeydown={(event) => handleTabKeydown(event, tab, index)}
					onpointerdown={(event) => handleTabPointerDown(event, tab)}
					onpointermove={handleTabPointerMove}
					onpointerup={handleTabPointerEnd}
					onpointercancel={handleTabPointerEnd}
					onpointerenter={(event) => handleTabPointerEnter(event, tab.id)}
					onpointerleave={(event) => handleTabPointerLeave(event, tab.id)}
					onlostpointercapture={handleTabLostCapture}
					oncontextmenu={(event) => {
						if (press || drag) event.preventDefault();
					}}
				>
					{#if editingTabId === tab.id}
						<input
							type="text"
							bind:value={editingName}
							onkeydown={(event) => handleRenameKeydown(event, tab.id)}
							onblur={finishEditing}
							class="tab-name-input"
							aria-label="Document name"
							use:focusAndSelect
						/>
					{:else}
						<span class="tab-name">{tab.name}</span>
					{/if}

					{#if $tabs.length > 1}
						<!-- Delete on the tab is the keyboard path, so the button stays out of the tab order. -->
						<button
							class="close-btn"
							tabindex="-1"
							onclick={(e) => handleTabClose(e, tab.id)}
							title="Close tab"
						>
							×
						</button>
					{/if}
				</div>
			{/each}
		</div>

		<button class="new-tab-btn" bind:this={newTabButton} onclick={createNewTab} title="New tab">
			+
		</button>
	</div>
	{#if hasOverflow}
		<button
			class="scroll-arrow"
			onclick={() => scrollTabs(1)}
			disabled={!canScrollRight}
			title="Scroll tabs right"
			aria-label="Scroll tabs right"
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
				<polyline points="9 18 15 12 9 6" />
			</svg>
		</button>
	{/if}
</div>

{#if tooltipTab}
	<!-- Hidden from assistive tech because the tab already holds its full name as text. -->
	<div
		class="tab-tooltip"
		aria-hidden="true"
		bind:this={tooltipElement}
		style:left="{tooltipLeft}px"
		style:top="{tooltipTop}px"
	>
		{tooltipTab.name}
	</div>
{/if}

{#if confirmCloseTabId}
	<ModalDialog
		title="Close Document?"
		message="This document has content. Are you sure you want to close it?"
		actions={[
			{ label: 'Cancel', run: cancelClose },
			{ label: 'Close', isDanger: true, run: confirmClose }
		]}
		onDismiss={cancelClose}
	/>
{/if}

<style>
	.tab-bar {
		display: flex;
		align-items: center;
		align-self: stretch;
		flex: 1;
		min-width: 0;
		gap: 0.5rem;
	}

	.tabs-container {
		display: flex;
		align-items: center;
		gap: 2px;
		flex: 1;
		overflow-x: auto;
		scrollbar-width: none;
		-ms-overflow-style: none;
	}

	.tabs-container::-webkit-scrollbar {
		display: none;
	}

	.tab-list {
		display: contents;
	}

	.tab {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		/* A fixed height keeps every tab the same size, the one holding the rename input
		   included, so the strip has nothing to scroll vertically. */
		box-sizing: border-box;
		height: 36px;
		padding: 0 1rem;
		background: var(--bg-primary);
		border: 1px solid var(--border);
		/* Transparent, not absent, so the content does not shift when a tab becomes active. */
		border-bottom-color: transparent;
		border-radius: 8px 8px 0 0;
		cursor: pointer;
		white-space: nowrap;
		min-width: 120px;
		max-width: 200px;
		position: relative;
		user-select: none;
		touch-action: pan-x;
		transition:
			background 0.2s ease,
			border-color 0.2s ease;
	}

	/* Only the tabs sliding aside animate. The held tab tracks the pointer, and the drop
	   must snap because the reorder and the transform reset land in the same frame. */
	.tabs-container.dragging .tab:not(.dragging) {
		transition: transform 0.15s ease;
	}

	.tabs-container.dragging {
		cursor: grabbing;
	}

	.tab:hover {
		background: var(--bg-hover);
	}

	.tab:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}

	.tab.active {
		background: var(--bg-primary);
		border-color: var(--accent);
		border-bottom-color: var(--bg-primary);
		z-index: 1;
	}

	/* Follows .tab.active because the held tab is always the active tab. */
	.tab.dragging {
		z-index: 2;
		cursor: grabbing;
		background: var(--accent-bg);
		border-color: var(--accent);
	}

	.tab-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--text-primary);
		font-size: 0.875rem;
	}

	.tab-name-input {
		flex: 1;
		min-width: 0;
		user-select: text;
		background: transparent;
		border: 1px solid var(--accent);
		border-radius: 4px;
		padding: 2px 6px;
		font-size: 0.875rem;
		color: var(--text-primary);
		outline: none;
	}

	.close-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 18px;
		height: 18px;
		border: none;
		background: transparent;
		color: var(--text-secondary);
		border-radius: 3px;
		cursor: pointer;
		font-size: 14px;
		line-height: 1;
		transition: all 0.2s ease;
	}

	.close-btn:hover {
		background: var(--danger);
		color: white;
	}

	.new-tab-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 32px;
		height: 32px;
		border: 1px solid var(--border);
		background: var(--bg-primary);
		color: var(--text-secondary);
		border-radius: 6px;
		cursor: pointer;
		font-size: 18px;
		line-height: 1;
		transition: all 0.2s ease;
	}

	.new-tab-btn:hover {
		background: var(--bg-hover);
		color: var(--accent);
		border-color: var(--accent);
	}

	.scroll-arrow {
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		width: 32px;
		height: 32px;
		border: 1px solid var(--border);
		background: var(--bg-primary);
		color: var(--text-secondary);
		border-radius: 6px;
		cursor: pointer;
		line-height: 1;
		transition: all 0.2s ease;
	}

	.scroll-arrow:hover:not(:disabled) {
		background: var(--bg-hover);
		color: var(--accent);
		border-color: var(--accent);
	}

	.scroll-arrow:disabled {
		opacity: 0.35;
		cursor: default;
	}

	/* max-content keeps the width independent of the left offset, so the measured width
	   stays valid after the tooltip is clamped to the viewport. */
	.tab-tooltip {
		position: fixed;
		z-index: 900;
		width: max-content;
		max-width: min(32rem, calc(100vw - 16px));
		padding: 0.375rem 0.625rem;
		background: var(--bg-primary);
		border: 1px solid var(--border-strong);
		border-radius: 6px;
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
		color: var(--text-primary);
		font-size: 0.8125rem;
		line-height: 1.4;
		overflow-wrap: anywhere;
		pointer-events: none;
	}
</style>
