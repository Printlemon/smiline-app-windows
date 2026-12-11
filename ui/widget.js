// A desktop widget: "today" (visits) or "todo" (tasks). The app fetches the
// data from the dashboard with its own sign-in; this page only draws it.
(function () {
    var T = window.__TAURI__;
    var W = window.__SML_WIDGET__ || { id: "today", title: "Today" };
    var REFRESH_MS = 2 * 60 * 1000;
    var body = document.getElementById("body");
    var foot = document.getElementById("foot");
    var refreshBtn = document.getElementById("refresh");
    var last = null;      // last good data
    var loading = false;

    document.getElementById("title").textContent = W.title;

    function invoke(cmd, args) { return T.core.invoke(cmd, args || {}); }
    function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
    function pad(n) { return (n < 10 ? "0" : "") + n; }
    function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
    function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
    function hm(dt) { return String(dt || "").slice(11, 16); }
    function parse(dt) { return new Date(String(dt).replace(" ", "T")); }
    function dayLabel(s) {
        var d = new Date(s + "T00:00:00");
        return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
    }
    var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

    function setTheme(dark) { document.documentElement.classList.toggle("dark", !!dark); }

    function message(title, text, button) {
        body.innerHTML = '<div class="empty"><b>' + esc(title) + "</b>" + esc(text) +
            (button ? '<br><button type="button" data-open="overview">' + esc(button) + "</button>" : "") + "</div>";
    }

    // ------------------------------------------------------------ today
    function drawToday(data) {
        var now = new Date();
        var today = ymd(now);
        var list = (data.appointments || []).filter(function (a) {
            return a.status !== "cancelled" && String(a.start_at).slice(0, 10) <= today && String(a.end_at).slice(0, 10) >= today;
        }).sort(function (a, b) { return String(a.start_at).localeCompare(String(b.start_at)); });

        document.getElementById("sub").textContent = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
        if (!list.length) {
            body.innerHTML = '<div class="empty"><b>No visits today</b>Visits and events from the calendar appear here.</div>';
            foot.textContent = "Updated " + now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
            return;
        }
        var nextMarked = false;
        var max = 7;
        var html = list.slice(0, max).map(function (a) {
            var start = parse(a.start_at), end = parse(a.end_at);
            var tag = "", cls = "row";
            if (a.status === "done") { tag = '<span class="tag done">Done</span>'; cls += " past"; }
            else if (start <= now && end > now) tag = '<span class="tag now">Now</span>';
            else if (end <= now) cls += " past";
            else if (!nextMarked) { tag = '<span class="tag">Next</span>'; nextMarked = true; }
            var allDay = String(a.start_at).slice(11, 16) === "00:00" && String(a.end_at).slice(11, 16) === "00:00";
            var who = a.doctor_name && String(a.title || "").indexOf(a.doctor_name) < 0 ? a.doctor_name : "";
            var meta = [who, a.location].filter(Boolean).join(" · ");
            return '<div class="' + cls + '" data-open="calendar"><span class="time">' + (allDay ? "All day" : esc(hm(a.start_at))) + "</span>" +
                '<span class="what"><b>' + esc(a.title || "Visit") + "</b>" + (meta ? "<span>" + esc(meta) + "</span>" : "") + "</span>" + tag + "</div>";
        }).join("");
        if (list.length > max) html += '<div class="more">+' + (list.length - max) + " more</div>";
        body.innerHTML = html;
        var left = list.filter(function (a) { return a.status !== "done" && parse(a.end_at) > now; }).length;
        foot.textContent = list.length + (list.length === 1 ? " visit" : " visits") + " today · " + left + " left · updated " +
            now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    }

    // ------------------------------------------------------------ to do
    function drawTodo(data) {
        var now = new Date();
        var today = ymd(now);
        var tasks = (data.tasks || []).filter(function (t) { return String(t.due_on) <= today; });
        var open = tasks.filter(function (t) { return !t.done; }).sort(function (a, b) {
            return (String(a.due_on) + (a.due_time || "99")).localeCompare(String(b.due_on) + (b.due_time || "99"));
        });
        var doneToday = tasks.filter(function (t) { return t.done && t.due_on === today; });
        var late = open.filter(function (t) { return t.due_on < today || (t.due_time && t.due_time < hm(ymd(now) + " " + pad(now.getHours()) + ":" + pad(now.getMinutes()))); });

        document.getElementById("sub").textContent = open.length ? open.length + " open" : "";
        if (!open.length) {
            body.innerHTML = '<div class="empty"><b>All done</b>' + (doneToday.length ? doneToday.length + " ticked off today." : "Tasks from the calendar appear here.") + "</div>";
        } else {
            body.innerHTML = open.slice(0, 12).map(function (t) {
                var isLate = late.indexOf(t) >= 0;
                var when = t.due_on === today ? (t.due_time ? t.due_time : "Today") : dayLabel(t.due_on);
                var meta = [when, t.doctor_name].filter(Boolean).join(" · ");
                return '<div class="row" data-open="calendar"><button class="check" type="button" title="Mark done" data-task="' + esc(t.id) + '" data-day="' + esc(t.due_on) + '"></button>' +
                    '<span class="what"><b>' + esc(t.title) + "</b><span>" + esc(meta) + "</span></span>" + (isLate ? '<span class="tag late">Late</span>' : "") + "</div>";
            }).join("") + (open.length > 12 ? '<div class="more" style="padding-left:40px">+' + (open.length - 12) + " more</div>" : "");
        }
        foot.textContent = (late.length ? late.length + " late · " : "") + doneToday.length + " done today · updated " +
            now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    }

    function draw(data) { if (W.id === "todo") drawTodo(data); else drawToday(data); }

    // ------------------------------------------------------------ loading
    function refresh() {
        if (loading) return;
        loading = true;
        refreshBtn.classList.add("spin");
        var now = new Date();
        var from = W.id === "todo" ? addDays(now, -7) : now;
        invoke("widget_fetch", { start: ymd(from) + " 00:00", end: ymd(addDays(now, 1)) + " 00:00" })
            .then(function (data) { last = data; draw(data); })
            .catch(function (err) {
                if (err === "signin") {
                    last = null;
                    message("Not signed in", "Sign in to the lab dashboard in the Smiline Lab app to see this.", "Open the app");
                } else if (last) {
                    draw(last);
                    foot.textContent = (err === "offline" ? "No connection" : "Could not refresh") + " · showing the last data";
                } else {
                    message(err === "offline" ? "No connection" : "Could not load", "It will try again by itself.");
                }
            })
            .finally(function () { loading = false; refreshBtn.classList.remove("spin"); });
    }

    body.addEventListener("click", function (e) {
        var check = e.target.closest("[data-task]");
        if (check) {
            e.stopPropagation();
            check.classList.add("on");
            check.innerHTML = CHECK;
            check.disabled = true;
            invoke("widget_task_done", { id: Number(check.getAttribute("data-task")), dueOn: check.getAttribute("data-day"), done: true })
                .then(refresh)
                .catch(function () { check.classList.remove("on"); check.innerHTML = ""; check.disabled = false; foot.textContent = "Could not save. Try again in the app."; });
            return;
        }
        var open = e.target.closest("[data-open]");
        if (open) invoke("widget_open", { what: open.getAttribute("data-open") });
    });
    refreshBtn.addEventListener("click", refresh);
    document.getElementById("hide").addEventListener("click", function () { invoke("widget_hide"); });
    document.addEventListener("contextmenu", function (e) { e.preventDefault(); });

    T.event.listen("widget-refresh", function () { setTimeout(refresh, 800); });
    T.event.listen("widget-theme", function (ev) { setTheme(ev.payload); });
    invoke("widget_info").then(function (info) { setTheme(info && info.dark); });

    message("Loading…", "");
    refresh();
    setInterval(refresh, REFRESH_MS);
})();
