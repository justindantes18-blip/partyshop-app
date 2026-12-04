require("dotenv").config({ quiet: true });
const test = require("node:test");
const assert = require("node:assert/strict");

const {
  dbQuery
} = require(
  "../src/database/query"
);

const {
  withDbTransaction
} = require(
  "../src/database/transaction"
);

const {
  reserveBookingEventDatesInTransaction,
  updateBookingEventDateReservationStatusInTransaction,
  releaseBookingEventDatesInTransaction
} = require(
  "../src/services/booking/event-date-reservations"
);

/*
 * Intentionally far-future dates so these tests
 * do not interfere with normal operational bookings.
 */
const TEST_DATES = [
  "2099-12-10",
  "2099-12-11",
  "2099-12-12",
  "2099-12-13",
  "2099-12-14",
  "2099-12-15",
  "2099-12-16",
  "2099-12-17",
  "2099-12-18"
];

const TEST_BOOKING_IDS = [
  990001,
  990002,
  990003,
  990004,
  990005,
  990006,
  990007,
  990008
];

async function cleanup() {
  await dbQuery(
    `DELETE FROM event_date_reservations
     WHERE reserved_date IN (?)
        OR booking_id IN (?)`,
    [
      TEST_DATES,
      TEST_BOOKING_IDS
    ]
  );
}

test.before(async () => {
  await cleanup();
});

test.afterEach(async () => {
  await cleanup();
});

test(
  "two concurrent bookings cannot reserve the same single event date",
  async () => {
    const first =
      withDbTransaction(
        connection =>
          reserveBookingEventDatesInTransaction(
            connection,
            {
              startDate:
                "2099-12-10",

              endDate:
                "2099-12-10",

              bookingId:
                990001,

              customerId:
                990001,

              checkoutAttemptId:
                990001,

              reservationStatus:
                "prepared"
            }
          )
      );

    const second =
      withDbTransaction(
        connection =>
          reserveBookingEventDatesInTransaction(
            connection,
            {
              startDate:
                "2099-12-10",

              endDate:
                "2099-12-10",

              bookingId:
                990002,

              customerId:
                990002,

              checkoutAttemptId:
                990002,

              reservationStatus:
                "prepared"
            }
          )
      );

    const results =
      await Promise.allSettled([
        first,
        second
      ]);

    const successes =
      results.filter(
        result =>
          result.status ===
          "fulfilled"
      );

    const failures =
      results.filter(
        result =>
          result.status ===
          "rejected"
      );

    assert.equal(
      successes.length,
      1,
      "exactly one concurrent reservation must succeed"
    );

    assert.equal(
      failures.length,
      1,
      "exactly one concurrent reservation must fail"
    );

    assert.equal(
      failures[0].reason?.code,
      "EVENT_DATE_UNAVAILABLE",
      `losing reservation should fail with EVENT_DATE_UNAVAILABLE, received ${failures[0].reason?.code || failures[0].reason?.message}`
    );

    const rows =
      await dbQuery(
        `SELECT
           reserved_date,
           booking_id
         FROM event_date_reservations
         WHERE reserved_date =
           '2099-12-10'`
      );

    assert.equal(
      rows.length,
      1
    );

    assert.ok(
      [
        990001,
        990002
      ].includes(
        Number(
          rows[0].booking_id
        )
      )
    );
  }
);

test(
  "overlapping multi-day event ranges cannot both be reserved",
  async () => {
    await withDbTransaction(
      connection =>
        reserveBookingEventDatesInTransaction(
          connection,
          {
            startDate:
              "2099-12-10",

            endDate:
              "2099-12-12",

            bookingId:
              990003,

            customerId:
              990003,

            checkoutAttemptId:
              990003,

            reservationStatus:
              "prepared"
          }
        )
    );

    await assert.rejects(
      () =>
        withDbTransaction(
          connection =>
            reserveBookingEventDatesInTransaction(
              connection,
              {
                startDate:
                  "2099-12-12",

                endDate:
                  "2099-12-14",

                bookingId:
                  990004,

                customerId:
                  990004,

                checkoutAttemptId:
                  990004,

                reservationStatus:
                  "prepared"
              }
            )
        ),

      error =>
        error?.code ===
        "EVENT_DATE_UNAVAILABLE"
    );

    const firstBookingRows =
      await dbQuery(
        `SELECT reserved_date
         FROM event_date_reservations
         WHERE booking_id = ?
         ORDER BY reserved_date`,
        [
          990003
        ]
      );

    assert.equal(
      firstBookingRows.length,
      3
    );

    const secondBookingRows =
      await dbQuery(
        `SELECT reserved_date
         FROM event_date_reservations
         WHERE booking_id = ?`,
        [
          990004
        ]
      );

    assert.equal(
      secondBookingRows.length,
      0,
      "failed overlapping reservation must not partially reserve dates"
    );
  }
);

