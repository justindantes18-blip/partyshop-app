const express = require("express");

const {
  getBackOfficeActor,
  requireBackOffice,
  requireBookingAccess
} = require("../../middleware/auth");

const {
  logAdminActivity
} = require("../../services/admin/admin-activity");

const {
  confirmMediaUpload,
  createPresignedMediaUpload
} = require("../../services/media/direct-media-upload");

const {
  loadTrustedBookingReceipt
} = require("../../services/booking/trusted-booking-receipt");

const {
  CUSTOMER_MEDIA_VIEW_EXPIRY_SECONDS,
  deleteCustomerMediaObject,
  listCustomerMediaObjects,
  signCustomerMediaObjects
} = require("../../services/media/customer-media-gallery");

const {
  logServerError
} = require("../../utils/shared/logger");

const MEDIA_UPLOAD_ROLES = new Set([
  "staff",
  "owner",
  "admin"
]);

function createMediaUploaderAuthorizer(
  authorizeBackOffice = requireBackOffice
) {
  return (req, res, next) =>
    authorizeBackOffice(req, res, () => {
      const role = String(
        req.authUser?.role || ""
      ).trim().toLowerCase();

      if (!MEDIA_UPLOAD_ROLES.has(role)) {
        return res.status(403).json({
          message:
            "Admin, staff, or owner media access is required."
        });
      }

      return next();
    });
}

const requireMediaUploader =
  createMediaUploaderAuthorizer();

function createMediaContextAuthorizer(
  authorizeBooking = requireBookingAccess,
  loadBookingReceipt = loadTrustedBookingReceipt
) {
  return (req, res, next) => {
    const customerId = Number(
      req.body?.customerId ?? req.params?.customerId
    );
    const bookingId = Number(
      req.body?.bookingId ?? req.params?.bookingId
    );

    if (
      !Number.isSafeInteger(customerId) ||
      customerId <= 0
    ) {
      return res.status(400).json({
        message: "A valid Customer ID is required."
      });
    }

    if (
      !Number.isSafeInteger(bookingId) ||
      bookingId <= 0
    ) {
      return res.status(400).json({
        message:
          "Select a valid customer event or Booking."
      });
    }

    req.params = {
      ...(req.params || {}),
      id: String(bookingId)
    };

    return authorizeBooking(req, res, async () => {
      if (
        Number(req.bookingAccess?.customer_id) !==
        customerId
      ) {
        return res.status(403).json({
          message:
            "The selected Booking does not belong to this customer."
        });
      }

      try {
        const receipt = await loadBookingReceipt({
          bookingRow: req.bookingAccess,
          customerId
        });

        if (!Array.isArray(receipt?.services) || !receipt.services.length) {
          return res.status(422).json({
            message:
              "Select a Booking that contains at least one service."
          });
        }
      } catch (error) {
        logServerError(
          "verify Customer Media service Booking",
          error
        );

        return res.status(500).json({
          message:
            "Unable to verify the selected Booking services."
        });
      }

      req.mediaCustomerContext = {
        customerId,
        bookingId
      };

      return next();
    });
  };
}

const requireMediaCustomerContext =
  createMediaContextAuthorizer();

function respondToMediaUploadError(
  res,
  operation,
  error,
  fallbackMessage =
    "Unable to complete the Backblaze B2 media operation."
) {
  const statusCode = Number(error?.statusCode);

  if (
    Number.isInteger(statusCode) &&
    statusCode >= 400 &&
    statusCode < 500
  ) {
    if (error?.cause) {
      logServerError(operation, error.cause);
    }

    return res.status(statusCode).json({
      success: false,
      message: error.message
    });
  }

  if (error?.safeClientMessage) {
    logServerError(operation, error);

    return res.status(
      Number.isInteger(statusCode) && statusCode >= 500
        ? statusCode
        : 500
    ).json({
      success: false,
      message: error.safeClientMessage,
      ...(error.code ? { code: error.code } : {})
    });
  }

  logServerError(operation, error);

  return res.status(500).json({
    success: false,
    message: fallbackMessage
  });
}

