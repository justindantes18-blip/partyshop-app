let confirmCallback = null;
let confirmActionPending = false;


function showConfirm(opts){
  if (confirmActionPending) return;
  const modal = document.getElementById('confirm-modal');
  const confirmButton = document.getElementById('confirm-ok-btn');
  const cancelButton = document.getElementById('confirm-cancel-btn');
  const errorBox = document.getElementById('confirm-error');
  confirmCallback = typeof opts?.onConfirm === 'function' ? opts.onConfirm : null;
  confirmActionPending = false;
  const iconEl = document.getElementById('confirm-icon');
  if (iconEl) {
    iconEl.innerHTML = `<span class="material-symbols-rounded">${opts.icon || 'warning'}</span>`;
  }

  document.getElementById('confirm-title').textContent = opts.title || 'Confirm Action';
  document.getElementById('confirm-msg').textContent = opts.msg || 'Are you sure?';

  confirmButton.dataset.confirmLabel =
  opts.btnLabel || "Confirm";

  confirmButton.textContent = confirmButton.dataset.confirmLabel;
  confirmButton.className = 'btn ' + (opts.btnClass || 'btn-danger');
  confirmButton.disabled = false;
  cancelButton.disabled = false;
  if (errorBox) { errorBox.textContent = ''; errorBox.hidden = true; }
  activateCustomerDialog(modal, confirmButton);
}

function closeConfirm(){
  if (confirmActionPending) return;
  const modal = document.getElementById('confirm-modal');
  const errorBox = document.getElementById('confirm-error');
  deactivateCustomerDialog(modal);
  confirmCallback = null;
  if (errorBox) { errorBox.textContent = ''; errorBox.hidden = true; }
}

async function executeConfirmAction(){
  if (confirmActionPending || typeof confirmCallback !== 'function') return;
  const action = confirmCallback;
  const confirmButton = document.getElementById('confirm-ok-btn');
  const cancelButton = document.getElementById('confirm-cancel-btn');
  const errorBox = document.getElementById('confirm-error');
  confirmActionPending = true;
  confirmButton.disabled = true;
  cancelButton.disabled = true;
  confirmButton.innerHTML = '<span class="material-symbols-rounded modal-loading-icon">progress_activity</span> Confirming...';
  try {
    await Promise.resolve(action());
    confirmActionPending = false;
    closeConfirm();
  } catch (error) {
    console.error('Customer confirmation failed:', error);
    confirmActionPending = false;
    confirmButton.disabled = false;
    cancelButton.disabled = false;
    confirmButton.textContent =
      confirmButton.dataset.confirmLabel ||
      "Confirm";

    if (errorBox) {
      errorBox.textContent =
        error?.message ||
        "The action could not be completed. Please try again.";

      errorBox.hidden = false;
    }
  }
}
