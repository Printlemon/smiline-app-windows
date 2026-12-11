// Loads the data the desktop widgets show, using the sign-in the app
// already holds (the session cookie). Nothing is stored on disk.
//
//   api.php?action=appointments.list   today's visits and events, and tasks
//   api.php?action=tasks.done / tasks.save   ticking and adding tasks (POST)
//   app.php                            the security token for changes
//
// Doctors (portal accounts) and signed-out users get "sign in".

const { session } = require("electron");
const config = require("./config");

let log = console;
let csrfToken = null;

class LoggedOut extends Error {}

async function request(path, options = {}) {
    let res;
    try {
        res = await session.defaultSession.fetch(config.BASE_URL + "/" + path, {
            cache: "no-store",
            credentials: "include",
            redirect: "manual",
            ...options
        });
    } catch (e) {
        // Electron reports a stopped redirect as an error ("Redirect was
        // cancelled"): the website sent us to the sign-in page.
        if (/redirect/i.test(String(e && e.message))) throw new LoggedOut();
        throw e;
    }
    // Not signed in: pages redirect to the sign-in page, the API says 401.
    if (res.status === 0 || res.status === 401 || (res.status >= 300 && res.status < 400) || res.type === "opaqueredirect") throw new LoggedOut();
    return res;
}

async function json(path, options) {
    const res = await request(path, options);
    const type = res.headers.get("content-type") || "";
    if (!type.includes("json")) throw new LoggedOut();
    const data = await res.json();
    if (!res.ok || data.ok === false) {
        const err = new Error(data.error || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
    }
    return data;
}

// Reads the security token from the lab dashboard page.
async function loadToken() {
    const res = await request("app.php");
    const html = await res.text();
    const token = html.match(/"csrf"\s*:\s*"([^"]+)"/);
    if (!token) throw new LoggedOut();
    csrfToken = token[1];
}

function pad(n) {
    return String(n).padStart(2, "0");
}

function dayKey(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// "2026-12-11 09:30:00" -> "2026-12-11T09:30:00" (what the widget page reads)
function iso(dt) {
    return String(dt || "").replace(" ", "T");
}

function shortDay(key) {
    const d = new Date(key + "T00:00:00");
    return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

// Everything the four widgets need, in one object.
async function load() {
    const now = new Date();
    const today = dayKey(now);
    const from = new Date(now);
    from.setDate(from.getDate() - 7); // late tasks from the last week
    const to = new Date(now);
    to.setDate(to.getDate() + 1);

    const data = await json(`api.php?action=appointments.list&start=${encodeURIComponent(dayKey(from) + " 00:00")}&end=${encodeURIComponent(dayKey(to) + " 00:00")}`);

    const appointments = (data.appointments || [])
        .filter((a) => {
            const day = String(a.start_at || "").slice(0, 10);
            const status = String(a.status || "").toLowerCase();
            return day === today && !["cancelled", "canceled"].includes(status);
        })
        .map((a) => {
            const title = String(a.title || "");
            const doctor = a.doctor_name || "";
            return {
                id: (a.id || "") + "|" + a.start_at,
                start: iso(a.start_at),
                end: iso(a.end_at),
                name: title || (doctor ? "Visit · " + doctor : "Visit"),
                service: a.location || "",
                doctor: doctor && !title.includes(doctor) ? doctor : "",
                status: a.status || "",
                done: String(a.status || "").toLowerCase() === "done"
            };
        })
        .sort((a, b) => String(a.start).localeCompare(String(b.start)));

    // Open tasks due today or late, and today's ticked ones.
    const todos = (data.tasks || [])
        .filter((t) => String(t.due_on) <= today && (!t.done || t.due_on === today))
        .sort((a, b) => (Number(a.done) - Number(b.done)) || (String(a.due_on) + (a.due_time || "99")).localeCompare(String(b.due_on) + (b.due_time || "99")))
        .map((t) => {
            const when = t.due_on === today ? (t.due_time || "") : "Late · " + shortDay(t.due_on);
            return {
                id: `${Number(t.id)}|${t.due_on}`,
                text: [when, String(t.title || "")].filter(Boolean).join(" · "),
                done: !!t.done
            };
        });

    return {
        status: "ok",
        updatedAt: Date.now(),
        appointments,
        todos,
        summary: {
            total: appointments.length,
            done: appointments.filter((a) => a.done).length,
            canSeePayments: false,
            paidToday: 0,
            paidCount: 0
        }
    };
}

// To-do changes from the widget: add a task for today, tick / untick.
async function todoAction(payload) {
    let action;
    let body;
    if (payload && payload.action === "todo_add") {
        const title = String(payload.title || "").trim().slice(0, 200);
        if (!title) throw new Error("Empty task");
        action = "tasks.save";
        body = { title, due_on: dayKey(new Date()) };
    } else if (payload && payload.action === "todo_update") {
        const [id, day] = String(payload.id || "").split("|");
        if (!Number(id) || !/^\d{4}-\d{2}-\d{2}$/.test(day || "")) throw new Error("Bad task");
        action = "tasks.done";
        body = { id: Number(id), due_on: day, done: !!payload.done };
    } else {
        throw new Error("Unknown action");
    }

    const send = async () => {
        if (!csrfToken) await loadToken();
        return json(`api.php?action=${action}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
            body: JSON.stringify(body)
        });
    };
    try {
        return await send();
    } catch (e) {
        if (e.status === 419 || e.status === 403) { // token changed (new sign-in): fetch it again once
            csrfToken = null;
            return send();
        }
        throw e;
    }
}

// Called after a sign in / sign out in the dashboard.
function resetLogin() {
    csrfToken = null;
}

function setLogger(l) {
    log = l;
}

module.exports = { load, todoAction, resetLogin, setLogger, LoggedOut };
