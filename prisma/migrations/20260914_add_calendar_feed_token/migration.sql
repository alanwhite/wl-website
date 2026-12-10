-- Per-user secret for the personal calendar feed. The public /api/calendar.ics
-- only publishes untargeted events; a member who wants their restricted events
-- in a calendar app subscribes to /api/calendar.ics?token=<this>. Null until the
-- member creates one, and regenerable from their profile (which invalidates any
-- subscription using the old value).
ALTER TABLE "User" ADD COLUMN "calendarFeedToken" TEXT;

CREATE UNIQUE INDEX "User_calendarFeedToken_key" ON "User"("calendarFeedToken");
