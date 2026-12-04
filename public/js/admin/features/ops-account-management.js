const accountManagementState = {
  role: "customer",
  accounts: [],
  loading: false,
  initialized: false
};

function isSystemAdministrator() {
  return normalize(
    firstValue(
      appState.adminUser || {},
      ["role"],
      ""
    )
  ) === "admin";
}

function setAccountManagementMessage(
  message = "",
  tone = ""
) {
  const box = $("#accountManagementMessage");
  if (!box) return;
  box.textContent = message;
  box.hidden = !message;
  box.classList.toggle("error", tone === "error");
  box.classList.toggle("success", tone === "success");
}

function setAccountEditorError(message = "") {
  const box = $("#accountEditorError");
  if (!box) return;
  box.textContent = message;
  box.hidden = !message;
}

function syncAccountManagementRole() {
  $all("[data-account-role]").forEach(button => {
    const active =
      button.dataset.accountRole ===
      accountManagementState.role;
    button.classList.toggle("is-active", active);
    button.setAttribute(
      "aria-selected",
      String(active)
    );
    button.tabIndex = active ? 0 : -1;
  });

  const createButton = $("#accountCreateButton");
  if (createButton) {
    const canCreate =
      accountManagementState.role !== "customer";
    createButton.hidden = !canCreate;
    createButton.innerHTML = canCreate
      ? `<span class="material-symbols-rounded">person_add</span>Create ${
          accountManagementState.role === "owner"
            ? "Owner"
            : "Staff"
        }`
      : "";
  }
}

function renderManagedAccounts() {
  const body = $("#accountManagementBody");
  if (!body) return;

  if (accountManagementState.loading) {
    body.innerHTML =
      `<tr><td colspan="6" class="table-empty">Loading accounts...</td></tr>`;
    return;
  }

  const accounts = accountManagementState.accounts;
  body.innerHTML = accounts.length
    ? accounts.map(account => {
        const id = Number(account.id || 0);
        const name = String(
          account.full_name || "Account"
        );
        const status = normalize(account.status);
        const active = status === "active";
        return `<tr data-managed-account-id="${id}">
          <td><div class="item-cell"><span class="avatar small">${esc(name.charAt(0).toUpperCase())}</span><div><strong>${esc(name)}</strong><small>#${esc(id)}</small></div></div></td>
          <td><div class="account-contact-cell"><span>${esc(account.email || "—")}</span><small>${esc(account.phone || "No phone saved")}</small></div></td>
          <td>${badge(managementRoleLabel(account.role))}</td>
          <td>${badge(active ? "Active" : "Inactive")}</td>
          <td>${esc(formatDate(account.created_at))}</td>
          <td><div class="account-management-actions"><button type="button" class="btn-ghost small" data-account-edit="${id}">Edit</button><button type="button" class="btn-ghost small" data-account-reset="${id}">Reset Password</button><button type="button" class="btn-secondary small" data-account-status="${id}" data-next-status="${active ? "inactive" : "active"}">${active ? "Deactivate" : "Activate"}</button></div></td>
        </tr>`;
      }).join("")
    : emptyRow(
        6,
        `${accountManagementState.role} accounts`,
        "empty"
      );
}

async function loadManagedAccounts() {
  if (!isSystemAdministrator()) return [];

  accountManagementState.loading = true;
  renderManagedAccounts();
  setAccountManagementMessage();

  try {
    const data = await fetchJson(
      API.managedAccounts(
        accountManagementState.role,
        $("#accountManagementSearch")?.value.trim() || "",
        $("#accountManagementStatus")?.value || ""
      )
    );
    accountManagementState.accounts =
      asArray(data?.accounts || data);
    return accountManagementState.accounts;
  } catch (error) {
    accountManagementState.accounts = [];
    setAccountManagementMessage(
      error.message ||
      "Unable to load accounts right now.",
      "error"
    );
    return [];
  } finally {
    accountManagementState.loading = false;
    renderManagedAccounts();
  }
}

function closeAccountEditor() {
  const modal = $("#accountEditorModal");
  modal?.classList.remove("is-open");
  modal?.setAttribute("aria-hidden", "true");
  $("#accountEditorForm")?.reset();
  if ($("#accountEditorId")) {
    $("#accountEditorId").value = "";
  }
  setAccountEditorError();
  syncAdminModalScrollLock();
}

function openAccountEditor(account = null) {
  if (!isSystemAdministrator()) return;

  const editing = Boolean(account?.id);
  const role = editing
    ? normalize(account.role)
    : accountManagementState.role;

  if (!editing && role === "customer") return;

  $("#accountEditorId").value = editing
    ? String(account.id)
    : "";
  $("#accountEditorRole").value = role;
  $("#accountEditorRole").disabled = editing;
  $("#accountEditorName").value =
    account?.full_name || "";
  $("#accountEditorEmail").value =
    account?.email || "";
  $("#accountEditorPhone").value =
    account?.phone || "";
  $("#accountEditorAddress").value =
    account?.address || "";

  setText(
    "accountEditorTitle",
    editing
      ? `Edit ${managementRoleLabel(role)} Account`
      : `Create ${managementRoleLabel(role)} Account`
  );
  setText(
    "accountEditorSubtitle",
    editing
      ? "Update permitted contact information. Role and status are managed separately."
      : "A secure password setup link will be sent by email."
  );
  setText(
    "accountEditorSubmit",
    editing ? "Save Changes" : "Create Account"
  );
  setAccountEditorError();

  const modal = $("#accountEditorModal");
  modal?.classList.add("is-open");
  modal?.setAttribute("aria-hidden", "false");
  syncAdminModalScrollLock();
  requestAnimationFrame(() =>
    $("#accountEditorName")?.focus()
  );
}