test(
  "non-overlapping event dates can both be reserved",
  async () => {
    await Promise.all([
      withDbTransaction(
        connection =>
          reserveBookingEventDatesInTransaction(
            connection,
            {
              startDate:
                "2099-12-15",

              bookingId:
                990005,

              customerId:
                990005,

              checkoutAttemptId:
                990005,

              reservationStatus:
                "prepared"
            }
          )
      ),

      withDbTransaction(
        connection =>
          reserveBookingEventDatesInTransaction(
            connection,
            {
              startDate:
                "2099-12-16",

              bookingId:
                990006,

              customerId:
                990006,

              checkoutAttemptId:
                990006,

              reservationStatus:
                "prepared"
            }
          )
      )
    ]);

    const rows =
      await dbQuery(
        `SELECT
           reserved_date,
           booking_id
         FROM event_date_reservations
         WHERE reserved_date IN (
           '2099-12-15',
           '2099-12-16'
         )
         ORDER BY reserved_date`
      );

    assert.equal(
      rows.length,
      2
    );
  }
);

test(
  "retrying the same booking reservation is idempotent",
  async () => {
    const reserve = () =>
      withDbTransaction(
        connection =>
          reserveBookingEventDatesInTransaction(
            connection,
            {
              startDate:
                "2099-12-17",

              bookingId:
                990007,

              customerId:
                990007,

              checkoutAttemptId:
                990007,

              reservationStatus:
                "prepared"
            }
          )
      );

    await reserve();
    await reserve();

    const rows =
      await dbQuery(
        `SELECT *
         FROM event_date_reservations
         WHERE reserved_date =
           '2099-12-17'`
      );

    assert.equal(
      rows.length,
      1
    );

    assert.equal(
      Number(
        rows[0].booking_id
      ),
      990007
    );
  }
);

test(
  "expired prepared reservation can be reclaimed",
  async () => {
    await dbQuery(
      `INSERT INTO event_date_reservations
       (
         reserved_date,
         booking_id,
         customer_id,
         reservation_status,
         hold_expires_at
       )
       VALUES (
         '2099-12-18',
         990001,
         990001,
         'prepared',
         DATE_SUB(
           NOW(),
           INTERVAL 1 MINUTE
         )
       )`
    );

    await withDbTransaction(
      connection =>
        reserveBookingEventDatesInTransaction(
          connection,
          {
            startDate:
              "2099-12-18",

            bookingId:
              990008,

            customerId:
              990008,

            checkoutAttemptId:
              990008,

            reservationStatus:
              "prepared"
          }
        )
    );

    const rows =
      await dbQuery(
        `SELECT
           booking_id,
           reservation_status,
           hold_expires_at
         FROM event_date_reservations
         WHERE reserved_date =
           '2099-12-18'`
      );

    assert.equal(
      rows.length,
      1
    );

    assert.equal(
      Number(
        rows[0].booking_id
      ),
      990008
    );

    assert.equal(
      rows[0].reservation_status,
      "prepared"
    );

    assert.ok(
      rows[0].hold_expires_at,
      "new prepared reservation must receive an expiry"
    );
  }
);

test(
  "awaiting_payment reservation cannot be reclaimed",
  async () => {
    await withDbTransaction(
      connection =>
        reserveBookingEventDatesInTransaction(
          connection,
          {
            startDate:
              "2099-12-18",

            bookingId:
              990001,

            customerId:
              990001,

            checkoutAttemptId:
              990001,

            reservationStatus:
              "awaiting_payment",

            holdExpiresAt:
              null
          }
        )
    );

    await assert.rejects(
      () =>
        withDbTransaction(
          connection =>
            reserveBookingEventDatesInTransaction(
              connection,
              {
                startDate:
                  "2099-12-18",

                bookingId:
                  990002,

                customerId:
                  990002,

                checkoutAttemptId:
                  990002,

                reservationStatus:
                  "prepared"
              }
            )
        ),

      error =>
        error?.code ===
        "EVENT_DATE_UNAVAILABLE"
    );
  }
);

test(
  "reservation can move to booked and then be released",
  async () => {
    await withDbTransaction(
      async connection => {
        await reserveBookingEventDatesInTransaction(
          connection,
          {
            startDate:
              "2099-12-18",

            bookingId:
              990001,

            customerId:
              990001,

            checkoutAttemptId:
              990001,

            reservationStatus:
              "prepared"
          }
        );

        await updateBookingEventDateReservationStatusInTransaction(
          connection,
          {
            bookingId:
              990001,

            reservationStatus:
              "booked",

            holdExpiresAt:
              null
          }
        );
      }
    );

    let rows =
      await dbQuery(
        `SELECT
           reservation_status,
           hold_expires_at
         FROM event_date_reservations
         WHERE booking_id = ?`,
        [
          990001
        ]
      );

    assert.equal(
      rows.length,
      1
    );

    assert.equal(
      rows[0].reservation_status,
      "booked"
    );

    assert.equal(
      rows[0].hold_expires_at,
      null
    );

    await withDbTransaction(
      connection =>
        releaseBookingEventDatesInTransaction(
          connection,
          {
            bookingId:
              990001
          }
        )
    );

    rows =
      await dbQuery(
        `SELECT reserved_date
         FROM event_date_reservations
         WHERE booking_id = ?`,
        [
          990001
        ]
      );

    assert.equal(
      rows.length,
      0
    );
  }
);