-- Postgres checks a non-deferrable unique row by row, so shifting positions
-- in one UPDATE could fail midway. DEFERRABLE INITIALLY IMMEDIATE checks
-- at the end of each statement instead.
DROP INDEX "Task_taskListId_position_key";
ALTER TABLE "Task"
  ADD CONSTRAINT "Task_taskListId_position_key"
  UNIQUE ("taskListId", "position") DEFERRABLE INITIALLY IMMEDIATE;