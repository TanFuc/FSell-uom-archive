-- AlterTable
ALTER TABLE `payment_settings` ADD COLUMN `syncUnpaidOrdersToSapo` BOOLEAN NOT NULL DEFAULT false;
