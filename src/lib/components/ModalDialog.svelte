<script lang="ts" module>
	export interface DialogAction {
		label: string;
		isDanger?: boolean;
		run: () => void;
	}

	let dialogCount = 0;
</script>

<script lang="ts">
	export let title: string;
	export let message: string;
	export let actions: DialogAction[];
	// Runs on Escape or a click outside the dialog. null means the dialog requires a choice.
	export let onDismiss: (() => void) | null = null;

	const dialogId = `modal-dialog-${dialogCount++}`;

	// Focus goes to the dialog, not to a button, so a key already on its way to the editor
	// cannot pick an action.
	function openAsModal(node: HTMLDialogElement) {
		const previousFocus = document.activeElement as HTMLElement | null;

		node.showModal();
		node.focus();

		// The browser only hands focus back on close(), and this dialog leaves by unmounting.
		return { destroy: () => previousFocus?.focus() };
	}

	function handleCancel(event: Event) {
		event.preventDefault();
		onDismiss?.();
	}

	// A browser without closedby closes the dialog on a second Escape even when the first
	// cancel was prevented. A dialog that is still mounted still needs its answer.
	function handleClose(event: Event & { currentTarget: HTMLDialogElement }) {
		if (event.currentTarget.isConnected) event.currentTarget.showModal();
	}
</script>

<dialog
	class="modal"
	tabindex="-1"
	aria-labelledby="{dialogId}-title"
	aria-describedby="{dialogId}-message"
	closedby={onDismiss ? 'any' : 'none'}
	use:openAsModal
	oncancel={handleCancel}
	onclose={handleClose}
>
	<div class="modal-header" id="{dialogId}-title">{title}</div>
	<div class="modal-body" id="{dialogId}-message">{message}</div>
	<div class="modal-actions">
		{#each actions as action (action.label)}
			<button class="btn" class:danger={action.isDanger} onclick={action.run}>
				{action.label}
			</button>
		{/each}
	</div>
</dialog>

<style>
	.modal {
		background: var(--bg-primary);
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 1.5rem;
		min-width: 300px;
		max-width: 480px;
		box-sizing: border-box;
		box-shadow: 0 4px 20px rgba(0, 0, 0, 0.2);
		outline: none;
	}

	.modal::backdrop {
		background: rgba(0, 0, 0, 0.5);
	}

	.modal-header {
		font-size: 1.1rem;
		font-weight: 600;
		color: var(--text-primary);
		margin-bottom: 0.75rem;
	}

	.modal-body {
		color: var(--text-secondary);
		font-size: 0.9rem;
		margin-bottom: 1.25rem;
		line-height: 1.5;
	}

	.modal-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.75rem;
	}

	.btn {
		padding: 0.5rem 1rem;
		border-radius: 6px;
		font-family: inherit;
		font-size: 0.875rem;
		cursor: pointer;
		transition: all 0.2s ease;
		background: var(--bg-secondary);
		border: 1px solid var(--border);
		color: var(--text-primary);
	}

	.btn:hover {
		background: var(--bg-hover);
	}

	.btn.danger {
		background: var(--danger);
		border-color: var(--danger);
		color: white;
	}

	.btn.danger:hover {
		background: var(--danger-bg);
		color: var(--danger);
	}
</style>
