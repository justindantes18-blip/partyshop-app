

async function loadActivityLogs() {
  const scope = isSystemAdministrator()
    ? ($("#activityScopeFilter")?.value || "all")
    : "operational";
  const data = await fetchFirstAvailable([
    `${API.logs}?scope=${encodeURIComponent(scope)}`
  ], []);
  appState.data.logs = asArray(data?.logs || data);
  renderActivityLogs();
  return appState.data.logs;
}

function renderActivityLogs() {
  const logs = appState.data.logs;
  populateSelect("activityModuleFilter", logs.map((l) => firstValue(l, ["module", "entity", "area"])), "All Modules");
  populateSelect("activityActionFilter", logs.map((l) => firstValue(l, ["action_type", "action", "activity"])), "All Actions");
  const query = $("#activitySearch")?.value || "";
  const moduleFilter = $("#activityModuleFilter")?.value || "";
  const actionFilter = $("#activityActionFilter")?.value || "";
  const filtered = logs.filter((l) => {
    if (!filterValueMatches(firstValue(l, ["module", "entity", "area"]), moduleFilter)) return false;
    if (!filterValueMatches(firstValue(l, ["action_type", "action", "activity"]), actionFilter)) return false;
    return textMatches({ ...l, date_text: `${formatDate(firstValue(l, ["created_at", "date", "timestamp"]))} ${formatTime(firstValue(l, ["created_at", "time", "timestamp"]))}` }, query, ["staff_name", "admin_name", "user_name", "action_type", "action", "activity", "module", "entity", "area", "target_name", "details", "description", "created_at", "date", "timestamp", "date_text"]);
  });
  const body = $("#activityBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((l) => `<tr>
    <td>${esc(formatDate(firstValue(l, ["created_at", "date", "timestamp"])))}<br><small>${esc(formatTime(firstValue(l, ["created_at", "time", "timestamp"])))}</small></td>
    <td>${esc(firstValue(l, ["staff_name", "admin_name", "user_name"], "Management User"))}</td>
    <td>${esc(firstValue(l, ["action_type", "action", "activity"], "—"))}</td>
    <td>${esc(firstValue(l, ["module", "entity", "area"], "—"))}</td>
    <td>${esc(firstValue(l, ["details", "description", "message"], "—"))}</td>
    <td>${badge(firstValue(l, ["status"], "Recorded"))}</td>
  </tr>`).join("") : emptyRow(6, "activity logs", logs.length ? "filtered" : "empty");
}
