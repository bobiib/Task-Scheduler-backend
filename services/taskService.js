const pool = require("../config/db");
const HttpError = require("../utils/httpError");
const findTaskCards = require("./taskReader");
const {
    validationError,
    parseId,
    validateDate,
    validateTime,
    parseTaskInput
} = require("../utils/taskValidation");
const {
    parseRecurrence,
    getOccurrences,
    getFirstOccurrence,
    addDays,
    today
} = require("../utils/recurrence");

const HORIZON_DAYS = 30;

async function ensureRecordExists(connection, table, id, fieldName, activeOnly = false) {
    if (id === null) {
        return;
    }

    const activeCondition = activeOnly ? " AND is_active = TRUE" : "";
    const rows = await connection.query(
        `SELECT id FROM ${table} WHERE id = ?${activeCondition}`,
        [id]
    );

    if (rows.length === 0) {
        throw validationError(`${fieldName} does not reference an existing record.`);
    }
}

async function replaceLabels(connection, taskId, labelIds) {
    await connection.query("DELETE FROM task_labels WHERE task_id = ?", [taskId]);

    for (const labelId of labelIds) {
        await connection.query(
            "INSERT INTO task_labels (task_id, label_id) VALUES (?, ?)",
            [taskId, labelId]
        );
    }
}