function createMediaUploadRoutes({
  authorize = requireMediaUploader,
  authorizeContext = requireMediaCustomerContext,
  createUpload = createPresignedMediaUpload,
  confirmUpload = confirmMediaUpload,
  deleteMedia = deleteCustomerMediaObject,
  getActor = getBackOfficeActor,
  listMedia = listCustomerMediaObjects,
  recordActivity = logAdminActivity,
  signMedia = signCustomerMediaObjects
} = {}) {
  const router = express.Router();

  router.post(
    "/media/upload-url",
    authorize,
    authorizeContext,
    async (req, res) => {
      try {
        const upload = await createUpload(
          req.body,
          {
            actorId: req.authUser.id
          }
        );

        return res.json({
          success: true,
          uploadUrl: upload.uploadUrl,
          confirmationToken: upload.confirmationToken,
          contentType: upload.contentType,
          expiresIn: upload.expiresIn
        });
      } catch (error) {
        return respondToMediaUploadError(
          res,
          "create Backblaze B2 media upload URL",
          error
        );
      }
    }
  );

  router.post(
    "/media/confirm-upload",
    authorize,
    authorizeContext,
    async (req, res) => {
      try {
        const uploadedObject = await confirmUpload(
          req.body,
          {
            actorId: req.authUser.id
          }
        );

        return res.json({
          success: true,
          message: "Upload verified",
          contentType: uploadedObject.contentType,
          size: uploadedObject.size
        });
      } catch (error) {
        return respondToMediaUploadError(
          res,
          "verify Backblaze B2 media upload",
          error
        );
      }
    }
  );

  router.get(
    "/media/:customerId/:bookingId",
    authorize,
    authorizeContext,
    async (req, res) => {
      const { customerId, bookingId } =
        req.mediaCustomerContext;

      try {
        const media = await listMedia({
          customerId,
          bookingId
        });
        const signedMedia = await signMedia(media);
        const photos = signedMedia.filter(
          item => item.type === "photo"
        );
        const videos = signedMedia.filter(
          item => item.type === "video"
        );
        const archives = signedMedia.filter(
          item => item.type === "archive"
        );

        return res.json({
          success: true,
          photos,
          videos,
          archives,
          photoCount: photos.length,
          videoCount: videos.length,
          archiveCount: archives.length,
          totalCount: signedMedia.length,
          expiresIn: CUSTOMER_MEDIA_VIEW_EXPIRY_SECONDS
        });
      } catch (error) {
        return respondToMediaUploadError(
          res,
          "list Backblaze B2 customer event media",
          error
        );
      }
    }
  );

  router.delete(
    "/media/:customerId/:bookingId/:mediaId",
    authorize,
    authorizeContext,
    async (req, res) => {
      const { customerId, bookingId } =
        req.mediaCustomerContext;

      try {
        const result = await deleteMedia({
          customerId,
          bookingId,
          mediaId: req.params.mediaId
        });

        if (result.deleted) {
          const actor = getActor(req);
          const media = result.media;

          recordActivity({
            admin_id: actor.id,
            admin_name: actor.name,
            action_type: "delete",
            module: "customer_media",
            target_id: bookingId,
            target_name: media.name,
            details:
              `Permanently deleted ${result.deletedVersions} file version(s) and ${result.deletedMarkers} delete marker(s) for ${media.type} "${media.name}" from Customer ${customerId}, Booking ${bookingId} by ${actor.role || "back-office user"}.`
          });
        }

        return res.json({
          success: true,
          deleted: result.deleted,
          alreadyMissing: result.alreadyMissing,
          deletedVersions: result.deletedVersions,
          deletedMarkers: result.deletedMarkers,
          message: result.alreadyMissing
            ? "The media file was already missing. The gallery has been refreshed."
            : "Media permanently deleted successfully."
        });
      } catch (error) {
        return respondToMediaUploadError(
          res,
          "delete Backblaze B2 customer event media",
          error,
          "Unable to delete this media. Please try again."
        );
      }
    }
  );

  return router;
}

module.exports = {
  createMediaContextAuthorizer,
  createMediaUploaderAuthorizer,
  createMediaUploadRoutes,
  requireMediaCustomerContext,
  requireMediaUploader
};
