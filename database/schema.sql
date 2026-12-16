CREATE DATABASE IF NOT EXISTS task_scheduler
CHARACTER SET utf8mb4
COLLATE utf8mb4_unicode_ci;

USE task_scheduler;

CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    initials VARCHAR(10) NOT NULL,
    password_hash VARCHAR(255) NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS teams (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    initials VARCHAR(10) NOT NULL,
    created_by_user_id INT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS team_users (
    team_id INT NOT NULL,
    user_id INT NOT NULL,
    role ENUM('member', 'admin') NOT NULL DEFAULT 'member',
    joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (team_id, user_id),
    FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_team_users_user (user_id),
    INDEX idx_team_users_role (team_id, role)
);

CREATE TABLE IF NOT EXISTS labels (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    color VARCHAR(50) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tasks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    description TEXT NULL,
    schedule_type ENUM('date', 'week', 'weekday_in_month') NOT NULL DEFAULT 'date',
    schedule_date DATE NULL,
    schedule_year SMALLINT NULL,
    schedule_month TINYINT NULL,
    schedule_week_of_month TINYINT NULL,
    schedule_weekday TINYINT NULL,
    default_due_time TIME NOT NULL DEFAULT '23:59:00',
    created_by_user_id INT NOT NULL,
    assigned_user_id INT NULL,
    assigned_team_id INT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
    FOREIGN KEY (assigned_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (assigned_team_id) REFERENCES teams(id) ON DELETE SET NULL,

    CHECK (schedule_month IS NULL OR schedule_month BETWEEN 1 AND 12),
    CHECK (schedule_week_of_month IS NULL OR schedule_week_of_month BETWEEN 1 AND 5),
    CHECK (schedule_weekday IS NULL OR schedule_weekday BETWEEN 1 AND 7),
    CHECK (default_due_time BETWEEN '00:00:00' AND '23:59:59'),
    CHECK (
        (schedule_type = 'date' AND schedule_date IS NOT NULL)
        OR (schedule_type = 'week'
            AND schedule_year IS NOT NULL
            AND schedule_month IS NOT NULL
            AND schedule_week_of_month IS NOT NULL)
        OR (schedule_type = 'weekday_in_month'
            AND schedule_year IS NOT NULL
            AND schedule_month IS NOT NULL
            AND schedule_week_of_month IS NOT NULL
            AND schedule_weekday IS NOT NULL)
    ),

    INDEX idx_tasks_created_by (created_by_user_id),
    INDEX idx_tasks_active (is_active),
    INDEX idx_tasks_user_active (assigned_user_id, is_active),
    INDEX idx_tasks_team_active (assigned_team_id, is_active)
);

CREATE TABLE IF NOT EXISTS task_labels (
    task_id INT NOT NULL,
    label_id INT NOT NULL,
    PRIMARY KEY (task_id, label_id),
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    FOREIGN KEY (label_id) REFERENCES labels(id) ON DELETE CASCADE,
    INDEX idx_task_labels_label (label_id)
);

CREATE TABLE IF NOT EXISTS task_recurrences (
    id INT AUTO_INCREMENT PRIMARY KEY,
    task_id INT NOT NULL UNIQUE,
    repeat_type ENUM('daily', 'weekly', 'monthly_day', 'monthly_weekday', 'yearly') NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NULL,
    day_of_month TINYINT NULL,
    week_of_month TINYINT NULL,
    weekday TINYINT NULL,
    month_of_year TINYINT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    CHECK (end_date IS NULL OR end_date >= start_date),
    CHECK (day_of_month IS NULL OR day_of_month BETWEEN 1 AND 31),
    CHECK (week_of_month IS NULL OR week_of_month BETWEEN 1 AND 5),
    CHECK (weekday IS NULL OR weekday BETWEEN 1 AND 7),
    CHECK (month_of_year IS NULL OR month_of_year BETWEEN 1 AND 12),
    CHECK (
        repeat_type IN ('daily', 'weekly')
        OR (repeat_type = 'monthly_day' AND day_of_month IS NOT NULL)
        OR (repeat_type = 'monthly_weekday'
            AND week_of_month IS NOT NULL
            AND weekday IS NOT NULL)
        OR (repeat_type = 'yearly'
            AND month_of_year IS NOT NULL
            AND day_of_month IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS recurrence_weekdays (
    recurrence_id INT NOT NULL,
    weekday TINYINT NOT NULL,
    PRIMARY KEY (recurrence_id, weekday),
    FOREIGN KEY (recurrence_id) REFERENCES task_recurrences(id) ON DELETE CASCADE,
    CHECK (weekday BETWEEN 1 AND 7)
);

CREATE TABLE IF NOT EXISTS task_instances (
    id INT AUTO_INCREMENT PRIMARY KEY,
    task_id INT NOT NULL,
    due_date DATE NOT NULL,
    due_time TIME NOT NULL DEFAULT '23:59:00',
    status ENUM('open', 'completed') NOT NULL DEFAULT 'open',
    completed_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    UNIQUE KEY uq_instance_time (task_id, due_date, due_time),
    UNIQUE KEY uq_instances_id_task (id, task_id),
    CHECK (
        (status = 'open' AND completed_at IS NULL)
        OR (status = 'completed' AND completed_at IS NOT NULL)
    ),
    CHECK (due_time BETWEEN '00:00:00' AND '23:59:59'),

    INDEX idx_instances_task (task_id),
    INDEX idx_instances_status (status),
    INDEX idx_instances_status_due (status, due_date, due_time)
);

CREATE TABLE IF NOT EXISTS task_reminders (
    id INT AUTO_INCREMENT PRIMARY KEY,
    task_id INT NOT NULL,
    amount INT NOT NULL,
    unit ENUM('minutes', 'hours', 'days', 'weeks') NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    CHECK (amount > 0),
    UNIQUE KEY uq_task_reminder (task_id, amount, unit),
    UNIQUE KEY uq_reminders_id_task (id, task_id),
    INDEX idx_reminders_task (task_id)
);

CREATE TABLE IF NOT EXISTS reminder_deliveries (
    id INT AUTO_INCREMENT PRIMARY KEY,
    task_id INT NOT NULL,
    reminder_id INT NOT NULL,
    task_instance_id INT NOT NULL,
    recipient_user_id INT NOT NULL,
    scheduled_for DATETIME NOT NULL,
    status ENUM('pending', 'sent', 'failed') NOT NULL DEFAULT 'pending',
    sent_at DATETIME NULL,
    error_message TEXT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    FOREIGN KEY (reminder_id, task_id)
        REFERENCES task_reminders(id, task_id) ON DELETE CASCADE,
    FOREIGN KEY (task_instance_id, task_id)
        REFERENCES task_instances(id, task_id) ON DELETE CASCADE,
    FOREIGN KEY (recipient_user_id) REFERENCES users(id) ON DELETE CASCADE,

    UNIQUE KEY uq_delivery (reminder_id, task_instance_id, recipient_user_id),
    CHECK (
        (status = 'sent' AND sent_at IS NOT NULL)
        OR (status IN ('pending', 'failed') AND sent_at IS NULL)
    ),
    INDEX idx_reminder_delivery_queue (status, scheduled_for),
    INDEX idx_reminder_recipient (recipient_user_id)
);

-- Apply query indexes to new and existing databases.
ALTER TABLE task_instances
    ADD INDEX IF NOT EXISTS idx_instances_due_date_time (due_date, due_time),
    DROP INDEX IF EXISTS idx_instances_due_date;

ALTER TABLE task_reminders
    ADD INDEX IF NOT EXISTS idx_reminders_task_active (task_id, is_active);

-- Apply these checks to new and existing databases.
ALTER TABLE users
    DROP CONSTRAINT IF EXISTS ck_users_active,
    ADD CONSTRAINT ck_users_active CHECK (is_active IN (FALSE, TRUE));

ALTER TABLE tasks
    DROP CONSTRAINT IF EXISTS ck_tasks_active,
    DROP CONSTRAINT IF EXISTS ck_tasks_schedule_fields,
    DROP CONSTRAINT IF EXISTS ck_tasks_schedule_calendar,
    ADD CONSTRAINT ck_tasks_active CHECK (is_active IN (FALSE, TRUE)),
    ADD CONSTRAINT ck_tasks_schedule_fields CHECK (
        (schedule_type = 'date'
            AND schedule_year IS NULL AND schedule_month IS NULL
            AND schedule_week_of_month IS NULL AND schedule_weekday IS NULL)
        OR (schedule_type IN ('week', 'weekday_in_month')
            AND schedule_date IS NULL AND schedule_year BETWEEN 2000 AND 2100
            AND (schedule_type = 'weekday_in_month' OR schedule_weekday IS NULL))
    ),
    ADD CONSTRAINT ck_tasks_schedule_calendar CHECK (
        schedule_type = 'date'
        OR (
            (schedule_week_of_month - 1) * 7 + 1
                + CASE WHEN schedule_type = 'weekday_in_month' THEN
                    MOD(schedule_weekday - 1 - WEEKDAY(
                        DATE_ADD(MAKEDATE(schedule_year, 1), INTERVAL (schedule_month - 1) MONTH)
                    ) + 7, 7)
                  ELSE 0
                  END
            <= DAY(LAST_DAY(
                DATE_ADD(MAKEDATE(schedule_year, 1), INTERVAL (schedule_month - 1) MONTH)
            ))
        )
    );

ALTER TABLE task_recurrences
    DROP CONSTRAINT IF EXISTS ck_task_recurrences_fields,
    ADD CONSTRAINT ck_task_recurrences_fields CHECK (
        (repeat_type IN ('monthly_day', 'yearly') OR day_of_month IS NULL)
        AND (repeat_type = 'monthly_weekday' OR (week_of_month IS NULL AND weekday IS NULL))
        AND (repeat_type = 'yearly' OR month_of_year IS NULL)
        AND (repeat_type <> 'yearly' OR day_of_month <= DAY(LAST_DAY(
            DATE_ADD('2000-01-01', INTERVAL (month_of_year - 1) MONTH)
        )))
    );

ALTER TABLE task_reminders
    DROP CONSTRAINT IF EXISTS ck_task_reminders_active,
    ADD CONSTRAINT ck_task_reminders_active CHECK (is_active IN (FALSE, TRUE));

-- MariaDB disallows CHECK expressions on foreign keys with ON DELETE SET NULL.
DELIMITER //
CREATE OR REPLACE TRIGGER tasks_one_assignee_insert
BEFORE INSERT ON tasks FOR EACH ROW
BEGIN
    IF NEW.assigned_user_id IS NOT NULL AND NEW.assigned_team_id IS NOT NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A task can have only one assignee.';
    END IF;
END//

CREATE OR REPLACE TRIGGER tasks_one_assignee_update
BEFORE UPDATE ON tasks FOR EACH ROW
BEGIN
    IF NEW.assigned_user_id IS NOT NULL AND NEW.assigned_team_id IS NOT NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A task can have only one assignee.';
    END IF;
END//
DELIMITER ;

CREATE OR REPLACE VIEW task_instance_overview AS
SELECT
    ti.id AS task_instance_id,
    ti.task_id,
    t.title,
    t.description,
    ti.due_date,
    ti.due_time,
    ti.status,
    ti.completed_at,
    t.assigned_user_id,
    t.assigned_team_id,
    t.is_active,
    CASE
        WHEN ti.status = 'open'
             AND TIMESTAMP(ti.due_date, ti.due_time) < NOW()
        THEN TRUE
        ELSE FALSE
    END AS is_overdue
FROM task_instances ti
JOIN tasks t ON t.id = ti.task_id;
