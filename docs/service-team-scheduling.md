# Authoritative Service Team Scheduling

YUS Party Shop uses one deterministic Service Team scheduler for customer checkout and back-office scheduling evidence. The scheduler assigns commitments to anonymous capacity lanes for the four fixed business teams and returns `CLEAR`, `PREPARATION_REQUIRED`, `CONFLICT`, or a fail-closed verification status.

For each same-team transition, `team_ready_at` is the previous event end plus `minimum_turnaround_minutes`; `required_arrival_at` is the next event start minus the next booking's trusted setup time; and `preparation_deadline_at` is required arrival minus the next booking's trusted preparation time. Event overlap conflicts. A team ready by the preparation deadline is `CLEAR`; a team ready after that deadline but by required arrival is `PREPARATION_REQUIRED`; anything later conflicts. Geocoding and OpenRouteService travel time remain advisory and do not affect authoritative lane assignment. Both previous-to-candidate and candidate-to-next transitions are checked. Capacity greater than one is handled by exact deterministic lane feasibility, not by treating any existing booking as a conflict.

Historical identity comes from `booking_service_team_snapshots`. Historical preparation/setup timing and the per-selection team snapshot come from `booking_service_selections`. Current assignments and current Service configuration are never used to reinterpret an existing booking. Missing trusted preparation or setup evidence fails closed as `UNABLE_TO_VERIFY` for an evaluated transition.

Customer checkout locks required `service_teams` rows in ascending ID order, removes only definitively expired prepared holds for those locked teams, reloads active commitments, reruns the scheduler, and inserts deduplicated `service_team_reservations` in the same transaction. `prepared` holds use the central checkout hold policy. A persisted PayMongo session changes them to `awaiting_payment`; the existing payment finalizers change them to `booked` when the booking reaches its confirmed commitment point. Trusted provider rejection or expiry releases an unconfirmed hold, ambiguous provider state preserves it, and only approved cancellation may release a booked reservation.

Back-office users can request authoritative evidence at:

`GET /api/booking-conflicts/:booking_id/service-team-schedule`

The Admin modal loads that deterministic endpoint without invoking AI. `Analyze with AI` explicitly posts to `POST /api/booking-conflicts/analyze`; AI output is displayed beside, and never replaces, the deterministic status and transition evidence.

Rental availability remains an independent gate. Ordinary bookings do not create a whole-date availability block. Business closure scheduling uses the existing `business_closures` table with a shared MySQL advisory lock; legacy event-date rows are retained only for existing lifecycle compatibility.
