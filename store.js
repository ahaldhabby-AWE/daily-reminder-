/* Pure logic for مُذكّر يومي: no DOM here, so it can be tested with Node.
   app.js only renders this state and forwards user actions to it.
   Every task carries updatedAt, so a sync layer can merge changes from another device. */
(function (root) {
  "use strict";

  var KEYS = {
    tasks: "daily-reminder-v2-tasks",
    settings: "daily-reminder-v2-settings",
    progress: "daily-reminder-v2-progress",
    lock: "daily-reminder-v2-lock"
  };
  var REMIND_EVERY_MS = 30 * 60 * 1000;
  var LATE_AFTER_MS = 20 * 60 * 1000;
  var MAX_STICKERS = 200;

  var STICKERS = [
    { e: "⭐", n: "نجمة" },
    { e: "🌟", n: "لمعة" },
    { e: "🏅", n: "ميدالية" },
    { e: "🎯", n: "هدف" },
    { e: "🔥", n: "حماس" },
    { e: "🌱", n: "نمو" }
  ];
  var MILESTONES = [
    { days: 3, label: "بداية قوية: 3 أيام متتالية" },
    { days: 7, label: "أسبوع متواصل: 7 أيام" },
    { days: 30, label: "شهر من الالتزام: 30 يومًا" }
  ];

  function pad(n) { return String(n).padStart(2, "0"); }

  function fmtDay(d) {
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function dayOffset(base, n) {
    var d = new Date(base.getTime());
    d.setDate(d.getDate() + n);
    return fmtDay(d);
  }

  // Day of the week for a "YYYY-MM-DD" key: 0 = Sunday ... 6 = Saturday
  function weekdayOf(day) {
    return new Date(day + "T00:00:00").getDay();
  }

  // Whole days from one "YYYY-MM-DD" key to another
  function daysBetween(a, b) {
    var pa = a.split("-").map(Number);
    var pb = b.split("-").map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }

  // A monthly task falls on its day; in shorter months it falls on the last day of the month
  function monthDayMatches(monthDay, day) {
    var p = day.split("-").map(Number);
    var lastDay = new Date(p[0], p[1], 0).getDate();
    return p[2] === Math.min(monthDay, lastDay);
  }

  // Keeps only valid, unique weekday numbers, sorted
  function normalizeDays(days) {
    if (!Array.isArray(days)) return [];
    var out = [];
    days.forEach(function (d) {
      var n = Number(d);
      if (Number.isInteger(n) && n >= 0 && n <= 6 && out.indexOf(n) === -1) out.push(n);
    });
    return out.sort(function (a, b) { return a - b; });
  }

  // Due date as YYYY-MM-DD, or "" when empty or not a real date
  function normalizeDue(value) {
    var v = String(value || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return "";
    var d = new Date(v + "T00:00:00");
    if (isNaN(d.getTime()) || fmtDay(d) !== v) return "";
    return v;
  }

  // repeat: "once" | "daily" | "days" | "every" | "monthly". Older data without repeat falls back to daily/days.
  function normalizeSchedule(data) {
    var repeat = data.repeat || (data.daily ? "daily" : (normalizeDays(data.days).length ? "days" : "once"));
    var base = { ok: true, daily: false, days: [], interval: 0, monthDay: 0 };
    if (repeat === "daily") { base.daily = true; return base; }
    if (repeat === "days") {
      base.days = normalizeDays(data.days);
      if (!base.days.length) return { ok: false, error: "اختر يومًا واحدًا على الأقل." };
      return base;
    }
    if (repeat === "every") {
      var n = Number(data.interval);
      if (!Number.isInteger(n) || n < 2 || n > 30) return { ok: false, error: "اختر عددًا من 2 إلى 30." };
      base.interval = n;
      return base;
    }
    if (repeat === "monthly") {
      var m = Number(data.monthDay);
      if (!Number.isInteger(m) || m < 1 || m > 31) return { ok: false, error: "اختر يومًا من 1 إلى 31." };
      base.monthDay = m;
      return base;
    }
    return base;
  }

  function byTime(a, b) {
    var ta = a.time || "99:99";
    var tb = b.time || "99:99";
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  }

  function memoryStorage() {
    var data = {};
    return {
      getItem: function (k) { return k in data ? data[k] : null; },
      setItem: function (k, v) { data[k] = String(v); }
    };
  }

  function createStore(options) {
    options = options || {};
    var storage = options.storage || memoryStorage();
    var clock = options.clock || function () { return new Date(); };
    var random = options.random || Math.random;
    var listeners = [];

    var state = {
      tasks: [],
      settings: { remind: false, speak: false, notify: false, lastReminder: 0 },
      progress: { streak: 0, lastActiveDay: "", bonusDay: "", stickers: [] },
      lock: { until: 0, minutes: 0 }
    };

    function now() { return clock(); }
    function today() { return fmtDay(now()); }
    function stamp() { return now().toISOString(); }

    function read(key, fallback) {
      try {
        var value = JSON.parse(storage.getItem(key));
        return value == null ? fallback : value;
      } catch (e) {
        return fallback;
      }
    }

    function persist(part) {
      try { storage.setItem(KEYS[part], JSON.stringify(state[part])); } catch (e) { /* storage blocked */ }
    }

    function emit() {
      listeners.forEach(function (fn) { fn(state); });
    }

    function load() {
      state.tasks = read(KEYS.tasks, []);
      state.settings = Object.assign(state.settings, read(KEYS.settings, {}));
      state.progress = Object.assign(state.progress, read(KEYS.progress, {}));
      state.lock = Object.assign(state.lock, read(KEYS.lock, {}));
      return state;
    }

    function subscribe(fn) { listeners.push(fn); }

    function find(id) {
      return state.tasks.filter(function (t) { return t.id === id; })[0] || null;
    }

    // A task is done only for the day it was completed, so daily tasks reset each day.
    function isDone(t) { return t.doneOn === today(); }

    // Whether a task belongs to a given day:
    // - daily tasks belong to every day;
    // - tasks with chosen weekdays belong to those days only;
    // - "every N days" tasks count from the day they were added;
    // - monthly tasks belong to one day of each month;
    // - one-time tasks carry over until they are completed, then show only on the day they were completed.
    function scheduledFor(t, day) {
      if (t.daily) return true;
      if (t.days && t.days.length) return t.days.indexOf(weekdayOf(day)) !== -1;
      if (t.interval >= 2) {
        var gap = daysBetween(t.createdDay || day, day);
        return gap >= 0 && gap % t.interval === 0;
      }
      if (t.monthDay >= 1) return monthDayMatches(t.monthDay, day);
      if (t.finished) return t.doneOn === day;
      return !t.createdDay || t.createdDay <= day;
    }

    // Hides deleted tasks, postponed tasks (hideUntil) until their day, and tasks not scheduled today.
    function visibleTasks() {
      var day = today();
      return state.tasks.filter(function (t) {
        return !t.deletedAt && (!t.hideUntil || t.hideUntil <= day) && scheduledFor(t, day);
      });
    }
    function sortedTasks() { return visibleTasks().sort(byTime); }
    function pendingTasks() { return sortedTasks().filter(function (t) { return !isDone(t); }); }

    // The streak continues if something was completed today or yesterday.
    function currentStreak() {
      var p = state.progress;
      var day = today();
      var yesterday = dayOffset(now(), -1);
      return (p.lastActiveDay === day || p.lastActiveDay === yesterday) ? p.streak : 0;
    }

    function rewardCompletion(t) {
      var messages = [];
      var day = today();
      var p = state.progress;

      if (p.lastActiveDay !== day) {
        p.streak = p.lastActiveDay === dayOffset(now(), -1) ? p.streak + 1 : 1;
        p.lastActiveDay = day;
        if (p.streak > (p.bestStreak || 0)) p.bestStreak = p.streak;
        var milestone = MILESTONES.filter(function (m) { return m.days === p.streak; })[0];
        if (milestone) messages.push(milestone.label);
      }

      var sticker = STICKERS[Math.floor(random() * STICKERS.length)];
      p.stickers.push({ e: sticker.e, n: sticker.n, day: day, task: t.text });
      messages.push("ملصق جديد: " + sticker.e + " " + sticker.n);

      var all = sortedTasks();
      if (all.length && all.every(isDone) && p.bonusDay !== day) {
        p.bonusDay = day;
        p.stickers.push({ e: "🏆", n: "كأس اليوم", day: day, task: "كل مهام اليوم" });
        messages.push("أنجزت كل مهام اليوم، وحصلت على كأس اليوم 🏆");
      }

      if (p.stickers.length > MAX_STICKERS) p.stickers = p.stickers.slice(-MAX_STICKERS);
      persist("progress");
      return messages;
    }

    // A task with a due date that is before today and still open
    function isOverdue(t) {
      return !!t.due && t.due < today() && !isDone(t);
    }

    // Returns the new task, or null if the schedule is invalid.
    function addTask(data) {
      var schedule = normalizeSchedule(data);
      if (!schedule.ok) return null;
      var task = {
        id: now().getTime() + "-" + Math.random().toString(36).slice(2, 7),
        text: data.text,
        time: data.time || "",
        daily: schedule.daily,
        days: schedule.days,
        interval: schedule.interval,
        monthDay: schedule.monthDay,
        due: normalizeDue(data.due),
        note: String(data.note || "").trim().slice(0, 500),
        myDay: !!data.myDay,
        createdDay: today(),
        finished: false,
        doneOn: null,
        updatedAt: stamp()
      };
      state.tasks.push(task);
      persist("tasks");
      emit();
      return task;
    }

    // Edits text, time and schedule of an existing task. Returns { ok, task } or { ok: false, error }.
    function updateTask(id, data) {
      var t = find(id);
      if (!t || t.deletedAt) return { ok: false, error: "المهمة غير موجودة." };
      var text = String(data.text == null ? "" : data.text).trim().slice(0, 120);
      if (!text) return { ok: false, error: "اكتب نص المهمة." };
      var time = String(data.time || "");
      if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { ok: false, error: "الوقت غير صحيح." };
      var schedule = normalizeSchedule(data);
      if (!schedule.ok) return { ok: false, error: schedule.error };
      if (time !== t.time) t.lateAlertDay = undefined;
      t.text = text;
      t.time = time;
      t.daily = schedule.daily;
      t.days = schedule.days;
      t.interval = schedule.interval;
      t.monthDay = schedule.monthDay;
      t.due = normalizeDue(data.due);
      t.note = String(data.note || "").trim().slice(0, 500);
      t.myDay = !!data.myDay;
      t.updatedAt = stamp();
      persist("tasks");
      emit();
      return { ok: true, task: t };
    }

    // Soft delete: the task stays as a tombstone so the deletion can sync to other devices.
    // Returns the task so the UI can offer undo.
    function deleteTask(id) {
      var t = find(id);
      if (!t || t.deletedAt) return null;
      t.deletedAt = stamp();
      t.updatedAt = t.deletedAt;
      persist("tasks");
      emit();
      return t;
    }

    function restoreTask(task) {
      var t = find(task.id);
      if (!t) {
        state.tasks.push(task);
        t = task;
      }
      t.deletedAt = undefined;
      t.updatedAt = stamp();
      persist("tasks");
      emit();
    }

    function postpone(id) {
      var t = find(id);
      if (!t) return null;
      t.hideUntil = dayOffset(now(), 1);
      t.updatedAt = stamp();
      persist("tasks");
      emit();
      return t;
    }

    // Undoes a postpone by restoring the earlier hideUntil value
    function unpostpone(id, previous) {
      var t = find(id);
      if (!t) return null;
      t.hideUntil = previous;
      t.updatedAt = stamp();
      persist("tasks");
      emit();
      return t;
    }

    // Returns the reward messages earned by this completion (empty when un-completing).
    function toggleDone(id) {
      var t = find(id);
      if (!t) return [];
      var wasDone = isDone(t);
      t.doneOn = wasDone ? null : today();
      t.finished = !wasDone;
      t.updatedAt = stamp();
      persist("tasks");
      countDay(wasDone ? -1 : 1);
      var messages = wasDone ? [] : rewardCompletion(t);
      if (!wasDone) {
        var challenge = rewardChallenge();
        if (challenge) messages.push(challenge);
      }
      if (!wasDone && lockStatus().active) endLock("task");
      emit();
      return messages;
    }

    // Merges tasks received from another device: for each id, the newer updatedAt wins.
    // Returns how many local tasks changed.
    function mergeRemote(remoteTasks) {
      var changed = 0;
      (remoteTasks || []).forEach(function (remote) {
        if (!remote || typeof remote.id !== "string") return;
        var local = find(remote.id);
        if (!local) {
          state.tasks.push(Object.assign({}, remote));
          changed++;
        } else if (String(remote.updatedAt || "") > String(local.updatedAt || "")) {
          Object.assign(local, remote);
          changed++;
        }
      });
      if (changed) {
        persist("tasks");
        emit();
      }
      return changed;
    }

    function setSetting(key, value) {
      state.settings[key] = value;
      persist("settings");
    }

    // True at most once per REMIND_EVERY_MS, and only while something is still pending.
    function reminderDue() {
      var s = state.settings;
      if (!s.remind) return false;
      if (!pendingTasks().length) return false;
      var t = now().getTime();
      if (t - s.lastReminder < REMIND_EVERY_MS) return false;
      s.lastReminder = t;
      persist("settings");
      return true;
    }

    function dueTime(t) {
      var parts = t.time.split(":");
      var d = new Date(now().getTime());
      d.setHours(Number(parts[0]), Number(parts[1]), 0, 0);
      return d.getTime();
    }

    // Returns one task per day that is LATE_AFTER_MS past its time, or null.
    function nextLateTask() {
      var day = today();
      var current = now().getTime();
      var late = sortedTasks().filter(function (t) {
        return t.time && !isDone(t) && t.lateAlertDay !== day && current - dueTime(t) > LATE_AFTER_MS;
      });
      if (!late.length) return null;
      late[0].lateAlertDay = day;
      persist("tasks");
      return late[0];
    }

    function spokenSummary() {
      if (!sortedTasks().length) return "لا توجد مهام لليوم. أضف أول مهمة.";
      var pending = pendingTasks();
      if (!pending.length) return "أنجزت كل مهام اليوم. أحسنت.";
      return "متبقٍ لديك " + pending.length + " مهمة: " + pending.map(function (t) {
        return t.text;
      }).join("، ");
    }

    // Completions per local day, kept so the weekly report can be computed.
    function countDay(delta) {
      var p = state.progress;
      p.history = p.history || {};
      var day = today();
      p.history[day] = Math.max(0, (p.history[day] || 0) + delta);
      persist("progress");
    }

    function weeklyReport() {
      var h = state.progress.history || {};
      var days = [];
      for (var i = 6; i >= 0; i--) {
        var key = dayOffset(now(), -i);
        days.push({ day: key, count: h[key] || 0 });
      }
      var total = days.reduce(function (sum, d) { return sum + d.count; }, 0);
      var best = days.reduce(function (b, d) { return d.count > b.count ? d : b; }, days[0]);
      return {
        days: days,
        total: total,
        bestDay: best.count ? best : null,
        bestStreak: state.progress.bestStreak || 0
      };
    }

    // Weekly challenge: at least CHALLENGE.perDay completions on each of the last CHALLENGE.days days.
    var CHALLENGE = { id: "week-3-per-day", title: "7 أيام بثلاث مهام على الأقل", days: 7, perDay: 3 };

    function challengeStatus() {
      var h = state.progress.history || {};
      var met = 0;
      for (var i = 0; i < CHALLENGE.days; i++) {
        if ((h[dayOffset(now(), -i)] || 0) >= CHALLENGE.perDay) met++;
      }
      return { title: CHALLENGE.title, met: met, target: CHALLENGE.days, complete: met >= CHALLENGE.days };
    }

    // Rewards the challenge once, the first time it is completed.
    function rewardChallenge() {
      var p = state.progress;
      p.rewarded = p.rewarded || [];
      if (!challengeStatus().complete || p.rewarded.indexOf(CHALLENGE.id) !== -1) return null;
      p.rewarded.push(CHALLENGE.id);
      p.stickers.push({ e: "🎯", n: "تحدي الأسبوع", day: today(), task: CHALLENGE.title });
      persist("progress");
      return "أكملت التحدي: " + CHALLENGE.title + " 🎯";
    }

    // Lock: blocks the app for a chosen time. It starts at 10 minutes and grows by 5 for each
    // lock that ended without an emergency unlock, up to 60 minutes.
    var LOCK = { base: 10, step: 5, max: 60 };

    function nextLockMinutes() {
      var success = state.progress.lockSuccess || 0;
      return Math.min(LOCK.max, LOCK.base + LOCK.step * success);
    }

    function lockStatus() {
      var until = state.lock.until || 0;
      var ms = until - now().getTime();
      var active = until > 0 && ms > 0;
      return { active: active, until: until, left: active ? Math.ceil(ms / 1000) : 0 };
    }

    function startLock() {
      if (lockStatus().active) return false;
      var minutes = nextLockMinutes();
      state.lock = { until: now().getTime() + minutes * 60000, minutes: minutes };
      persist("lock");
      emit();
      return true;
    }

    // reason: "time" (the lock ran out), "task" (a task was completed), or "emergency" (opened early with a written reason).
    function endLock(reason, text) {
      if (!state.lock.until) return;
      var p = state.progress;
      if (reason === "emergency") {
        p.lockSuccess = Math.max(0, (p.lockSuccess || 0) - 1);
        p.emergencies = (p.emergencies || []).concat([{ day: today(), reason: String(text || "").slice(0, 200) }]).slice(-50);
      } else {
        p.lockSuccess = (p.lockSuccess || 0) + 1;
      }
      persist("progress");
      state.lock = { until: 0, minutes: 0 };
      persist("lock");
      emit();
    }

    function expireLock() {
      if (state.lock.until && !lockStatus().active) endLock("time");
    }

    function exportData() {
      return JSON.stringify({
        app: "daily-reminder",
        format: 2,
        exportedAt: stamp(),
        tasks: state.tasks,
        progress: state.progress
      }, null, 2);
    }

    // Replaces tasks and progress with the content of a backup file.
    function importData(text) {
      var data;
      try { data = JSON.parse(text); } catch (e) { return { ok: false, error: "الملف ليس بصيغة صحيحة." }; }
      if (!data || data.app !== "daily-reminder" || !Array.isArray(data.tasks) || !data.progress) {
        return { ok: false, error: "هذا الملف ليس نسخة احتياطية من مُذكّر يومي." };
      }
      var valid = data.tasks.every(function (t) {
        return t && typeof t.id === "string" && typeof t.text === "string";
      });
      if (!valid) return { ok: false, error: "بعض المهام في الملف غير صالحة." };

      state.tasks = data.tasks.map(function (t) {
        return {
          id: t.id,
          text: t.text.slice(0, 120),
          time: typeof t.time === "string" ? t.time : "",
          daily: !!t.daily,
          days: normalizeDays(t.days),
          interval: Number.isInteger(t.interval) && t.interval >= 2 && t.interval <= 30 ? t.interval : 0,
          monthDay: Number.isInteger(t.monthDay) && t.monthDay >= 1 && t.monthDay <= 31 ? t.monthDay : 0,
          due: normalizeDue(t.due),
          note: String(t.note || "").slice(0, 500),
          myDay: !!t.myDay,
          createdDay: typeof t.createdDay === "string" ? t.createdDay : undefined,
          finished: !!t.finished,
          doneOn: typeof t.doneOn === "string" ? t.doneOn : null,
          hideUntil: typeof t.hideUntil === "string" ? t.hideUntil : undefined,
          lateAlertDay: typeof t.lateAlertDay === "string" ? t.lateAlertDay : undefined,
          deletedAt: typeof t.deletedAt === "string" ? t.deletedAt : undefined,
          updatedAt: typeof t.updatedAt === "string" ? t.updatedAt : stamp()
        };
      });
      state.progress = Object.assign({ streak: 0, lastActiveDay: "", bonusDay: "", stickers: [] }, data.progress);
      if (!Array.isArray(state.progress.stickers)) state.progress.stickers = [];
      persist("tasks");
      persist("progress");
      emit();
      return { ok: true, count: state.tasks.filter(function (t) { return !t.deletedAt; }).length };
    }

    return {
      load: load,
      subscribe: subscribe,
      snapshot: function () { return state; },
      today: today,
      isDone: isDone,
      visibleTasks: visibleTasks,
      sortedTasks: sortedTasks,
      pendingTasks: pendingTasks,
      currentStreak: currentStreak,
      addTask: addTask,
      updateTask: updateTask,
      isOverdue: isOverdue,
      scheduledFor: scheduledFor,
      deleteTask: deleteTask,
      restoreTask: restoreTask,
      postpone: postpone,
      unpostpone: unpostpone,
      toggleDone: toggleDone,
      mergeRemote: mergeRemote,
      setSetting: setSetting,
      reminderDue: reminderDue,
      nextLateTask: nextLateTask,
      spokenSummary: spokenSummary,
      weeklyReport: weeklyReport,
      challengeStatus: challengeStatus,
      nextLockMinutes: nextLockMinutes,
      lockStatus: lockStatus,
      startLock: startLock,
      endLock: endLock,
      expireLock: expireLock,
      exportData: exportData,
      importData: importData
    };
  }

  var api = {
    createStore: createStore,
    STICKERS: STICKERS,
    MILESTONES: MILESTONES,
    REMIND_EVERY_MS: REMIND_EVERY_MS,
    LATE_AFTER_MS: LATE_AFTER_MS,
    fmtDay: fmtDay,
    dayOffset: dayOffset
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.Store = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
