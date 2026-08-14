async function parseCheckoutApiResponse(response) {
  const body = await response.text();
  if (!body.trim()) return {};

  const contentType = String(response.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/json")) {
    console.warn("Checkout API returned a non-JSON response.", body.slice(0, 120).replace(/\s+/g, " "));
    return { invalidResponse: true, message: "The server returned an unexpected response. Please try again." };
  }

  try {
    return JSON.parse(body);
  } catch {
    console.warn("Checkout API returned malformed JSON.", body.slice(0, 120).replace(/\s+/g, " "));
    return { invalidResponse: true, message: "The server returned an unexpected response. Please try again." };
  }
}

function clearCheckoutAttemptMetadata() {
  try {
    sessionStorage.removeItem(ACTIVE_CHECKOUT_ATTEMPT_KEY);
    sessionStorage.removeItem(ACTIVE_CHECKOUT_ATTEMPT_MODE_KEY);
    sessionStorage.removeItem(ACTIVE_CHECKOUT_ATTEMPT_SIGNATURE_KEY);
    sessionStorage.removeItem(ACTIVE_CHECKOUT_ATTEMPT_CUSTOMER_KEY);
  } catch {}
  checkoutWizardState.attemptKey = "";
  checkoutWizardState.attemptNeedsReset = false;
  checkoutWizardState.retryDisabledUntil = 0;
}

function handleAlreadyPaidCheckout(data = {}) {
  const selection = resolveActiveCheckoutSelection();
  const completedSelection = {
    cart_snapshot: selection.directPackage ? [] : selection.items,
    direct_package: selection.directPackage
  };
  removeCompletedCheckoutLines(completedSelection);
  clearPendingCustomerCheckout();
  clearCheckoutAttemptMetadata();
  updateCartUI();
  showCheckoutCompleteConfirmation(data);
}

function handleCheckoutApiFailure(response, data = {}) {
  if (handleCustomerUnauthorizedResponse(response)) return true;
  if (data.code === "CHECKOUT_PROCESSING") {
    checkoutWizardState.retryDisabledUntil = Date.now() + 2000;
    showCustomAlert("Your checkout is still being prepared.", "Checkout in progress");
    return true;
  }
  if (data.code === "CHECKOUT_ATTEMPT_MISMATCH") {
    checkoutWizardState.attemptNeedsReset = true;
    checkoutWizardState.highestCompletedStep = Math.max(checkoutWizardState.highestCompletedStep, checkoutWizardState.currentStep);
    goToCheckoutWizardStep(1);
    showCustomAlert("Your checkout details changed. Please review the checkout again.", "Review checkout");
    return true;
  }
  if (["CHECKOUT_REVIEW_REQUIRED", "CHECKOUT_TOTAL_CHANGED"].includes(data.code)) {
    checkoutWizardState.attemptNeedsReset = true;
    checkoutWizardState.highestCompletedStep = Math.max(checkoutWizardState.highestCompletedStep, checkoutWizardState.currentStep);
    goToCheckoutWizardStep(1);
    renderCustomerCheckout().then(() => {
      renderCheckoutFinalReview();
      updateCheckoutProgressState();
    }).catch(error => console.error("Checkout review refresh failed:", error));
    const fallback = data.code === "CHECKOUT_TOTAL_CHANGED"
      ? "Booking pricing changed. Please review your checkout before paying."
      : "Some booking items or services are no longer available. Please review your checkout.";
    showCustomAlert(data.message || fallback, "Review checkout");
    return true;
  }
  const message = response.status >= 500
    ? "The payment provider is unavailable right now. Please try again."
    : data.message || data.error || "Unable to prepare checkout. Please review your selections.";
  const normalizedMessage = String(message || "").toLowerCase();
  const title = normalizedMessage.includes("catering guest")
    ? "Check Catering Guest Count"
    : normalizedMessage.includes("event type")
      || normalizedMessage.includes("supported event")
      ? "Check Event Type"
      : normalizedMessage.includes("booking item")
      || normalizedMessage.includes("eligible item")
      ? "Review Booking Items"
      : normalizedMessage.includes("available")
        ? "Availability Check Failed"
        : "Checkout unavailable";
  showCustomAlert(message, title);
  return true;
}

