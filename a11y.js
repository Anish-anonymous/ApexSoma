export function openAccessibleModal(modalEl, triggerEl = null) {
  if (!modalEl) return;
  modalEl._returnFocus = triggerEl || document.activeElement;
  modalEl.setAttribute('role', 'dialog');
  modalEl.setAttribute('aria-modal', 'true');
  modalEl.classList.remove('hidden');
  modalEl.classList.add('flex');
  const firstFocusable = modalEl.querySelector('button, input, select, [tabindex]:not([tabindex="-1"])');
  if (firstFocusable) firstFocusable.focus();
}

export function closeAccessibleModal(modalEl) {
  if (!modalEl) return;
  modalEl.classList.add('hidden');
  modalEl.classList.remove('flex');
  if (modalEl._returnFocus && typeof modalEl._returnFocus.focus === 'function') {
    modalEl._returnFocus.focus();
  }
}
