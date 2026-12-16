# Sprint 1 API contract

Base URL: `http://localhost:3001/api`

All request and response fields use `camelCase`. Successful responses use a
`data` property. Validation and server errors use this shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request is invalid.",
    "details": ["title is required"]
  }
}
```

Other general codes: `INVALID_JSON` (400), `ROUTE_NOT_FOUND` (404),
`CONFLICT` (409, e.g. duplicate values), `INVALID_RELATION` (400, referenced
record missing) and `INTERNAL_ERROR` (500). Unexpected errors are logged on the
server without request data.

Request bodies must be JSON objects up to 100 kB, otherwise the API returns `400` or `413`.

## Task card representation

`GET /api/tasks` returns task instances because recurring tasks must be
completed independently.

```json
{
  "id": 12,
  "instanceId": 31,
  "title": "Sprintbericht fertigstellen",
  "description": "Statusbericht abgeben",
  "dueDate": "2026-10-14",
  "dueTime": "17:00",
  "scheduleType": "date",
  "schedule": null,
  "recurrence": null,
  "reminder": "3 Tage vorher",
  "labels": [
    { "id": 2, "name": "Schule", "color": "schule" }
  ],
  "assignee": {
    "type": "user",
    "id": 1,
    "name": "Fabio",
    "initials": "FA"
  },
  "completed": false
}
```

For Sprint 1 the frontend may display the first entry from `labels`, while the
API keeps the array so that the database's many-to-many relation is preserved.

## Tasks

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/tasks` | List task instances |
| `GET` | `/tasks/:id` | Read one task and its current instances |
| `POST` | `/tasks` | Create a task and its first instance |
| `PATCH` | `/tasks/:id` | Update task master data |
| `DELETE` | `/tasks/:id` | Deactivate a task (`is_active = false`) |
| `PATCH` | `/task-instances/:instanceId/status` | Complete or reopen exactly one task instance |

Minimal create-task body:

```json
{
  "title": "Sprintbericht fertigstellen",
  "description": "Statusbericht abgeben",
  "scheduleType": "date",
  "dueDate": "2026-10-14",
  "dueTime": "17:00",
  "assignedUserId": 1,
  "assignedTeamId": null,
  "labelIds": [2]
}
```

Status body:

```json
{ "completed": true }
```

At most one of `assignedUserId` and `assignedTeamId` may be set.

## Filters

`GET /tasks` accepts these optional query parameters. They can be combined and
only instances matching all of them are returned.

| Parameter | Value | Matches |
| --- | --- | --- |
| `from`, `to` | `YYYY-MM-DD` | instances due on or after / on or before that date |
| `status` | `open`, `completed`, `overdue` | `overdue` = open and due before now |
| `labelId` | label id | tasks with that label |
| `userId` | user id | tasks assigned to that user |
| `teamId` | team id | tasks assigned to that team |
| `recurring` | `true`, `false` | tasks with or without a recurrence rule |

Example: `GET /tasks?from=2026-11-01&to=2026-11-30&status=open&userId=1`.
Invalid values return `400 VALIDATION_ERROR`.

## Scheduling

`scheduleType` is `date` (default), `week` or `weekday_in_month`. For the
latter two `dueDate` is ignored and calculated from these fields:

| Field | `week` | `weekday_in_month` |
| --- | --- | --- |
| `scheduleYear` | required | required |
| `scheduleMonth` (1–12) | required | required |
| `scheduleWeekOfMonth` (1–5) | required | required |
| `scheduleWeekday` (1 = Monday … 7 = Sunday) | – | required |

