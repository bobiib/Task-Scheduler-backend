ALTER TABLE task_instances
    ADD COLUMN IF NOT EXISTS original_due_date DATE NULL;
