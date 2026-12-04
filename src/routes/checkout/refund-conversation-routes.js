const express = require('express');
const multer = require('multer');
const { requireCustomer, requireBackOffice } = require('../../middleware/auth');
const { sendSafeApiError } = require('../../middleware/errors');
const conversation = require('../../services/finance/refund-conversation');

const refundConversationRoutes = express.Router();

// Memory storage: bytes are content-validated in the service before touching disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: conversation.MAX_ATTACHMENT_BYTES, files: 1, fields: 5, parts: 8, fieldSize: 8 * 1024 }
});

function parseAttachment(req, res, next) {
  upload.single('image')(req, res, error => {
    if (!error) return next();
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    return res.status(tooLarge ? 413 : 400).json({
      message: tooLarge ? 'Images must be 5 MB or smaller.' : 'The attachment could not be processed.'
    });
  });
}

const json = handler => async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await handler(req));
  } catch (error) {
    return sendSafeApiError(res, error, {
      req,
      fallbackMessage: 'Unable to complete the refund conversation request. Please try again.',
      operation: 'refund conversation'
    });
  }
};

const sendAttachment = async (req, res) => {
  try {
    const file = await conversation.resolveAttachment(req.params.id, req.params.messageId, req.authUser);
    res.set({
      'Content-Type': file.mime,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline; filename="refund-attachment"',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox"
    });
    return res.sendFile(file.path, { dotfiles: 'deny' }, error => {
      if (error && !res.headersSent) res.status(404).json({ success: false, code: 'ATTACHMENT_NOT_FOUND', message: 'Attachment not found.' });
    });
  } catch (error) {
    return sendSafeApiError(res, error, {
      req,
      fallbackMessage: 'Unable to load the attachment.',
      operation: 'refund attachment'
    });
  }
};

for (const [prefix, guard] of [['/customer', requireCustomer], ['/admin', requireBackOffice]]) {
  const base = `/api${prefix}`;
  refundConversationRoutes.get(`${prefix}/refunds/:id/messages`, guard,
    json(req => conversation.listMessages(req.params.id, req.authUser, { after: req.query.after, base })));
  refundConversationRoutes.post(`${prefix}/refunds/:id/messages`, guard, parseAttachment,
    json(req => conversation.postMessage(req.params.id, req.authUser,
      { text: req.body?.text, client_message_id: req.body?.client_message_id }, req.file || null, { base })));
  refundConversationRoutes.get(`${prefix}/refunds/:id/attachments/:messageId`, guard, sendAttachment);
}
refundConversationRoutes.get('/customer/refunds/:id/claim-info', requireCustomer,
  json(req => conversation.claimInfo(req.params.id, req.authUser)));

module.exports = { refundConversationRoutes };