Week N of a month covers the days `7N-6` to `7N`. A `week` task is due on the
last day of that week (or the month's last day), a `weekday_in_month` task on
the given weekday in it, e.g. week 2 + weekday 3 = second Wednesday. A week
that does not exist in the month returns `400`. Task cards return these values
as `schedule` (`null` for `date`).

Fields of another schedule type must be `null` or missing, e.g. `scheduleWeekday`
with `week`. Dates must be valid and between 2000 and 2100. All invalid values
return `400 VALIDATION_ERROR`.

## Recurrence

`POST /tasks` and `PATCH /tasks/:id` accept an optional `recurrence` object.
`null` removes the rule. `GET /tasks/:id` returns it as `recurrenceRule`.

```json
{
  "type": "weekly",
  "startDate": "2026-10-28",
  "endDate": null,
  "weekdays": [1, 5]
}
```

| `type` | Fields | Default from `startDate` |
| --- | --- | --- |
| `daily` | – | – |
| `weekly` | `weekdays` (1 = Monday … 7 = Sunday) | weekday of start |
| `monthly_day` | `dayOfMonth` (1–31) | day of start |
| `monthly_weekday` | `weekOfMonth` (1–5), `weekday` (1–7) | from start |
| `yearly` | `monthOfYear` (1–12), `dayOfMonth` | from start |

`startDate` defaults to `dueDate`, `endDate` is optional. When a task is created
with a rule, its first instance is the first date that matches the rule.
Months without the requested day (e.g. 31) are skipped. Fields of another
`type`, an `endDate` before `startDate` and a rule without any matching date
return `400 VALIDATION_ERROR`.

Instances of recurring tasks are created automatically up to 30 days ahead
whenever `GET /tasks` or `GET /tasks/:id` is called. Each instance is completed
on its own via `PATCH /task-instances/:instanceId/status`. When the rule of a
task changes, its open instances from today on are rebuilt from the new rule;
completed instances are kept.

Completing an instance (`{ "completed": true }`) changes only that instance;
`{ "completed": false }` reopens it. The response is the updated task card.
Unknown instances return `404 TASK_INSTANCE_NOT_FOUND`.

## Reminders

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/tasks/:id/reminders` | List the reminders of a task |
| `POST` | `/tasks/:id/reminders` | Create a reminder |
| `PATCH` | `/reminders/:id` | Change `amount`, `unit` or `isActive` |
| `DELETE` | `/reminders/:id` | Delete a reminder |

```json
{ "id": 4, "taskId": 1, "amount": 3, "unit": "days", "isActive": true }
```

`amount` is a positive integer, `unit` is `minutes`, `hours`, `days` or
`weeks`, `isActive` defaults to `true`. The same `amount` and `unit` twice on
one task returns `409`. Task cards still show the first active reminder as text
in `reminder`.

An active reminder must be in the future for at least one open instance of the
task, otherwise create and update return `400 VALIDATION_ERROR`.

Reminder emails are sent by the backend itself, there is no endpoint for it.
See "E-Mail-Versand" in the README.

## Labels

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/labels` | List labels with their task counts |
| `GET` | `/labels/:id` | Read one label |
| `POST` | `/labels` | Create a label from `name` and `color` |
| `PATCH` | `/labels/:id` | Change a label's name or color |
| `DELETE` | `/labels/:id` | Delete an unused label |

Label responses contain numeric `id`, `name`, `color` and `taskCount` (number of
active tasks using the label). A label still linked to a task cannot be deleted.
`color` may only contain letters, numbers, `#` and `-`.

## Users

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/users` | List active users |
| `POST` | `/users` | Create a user from `name`, `email`, and `initials` |
| `DELETE` | `/users/:id` | Deactivate a user |

Users contain numeric `id`, `name`, `email` and `initials`. Deactivated users no
longer appear in `GET /users`.

## Teams

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/teams` | List teams and their members |
| `POST` | `/teams` | Create a team with `name`, `initials` and `memberIds` |
| `PATCH` | `/teams/:id` | Update team data and members |
| `DELETE` | `/teams/:id` | Delete a team when it is not required by active work |

Teams contain numeric `id`, `name`, `initials`, `createdByUserId` and `members`.
Each member has `id`, `name`, `initials` and `role`. `memberIds` in a create or
update request must refer to active users. Deleting a team with active assigned
tasks returns `409`.

The optional `adminIds` array sets which members have the `admin` role; every
admin must also be a member. When a team is created without `adminIds`, the
creator becomes admin if they are a member. When a team is updated without
`adminIds`, the remaining members keep their stored roles. An update that would
leave a team without an admin returns `409 LAST_ADMIN`.

The logged-in user is the creator of a new team. Only admins of a team may
update or delete it, other users get `403 FORBIDDEN`. Deactivating the last
admin of a team with `DELETE /users/:id` returns `409 LAST_ADMIN`.

For these reference endpoints, successful reads, creates and updates also use
`{ "data": ... }`, like the task endpoints.

## Authentication

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/auth/register` | Create an account from `name`, `email` and `password` |
| `POST` | `/auth/login` | Log in with `email` and `password` |
| `GET` | `/auth/me` | Read the logged-in user |
| `POST` | `/auth/logout` | Log out (`204`) |

Register (`201`) and login (`200`) return
`{ "data": { "token": "...", "user": { ... } } }`. The user contains `id`,
`name`, `email` and `initials`; initials are derived from the name. `password`
needs 8 to 72 characters. An already registered email returns `409`.

Send the token as `Authorization: Bearer <token>`. It expires after
`JWT_EXPIRES_IN` (default `8h`). Wrong credentials, inactive users and missing
or invalid tokens return `401`. Logout is stateless: the client deletes the
token.

All other `/api` endpoints need the token. Only `/auth/register`,
`/auth/login` and `/health` are public. New tasks use the logged-in user as
creator, `createdByUserId` in the body is ignored.

Rate limits per IP: 300 requests per 15 minutes on `/api`, 10 per 15 minutes on
`/auth/login` and `/auth/register` together. Above the limit the API returns
`429 TOO_MANY_REQUESTS`. CORS only allows the origins in `CORS_ORIGIN`.

## Required status codes

- `200` for successful reads and updates
- `201` for successful creates
- `204` for successful deletes
- `400` for validation failures
- `401` for missing or invalid authentication
- `403` when the user may not do the action
- `404` when a requested record does not exist
- `409` for unique or relationship conflicts
- `429` when the rate limit is reached
- `500` for unexpected server errors
