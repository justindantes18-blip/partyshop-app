(function initializeCustomerDeclarativeActions() {
  const directActions = Object.freeze({
    openCustomerRefundRequests: (...args) => openCustomerRefundRequests(...args),
    openCustomerRefundConversation: (...args) => openCustomerRefundConversation(...args),
    openCustomerRefundClaim: (...args) => openCustomerRefundClaim(...args),
    applyRentalFilters: (...args) => applyRentalFilters(...args),
    backToCustomerReceiptList: (...args) => backToCustomerReceiptList(...args),
    buildCustomPackageFromAI: (...args) => buildCustomPackageFromAI(...args),
    changeCheckoutAddonQty: (...args) => changeCheckoutAddonQty(...args),
    changePassword: (...args) => changePassword(...args),
    changeQty: (...args) => changeQty(...args),
    chatQuick: (...args) => chatQuick(...args),
    clearBudgetEstimator: (...args) => clearBudgetEstimator(...args),
    clearCustomPackageBuilder: (...args) => clearCustomPackageBuilder(...args),
    clearCustomerCart: (...args) => clearCustomerCart(...args),
    clearHostReference: (...args) => clearHostReference(...args),
    closeCartPanel: (...args) => closeCartPanel(...args),
    closeChatbot: (...args) => closeChatbot(...args),
    closeConfirm: (...args) => closeConfirm(...args),
    closeCustomAlert: (...args) => closeCustomAlert(...args),
    closeCustomPackageCompositionModal: (...args) => closeCustomPackageCompositionModal(...args),
    closeCustomRequestPanel: (...args) => closeCustomRequestPanel(...args),
    closeCustomerPackageDetail: (...args) => closeCustomerPackageDetail(...args),
    closeCustomerMediaLightbox: (...args) => closeCustomerMediaLightbox(...args),
    closeCustomerSidebar: (...args) => closeCustomerSidebar(...args),
    closeCustomerCustomRequestInfo: (...args) => closeCustomerCustomRequestInfo(...args),
    closeReferenceImageViewer: (...args) => closeReferenceImageViewer(...args),
    configureSelectedCustomPackagePlan: (...args) => configureSelectedCustomPackagePlan(...args),
    confirmLogout: (...args) => confirmLogout(...args),
    custNav: (...args) => custNav(...args),
    doForgotPassword: (...args) => doForgotPassword(...args),
    doLogin: (...args) => doLogin(...args),
    signInWithPasskey: (...args) => signInWithPasskey(...args),
    addCustomerPasskey: (...args) => addCustomerPasskey(...args),
    removeCustomerPasskey: (...args) => removeCustomerPasskey(...args),
    closeCustomerPasskeyReauth: (...args) => closeCustomerPasskeyReauth(...args),
    doResetPassword: (...args) => doResetPassword(...args),
    doSignup: (...args) => doSignup(...args),
    downloadCurrentCustomerMediaPhoto: (...args) => downloadCurrentCustomerMediaPhoto(...args),
    downloadCustomerMediaItem: (...args) => downloadCustomerMediaItem(...args),
    executeConfirmAction: (...args) => executeConfirmAction(...args),
    filterCustBookings: (...args) => filterCustBookings(...args),
    filterCustProd: (...args) => filterCustProd(...args),
    filterCustRentals: (...args) => filterCustRentals(...args),
    filterCustServices: (...args) => filterCustServices(...args),
    filterCustomerPackages: (...args) => filterCustomerPackages(...args),
    filterGuestPackages: (...args) => filterGuestPackages(...args),
    filterGuestProducts: (...args) => filterGuestProducts(...args),
    filterGuestRentals: (...args) => filterGuestRentals(...args),
    filterGuestServices: (...args) => filterGuestServices(...args),
    goBackToHome: (...args) => goBackToHome(...args),
    handleCustomerBookingsSearch: (...args) => handleCustomerBookingsSearch(...args),
    handleCustomerOrdersSearch: (...args) => handleCustomerOrdersSearch(...args),
    handleCustomerOrdersStatusFilter: (...args) => handleCustomerOrdersStatusFilter(...args),
    markAllNotifRead: (...args) => markAllNotifRead(...args),
    minimizeChatbot: (...args) => minimizeChatbot(...args),
    minimizeCustomRequestPanel: (...args) => minimizeCustomRequestPanel(...args),
    modifyCustomPackageFromAI: (...args) => modifyCustomPackageFromAI(...args),
    openBuilderFromBudgetEstimator: (...args) => openBuilderFromBudgetEstimator(...args),
    openCustomPackageComponentAlternatives: (...args) => openCustomPackageComponentAlternatives(...args),
    openCustomRequestPanel: (...args) => openCustomRequestPanel(...args),
    openCustomerCustomRequestInfo: (...args) => openCustomerCustomRequestInfo(...args),
    openCustomerBookingReceipt: (...args) => openCustomerBookingReceipt(...args),
    openCustomerBookingNotification: (...args) => openCustomerBookingNotification(...args),
    openCustomerCancelBookingPrompt: (...args) => openCustomerCancelBookingPrompt(...args),
    openCustomerPackageDetail: (...args) => openCustomerPackageDetail(...args),
    openCustomerMediaGallery: (...args) => openCustomerMediaGallery(...args),
    openCustomerMediaPhoto: (...args) => openCustomerMediaPhoto(...args),
    openCustomerSalesReceipt: (...args) => openCustomerSalesReceipt(...args),
    openCustomerSinglePaymentReceipt: (...args) => openCustomerSinglePaymentReceipt(...args),
    openNotification: (...args) => openNotification(...args),
    openReferenceImageViewer: (...args) => openReferenceImageViewer(...args),
    prepareCustomPackageCheckout: (...args) => prepareCustomPackageCheckout(...args),
    previewCustomerProfileImage: (...args) => previewCustomerProfileImage(...args),
    previewCustomerCustomRequestAttachment: (...args) => previewCustomerCustomRequestAttachment(...args),
    previewHostReference: (...args) => previewHostReference(...args),
    printCustomerBookingReceipt: (...args) => printCustomerBookingReceipt(...args),
    removeCheckoutAddon: (...args) => removeCheckoutAddon(...args),
    removeCustomPackageComponent: (...args) => removeCustomPackageComponent(...args),
    removeCustomerProfileImagePreview: (...args) => removeCustomerProfileImagePreview(...args),
    removeCustomerCustomRequestAttachment: (...args) => removeCustomerCustomRequestAttachment(...args),
    removeFromCart: (...args) => removeFromCart(...args),
    renderMessageDropdown: (...args) => renderMessageDropdown(...args),
    refreshCustomerMediaLinks: (...args) => refreshCustomerMediaLinks(...args),
    retryCustomerFlexibleAvailabilityPreview: (...args) => retryCustomerFlexibleAvailabilityPreview(...args),
    runBudgetEstimator: (...args) => runBudgetEstimator(...args),
    runCustomPackageQuickAction: (...args) => runCustomPackageQuickAction(...args),
    saveCustomPackageConfiguration: (...args) => saveCustomPackageConfiguration(...args),
    saveCustomerProfile: (...args) => saveCustomerProfile(...args),
    sendChat: (...args) => sendChat(...args),
    sendCustomChatMessage: (...args) => sendCustomChatMessage(...args),
    setCustomerServiceCategory: (...args) => setCustomerServiceCategory(...args),
    setTheme: (...args) => setTheme(...args),
    showCustomerMediaEvents: (...args) => showCustomerMediaEvents(...args),
    showAuthSection: (...args) => showAuthSection(...args),
    showSection: (...args) => showSection(...args),
    showToast: (...args) => showToast(...args),
    submitCustomPackageAlternative: (...args) => submitCustomPackageAlternative(...args),
    stepCustomerMediaPhoto: (...args) => stepCustomerMediaPhoto(...args),
    switchCustomerAiTab: (...args) => switchCustomerAiTab(...args),
    switchView: (...args) => switchView(...args),
    syncCateringServiceBookingSelections: (...args) => syncCateringServiceBookingSelections(...args),
    syncGenericServiceBookingSelections: (...args) => syncGenericServiceBookingSelections(...args),
    syncPackageDetailAddons: (...args) => syncPackageDetailAddons(...args),
    syncPhotographyServiceBookingSelections: (...args) => syncPhotographyServiceBookingSelections(...args),
    toggleCart: (...args) => toggleCart(...args),
    toggleChatbot: (...args) => toggleChatbot(...args),
    toggleCustomerChatRecording: (...args) => toggleCustomerChatRecording(...args),
    toggleCustomerSidebar: (...args) => toggleCustomerSidebar(...args),
    toggleCustomerAccountTheme: (...args) => toggleCustomerAccountTheme(...args),
    togglePublicTheme: (...args) => togglePublicTheme(...args),
    setCustomerDarkModeFromToggle: (...args) => setCustomerDarkModeFromToggle(...args),
    toggleGuestExplore: (...args) => toggleGuestExplore(...args),
    toggleGuestMobileNav: (...args) => toggleGuestMobileNav(...args),
    toggleMessageDrop: (...args) => toggleMessageDrop(...args),
    toggleNotif: (...args) => toggleNotif(...args),
    togglePassword: (...args) => togglePassword(...args),
    toggleProfileDrop: (...args) => toggleProfileDrop(...args),
    updateSelectedAddons: (...args) => updateSelectedAddons(...args),
    loadCustomerMediaPage: (...args) => loadCustomerMediaPage(...args)
  });

  function actionArguments(element) {
    const args = [];
    for (let index = 0; element.hasAttribute(`data-csp-arg-${index}-kind`); index += 1) {
      const kind = element.getAttribute(`data-csp-arg-${index}-kind`);
      const value = element.getAttribute(`data-csp-arg-${index}`) || "";
      if (kind === "element") args.push(element);
      else if (kind === "value") args.push(element.value);
      else if (kind === "number") args.push(Number(value));
      else if (kind === "source-value") args.push(document.getElementById(value)?.value || "");
      else if (kind === "product-detail-item") args.push(productDetailState.item);
      else args.push(value);
    }
    return args;
  }

  function runAction(action, element) {
    const args = actionArguments(element);

    if (action === "applyCustomPackageCompositionChange") {
      return applyCustomPackageCompositionChange({ componentKey: args[0], action: args[1] });
    }
    if (action === "clickElement") return document.getElementById(args[0])?.click();
    if (action === "focusElement") return document.getElementById(args[0])?.focus();
    if (action === "navigateCustomerAndCloseDrops") {
      custNav(args[0]);
      return closeAllDrops();
    }
    if (action === "sanitizeCustomerPhone") {
      element.value = element.value.replace(/[^0-9+().\-\s]/g, "").slice(0, 24);
      if (typeof setCustomerProfilePhoneValidation === "function") {
        setCustomerProfilePhoneValidation("");
      }
      return;
    }
    if (action === "scrollElement") {
      return document.getElementById(args[0])?.scrollIntoView({ behavior: "smooth" });
    }
    if (action === "showGuestHomeAndScroll") {
      showSection("guest", "home");
      setTimeout(() => document.getElementById("lp-about")?.scrollIntoView({ behavior: "smooth" }), 120);
      return;
    }
    if (action === "syncHostChoice") {
      toggleHostCustomChoice(element);
      return updateHostPriceSummary(productDetailState.item);
    }
    if (action.startsWith("closeAlertThen:")) {
      closeCustomAlert();
      const nextAction = action.slice("closeAlertThen:".length);
      const handler = directActions[nextAction];
      if (!handler) throw new Error(`Unsupported post-alert customer action: ${nextAction}`);
      return handler(...args);
    }

    const handler = directActions[action];
    if (!handler) throw new Error(`Unsupported customer action: ${action}`);
    return handler(...args);
  }

  function handleDeclarativeEvent(event) {
    const attribute = `data-csp-${event.type}`;
    const element = event.target.closest?.(`[${attribute}]`);
    if (!element) return;
    if (element.dataset.cspSelfOnly === "true" && event.target !== element) return;
    if (element.dataset.cspKey && event.key !== element.dataset.cspKey) return;
    if (element.dataset.cspStopPropagation === "true") event.stopPropagation();
    runAction(element.getAttribute(attribute), element);
  }

  const eventRoot = document.documentElement || document;
  ["click", "change", "input", "keydown", "keyup", "keypress", "submit"].forEach(eventName => {
    eventRoot.addEventListener(eventName, handleDeclarativeEvent);
  });
})();
