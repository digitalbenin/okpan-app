<script>
    import BaseButton from "./BaseButton.svelte";

    let {
        isOpen = $bindable(),
        header = $bindable(),
        body = $bindable(),
        actions = $bindable(),
        size = "md", // sm, md, lg, xl
        dialogClass = "",
        dialogStyle = "",
        contentStyle = "",
        noClose = false,
    } = $props();

    function closeModal() {
        if (!noClose) isOpen = false;
    }

    // Close modal on escape key press
    function handleKeydown(event) {
        if (event.key === "Escape" && isOpen) {
            closeModal();
        }
    }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if isOpen}
    <div
        class="modal-backdrop fade show"
        onclick={closeModal}
        onkeydown={handleKeydown}
        aria-hidden="true"
    ></div>
    <div
        class="modal fade show"
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        style="display: block;"
    >
        <div class="modal-dialog modal-dialog-scrollable modal-{size} {dialogClass}" role="document" style={dialogStyle}>
            <div class="modal-content" style={contentStyle}>
                <div class="modal-header">
                    <div class="modal-title fs-5">
                        {@render header()}
                    </div>
                    {#if !noClose}
                        <BaseButton
                            icon="x"
                            onClick={closeModal}
                            class="btn-close"
                        />
                    {/if}
                </div>

                <div class="modal-body">
                    {@render body()}
                </div>

                {#if actions}
                    <div class="modal-footer">
                        {@render actions()}
                    </div>
                {/if}
            </div>
        </div>
    </div>
{/if}

<style>
    .modal {
        position: fixed;
        top: 0;
        left: 0;
        z-index: 1055;
        width: 100%;
        height: 100%;
        overflow-x: hidden;
        overflow-y: auto;
        outline: 0;
    }

    .modal-backdrop {
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background-color: rgba(0, 0, 0, 0.5);
        z-index: 1050;
    }

    /* Remove custom margin as Bootstrap handles it */
    :global(.modal-dialog) {
        margin: 1.75rem auto;
    }
</style>