function hasRequiredCheckoutRecords(data = {}, mode = checkoutWizardState.mode) {
  if (mode === "combined") return Boolean(data.checkout_group_id && (data.booking_id || data.sales_order_id));
  if (mode === "sale") return Boolean(data.sales_order_id || data.order_id);
  return Boolean(data.booking_id);
}

function isValidTrustedCheckoutUrl(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function canRedirectToPreparedCheckout(data = {}, mode = checkoutWizardState.mode) {
  return Boolean(
    isValidTrustedCheckoutUrl(data.checkout_url) &&
    data.trusted_totals &&
    hasRequiredCheckoutRecords(data, mode)
  );
}

function getCheckoutPaymentBreakdown({ bookingSubtotal = 0, salesSubtotal = 0, additionalCharges = 0, paymentPlan = getSelectedBookingPaymentPlan() } = {}) {
  const bookingPaymentBase = Number(bookingSubtotal || 0) + Number(additionalCharges || 0);
  const salesPaymentBase = Number(salesSubtotal || 0);
  const totalOrderValue = bookingPaymentBase + salesPaymentBase;
  const normalizedPlan = normalizeBookingPaymentPlan(paymentPlan);
  const paymentLabel = bookingPaymentBase > 0
    ? normalizedPlan === "full" ? "Full Payment" : "50% Downpayment"
    : "Full Payment";
  const requiredPaymentNow = normalizedPlan === "full" ? totalOrderValue : totalOrderValue * 0.50;
  const bookingRequiredNow = totalOrderValue > 0
    ? requiredPaymentNow * (bookingPaymentBase / totalOrderValue)
    : 0;
  const salesRequiredNow = Math.max(0, requiredPaymentNow - bookingRequiredNow);
  const remainingBookingBalance = Math.max(0, totalOrderValue - requiredPaymentNow);
  return {
    paymentLabel,
    bookingRequiredNow,
    salesRequiredNow,
    requiredPaymentNow,
    remainingBookingBalance,
    totalOrderValue,
    requiredNow: requiredPaymentNow,
    remainingBalance: remainingBookingBalance
  };
}

async function startCustomerRemainingBalancePayment(bookingId) {
  const booking = findCustomerBookingById(bookingId);
  if (!booking) {
    showCustomAlert('Booking not found.', 'Error');
    return;
  }

  if (!(booking.balance > 0) || booking.status === 'cancelled') {
    showCustomAlert('This booking does not have a payable remaining balance.', 'Notice');
    return;
  }

  try {
    const payRes = await fetch('/api/paymongo/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        booking_id: booking.booking_id,
        payment_type: 'remaining_balance',
        amount: Number(booking.balance || 0)
      })
    });

    const payData = await payRes.json();
    if (!payRes.ok) {
      if (handleCustomerUnauthorizedResponse(payRes)) return;
      showCustomAlert(payData.message || payData.error || 'Failed to start payment.', 'Error');
      return;
    }
    if (!isValidTrustedCheckoutUrl(payData.checkout_url)) {
      showCustomAlert("The payment provider did not return a valid checkout session.", "Checkout unavailable");
      return;
    }

    window.location.href = payData.checkout_url;
  } catch (error) {
    console.error(error);
    showCustomAlert('Unable to connect to the server.', 'Error');
  }
}

function waitForCheckoutStatus(delayMs) {
  return new Promise(resolve => setTimeout(resolve, delayMs));
}

async function verifyCombinedCheckoutPayment(checkoutGroupId, attempts = 6) {
  const customer = getLoggedInCustomer();
  if (!customer?.id || !checkoutGroupId) return null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (!customerProtectedRequestsEnabled || customerUnauthorizedHandled) return null;
    try {
      const response = await fetch(`/api/combined-checkout/${encodeURIComponent(checkoutGroupId)}/status`);
      const data = await response.json().catch(() => ({}));
      if (handleCustomerUnauthorizedResponse(response)) return null;
      if (response.ok && (data.paid || data.payment_received)) return data;
      if (!response.ok && response.status !== 404) console.error("Combined checkout verification failed:", data);
    } catch (error) {
      console.error("Combined checkout verification failed:", error);
    }
    if (attempt < attempts - 1) await waitForCheckoutStatus(1000);
  }
  return null;
}

