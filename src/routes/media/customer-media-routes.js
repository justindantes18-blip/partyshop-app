const express = require("express");
const { pipeline } = require("node:stream/promises");

const {
  requireCustomer
} = require("../../middleware/auth");

const {
  loadEligibleCustomerMediaBookings
} = require("../../services/media/customer-media-bookings");

const {
  CUSTOMER_MEDIA_DOWNLOAD_EXPIRY_SECONDS,
  CUSTOMER_MEDIA_VIEW_EXPIRY_SECONDS,
  customerMediaContentDisposition,
  findCustomerMediaObject,
  listCustomerMediaObjects,
  openCustomerMediaArchive,
  signCustomerMediaDownload,
  signCustomerMediaObjects
} = require("../../services/media/customer-media-gallery");

const {
  logServerError
} = require("../../utils/shared/logger");

function mediaCountsByBooking(media = []) {
  const counts = new Map();

  for (const item of media) {
    const current = counts.get(item.bookingId) || {
      photoCount: 0,
      videoCount: 0,
      archiveCount: 0
    };

    if (item.type === "photo") {
      current.photoCount += 1;
    } else if (item.type === "video") {
      current.videoCount += 1;
    } else if (item.type === "archive") {
      current.archiveCount += 1;
    }

    counts.set(item.bookingId, current);
  }

  return counts;
}

function createCustomerMediaRoutes({
  authorize = requireCustomer,
  findMedia = findCustomerMediaObject,
  listMedia = listCustomerMediaObjects,
  loadBookings = loadEligibleCustomerMediaBookings,
  signDownload = signCustomerMediaDownload,
  signMedia = signCustomerMediaObjects,
  openArchive = openCustomerMediaArchive
} = {}) {
  const router = express.Router();

  router.get(
    "/customer/media/:bookingId/:mediaId/archive",
    authorize,
    async (req, res) => {
      const customerId = Number(req.authUser.id);
      const bookingId = Number(req.params.bookingId);
      if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
        return res.status(404).json({ message: "Archive not found." });
      }
      try {
        const [booking] = await loadBookings(customerId, [bookingId]);
        if (!booking) return res.status(404).json({ message: "Archive not found." });
        const media = await findMedia({ customerId, bookingId, mediaId: req.params.mediaId });
        if (!media || media.type !== "archive") {
          return res.status(404).json({ message: "Archive not found." });
        }
        const archive = await openArchive(media);
        res.status(200);
        res.set("Content-Type", "application/zip");
        res.set("Content-Disposition", customerMediaContentDisposition(archive.name, "attachment"));
        res.set("Content-Length", String(archive.size));
        res.set("Cache-Control", "private, no-store");
        const destroyBody = () => archive.body.destroy?.();
        res.once("close", destroyBody);
        try { await pipeline(archive.body, res); }
        finally { res.off("close", destroyBody); }
      } catch (error) {
        if (Number(error?.statusCode) === 404) {
          return res.status(404).json({ message: "Archive not found." });
        }
        logServerError("stream customer Backblaze B2 archive", error);
        if (!res.headersSent) return res.status(500).json({ message: "Unable to download this archive right now." });
        res.destroy();
      }
    }
  );

  router.get(
    "/customer/media",
    authorize,
    async (req, res) => {
      const customerId = Number(req.authUser.id);

      try {
        const media = await listMedia({ customerId });
        const counts = mediaCountsByBooking(media);
        const bookings = await loadBookings(
          customerId,
          [...counts.keys()]
        );

        return res.json({
          events: bookings.map(booking => ({
            ...booking,
            ...counts.get(booking.bookingId)
          }))
        });
      } catch (error) {
        logServerError(
          "load customer Backblaze B2 media events",
          error
        );

        return res.status(500).json({
          message:
            "Unable to load your event media right now."
        });
      }
    }
  );

  router.get(
    "/customer/media/:bookingId/:mediaId/download",
    authorize,
    async (req, res) => {
      const customerId = Number(req.authUser.id);
      const bookingId = Number(req.params.bookingId);

      if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
        return res.status(404).json({
          message: "Media file not found."
        });
      }

      try {
        const [booking] = await loadBookings(
          customerId,
          [bookingId]
        );

        if (!booking) {
          return res.status(404).json({
            message: "Media file not found."
          });
        }

        const media = await findMedia({
          customerId,
          bookingId,
          mediaId: req.params.mediaId
        });

        if (!media) {
          return res.status(404).json({
            message: "Media file not found."
          });
        }

        const signed = await signDownload(media);

        return res.json({
          success: true,
          downloadUrl: signed.downloadUrl,
          name: signed.name,
          expiresIn:
            CUSTOMER_MEDIA_DOWNLOAD_EXPIRY_SECONDS
        });
      } catch (error) {
        if (Number(error?.statusCode) === 404) {
          return res.status(404).json({
            message: "Media file not found."
          });
        }

        logServerError(
          "create customer Backblaze B2 media download",
          error
        );

        return res.status(500).json({
          message:
            "Unable to prepare this download right now."
        });
      }
    }
  );

  router.get(
    "/customer/media/:bookingId",
    authorize,
    async (req, res) => {
      const customerId = Number(req.authUser.id);
      const bookingId = Number(req.params.bookingId);

      if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
        return res.status(404).json({
          message: "Media gallery not found."
        });
      }

      try {
        const [booking] = await loadBookings(
          customerId,
          [bookingId]
        );

        if (!booking) {
          return res.status(404).json({
            message: "Media gallery not found."
          });
        }

        const media = await listMedia({
          customerId,
          bookingId
        });

        if (!media.length) {
          return res.status(404).json({
            message: "Media gallery not found."
          });
        }

        const signedMedia = await signMedia(media);

        return res.json({
          event: booking,
          photos: signedMedia.filter(
            item => item.type === "photo"
          ),
          videos: signedMedia.filter(
            item => item.type === "video"
          ),
          archives: signedMedia.filter(
            item => item.type === "archive"
          ),
          expiresIn: CUSTOMER_MEDIA_VIEW_EXPIRY_SECONDS
        });
      } catch (error) {
        logServerError(
          "load customer Backblaze B2 media gallery",
          error
        );

        return res.status(500).json({
          message:
            "Unable to load this media gallery right now."
        });
      }
    }
  );

  return router;
}

module.exports = {
  createCustomerMediaRoutes,
  mediaCountsByBooking
};
