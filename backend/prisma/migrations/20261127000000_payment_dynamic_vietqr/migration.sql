ALTER TABLE `payment_settings`
  ADD COLUMN `bankId` VARCHAR(191) NULL DEFAULT '';

-- Preserve the common existing MB Bank setup during the transition.
UPDATE `payment_settings`
SET `bankId` = 'MB'
WHERE `bankName` IN ('MB Bank', 'MBBank', 'MB') AND (`bankId` IS NULL OR `bankId` = '');
