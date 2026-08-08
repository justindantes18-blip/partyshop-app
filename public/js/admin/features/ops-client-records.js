// Shared operational customer records, drawer, and history presentation.

async function loadCustomers() {
  const data = await fetchFirstAvailable([API.customers], []);
  appState.data.customers = asArray(data);
  renderCustomers();
  return appState.data.customers;
}

function renderCustomers() {
  const customers = appState.data.customers;
  populateSelect("customerTypeFilter", customers.map((c) => firstValue(c, ["customer_type", "type"])), "All Types");
  populateSelect("customerStatusFilter", customers.map((c) => firstValue(c, ["status"])), "All Statuses");
  populateSelect("customerEventFilter", customers.map((c) => firstValue(c, ["preferred_event_type", "event_type"])), "All Preferences");

  setText("customerTotal", formatCount(customers.length));
  setText("customerActive", formatCount(customers.filter((c) => Number(firstValue(c, ["bookings", "total_bookings"], 0)) > 0).length));
  setText("customerReturning", formatCount(customers.filter((c) => Number(firstValue(c, ["bookings", "total_bookings"], 0)) > 1).length));
  setText("customerUpcoming", formatCount(customers.filter((c) => firstValue(c, ["upcoming_event", "next_event_date"], "")).length));

  const query = $("#customerSearch")?.value || "";
  const typeFilter = $("#customerTypeFilter")?.value || "";
  const statusFilter = $("#customerStatusFilter")?.value || "";
  const activityFilter = $("#customerActivityFilter")?.value || "";
  const eventFilter = $("#customerEventFilter")?.value || "";
  const filtered = customers.filter((c) => {
    const totalBookings = Number(firstValue(c, ["bookings", "total_bookings"], 0));
    if (!filterValueMatches(firstValue(c, ["customer_type", "type"]), typeFilter)) return false;
    if (!filterValueMatches(firstValue(c, ["status"]), statusFilter)) return false;
    if (!filterValueMatches(firstValue(c, ["preferred_event_type", "event_type"]), eventFilter)) return false;
    if (activityFilter === "active" && totalBookings <= 0) return false;
    if (activityFilter === "none" && totalBookings > 0) return false;
    if (activityFilter === "returning" && totalBookings <= 1) return false;
    return textMatches(c, query, ["name", "full_name", "customer_name", "email", "email_address", "phone", "contact_number", "mobile_number", "customer_code", "address"]);
  });

  const body = $("#customersBody");
  if (!body) return;
  body.innerHTML = filtered.length ? filtered.map((c) => {
    const id = firstValue(c, ["id", "customer_id", "user_id"], "");
    const name = firstValue(c, ["name", "full_name", "customer_name"], "Customer");
    return `<tr class="customer-row" data-customer-id="${esc(id)}">
      <td><div class="item-cell"><span class="avatar small">${esc(String(name).charAt(0).toUpperCase())}</span><div><strong>${esc(name)}</strong><small>${esc(firstValue(c, ["customer_type", "type"], "Customer"))}</small></div></div></td>
      <td>${esc(firstValue(c, ["phone", "contact_number", "mobile_number"], "—"))}</td>
      <td>${esc(firstValue(c, ["email", "email_address"], "—"))}</td>
      <td>${formatCount(firstValue(c, ["total_bookings", "bookings"], 0))}</td>
      <td>${formatPeso(firstValue(c, ["total_spent", "spent"], 0))}</td>
      <td>${esc(formatDate(firstValue(c, ["last_booking_date", "last_booking"], "")))}</td>
      <td>${esc(formatDate(firstValue(c, ["upcoming_event_date", "upcoming_event", "next_event_date"], "")))}</td>
      <td>${badge(firstValue(c, ["status"], Number(firstValue(c, ["total_bookings", "bookings"], 0)) > 0 ? "Active" : "New"))}</td>
    </tr>`;
  }).join("") : emptyRow(8, "customers", customers.length ? "filtered" : "empty");
}

