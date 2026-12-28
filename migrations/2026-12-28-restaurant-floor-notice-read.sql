-- Restaurant floor notices: read/unread.
-- Idempotent. Adds one nullable column. Does not update or delete rows.
-- This project also applies the same change from src/lib/db.ts the next time
-- the server process starts. Do not run this against a database you do not own.

SET @has_col := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'RestaurantFloorNotice'
    AND COLUMN_NAME = 'readAt'
);
SET @sql := IF(
  @has_col = 0,
  'ALTER TABLE RestaurantFloorNotice ADD COLUMN readAt DATETIME NULL',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
