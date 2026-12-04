-- Refund conversation (customer <-> shop chat) for existing refund_requests.
--
-- PURPOSE
--   Stores the text messages and optional single image attachment (photo / QR
--   screenshot) exchanged between a customer and back-office staff about ONE
--   refund request. No existing refund, payment, or transaction table is altered.
--
-- NOTES
--   * Purely additive: creates one new table; touches no existing rows.
--   * Attachment BYTES are not stored here. They live in the private directory
--     configured by REFUND_CHAT_STORAGE_DIR (default <project>/private-uploads/refund-chat),
--     which is NOT web-served. This table keeps only the random storage key.
--   * client_message_id makes retries idempotent (a failed/timeout resend can
--     never create a duplicate message).
--   * No foreign key is declared on purpose: refund_requests.id column type
--     differs between deployments. Authorization is enforced in the application
--     (customer_id ownership check) on every read/write.
--   * Safe to re-run (IF NOT EXISTS). Rollback: DROP TABLE refund_messages;
--
-- APPLY (Hostinger phpMyAdmin or CLI) BEFORE deploying the application code.

CREATE TABLE IF NOT EXISTS refund_messages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  refund_request_id BIGINT UNSIGNED NOT NULL,
  sender_id BIGINT UNSIGNED NOT NULL,
  sender_role ENUM('customer','staff') NOT NULL,
  message_text TEXT NULL,
  attachment_key VARCHAR(80) NULL,
  attachment_mime VARCHAR(40) NULL,
  attachment_size INT UNSIGNED NULL,
  attachment_name VARCHAR(180) NULL,
  client_message_id VARCHAR(64) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_refund_message_client (refund_request_id, sender_id, client_message_id),
  KEY ix_refund_message_thread (refund_request_id, id),
  CONSTRAINT chk_refund_message_content CHECK (message_text IS NOT NULL OR attachment_key IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