async function saveRecurrence(connection, taskId, rule) {
    await connection.query("DELETE FROM task_recurrences WHERE task_id = ?", [taskId]);

    if (!rule) {
        return;
    }

    const result = await connection.query(
        `INSERT INTO task_recurrences (
            task_id, repeat_type, start_date, end_date,
            day_of_month, week_of_month, weekday, month_of_year
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            taskId,
            rule.type,
            rule.startDate,
            rule.endDate,
            rule.dayOfMonth,
            rule.weekOfMonth,
            rule.weekday,
            rule.monthOfYear
        ]
    );

    for (const weekday of rule.weekdays) {
        await connection.query(
            "INSERT INTO recurrence_weekdays (recurrence_id, weekday) VALUES (?, ?)",
            [Number(result.insertId), weekday]
        );
    }
}

async function loadRecurrences(connection, taskId = null) {
    const rows = await connection.query(
        `SELECT
            tr.task_id,
            TIME_FORMAT(t.default_due_time, '%H:%i:%s') AS due_time,
            (SELECT DATE_FORMAT(MAX(COALESCE(original_due_date, due_date)), '%Y-%m-%d')
             FROM task_instances WHERE task_id = tr.task_id) AS last_date,
            tr.repeat_type,
            DATE_FORMAT(tr.start_date, '%Y-%m-%d') AS start_date,
            DATE_FORMAT(tr.end_date, '%Y-%m-%d') AS end_date,
            tr.day_of_month,
            tr.week_of_month,
            tr.weekday,
            tr.month_of_year,
            GROUP_CONCAT(rw.weekday ORDER BY rw.weekday) AS weekdays
         FROM task_recurrences tr
         JOIN tasks t ON t.id = tr.task_id AND t.is_active = TRUE
         LEFT JOIN recurrence_weekdays rw ON rw.recurrence_id = tr.id
         WHERE ? IS NULL OR tr.task_id = ?
         GROUP BY tr.id`,
        [taskId, taskId]
    );

    return rows.map((row) => ({
        taskId: Number(row.task_id),
        dueTime: row.due_time,
        lastDate: row.last_date,
        rule: {
            type: row.repeat_type,
            startDate: row.start_date,
            endDate: row.end_date,
            weekdays: row.weekdays ? String(row.weekdays).split(",").map(Number) : [],
            dayOfMonth: row.day_of_month,
            weekOfMonth: row.week_of_month,
            weekday: row.weekday,
            monthOfYear: row.month_of_year
        }
    }));
}

// Creates the missing instances of recurring tasks up to HORIZON_DAYS from today.
// Without `from`, generation continues after the latest existing instance.
async function generateInstances(connection = pool, taskId = null, from = null) {
    const until = addDays(today(), HORIZON_DAYS);

    for (const { taskId: id, dueTime, lastDate, rule } of await loadRecurrences(connection, taskId)) {
        const start = from ?? (lastDate ? addDays(lastDate, 1) : rule.startDate);

        for (const date of getOccurrences(rule, start, until)) {
            await connection.query(
                `INSERT IGNORE INTO task_instances (task_id, due_date, due_time)
                 SELECT ?, ?, ? FROM DUAL
                 WHERE NOT EXISTS (
                     SELECT 1 FROM task_instances WHERE task_id = ? AND original_due_date = ?
                 )`,
                [id, date, dueTime, id, date]
            );
        }
    }
}

// Open future instances follow the old rule, so they are rebuilt from the new one.
async function replaceOpenInstances(connection, taskId, rule, task) {
    await connection.query(
        "DELETE FROM task_instances WHERE task_id = ? AND status = 'open' AND original_due_date IS NULL AND due_date >= CURDATE()",
        [taskId]
    );

    // Completed instances may lie in the future, so generation restarts at today.
    await generateInstances(connection, taskId, today());

    const rows = await connection.query(
        "SELECT COUNT(*) AS count FROM task_instances WHERE task_id = ?",
        [taskId]
    );

    if (Number(rows[0].count) === 0) {
        const startDate = rule && rule.startDate < today() ? today() : rule?.startDate;
        await connection.query(
            "INSERT INTO task_instances (task_id, due_date, due_time) VALUES (?, ?, ?)",
            [taskId, rule ? getFirstOccurrence({ ...rule, startDate }) : task.dueDate, task.dueTime]
        );
    }
}

function scheduleValues(task) {
    const { type, year, month, weekOfMonth, weekday } = task.schedule;
    return [type, type === "date" ? task.dueDate : null, year, month, weekOfMonth, weekday];
}

async function getTaskRow(connection, taskId) {
    const rows = await connection.query(
        `SELECT
            t.title,
            t.description,
            t.assigned_user_id,
            t.assigned_team_id,
            t.schedule_type,
            t.schedule_year,
            t.schedule_month,
            t.schedule_week_of_month,
            t.schedule_weekday,
            DATE_FORMAT(ti.due_date, '%Y-%m-%d') AS due_date,
            TIME_FORMAT(ti.due_time, '%H:%i:%s') AS due_time
         FROM tasks t
         JOIN task_instances ti ON ti.task_id = t.id
         WHERE t.id = ? AND t.is_active = TRUE
         ORDER BY ti.due_date, ti.due_time
         LIMIT 1`,
        [taskId]
    );

    if (rows.length === 0) {
        throw new HttpError(404, "TASK_NOT_FOUND", "Task not found.");
    }

    return rows[0];
}

const STATUS_FILTERS = {
    open: "ti.status = 'open'",
    completed: "ti.status = 'completed'",
    overdue: "ti.status = 'open' AND TIMESTAMP(ti.due_date, ti.due_time) < NOW()"
};

// Turns the query parameters of GET /tasks into SQL conditions for findTaskCards.
function buildTaskFilter(query = {}) {
    const conditions = [];
    const parameters = [];

    if (query.from !== undefined) {
        conditions.push("ti.due_date >= ?");
        parameters.push(validateDate(query.from, "from"));
    }

    if (query.to !== undefined) {
        conditions.push("ti.due_date <= ?");
        parameters.push(validateDate(query.to, "to"));
    }

    if (query.from !== undefined && query.to !== undefined && query.from > query.to) {
        throw validationError("from must not be after to.");
    }

    if (query.status !== undefined) {
        if (!Object.hasOwn(STATUS_FILTERS, query.status)) {
            throw validationError("status must be open, completed or overdue.");
        }
        conditions.push(STATUS_FILTERS[query.status]);
    }

    if (query.labelId !== undefined) {
        conditions.push("EXISTS (SELECT 1 FROM task_labels tl WHERE tl.task_id = t.id AND tl.label_id = ?)");
        parameters.push(parseId(query.labelId, "labelId"));
    }

    if (query.userId !== undefined) {
        conditions.push("t.assigned_user_id = ?");
        parameters.push(parseId(query.userId, "userId"));
    }

    if (query.teamId !== undefined) {
        conditions.push("t.assigned_team_id = ?");
        parameters.push(parseId(query.teamId, "teamId"));
    }

    if (query.recurring !== undefined) {
        if (query.recurring !== "true" && query.recurring !== "false") {
            throw validationError("recurring must be true or false.");
        }
        conditions.push(query.recurring === "true" ? "tr.id IS NOT NULL" : "tr.id IS NULL");
    }

    return [conditions.map((condition) => `AND ${condition}`).join(" "), parameters];
}

async function listTasks(query) {
    const [where, parameters] = buildTaskFilter(query);
    await generateInstances();
    return findTaskCards(where, parameters);
}

async function getTask(id) {
    const taskId = parseId(id, "id");
    await generateInstances(pool, taskId);
    const cards = await findTaskCards("AND t.id = ?", [taskId]);

    if (cards.length === 0) {
        throw new HttpError(404, "TASK_NOT_FOUND", "Task not found.");
    }

    return {
        ...cards[0],
        recurrenceRule: (await loadRecurrences(pool, taskId))[0]?.rule ?? null,
        instances: cards.map((card) => ({
            id: card.instanceId,
            dueDate: card.dueDate,
            dueTime: card.dueTime,
            completed: card.completed
        }))
    };
}

async function createTask(body) {
    const task = parseTaskInput(body);
    const createdByUserId = parseId(body.createdByUserId, "createdByUserId");
    const recurrence = parseRecurrence(body.recurrence, task.dueDate);
    if (recurrence) {
        task.dueDate = getFirstOccurrence(recurrence);
    }
    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();
        await ensureRecordExists(connection, "users", createdByUserId, "createdByUserId", true);
        await ensureRecordExists(connection, "users", task.assignedUserId, "assignedUserId", true);
        await ensureRecordExists(connection, "teams", task.assignedTeamId, "assignedTeamId");

        const result = await connection.query(
            `INSERT INTO tasks (
                title, description, schedule_type, schedule_date,
                schedule_year, schedule_month, schedule_week_of_month, schedule_weekday,
                default_due_time, created_by_user_id,
                assigned_user_id, assigned_team_id
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                task.title,
                task.description,
                ...scheduleValues(task),
                task.dueTime,
                createdByUserId,
                task.assignedUserId,
                task.assignedTeamId
            ]
        );
        const taskId = Number(result.insertId);

        await replaceLabels(connection, taskId, task.labelIds ?? []);
        await saveRecurrence(connection, taskId, recurrence);
        const instanceResult = await connection.query(
            "INSERT INTO task_instances (task_id, due_date, due_time) VALUES (?, ?, ?)",
            [taskId, task.dueDate, task.dueTime]
        );
        await generateInstances(connection, taskId);

        await connection.commit();
        const cards = await findTaskCards("AND ti.id = ?", [Number(instanceResult.insertId)]);
        return cards[0];
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

async function updateTask(id, body) {
    const taskId = parseId(id, "id");
    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();
        const current = await getTaskRow(connection, taskId);
        const task = parseTaskInput(body, current);

        await ensureRecordExists(connection, "users", task.assignedUserId, "assignedUserId", true);
        await ensureRecordExists(connection, "teams", task.assignedTeamId, "assignedTeamId");

        await connection.query(
            `UPDATE tasks
             SET title = ?, description = ?, default_due_time = ?,
                 assigned_user_id = ?, assigned_team_id = ?,
                 schedule_type = ?, schedule_date = ?, schedule_year = ?,
                 schedule_month = ?, schedule_week_of_month = ?, schedule_weekday = ?
             WHERE id = ?`,
            [
                task.title,
                task.description,
                task.dueTime,
                task.assignedUserId,
                task.assignedTeamId,
                ...scheduleValues(task),
                taskId
            ]
        );

        const scheduleChanged = Object.keys(body).some((key) => key.startsWith("schedule"));
        if (scheduleChanged || body.dueDate !== undefined || body.dueTime !== undefined) {
            await connection.query(
                `UPDATE task_instances
                 SET due_date = ?, due_time = ?
                 WHERE task_id = ? AND status = 'open'
                 ORDER BY due_date, due_time
                 LIMIT 1`,
                [task.dueDate, task.dueTime, taskId]
            );
        }

        if (task.labelIds !== undefined) {
            await replaceLabels(connection, taskId, task.labelIds);
        }

        if (body.recurrence !== undefined) {
            const rule = parseRecurrence(body.recurrence, task.dueDate);
            if (rule) getFirstOccurrence(rule);
            await saveRecurrence(connection, taskId, rule);
            await replaceOpenInstances(connection, taskId, rule, task);
        }

        await connection.commit();
        const cards = await findTaskCards("AND t.id = ?", [taskId]);
        return cards[0];
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

async function deleteTask(id) {
    const taskId = parseId(id, "id");
    const result = await pool.query(
        "UPDATE tasks SET is_active = FALSE WHERE id = ? AND is_active = TRUE",
        [taskId]
    );

    if (result.affectedRows === 0) {
        throw new HttpError(404, "TASK_NOT_FOUND", "Task not found.");
    }
}

async function updateTaskInstanceStatus(id, body) {
    const instanceId = parseId(id, "instanceId");

    if (!body || typeof body.completed !== "boolean") {
        throw validationError("completed must be a boolean.");
    }

    const rows = await pool.query(
        `SELECT ti.id
         FROM task_instances ti
         JOIN tasks t ON t.id = ti.task_id
         WHERE ti.id = ? AND t.is_active = TRUE`,
        [instanceId]
    );

    if (rows.length === 0) {
        throw new HttpError(404, "TASK_INSTANCE_NOT_FOUND", "Task instance not found.");
    }

    const status = body.completed ? "completed" : "open";
    await pool.query(
        `UPDATE task_instances
         SET status = ?, completed_at = IF(? = 'completed', NOW(), NULL)
         WHERE id = ?`,
        [status, status, instanceId]
    );

    const cards = await findTaskCards("AND ti.id = ?", [instanceId]);
    return cards[0];
}

async function updateTaskInstanceDeadline(id, body) {
    const instanceId = parseId(id, "instanceId");
    const dueDate = validateDate(body?.dueDate);
    const dueTime = validateTime(body?.dueTime);
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [instance] = await connection.query(
            `SELECT ti.task_id, ti.status,
                    DATE_FORMAT(ti.due_date, '%Y-%m-%d') AS dueDate,
                    TIME_FORMAT(ti.due_time, '%H:%i:%s') AS dueTime,
                    DATE_FORMAT(COALESCE(ti.original_due_date, ti.due_date), '%Y-%m-%d') AS originalDate
             FROM task_instances ti
             JOIN tasks t ON t.id = ti.task_id AND t.is_active = TRUE
             WHERE ti.id = ? FOR UPDATE`,
            [instanceId]
        );
        if (!instance) throw new HttpError(404, "TASK_INSTANCE_NOT_FOUND", "Task instance not found.");
        if (instance.status !== "open") {
            throw new HttpError(409, "TASK_INSTANCE_COMPLETED", "Reopen this instance before rescheduling it.");
        }

        const previous = { dueDate: instance.dueDate, dueTime: instance.dueTime };
        if (dueDate !== previous.dueDate || dueTime !== previous.dueTime) {
            const [recurrence] = await loadRecurrences(connection, instance.task_id);
            // A move must not take the date and time of a scheduled occurrence outside the generation window.
            if (recurrence && dueDate !== instance.originalDate && dueTime === recurrence.dueTime
                && getOccurrences(recurrence.rule, dueDate, dueDate).includes(dueDate)) {
                throw new HttpError(409, "RECURRENCE_SLOT_TAKEN", "Another occurrence is scheduled for that date and time.");
            }

            await connection.query(
                `UPDATE task_instances
                 SET original_due_date = ?, due_date = ?, due_time = ?
                 WHERE id = ?`,
                [recurrence ? instance.originalDate : null, dueDate, dueTime, instanceId]
            );
            // The planner recreates pending mail at the new time. Preserve sent and failed deliveries.
            await connection.query(
                "DELETE FROM reminder_deliveries WHERE task_instance_id = ? AND status = 'pending'",
                [instanceId]
            );
        }

        await connection.commit();
        return { instanceId, dueDate, dueTime, previous };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

module.exports = {
    listTasks,
    getTask,
    createTask,
    updateTask,
    deleteTask,
    updateTaskInstanceStatus,
    updateTaskInstanceDeadline
};
