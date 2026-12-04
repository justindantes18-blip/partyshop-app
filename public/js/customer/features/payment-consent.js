
let checkoutConsentPromise = null;

function requestCheckoutPaymentConsent() {
  if (checkoutConsentPromise) return checkoutConsentPromise;
  const composition = getCheckoutComposition(getActiveCheckoutCart());
  const totals = getCheckoutPaymentBreakdown({
    bookingSubtotal: getBookingCartSubtotal(composition.bookingItems),
    salesSubtotal: getBookingCartSubtotal(composition.saleItems),
    additionalCharges: composition.hasBookingItems ? getCheckoutAddonsTotal(getSelectedCheckoutAddons()) +
      (getActiveDirectPackageBooking() ? Number(collectCheckoutPackageConfiguration().additionalTotal || 0) : 0) : 0,
    paymentPlan: composition.mode === "sale" ? "full" : getSelectedBookingPaymentPlan()
  });
  const label = composition.mode === "combined" ? "Booking & Shop Items" : composition.mode === "sale" ? "Shop Items" : "Event Booking";
  checkoutConsentPromise = showBeforeYouPayDialog({
    label,
    totals,
    terms: renderCheckoutPaymentTerms({
      combined: composition.mode === "combined",
      shopOnly: composition.mode === "sale",
      includeRefundPolicy: false
    }),
    rental: composition.hasRentals
  }).finally(() => { checkoutConsentPromise = null; });
  return checkoutConsentPromise;
}

function showBeforeYouPayDialog({ label, totals, terms, rental = false }) {
  const previousFocus = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "before-pay-dialog";
  dialog.setAttribute("aria-labelledby", "before-pay-title");
  dialog.setAttribute("aria-describedby", "before-pay-description");
  dialog.innerHTML = `<h2 id="before-pay-title">Before You Pay</h2>
    <p id="before-pay-description">Please review these important conditions before proceeding to payment.</p>
    <dl class="before-pay-totals"><div><dt>Transaction</dt><dd>${escHtml(label)}</dd></div>
    <div><dt>Total</dt><dd>${formatPesoHtml(totals.totalOrderValue)}</dd></div>
    <div><dt>Due now</dt><dd>${formatPesoHtml(totals.requiredPaymentNow)}</dd></div>
    <div><dt>Remaining balance</dt><dd>${formatPesoHtml(totals.remainingBookingBalance)}</dd></div></dl>
    ${terms}
    <aside class="before-pay-refund-policy" aria-label="Refund request policy"><strong>Refund requests</strong><p>${escHtml(PartyShopPaymentPolicy.refundText)}</p></aside>
    ${rental ? '<p class="before-pay-rental-note">Review the rental dates, return schedule, and selected return method. Contact PartyShop for any questions about returns, damage, or missing items before paying.</p>' : ""}
    <label class="before-pay-agreement" for="before-pay-agree"><input type="checkbox" id="before-pay-agree" autocomplete="off"><span>I have reviewed and agree to the conditions shown above.</span></label>
    <div class="before-pay-actions"><button type="button" class="btn btn-outline" data-consent-back>Back to Review</button>
    <button type="button" class="btn btn-primary" data-consent-confirm disabled>Agree &amp; Continue to PayMongo</button></div>`;
  document.body.append(dialog);
  return new Promise(resolve => {
    let settled = false;
    const checkbox = dialog.querySelector("input");
    const confirm = dialog.querySelector("[data-consent-confirm]");
    checkbox.checked = false;
    confirm.disabled = true;
    const finish = accepted => {
      if (settled) return;
      settled = true;
      checkbox.checked = false;
      confirm.disabled = true;
      dialog.close();
      dialog.remove();
      if (previousFocus?.isConnected) previousFocus.focus();
      resolve(accepted);
    };
    checkbox.addEventListener("change", () => { confirm.disabled = !checkbox.checked; });
    confirm.addEventListener("click", () => {
      if (checkbox.checked && !confirm.disabled) {
        confirm.disabled = true;
        finish(true);
      }
    });
    dialog.querySelector("[data-consent-back]").addEventListener("click", () => finish(false));
    dialog.addEventListener("cancel", event => { event.preventDefault(); finish(false); });
    dialog.showModal();
    dialog.querySelector("[data-consent-back]").focus();
  });
}