async function verifyStandaloneCheckoutPayment(pending, attempts = 5) {
  const customer = getLoggedInCustomer();
  if (!pending || !customer?.id) return null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (!customerProtectedRequestsEnabled || customerUnauthorizedHandled) return null;
    try {
      if (pending.mode === "booking" && pending.booking_id) {
        const bookings = await syncCustomerBookingsFromServer();
        const booking = bookings.find(item => Number(item.booking_id || 0) === Number(pending.booking_id));
        if (booking && !["unpaid", "awaiting_payment"].includes(String(booking.payment_status || "").toLowerCase())) return booking;
      }
      if (pending.mode === "sale" && pending.sales_order_id) {
        const response = await fetch("/api/customer-sales-orders");
        const data = await response.json().catch(() => ({}));
        if (handleCustomerUnauthorizedResponse(response)) return null;
        const order = (Array.isArray(data.orders) ? data.orders : []).find(item => Number(item.id || item.sales_order_id || 0) === Number(pending.sales_order_id));
        if (response.ok && order && String(order.payment_status || "").toLowerCase() === "paid") return order;
      }
    } catch (error) {
      console.error("Checkout verification failed:", error);
    }
    if (attempt < attempts - 1) await waitForCheckoutStatus(1000);
  }
  return null;
}

function showCheckoutCompleteConfirmation(checkout = {}) {
  const totals = checkout.trusted_totals || {};
  const bookingCode =
    checkout.booking_code || "Pending assignment";
  const orderCode =
    checkout.order_code || "Pending assignment";

  const isCustomPackage =
    checkout.is_custom_package === true &&
    checkout.booking_origin === "custom_package_builder";

  const isCombinedCheckout = Boolean(
    Number(checkout.booking_id || 0) > 0 &&
    Number(checkout.sales_order_id || 0) > 0
  );

  const transactionSections =
    isCombinedCheckout
      ? `
        <section>
          <span>${isCustomPackage ? "Custom Package" : "Combined Booking"}</span>
          <strong>${escHtml(bookingCode)}</strong>
          <small>Includes Shop Items</small>

          <div class="checkout-complete-actions">
            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-csp-click="closeAlertThen:custNav" data-csp-arg-0="bookings" data-csp-arg-0-kind="string"
            >
              ${isCustomPackage ? "View Custom Package" : "View Booking"}
            </button>

            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-csp-click="closeAlertThen:openCustomerBookingReceipt" data-csp-arg-0="${Number(checkout.booking_id)}" data-csp-arg-0-kind="string"
            >
              View Combined Receipt
            </button>
          </div>
        </section>
      `
      : isCustomPackage && checkout.booking_id
      ? `
        <section>
          <span>Custom Package</span>
          <strong>${escHtml(bookingCode)}</strong>

          <div class="checkout-complete-actions">
            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-csp-click="closeAlertThen:custNav" data-csp-arg-0="bookings" data-csp-arg-0-kind="string"
            >
              View Custom Package
            </button>

            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-csp-click="closeAlertThen:openCustomerBookingReceipt" data-csp-arg-0="${Number(checkout.booking_id)}" data-csp-arg-0-kind="string"
            >
              View Receipt
            </button>
          </div>
        </section>
      `
      : `
        ${
          checkout.booking_id
            ? `
              <section>
                <span>Booking</span>
                <strong>${escHtml(bookingCode)}</strong>

                <div class="checkout-complete-actions">
                  <button
                    type="button"
                    class="btn btn-outline btn-sm"
                    data-csp-click="closeAlertThen:custNav" data-csp-arg-0="bookings" data-csp-arg-0-kind="string"
                  >
                    View Booking
                  </button>

                  <button
                    type="button"
                    class="btn btn-outline btn-sm"
                    data-csp-click="closeAlertThen:openCustomerBookingReceipt" data-csp-arg-0="${Number(checkout.booking_id)}" data-csp-arg-0-kind="string"
                  >
                    View Receipt
                  </button>
                </div>
              </section>
            `
            : ""
        }

        ${
          checkout.sales_order_id
            ? `
              <section>
                <span>Shop Order</span>
                <strong>${escHtml(orderCode)}</strong>

                <div class="checkout-complete-actions">
                  <button
                    type="button"
                    class="btn btn-outline btn-sm"
                    data-csp-click="closeAlertThen:custNav" data-csp-arg-0="orders" data-csp-arg-0-kind="string"
                  >
                    View Order
                  </button>

                  <button
                    type="button"
                    class="btn btn-outline btn-sm"
                    data-csp-click="closeAlertThen:openCustomerSalesReceipt" data-csp-arg-0="${Number(checkout.sales_order_id)}" data-csp-arg-0-kind="string"
                  >
                    View Receipt
                  </button>
                </div>
              </section>
            `
            : ""
        }
      `;

  showCustomAlert(`
    <div class="checkout-complete-summary">

      <p>
        ${
          isCustomPackage
            ? "Your Custom Package payment was successful."
            : isCombinedCheckout
              ? "Your combined booking payment was successful."
              : "Your booking/order is being confirmed."
        }
      </p>

      ${transactionSections}

      <section>
        <span>Amount Paid Now</span>
        <strong>
          ${formatPesoHtml(
            totals.payment_required_now || 0
          )}
        </strong>

        <small>
          Remaining balance:
          ${formatPesoHtml(
            totals.remaining_booking_balance || 0
          )}
        </small>
      </section>

    </div>
  `, "Payment successful", true);
}

