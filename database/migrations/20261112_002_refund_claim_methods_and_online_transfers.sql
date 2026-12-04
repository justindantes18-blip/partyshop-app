-- Refund claim methods (In-Person Cash vs Online Manual Transfer) and
-- manual online transfer verification records.
--
-- PURPOSE
--   1. Persist the customer's selected refund claiming method on refund_requests
--      (`in_person_cash` or `online_manual`) along with selection / staff-update
--      audit timestamps and actor IDs.
--   2. Store owner/staff-recorded manual online transfer details, verification
--      state (`pending_verification`, `verified`, `failed`), and optional private
--      transfer proof attachment metadata in `refund_online_transfers`.
--
-- NOTES
--   * Purely additive: alters no existing rows, preserves existing payment /
--     PayMongo / booking / sales_order / refund_cash_claims records, and uses no
--     cross-table foreign keys to stay compatible across deployments.
--   * Transfer proof attachment BYTES are stored privately under
--     REFUND_CHAT_STORAGE_DIR (never web-served under /uploads).
--   * Apply manually via phpMyAdmin or MySQL CLI before enabling online claim
--     method persistence and manual online transfer recording in production.

ALTER TABLE refund_requests
  ADD COLUMN claim_method VARCHAR(32) NULL AFTER provider_status,
  ADD COLUMN claim_method_selected_at DATETIME(6) NULL AFTER claim_method,
  ADD COLUMN claim_method_selected_by BIGINT UNSIGNED NULL AFTER claim_method_selected_at,
  ADD COLUMN claim_method_updated_by BIGINT UNSIGNED NULL AFTER claim_method_selected_by,
  ADD COLUMN claim_method_updated_at DATETIME(6) NULL AFTER claim_method_updated_by,
  ADD KEY ix_refund_requests_claim_method (claim_method);

CREATE TABLE IF NOT EXISTS refund_online_transfers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  refund_request_id BIGINT UNSIGNED NOT NULL,
  agreed_channel VARCHAR(120) NOT NULL,
  transfer_reference VARCHAR(120) NOT NULL,
  amount_transferred DECIMAL(10,2) NOT NULL,
  transfer_status ENUM('pending_verification','verified','failed') NOT NULL DEFAULT 'pending_verification',
  proof_attachment_key VARCHAR(80) NULL,
  proof_attachment_mime VARCHAR(40) NULL,
  proof_attachment_size INT UNSIGNED NULL,
  proof_attachment_name VARCHAR(180) NULL,
  receipt_reference VARCHAR(80) NOT NULL,
  notes TEXT NULL,
  recorded_by BIGINT UNSIGNED NOT NULL,
  recorded_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  verification_confirmed TINYINT(1) NOT NULL DEFAULT 0,
  verification_confirmed_by BIGINT UNSIGNED NULL,
  verification_confirmed_at DATETIME(6) NULL,
  finalized_by BIGINT UNSIGNED NULL,
  finalized_at DATETIME(6) NULL,
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_refund_online_transfer_request (refund_request_id),
  UNIQUE KEY uq_refund_online_transfer_ref (transfer_reference),
  UNIQUE KEY uq_refund_online_transfer_receipt (receipt_reference),
  KEY ix_refund_online_transfer_status (transfer_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
