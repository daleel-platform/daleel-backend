-- Track read positions privately for each conversation participant.
ALTER TABLE "conversations"
ADD COLUMN "participant1_last_read_at" TIMESTAMP(3),
ADD COLUMN "participant2_last_read_at" TIMESTAMP(3);