function handlePaymongoReturn() {
  const params = new URLSearchParams(window.location.search);

  const view = params.get("view");
  const payreturn = params.get("payreturn");
  const bookingId = params.get("booking_id");
  const salesOrderId = params.get("sales_order_id");
  const checkoutGroupId = params.get("checkout_group_id");

  const loggedInUser = getLoggedInCustomer();

  if (!loggedInUser || loggedInUser.role !== "customer") return;
  if (view !== "checkout") return;

  if (typeof renderApp === "function") {
    renderApp();
  }

  setTimeout(async () => {
    let keepReturnUrlForVerification = false;
    if (payreturn === "cancel") {
      const pending = getPendingCustomerCheckout();
      restorePendingCheckoutCart(pending);
      await updateCartUI();
      custNav("checkout");
      const trustedTotals = pending?.trusted_totals || {};
      const paymentSummary = pending
        ? `<div class="payment-return-summary"><span>Payment due now: <strong>${formatPesoHtml(trustedTotals.payment_required_now || 0)}</strong></span>${Number(trustedTotals.remaining_booking_balance || 0) > 0 ? `<span>Remaining booking balance: <strong>${formatPesoHtml(trustedTotals.remaining_booking_balance)}</strong></span>` : ""}</div>`
        : "";
      showCustomAlert(
        `Payment was not completed. Your cart and checkout details are still available.${paymentSummary}<div class="payment-return-actions"><button type="button" class="btn btn-outline" data-csp-click="closeAlertThen:custNav" data-csp-arg-0="checkout" data-csp-arg-0-kind="string">Return to Checkout</button></div>`,
        "Payment was not completed",
        true
      );
    } else if (payreturn === "success") {
      const pending = getPendingCustomerCheckout();
      let verified = null;
      if (checkoutGroupId) verified = await verifyCombinedCheckoutPayment(checkoutGroupId);
      else if (pending) verified = await verifyStandaloneCheckoutPayment(pending);

      if (verified && (pending || checkoutGroupId)) {
        if (pending) removeCompletedCheckoutLines(pending);
        else {
          clearDirectCheckoutSelection();
          clearCheckoutSelectionSource();
        }
        hostReferenceFiles.clear();
        clearPendingCustomerCheckout();
        clearCheckoutAttemptMetadata();
        await updateCartUI();
        const confirmation = checkoutGroupId
          ? verified
          : {
              booking_id: pending.booking_id,
              booking_code: pending.booking_code,
              sales_order_id: pending.sales_order_id,
              order_code: pending.order_code,
              trusted_totals: pending.trusted_totals || {}
            };
        custNav("dashboard");
        showCheckoutCompleteConfirmation(confirmation);
      } else {
        keepReturnUrlForVerification = true;
        custNav(salesOrderId ? "orders" : bookingId ? "bookings" : "checkout");
        showCustomAlert(
          "Your payment is being verified. Your cart has been preserved while confirmation finishes.",
          "Payment verification in progress"
        );
      }
    }

    if (!keepReturnUrlForVerification) {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, document.title, cleanUrl);
    }
  }, 150);
}
