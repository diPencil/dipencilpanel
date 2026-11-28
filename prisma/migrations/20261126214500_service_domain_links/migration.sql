-- AlterTable
ALTER TABLE `Domain` ADD COLUMN `hostingId` VARCHAR(191) NULL,
    ADD COLUMN `hostingType` VARCHAR(191) NOT NULL DEFAULT 'internal';

-- AlterTable
ALTER TABLE `VPS` ADD COLUMN `domainId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `Email` ADD COLUMN `domainId` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `Website` ADD COLUMN `domainId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `Domain_hostingId_idx` ON `Domain`(`hostingId`);
CREATE INDEX `VPS_domainId_idx` ON `VPS`(`domainId`);
CREATE INDEX `Email_domainId_idx` ON `Email`(`domainId`);
CREATE INDEX `Website_domainId_idx` ON `Website`(`domainId`);
CREATE INDEX `MobileApp_domainId_idx` ON `MobileApp`(`domainId`);

-- AddForeignKey
ALTER TABLE `Domain` ADD CONSTRAINT `Domain_hostingId_fkey` FOREIGN KEY (`hostingId`) REFERENCES `Hosting`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VPS` ADD CONSTRAINT `VPS_domainId_fkey` FOREIGN KEY (`domainId`) REFERENCES `Domain`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Email` ADD CONSTRAINT `Email_domainId_fkey` FOREIGN KEY (`domainId`) REFERENCES `Domain`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Website` ADD CONSTRAINT `Website_domainId_fkey` FOREIGN KEY (`domainId`) REFERENCES `Domain`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MobileApp` ADD CONSTRAINT `MobileApp_domainId_fkey` FOREIGN KEY (`domainId`) REFERENCES `Domain`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
