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

    // Hides deleted tasks and postponed tasks (hideUntil) until their day.
    function visibleTasks() {
      var day = today();
      return state.tasks.filter(function (t) {
        return !t.deletedAt && (!t.hideUntil || t.hideUntil <= day);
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

    function addTask(data) {
      var task = {
        id: now().getTime() + "-" + Math.random().toString(36).slice(2, 7),
        text: data.text,
        time: data.time || "",
        daily: !!data.daily,
        doneOn: null,
        updatedAt: stamp()
      };
      state.tasks.push(task);
      persist("tasks");
      emit();
      return task;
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

    // Returns the reward messages earned by this completion (empty when un-completing).
    function toggleDone(id) {
      var t = find(id);
      if (!t) return [];
      var wasDone = isDone(t);
      t.doneOn = wasDone ? null : today();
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
      deleteTask: deleteTask,
      restoreTask: restoreTask,
      postpone: postpone,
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