async function submitAccountEditor(event) {
  event.preventDefault();
  if (!isSystemAdministrator()) return;

  const id = Number(
    $("#accountEditorId")?.value || 0
  );
  const payload = {
    role: $("#accountEditorRole")?.value,
    full_name:
      $("#accountEditorName")?.value.trim(),
    email:
      $("#accountEditorEmail")?.value.trim(),
    phone:
      $("#accountEditorPhone")?.value.trim(),
    address:
      $("#accountEditorAddress")?.value.trim()
  };

  const submitButton = $("#accountEditorSubmit");
  submitButton.disabled = true;
  setAccountEditorError();

  try {
    const data = await fetchJson(
      id
        ? API.managedAccount(id)
        : API.managedAccountCreate,
      {
        method: id ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      }
    );

    closeAccountEditor();
    const message =
      data?.message ||
      "Account saved successfully.";
    const tone =
      data?.setup_email_sent === false
        ? "error"
        : "success";
    await loadManagedAccounts();
    setAccountManagementMessage(message, tone);
  } catch (error) {
    setAccountEditorError(
      error.message ||
      "Unable to save this account."
    );
  } finally {
    submitButton.disabled = false;
  }
}

function managedAccountById(id) {
  return accountManagementState.accounts.find(
    account => Number(account.id) === Number(id)
  );
}

function requestManagedAccountStatus(
  account,
  nextStatus
) {
  if (!account) return;
  const deactivating = nextStatus === "inactive";
  const owner = normalize(account.role) === "owner";

  openConfirmModal({
    title: deactivating
      ? `Deactivate ${managementRoleLabel(account.role)}?`
      : `Activate ${managementRoleLabel(account.role)}?`,
    message: deactivating
      ? owner
        ? `Confirm deactivation of owner ${account.full_name}. Their active sessions will end, but historical records will remain.`
        : `${account.full_name} will lose account access and active sessions will end. Historical records will remain.`
      : `${account.full_name} will be allowed to sign in again.`,
    actionText: deactivating
      ? "Deactivate Account"
      : "Activate Account",
    onConfirm: async () => {
      const data = await fetchJson(
        API.managedAccountStatus(account.id),
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            status: nextStatus,
            confirm_owner_deactivation:
              owner && deactivating
          })
        }
      );
      const message =
        data?.message || "Account status updated.";
      await loadManagedAccounts();
      setAccountManagementMessage(message, "success");
    }
  });
}

function requestManagedAccountReset(account) {
  if (!account) return;

  openConfirmModal({
    title: "Send Password Reset?",
    message:
      `Send a time-limited password reset link to ${account.email}? Existing passwords and reset tokens will never be displayed.`,
    actionText: "Send Reset Email",
    onConfirm: async () => {
      const data = await fetchJson(
        API.managedAccountPasswordReset(account.id),
        { method: "POST" }
      );
      setAccountManagementMessage(
        data?.message ||
        "Password reset email sent.",
        "success"
      );
    }
  });
}

function setupAccountManagement() {
  if (accountManagementState.initialized) return;
  accountManagementState.initialized = true;

  $all("[data-account-role]").forEach(button => {
    button.addEventListener("click", async () => {
      accountManagementState.role =
        button.dataset.accountRole;
      $("#accountManagementSearch").value = "";
      $("#accountManagementStatus").value = "";
      syncAccountManagementRole();
      await loadManagedAccounts();
    });
    button.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const tabs = $all("[data-account-role]");
      const current = tabs.indexOf(button);
      const next = event.key === "Home" ? 0
        : event.key === "End" ? tabs.length - 1
          : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      tabs[next]?.focus();
      tabs[next]?.click();
    });
  });

  $("#accountCreateButton")?.addEventListener(
    "click",
    () => openAccountEditor()
  );
  $("#accountManagementApply")?.addEventListener(
    "click",
    loadManagedAccounts
  );
  $("#accountManagementReset")?.addEventListener(
    "click",
    async () => {
      $("#accountManagementSearch").value = "";
      $("#accountManagementStatus").value = "";
      await loadManagedAccounts();
    }
  );
  $("#accountManagementSearch")?.addEventListener(
    "keydown",
    event => {
      if (event.key === "Enter") {
        event.preventDefault();
        loadManagedAccounts();
      }
    }
  );
  $("#accountEditorForm")?.addEventListener(
    "submit",
    submitAccountEditor
  );
  $("#accountEditorClose")?.addEventListener(
    "click",
    closeAccountEditor
  );
  $("#accountEditorCancel")?.addEventListener(
    "click",
    closeAccountEditor
  );
  $("#accountEditorModal")?.addEventListener(
    "click",
    event => {
      if (event.target.id === "accountEditorModal") {
        closeAccountEditor();
      }
    }
  );
  $("#accountManagementBody")?.addEventListener(
    "click",
    event => {
      const edit = event.target.closest(
        "[data-account-edit]"
      );
      const reset = event.target.closest(
        "[data-account-reset]"
      );
      const status = event.target.closest(
        "[data-account-status]"
      );

      if (edit) {
        openAccountEditor(
          managedAccountById(edit.dataset.accountEdit)
        );
      } else if (reset) {
        requestManagedAccountReset(
          managedAccountById(reset.dataset.accountReset)
        );
      } else if (status) {
        requestManagedAccountStatus(
          managedAccountById(status.dataset.accountStatus),
          status.dataset.nextStatus
        );
      }
    }
  );

  syncAccountManagementRole();
}
