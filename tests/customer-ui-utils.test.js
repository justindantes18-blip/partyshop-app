const test = require("node:test");
const assert = require("node:assert/strict");

const ui = require("../public/js/customer/features/customer-ui-utils");

test("past dates are unavailable before a local minimum date", () => {
  assert.equal(ui.isDateUnavailable("2026-08-08", { minDate: "2026-08-09" }), true);
  assert.equal(ui.isDateUnavailable("2026-08-09", { minDate: "2026-08-09" }), false);
});

test("End Date constraint rejects dates before selected Start Date", () => {
  assert.equal(ui.isDateUnavailable("2026-08-25", { minDate: "2026-08-26" }), true);
  assert.equal(ui.isDateUnavailable("2026-08-26", { minDate: "2026-08-26" }), false);
});

test("local date conversion preserves canonical YYYY-MM-DD without UTC conversion", () => {
  assert.deepEqual(ui.parseLocalDateParts("2026-08-26"), { year: 2026, month: 7, day: 26 });
  assert.equal(ui.toLocalDateValue(2026, 7, 26), "2026-08-26");
  assert.equal(ui.parseLocalDateParts("2026-02-30"), null);
});

test("time values normalize to canonical HH:MM and retain custom minutes", () => {
  assert.equal(ui.normalizeTimeValue("8:30"), "08:30");
  assert.equal(ui.normalizeTimeValue("8:15"), "08:15");
  assert.equal(ui.normalizeTimeValue("25:00"), "");
  assert.equal(ui.getHalfHourTimeOptions().length, 48);
  assert.equal(ui.TIME_PICKER_VISIBLE_ROWS, 5);
});

test("choice limits expose max enforcement and friendly incomplete errors", () => {
  const complete = ui.getChoiceGroupState({ selectedCount: 2, minimum: 2, maximum: 2, label: "Appetizer" });
  assert.equal(complete.atMaximum, true);
  assert.equal(complete.instruction, "Choose exactly 2");
  assert.equal(complete.error, "");
  const incomplete = ui.getChoiceGroupState({ selectedCount: 2, minimum: 4, maximum: 4, label: "Main Dish" });
  assert.equal(incomplete.error, "Choose 2 more Main Dish options.");
});

test("duration range copy uses only trusted limits that are present", () => {
  assert.deepEqual(ui.getDurationRange({ minimum: 2, maximum: 6 }), {
    minimum: 2,
    maximum: 6,
    text: "Minimum 2 hours \u00b7 Maximum 6 hours"
  });
  assert.equal(ui.getDurationRange({ minimum: 3 }).text, "Minimum 3 hours");
  assert.equal(ui.getDurationRange({ maximum: 8 }).text, "Maximum 8 hours");
  assert.equal(ui.getDurationRange({ minimum: 6, maximum: 2 }).text, "Minimum 6 hours");
});
