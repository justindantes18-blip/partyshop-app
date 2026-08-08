const express = require("express");

const {
  dbQuery
} = require("../../database/query");

const {
  requireBackOffice
} = require("../../middleware/auth");

const {
  DEBUG
} = require("../../utils/shared/logger");

const adminDashboardRoutes =
  express.Router();

adminDashboardRoutes.get(
  "/admin-dashboard",
  requireBackOffice,
  async (req, res) => {
    try {
      const collectedStatuses = [
        "paid",
        "partial",
        "success",
        "completed"
      ];

      const excludedStatuses = [
        "pending",
        "unpaid",
        "failed",
        "cancelled",
        "canceled",
        "awaiting_payment",
        "refunded"
      ];

      const now = new Date();
      const year = now.getFullYear();
      const monthIndex =
        now.getMonth();

      const monthStart =
        `${year}-` +
        `${String(
          monthIndex + 1
        ).padStart(2, "0")}-` +
        "01 00:00:00";

      const monthEndDate =
        new Date(
          year,
          monthIndex + 1,
          0
        ).getDate();

      const monthEnd =
        `${year}-` +
        `${String(
          monthIndex + 1
        ).padStart(2, "0")}-` +
        `${String(
          monthEndDate
        ).padStart(2, "0")} ` +
        "23:59:59";

      const monthLabels = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec"
      ];

      const [
        bookingSummaryRows,
        monthlyRevenueRows,
        dailySalesRows,
        pendingRequestRows,
        customerRows,
        inventoryRows,
        bookingDistributionRows,
        recentBookingRows,
        operationalRows
      ] = await Promise.all([
        dbQuery(`
          SELECT
            COUNT(*) AS total_bookings,
            SUM(
              CASE
                WHEN
                  COALESCE(
                    event_end_date,
                    event_date
                  ) >= CURDATE()
                  AND LOWER(
                    COALESCE(status, '')
                  ) NOT IN
                  (
                    'cancelled',
                    'canceled',
                    'awaiting_payment',
                    'completed'
                  )
                THEN 1
                ELSE 0
              END
            ) AS upcoming_events
          FROM bookings
          WHERE LOWER(
            COALESCE(status, '')
          ) <> 'awaiting_payment'
        `),

        dbQuery(
          `
            SELECT
              COALESCE(
                SUM(
                  COALESCE(
                    NULLIF(amount, 0),
                    NULLIF(
                      amount_paid,
                      0
                    ),
                    0
                  )
                ),
                0
              ) AS monthly_revenue
            FROM transactions t
            WHERE
              COALESCE(
                t.paid_at,
                t.transaction_date,
                t.created_at
              ) BETWEEN ? AND ?
              AND
              (
                LOWER(
                  COALESCE(
                    t.status,
                    ''
                  )
                ) IN (?)
                OR LOWER(
                  COALESCE(
                    t.payment_status,
                    ''
                  )
                ) IN (?)
              )
              AND LOWER(
                COALESCE(
                  t.status,
                  ''
                )
              ) NOT IN (?)
              AND LOWER(
                COALESCE(
                  t.payment_status,
                  ''
                )
              ) NOT IN (?)
          `,
          [
            monthStart,
            monthEnd,
            collectedStatuses,
            collectedStatuses,
            excludedStatuses,
            excludedStatuses
          ]
        ),

        dbQuery(
          `
            SELECT
              DAY(
                COALESCE(
                  t.paid_at,
                  t.transaction_date,
                  t.created_at
                )
              ) AS day_num,

              COALESCE(
                SUM(
                  CASE
                    WHEN
                      LOWER(
                        COALESCE(
                          t.payment_type,
                          ''
                        )
                      ) =
                        'partial_payment'
                      OR LOWER(
                        COALESCE(
                          t.status,
                          ''
                        )
                      ) = 'partial'
                      OR LOWER(
                        COALESCE(
                          t.payment_status,
                          ''
                        )
                      ) = 'partial'
                    THEN COALESCE(
                      NULLIF(
                        t.amount,
                        0
                      ),
                      NULLIF(
                        t.amount_paid,
                        0
                      ),
                      0
                    )
                    ELSE 0
                  END
                ),
                0
              ) AS partial_total,

              COALESCE(
                SUM(
                  CASE
                    WHEN
                      LOWER(
                        COALESCE(
                          t.payment_type,
                          ''
                        )
                      ) =
                        'partial_payment'
                      OR LOWER(
                        COALESCE(
                          t.status,
                          ''
                        )
                      ) = 'partial'
                      OR LOWER(
                        COALESCE(
                          t.payment_status,
                          ''
                        )
                      ) = 'partial'
                    THEN 0
                    ELSE COALESCE(
                      NULLIF(
                        t.amount,
                        0
                      ),
                      NULLIF(
                        t.amount_paid,
                        0
                      ),
                      0
                    )
                  END
                ),
                0
              ) AS full_total,

              COALESCE(
                SUM(
                  COALESCE(
                    NULLIF(
                      t.amount,
                      0
                    ),
                    NULLIF(
                      t.amount_paid,
                      0
                    ),
                    0
                  )
                ),
                0
              ) AS total

            FROM transactions t

            WHERE
              COALESCE(
                t.paid_at,
                t.transaction_date,
                t.created_at
              ) BETWEEN ? AND ?
              AND
              (
                LOWER(
                  COALESCE(
                    t.status,
                    ''
                  )
                ) IN (?)
                OR LOWER(
                  COALESCE(
                    t.payment_status,
                    ''
                  )
                ) IN (?)
              )
              AND LOWER(
                COALESCE(
                  t.status,
                  ''
                )
              ) NOT IN (?)
              AND LOWER(
                COALESCE(
                  t.payment_status,
                  ''
                )
              ) NOT IN (?)

            GROUP BY DAY(
              COALESCE(
                t.paid_at,
                t.transaction_date,
                t.created_at
              )
            )

            ORDER BY day_num ASC
          `,
          [
            monthStart,
            monthEnd,
            collectedStatuses,
            collectedStatuses,
            excludedStatuses,
            excludedStatuses
          ]
        ),

        dbQuery(`
          SELECT
            COUNT(*) AS total
          FROM custom_item_requests
          WHERE LOWER(
            COALESCE(
              status,
              'pending'
            )
          ) IN
          (
            'pending',
            'new',
            'reviewed'
          )
        `),

        dbQuery(`
          SELECT
            COUNT(*) AS total
          FROM users
          WHERE role = 'customer'
        `),

        dbQuery(`
          SELECT
            COUNT(*) AS total
          FROM inventory
        `),

        dbQuery(`
          SELECT
            COALESCE(
              NULLIF(
                TRIM(event_type),
                ''
              ),
              'Others'
            ) AS label,

            COUNT(*) AS count

          FROM bookings

          WHERE LOWER(
            COALESCE(status, '')
          ) NOT IN
          (
            'awaiting_payment',
            'cancelled',
            'canceled'
          )

          GROUP BY COALESCE(
            NULLIF(
              TRIM(event_type),
              ''
            ),
            'Others'
          )

          ORDER BY
            count DESC,
            label ASC
        `),

        dbQuery(`
          SELECT
            id,
            booking_code,
            customer_name,
            event_type,
            package_name,
            payment_status,
            status,
            DATE_FORMAT(
              event_date,
              '%Y-%m-%d'
            ) AS event_date
          FROM bookings
          WHERE LOWER(
            COALESCE(status, '')
          ) <> 'awaiting_payment'
          ORDER BY
            event_date DESC,
            id DESC
          LIMIT 6
        `),

        dbQuery(`
          SELECT
            id,
            customer_name,
            item_name,
            message,
            status,
            DATE_FORMAT(
              created_at,
              '%Y-%m-%d %H:%i:%s'
            ) AS created_at
          FROM custom_item_requests
          ORDER BY
            created_at DESC,
            id DESC
          LIMIT 6
        `)
      ]);

      const dayTotals = new Map(
        (dailySalesRows || []).map(
          (row) => [
            Number(row.day_num),
            Number(row.total || 0)
          ]
        )
      );

      const dailySales =
        Array.from(
          {
            length: monthEndDate
          },
          (_, index) => {
            const day =
              index + 1;

            const row =
              (
                dailySalesRows || []
              ).find(
                (item) =>
                  Number(
                    item.day_num
                  ) === day
              ) || {};

            return {
              day,

              label:
                `${monthLabels[
                  monthIndex
                ]} ${day}`,

              partial_total:
                Number(
                  row.partial_total ||
                    0
                ),

              full_total:
                Number(
                  row.full_total ||
                    0
                ),

              total:
                Number(
                  dayTotals.get(
                    day
                  ) || 0
                )
            };
          }
        );

      const dashboard = {
        totalBookings:
          Number(
            bookingSummaryRows[0]
              ?.total_bookings || 0
          ),

        upcomingEvents:
          Number(
            bookingSummaryRows[0]
              ?.upcoming_events || 0
          ),

        monthlyRevenue:
          Number(
            monthlyRevenueRows[0]
              ?.monthly_revenue || 0
          ),

        pendingRequests:
          Number(
            pendingRequestRows[0]
              ?.total || 0
          ),

        totalCustomers:
          Number(
            customerRows[0]
              ?.total || 0
          ),

        totalInventory:
          Number(
            inventoryRows[0]
              ?.total || 0
          ),

        dailySales,

        salesRangeLabel:
          `${monthLabels[
            monthIndex
          ]} ${year}`,

        bookingDistribution:
          (
            bookingDistributionRows ||
            []
          ).map((row) => ({
            label:
              row.label ||
              "Others",

            count:
              Number(
                row.count || 0
              )
          })),

        recentBookings:
          recentBookingRows || [],

        operationalTracking:
          operationalRows || []
      };

      return res.json(dashboard);
    } catch (error) {
      if (DEBUG) {
        console.error(
          "Admin dashboard query failed:",
          {
            code: error?.code,
            message:
              error?.message
          }
        );
      }

      return res
        .status(500)
        .json({
          message:
            "Unable to load the dashboard right now."
        });
    }
  }
);

module.exports = {
  adminDashboardRoutes
};