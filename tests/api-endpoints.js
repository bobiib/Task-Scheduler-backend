require("dotenv").config({ quiet: true });

// Issue #58: Testet die API-Endpunkte gegen einen laufenden Server.
// Alle Testdaten werden am Ende wieder gelöscht oder deaktiviert.
const API_URL = process.env.API_URL || `http://localhost:${process.env.PORT || 3000}/api`;
const prefix = `apitest_${Date.now()}`;
const password = "apitest-password";
let passed = 0;
let failed = 0;

async function request(method, path, { token, body, raw } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(API_URL + path, {
        method,
        headers,
        body: raw ?? (body === undefined ? undefined : JSON.stringify(body))
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
}

// Prüft Statuscode und optional eine Bedingung auf der Antwort.
function check(description, response, status, condition = () => true) {
    let ok = false;
    try {
        ok = response.status === status && condition(response.body);
    } catch {
        ok = false;
    }
    if (ok) {
        passed++;
        console.log(`PASS: ${description}`);
    } else {
        failed++;
        console.log(`FAIL: ${description} (Status ${response.status}, erwartet ${status})`);
        console.log(`      ${JSON.stringify(response.body)?.slice(0, 300)}`);
    }
    return ok;
}

const isError = (code) => (body) => body.error.code === code;

function dateIn(days) {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return date.toISOString().slice(0, 10);
}

async function main() {
    const created = { tasks: [], reminders: [], users: [] };
    let tokenA;
    let tokenB;
    let label;
    let team;

    try {
        // Auth (höchstens 6 Anfragen wegen Rate Limit)
        let response = await request("POST", "/auth/register", {
            body: { name: `${prefix} Alpha`, email: `${prefix}_a@example.test`, password }
        });
        check("Register gibt Token und User zurück", response, 201,
            (body) => typeof body.data.token === "string" && body.data.user.id > 0);
        tokenA = response.body?.data?.token;
        if (!tokenA) throw new Error("Ohne Token können die weiteren Tests nicht laufen.");
        const userA = response.body.data.user;
        created.users.push(userA.id);

        response = await request("POST", "/auth/register", {
            body: { name: `${prefix} Alpha`, email: userA.email, password }
        });
        check("Doppelte E-Mail gibt 409", response, 409);

        response = await request("POST", "/auth/register", {
            body: { name: `${prefix} Kurz`, email: `${prefix}_k@example.test`, password: "kurz" }
        });
        check("Zu kurzes Passwort gibt 400", response, 400, isError("VALIDATION_ERROR"));

        response = await request("POST", "/auth/register", {
            body: { name: `${prefix} Beta`, email: `${prefix}_b@example.test`, password }
        });
        check("Zweiter User wird registriert", response, 201);
        tokenB = response.body.data.token;
        const userB = response.body.data.user;
        created.users.push(userB.id);

        response = await request("POST", "/auth/login", { body: { email: userA.email, password } });
        check("Login mit richtigem Passwort gibt 200", response, 200, (body) => !!body.data.token);

        response = await request("POST", "/auth/login", { body: { email: userA.email, password: "falsches-passwort" } });
        check("Login mit falschem Passwort gibt 401", response, 401, isError("INVALID_CREDENTIALS"));

        check("/auth/me ohne Token gibt 401", await request("GET", "/auth/me"), 401);
        check("/auth/me mit ungültigem Token gibt 401", await request("GET", "/auth/me", { token: "ungueltig" }), 401);
        check("/auth/me mit Token gibt den User", await request("GET", "/auth/me", { token: tokenA }), 200,
            (body) => body.data.id === userA.id);

        // Allgemeine Fehler
        check("Array als Body gibt 400", await request("POST", "/labels", { token: tokenA, raw: "[]" }), 400,
            isError("VALIDATION_ERROR"));
        check("Ungültiges JSON gibt 400", await request("POST", "/labels", { token: tokenA, raw: "{kaputt" }), 400,
            isError("INVALID_JSON"));
        check("Unbekannte Route gibt 404", await request("GET", "/gibt-es-nicht", { token: tokenA }), 404);

        // Labels
        response = await request("POST", "/labels", { token: tokenA, body: { name: `${prefix} Label`, color: "#ff0000" } });
        check("Label erstellen gibt 201", response, 201, (body) => body.data.id > 0);
        label = response.body.data;
        check("Ungültige Label-Farbe gibt 400",
            await request("POST", "/labels", { token: tokenA, body: { name: `${prefix} X`, color: "red;x" } }), 400);
        check("Label lesen gibt 200", await request("GET", `/labels/${label.id}`, { token: tokenA }), 200,
            (body) => body.data.name === label.name);
        check("Unbekanntes Label gibt 404", await request("GET", "/labels/999999999", { token: tokenA }), 404);
        check("Label ändern gibt 200",
            await request("PATCH", `/labels/${label.id}`, { token: tokenA, body: { color: "blue" } }), 200,
            (body) => body.data.color === "blue");

        // Teams und Berechtigungen
        response = await request("POST", "/teams", {
            token: tokenA, body: { name: `${prefix} Team`, initials: "AT", memberIds: [userA.id, userB.id] }
        });
        check("Team erstellen gibt 201, Ersteller ist Admin", response, 201,
            (body) => body.data.members.find((member) => member.id === userA.id).role === "admin");
        team = response.body.data;
        check("Nicht-Admin darf Team nicht ändern",
            await request("PATCH", `/teams/${team.id}`, { token: tokenB, body: { name: "Neu" } }), 403);
        check("Letzten Admin entfernen gibt 409",
            await request("PATCH", `/teams/${team.id}`, { token: tokenA, body: { adminIds: [] } }), 409,
            isError("LAST_ADMIN"));

        // Tasks
        response = await request("POST", "/tasks", {
            token: tokenA,
            body: {
                title: `${prefix} Einmalig`, scheduleType: "date", dueDate: dateIn(60), dueTime: "17:00",
                assignedUserId: userA.id, labelIds: [label.id]
            }
        });
        check("Einmaligen Task erstellen gibt 201", response, 201, (body) => body.data.instanceId > 0);
        const task = response.body.data;
        created.tasks.push(task.id);

        response = await request("POST", "/tasks", {
            token: tokenA,
            body: {
                title: `${prefix} Wöchentlich`, dueDate: dateIn(7), dueTime: "08:00",
                recurrence: { type: "weekly", startDate: dateIn(7), weekdays: [1] }
            }
        });
        check("Wiederkehrenden Task erstellen gibt 201", response, 201);
        const recurringTask = response.body.data;
        created.tasks.push(recurringTask.id);

        check("Task ohne Titel gibt 400",
            await request("POST", "/tasks", { token: tokenA, body: { dueDate: dateIn(1) } }), 400);
        check("Task mit zwei Zuweisungen gibt 400", await request("POST", "/tasks", {
            token: tokenA,
            body: { title: `${prefix} X`, dueDate: dateIn(1), assignedUserId: userA.id, assignedTeamId: team.id }
        }), 400);

        const listed = (id) => (body) => Array.isArray(body.data) && body.data.some((card) => card.id === id);
        check("GET /tasks gibt ein Array", await request("GET", "/tasks", { token: tokenA }), 200, listed(task.id));
        check("Filter status=open", await request("GET", "/tasks?status=open", { token: tokenA }), 200, listed(task.id));
        check("Filter recurring=true", await request("GET", "/tasks?recurring=true", { token: tokenA }), 200,
            (body) => listed(recurringTask.id)(body) && !listed(task.id)(body));
        check("Filter labelId", await request("GET", `/tasks?labelId=${label.id}`, { token: tokenA }), 200,
            (body) => body.data.length === 1 && body.data[0].id === task.id);
        check("Filter from/to", await request("GET", `/tasks?from=${dateIn(59)}&to=${dateIn(61)}`, { token: tokenA }),
            200, listed(task.id));
        check("Ungültiger Filter status gibt 400",
            await request("GET", "/tasks?status=xyz", { token: tokenA }), 400, isError("VALIDATION_ERROR"));
        check("Ungültiger Filter from gibt 400",
            await request("GET", "/tasks?from=abc", { token: tokenA }), 400, isError("VALIDATION_ERROR"));

        check("Task lesen gibt 200", await request("GET", `/tasks/${recurringTask.id}`, { token: tokenA }), 200,
            (body) => body.data.recurrenceRule.type === "weekly" && body.data.instances.length > 0);
        check("Unbekannter Task gibt 404", await request("GET", "/tasks/999999999", { token: tokenA }), 404,
            isError("TASK_NOT_FOUND"));
        check("Task ändern gibt 200",
            await request("PATCH", `/tasks/${task.id}`, { token: tokenA, body: { title: `${prefix} Geändert` } }), 200,
            (body) => body.data.title === `${prefix} Geändert`);

        const status = `/task-instances/${task.instanceId}/status`;
        check("Instanz abschliessen gibt 200",
            await request("PATCH", status, { token: tokenA, body: { completed: true } }), 200,
            (body) => body.data.completed === true);
        check("Instanz wieder öffnen gibt 200",
            await request("PATCH", status, { token: tokenA, body: { completed: false } }), 200,
            (body) => body.data.completed === false);
        check("Unbekannte Instanz gibt 404", await request("PATCH", "/task-instances/999999999/status", {
            token: tokenA, body: { completed: true }
        }), 404, isError("TASK_INSTANCE_NOT_FOUND"));

        // Reminders
        response = await request("POST", `/tasks/${task.id}/reminders`, { token: tokenA, body: { amount: 3, unit: "days" } });
        check("Reminder erstellen gibt 201", response, 201, (body) => body.data.isActive === true);
        const reminder = response.body.data;
        created.reminders.push(reminder.id);
        check("Ungültige Einheit gibt 400", await request("POST", `/tasks/${task.id}/reminders`, {
            token: tokenA, body: { amount: 3, unit: "jahre" }
        }), 400);
        check("Reminder lesen gibt 200", await request("GET", `/tasks/${task.id}/reminders`, { token: tokenA }), 200,
            (body) => body.data.some((item) => item.id === reminder.id));
        check("Reminder ändern gibt 200",
            await request("PATCH", `/reminders/${reminder.id}`, { token: tokenA, body: { amount: 2 } }), 200,
            (body) => body.data.amount === 2);
        check("Reminder löschen gibt 204", await request("DELETE", `/reminders/${reminder.id}`, { token: tokenA }), 204);
        created.reminders.pop();
    } finally {
        // Aufräumen: Labels zuerst vom Task lösen, sonst kann das Label nicht gelöscht werden.
        for (const id of created.reminders) await request("DELETE", `/reminders/${id}`, { token: tokenA });
        for (const id of created.tasks) {
            await request("PATCH", `/tasks/${id}`, { token: tokenA, body: { labelIds: [] } });
            check(`Task ${id} löschen gibt 204`, await request("DELETE", `/tasks/${id}`, { token: tokenA }), 204);
        }
        if (team) check("Team löschen gibt 204", await request("DELETE", `/teams/${team.id}`, { token: tokenA }), 204);
        if (label) check("Label löschen gibt 204", await request("DELETE", `/labels/${label.id}`, { token: tokenA }), 204);
        for (const id of created.users.reverse()) {
            check(`User ${id} deaktivieren gibt 204`, await request("DELETE", `/users/${id}`, { token: tokenA }), 204);
        }
    }
}

main()
    .catch((error) => {
        failed++;
        console.error("Test abgebrochen:", error.message);
    })
    .finally(() => {
        console.log(`\n${passed} Tests bestanden, ${failed} fehlgeschlagen.`);
        process.exitCode = failed ? 1 : 0;
    });
