# Phase 1 Service Team scheduling metadata contract

Part 1 uses Owner/Admin-reviewed Service Team metadata for deterministic
resource scheduling. Ordinary bookings do not own a whole date. Business closures now use the existing `business_closures` table and a shared
MySQL advisory lock. New bookings also require 240 minutes of advance notice;
these gates remain separate from team turnaround and operational review.

## Business-defined Service Teams

The business defines exactly four team types:

- `PHOTO_VIDEO` — Photo & Video Team
- `CATERING` — Catering Team
- `HOST_EMCEE` — Host / Emcee Team
- `ENTERTAINMENT` — Entertainment Team

Services are assigned explicitly through `service_team_assignments`. Category
names, service names, personnel counts, and AI output must never create or infer
an assignment. A service may have at most one Service Team assignment.

Photography-only, videography-only, and combined photo/video services all use
the single `PHOTO_VIDEO` team type when an Owner/Admin assigns them there.

## Booking commitment aggregation

`booking_service_team_snapshots` contains at most one row for a booking and a
Service Team. If several selected services in one booking use the same team,
they represent one team commitment, not several commitments.

Snapshots are written only for new booking service selections. Existing and
historical bookings are not backfilled or changed.

## Event interval

The authoritative Service Team scheduler uses the booking-level interval formed
from:

- `bookings.event_date`
- `bookings.event_start_time`
- `bookings.event_end_date`
- `bookings.event_end_time`

It must not infer separate service start or end times. Anonymous lanes are
assigned per Service Team, up to `available_team_count`. Sequential commitments
on one lane use the following transition boundaries:

- `team_ready_at` = previous event end + `shop_settings.minimum_turnaround_minutes`
- `required_arrival_at` = next event start - next trusted setup time
- `preparation_deadline_at` = required arrival - next trusted preparation time

Overlap is `CONFLICT`. A team ready by the preparation deadline is `CLEAR`.
A team ready after that deadline but by required arrival is
`PREPARATION_REQUIRED`; anything later is `CONFLICT`.

Trusted preparation and setup are authoritative transition inputs. Venue
coordinates, geocoding, distance, ORS travel time, and AI conflict analysis are
advisory only. No fixed travel time is stored on a Service Team or service.

## Incomplete configuration

A service remains valid catalog data when trusted preparation/setup is absent,
but a transition that needs missing preparation or setup must report
`UNABLE_TO_VERIFY`. A selected service with no active reviewed Service Team
assignment must also report `UNABLE_TO_VERIFY`; it must not infer a team or use
an AI estimate as authoritative configuration.

## Global date blocking

There is no new global whole-date availability authority in this phase.
Closure scheduling requires a later approved schema phase. Legacy
`event_date_reservations` rows may be handled by existing lifecycle code but
must not make an ordinary booking own a whole event date.
