-- Rappel de renouvellement des abonnements (un par période).
ALTER TABLE "Subscription" ADD COLUMN     "renewalRemindedFor" TIMESTAMP(3);
