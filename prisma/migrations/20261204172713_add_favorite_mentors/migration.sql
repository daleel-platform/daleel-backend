-- CreateTable
CREATE TABLE "favorite_mentors" (
    "user_id" TEXT NOT NULL,
    "mentor_profile_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favorite_mentors_pkey" PRIMARY KEY ("user_id","mentor_profile_id")
);

-- CreateIndex
CREATE INDEX "favorite_mentors_user_id_created_at_idx" ON "favorite_mentors"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "favorite_mentors" ADD CONSTRAINT "favorite_mentors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorite_mentors" ADD CONSTRAINT "favorite_mentors_mentor_profile_id_fkey" FOREIGN KEY ("mentor_profile_id") REFERENCES "mentor_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
