-- AlterTable
ALTER TABLE `Company` ADD COLUMN `planCatalogs` TEXT NULL;

-- AlterTable
ALTER TABLE `Subscription` ADD COLUMN `planId` VARCHAR(191) NULL;