function setupCustomerDrawer() {
  const drawer = $("#customerDrawer");
  $("#customersBody")?.addEventListener("click", async (event) => {
    const row = event.target.closest(".customer-row");
    if (!row) return;
    await openCustomerDrawer(row.dataset.customerId);
  });
  $("#customerDrawerClose")?.addEventListener("click", closeCustomerDrawer);
  $("#drawerCloseBottom")?.addEventListener("click", closeCustomerDrawer);
  drawer?.addEventListener("click", (event) => { if (event.target === drawer) closeCustomerDrawer(); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeCustomerDrawer(); });
}

async function openCustomerDrawer(customerId) {
  const drawer = $("#customerDrawer");
  const customer = appState.data.customers.find((c) => String(firstValue(c, ["id", "customer_id", "user_id"])) === String(customerId)) || {};
  const name = firstValue(customer, ["name", "full_name", "customer_name"], "Customer");
  setText("drawerAvatar", String(name).charAt(0).toUpperCase());
  setText("drawerName", name);
  setText("drawerPhone", firstValue(customer, ["phone", "contact_number", "mobile_number"], "—"));
  setText("drawerEmail", firstValue(customer, ["email", "email_address"], "—"));
  setText("drawerAddress", firstValue(customer, ["address", "location"], "—"));
  setText("drawerBookings", formatCount(firstValue(customer, ["total_bookings", "bookings"], 0)));
  setText("drawerSpent", formatPeso(firstValue(customer, ["total_spent", "spent"], 0)));
  setText("drawerFirst", formatDate(firstValue(customer, ["first_booking", "first_booking_date", "created_at"], "")));
  setText("drawerLast", formatDate(firstValue(customer, ["last_booking_date", "last_booking"], "")));
  setText("drawerUpcoming", formatDate(firstValue(customer, ["upcoming_event_date", "upcoming_event", "next_event_date"], "")));
  setText("drawerNotes", firstValue(customer, ["notes", "remarks"], "—"));
  $("#drawerHistory").innerHTML = `<p class="muted-text">Loading booking history...</p>`;
  $("#drawerSalesHistory").innerHTML = `<p class="muted-text">Loading sales order history...</p>`;
  drawer?.classList.add("is-open");
  drawer?.setAttribute("aria-hidden", "false");
  syncAdminModalScrollLock();

  const [bookings, orders] = await Promise.all([
    fetchFirstAvailable([API.customerBookings(customerId)], []),
    fetchFirstAvailable([API.customerSalesOrders(customerId)], []),
  ]);
  renderCustomerHistory(asArray(bookings), asArray(orders));
}

function renderCustomerHistory(bookings, orders) {
  const bookingBox = $("#drawerHistory");
  if (bookingBox) bookingBox.innerHTML = bookings.length ? bookings.map((b) => `<article><div><strong class="code">${esc(getBookingCode(b))}</strong><span>${esc(firstValue(b, ["event_type", "type"], "Event"))} - ${esc(firstValue(b, ["package_name"], "—"))}</span></div><div><small>${esc(formatDate(firstValue(b, ["event_date", "date"])))}</small><strong>${formatPeso(getBookingAmount(b))}</strong>${badge(firstValue(b, ["status", "booking_status"], "—"))}</div></article>`).join("") : `<p class="muted-text">No booking history available.</p>`;

  const orderBox = $("#drawerSalesHistory");
  if (orderBox) orderBox.innerHTML = orders.length ? orders.map((o) => `<article><div><strong class="code">${esc(firstValue(o, ["order_no", "sales_order_no", "id"], "—"))}</strong><span>${esc(firstValue(o, ["items", "item_names", "summary"], "Sales Order"))}</span></div><div><small>${esc(formatDate(firstValue(o, ["created_at", "date"])))}</small><strong>${formatPeso(firstValue(o, ["total_amount", "total", "amount"], 0))}</strong>${badge(firstValue(o, ["status", "payment_status"], "—"))}</div></article>`).join("") : `<p class="muted-text">No sales order history available.</p>`;
}

function closeCustomerDrawer() {
  const drawer = $("#customerDrawer");
  drawer?.classList.remove("is-open");
  drawer?.setAttribute("aria-hidden", "true");
  syncAdminModalScrollLock();
}
