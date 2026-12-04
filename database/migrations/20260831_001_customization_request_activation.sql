CREATE TABLE IF NOT EXISTS customization_request_drafts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id BIGINT UNSIGNED NOT NULL,
  booking_id BIGINT UNSIGNED NULL,
  sales_order_id BIGINT UNSIGNED NULL,
  inventory_id BIGINT UNSIGNED NULL,
  service_id BIGINT UNSIGNED NULL,
  variant_id BIGINT UNSIGNED NULL,
  line_key VARCHAR(191) NOT NULL,
  item_name VARCHAR(255) NOT NULL,
  quantity INT UNSIGNED NOT NULL DEFAULT 1,
  message TEXT NULL,
  reference_image VARCHAR(500) NULL,
  custom_request_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  activated_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_customization_draft_booking_line (booking_id, line_key),
  UNIQUE KEY uq_customization_draft_sales_line (sales_order_id, line_key),
  UNIQUE KEY uq_customization_draft_request (custom_request_id),
  KEY ix_customization_draft_customer (customer_id),
  KEY ix_customization_draft_booking (booking_id),
  KEY ix_customization_draft_sales (sales_order_id),
  CONSTRAINT chk_customization_draft_transaction CHECK (
    (booking_id IS NOT NULL AND sales_order_id IS NULL)
    OR (booking_id IS NULL AND sales_order_id IS NOT NULL)
  ),
  CONSTRAINT chk_customization_draft_target CHECK (
    (inventory_id IS NOT NULL AND service_id IS NULL)
    OR (inventory_id IS NULL AND service_id IS NOT NULL)
  )
);

ALTER TABLE custom_item_requests
  ADD COLUMN sales_order_id BIGINT UNSIGNED NULL AFTER booking_id,
  ADD COLUMN customization_draft_id BIGINT UNSIGNED NULL AFTER sales_order_id,
  ADD UNIQUE KEY uq_custom_item_request_draft (customization_draft_id),
  ADD KEY ix_custom_item_request_sales_order (sales_order_id);
