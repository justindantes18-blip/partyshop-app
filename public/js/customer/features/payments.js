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

function handleCheckoutApiFailure(response, data = {}, context = "checkout") {
  if (handleCustomerUnauthorizedResponse(response)) return true;
  if (data.code === "CHECKOUT_PROCESSING") {
    checkoutWizardState.retryDisabledUntil = Date.now() + 2000;
    showCustomAlert("Your checkout is still being prepared.", "Checkout in progress");
    return true;
  }
  if (data.code === "CHECKOUT_ATTEMPT_MISMATCH") {
    routeCheckoutToServerReview(data);
    showCustomAlert("Your checkout details changed. Please review the checkout again. Your entered details were kept.", "Review checkout");
    return true;
  }
  if (["CHECKOUT_REVIEW_REQUIRED", "CHECKOUT_TOTAL_CHANGED"].includes(data.code)) {
    const target = routeCheckoutToServerReview(data);
    renderCustomerCheckout().then(() => {
      renderCheckoutFinalReview();
      updateCheckoutProgressState();
      if (target.fieldId) showCheckoutValidationError(data.message || "Please review this field.", target.fieldId);
    }).catch(error => console.error("Checkout review refresh failed:", error));
    const fallback = data.code === "CHECKOUT_TOTAL_CHANGED"
      ? "Booking pricing changed. Please review your checkout before paying."
      : "Some booking items or services are no longer available. Please review your checkout.";
    showCustomAlert(`${data.message || fallback} Your entered details were kept.`, "Review checkout");
    return true;
  }
  const isPaymentProviderFailure = context === "payment_provider" && response.status >= 500;
  const message = isPaymentProviderFailure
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

function canRedirectToPreparedCheckout(data = {}, mode = checkoutWizardState.mode, options = {}) {
  if (!isValidTrustedCheckoutUrl(data.checkout_url) || !data.trusted_totals || !hasRequiredCheckoutRecords(data, mode)) {
    return false;
  }
  const serverRequiredNow = Number(data.trusted_totals?.payment_required_now);
  if (!Number.isFinite(serverRequiredNow) || serverRequiredNow <= 0) {
    return false;
  }
  const expectedPaymentNow = options?.expectedPaymentNow !== undefined
    ? Number(options.expectedPaymentNow)
    : (typeof buildCurrentReviewedCheckoutSnapshot === "function"
      ? Number(buildCurrentReviewedCheckoutSnapshot()?.totals?.payment_required_now)
      : NaN);
  if (Number.isFinite(expectedPaymentNow) && expectedPaymentNow > 0 && Math.abs(serverRequiredNow - expectedPaymentNow) >= 0.01) {
    data.amountMismatch = {
      reviewed: Math.round(expectedPaymentNow * 100) / 100,
      provider: Math.round(serverRequiredNow * 100) / 100
    };
    return false;
  }
  return true;
}

function getCheckoutPaymentBreakdown({ bookingSubtotal = 0, salesSubtotal = 0, additionalCharges = 0, paymentPlan = getSelectedBookingPaymentPlan() } = {}) {
  const bookingPaymentBase = Number(bookingSubtotal || 0) + Number(additionalCharges || 0);
  const salesPaymentBase = Number(salesSubtotal || 0);
  const roundMoney = value => Number(value.toFixed(2));
  const totalOrderValue = roundMoney(bookingPaymentBase + salesPaymentBase);
  const normalizedPlan = normalizeBookingPaymentPlan(paymentPlan);
  const paymentLabel = bookingPaymentBase > 0
    ? normalizedPlan === "full" ? "Full Payment" : "50% Downpayment"
    : "Full Payment";
  const requiredPaymentNow = normalizedPlan === "full" ? totalOrderValue : roundMoney(totalOrderValue * 0.50);
  const bookingRequiredNow = totalOrderValue > 0
    ? roundMoney(requiredPaymentNow * (bookingPaymentBase / totalOrderValue))
    : 0;
  const salesRequiredNow = roundMoney(Math.max(0, requiredPaymentNow - bookingRequiredNow));
  const remainingBookingBalance = roundMoney(Math.max(0, totalOrderValue - requiredPaymentNow));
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

let remainingBalanceSubmissionPromise = null;
function startCustomerRemainingBalancePayment(bookingId) {
  if (remainingBalanceSubmissionPromise) return remainingBalanceSubmissionPromise;
  remainingBalanceSubmissionPromise = submitCustomerRemainingBalancePayment(bookingId)
    .finally(() => { remainingBalanceSubmissionPromise = null; });
  return remainingBalanceSubmissionPromise;
}
async function submitCustomerRemainingBalancePayment(bookingId) {
  const booking = findCustomerBookingById(bookingId);
  if (!booking) {
    showCustomAlert('Booking not found.', 'Error');
    return;
  }

  if (!(booking.balance > 0) || booking.status === 'cancelled') {
    showCustomAlert('This booking does not have a payable remaining balance.', 'Notice');
    return;
  }

  if (!await showBeforeYouPayDialog({
    label: 'Remaining Booking Balance',
    totals: { totalOrderValue: Number(booking.amount || booking.total_amount || 0), requiredPaymentNow: Number(booking.balance), remainingBookingBalance: 0 },
    terms: '<p>This payment settles the remaining booking balance after PayMongo confirms payment. Review your booking details before continuing.</p>'
  })) return;
  try {
    const payRes = await fetch('/api/paymongo/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        booking_id: booking.booking_id,
        payment_type: 'remaining_balance',
        agreed_terms: true,
        consent_version: PartyShopPaymentPolicy.version,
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
        if (booking && ["partial", "paid"].includes(String(booking.payment_status || "").toLowerCase())) return booking;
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
              data-csp-click="closeAlertThen:openCustomerBookingNotification" data-csp-arg-0="${Number(checkout.booking_id)}" data-csp-arg-0-kind="string"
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
              data-csp-click="closeAlertThen:openCustomerBookingNotification" data-csp-arg-0="${Number(checkout.booking_id)}" data-csp-arg-0-kind="string"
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
                    data-csp-click="closeAlertThen:openCustomerBookingNotification" data-csp-arg-0="${Number(checkout.booking_id)}" data-csp-arg-0-kind="string"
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

let paymentReturnPromise = null;
function handlePaymongoReturn({ interrupted = false } = {}) {
  if (paymentReturnPromise) return paymentReturnPromise;
  const params = new URLSearchParams(window.location.search);
  const pending = getPendingCustomerCheckout();
  if (!getLoggedInCustomer()?.id || (!pending && !interrupted && params.get("view") !== "checkout")) return;
  if (!pending && !params.get("checkout_group_id")) return;
  if (interrupted && !params.get("payreturn") && pending?.selection_modified_since_save) return;
  paymentReturnPromise = (async () => {
    let verified = null;
    let verificationFailed = false;
    try {
      if (pending?.checkout_attempt_key) {
        const status = await readCustomerCheckoutAttempt(pending.checkout_attempt_key);
        if (status?.already_paid) verified = { ...pending, ...status };
      }
      const groupId = pending ? pending.checkout_group_id : params.get("checkout_group_id");
      if (!verified && groupId) {
        verified = await verifyCombinedCheckoutPayment(groupId);
      } else if (!verified && pending) verified = await verifyStandaloneCheckoutPayment(pending, 1);
    } catch { verificationFailed = true; }
    if (verified) {
      if (pending) removeCompletedCheckoutLines(pending);
      hostReferenceFiles.clear();
      clearPendingCustomerCheckout();
      clearCheckoutAttemptMetadata();
      await updateCartUI();
      custNav("dashboard");
      showCheckoutCompleteConfirmation({ ...pending, ...verified });
    } else {
      restorePendingCheckoutCart(pending);
      await updateCartUI();
      custNav("checkout");
      showCustomAlert(verificationFailed
        ? "Payment status could not be checked. Your checkout details are restored. Retry verification before paying again."
        : "Payment has not yet been confirmed. Your checkout details are restored. We will check the existing attempt before continuing to PayMongo.",
      "Payment Not Completed");
    }

    window.history.replaceState({}, document.title, window.location.origin + window.location.pathname);
  })().finally(() => { paymentReturnPromise = null; });
  return paymentReturnPromise;
}
