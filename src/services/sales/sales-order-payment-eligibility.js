function isCancelledSalesOrderStatus(status) {
  return ["cancelled", "canceled"].includes(
    String(status || "").trim().toLowerCase()
  );
}

function assertSalesOrderAcceptsPayment(status) {
  if (!isCancelledSalesOrderStatus(status)) return;

  throw Object.assign(
    new Error("Payments cannot be started for a cancelled Sales Order."),
    {
      statusCode: 409,
      code: "SALES_ORDER_CANCELLED"
    }
  );
}

module.exports = {
  isCancelledSalesOrderStatus,
  assertSalesOrderAcceptsPayment
};
