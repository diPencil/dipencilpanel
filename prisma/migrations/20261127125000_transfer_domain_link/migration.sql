-- AlterTable
ALTER TABLE `DomainTransfer` ADD COLUMN `domainId` VARCHAR(191) NULL;

-- CreateIndex
CREATE INDEX `DomainTransfer_domainId_idx` ON `DomainTransfer`(`domainId`);

-- AddForeignKey
ALTER TABLE `DomainTransfer` ADD CONSTRAINT `DomainTransfer_domainId_fkey` FOREIGN KEY (`domainId`) REFERENCES `Domain`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill completed transfers: link each to the domain created from it
-- (same name, TLD, client and company). Only rows still unlinked are touched.
UPDATE `DomainTransfer` t
  JOIN `Domain` d
    ON d.`name` = t.`domainName`
    AND d.`tld` = t.`tld`
    AND d.`clientId` = t.`clientId`
    AND d.`companyId` = t.`companyId`
  SET t.`domainId` = d.`id`
  WHERE t.`status` = 'completed' AND t.`domainId` IS NULL;
