/* UI only: renders Store state and forwards user actions to it. */
(function () {
  "use strict";

  var CHECK_EVERY_MS = 60 * 1000;
  var BANNER_MS = 20 * 1000;
  var UNDO_MS = 5 * 1000;
  var MOTIVATIONS = [
    "الإنجاز الصغير اليوم أفضل من خطة كبيرة لا تبدأ.",
    "ابدأ بالمهمة الأسهل، وسيتبعها الباقي.",
    "لا تحتاج إلى يوم مثالي، تحتاج إلى مهمة واحدة تنجزها.",
    "الاستمرار أهم من السرعة.",
    "كل علامة صح تبني عادة أقوى من الأمس.",
    "خذ نفسًا، ثم أنجز المهمة التالية فقط.",
    "تقدمك اليوم يُرى حتى لو كان بسيطًا.",
    "لا تقارن يومك بيوم غيرك، قارنه بأمسك."
  ];

  var storage = null;
  try { storage = window.localStorage; } catch (e) { storage = null; }

  var store = Store.createStore({
    storage: storage || undefined,
    clock: function () { return new Date(); }
  });
  store.load();

  function $(id) { return document.getElementById(id); }
  var el = {
    date: $("date"),
    list: $("list"),
    form: $("form"),
    text: $("text"),
    time: $("time"),
    weekdays: $("weekdays"),
    count: $("count"),
    bar: $("bar"),
    msg: $("msg"),
    motivation: $("motivation"),
    streak: $("streak"),
    stickerCount: $("stickerCount"),
    stickerRow: $("stickerRow"),
    speakBtn: $("speakBtn"),
    banner: $("banner"),
    undo: $("undo"),
    undoText: $("undoText"),
    undoBtn: $("undoBtn"),
    remind: $("remindSetting"),
    speak: $("speakSetting"),
    notify: $("notifySetting"),
    exportBtn: $("exportBtn"),
    importBtn: $("importBtn"),
    importFile: $("importFile"),
    installBtn: $("installBtn"),
    focusBtn: $("focusBtn"),
    focusPanel: $("focusPanel"),
    focusTask: $("focusTask"),
    focusTime: $("focusTime"),
    focusMode: $("focusMode"),
    focusStart: $("focusStart"),
    focusDone: $("focusDone"),
    focusNext: $("focusNext"),
    focusClose: $("focusClose"),
    reportTotal: $("reportTotal"),
    chart: $("chart"),
    reportMeta: $("reportMeta"),
    challengeTitle: $("challengeTitle"),
    challengeCount: $("challengeCount"),
    challengeBar: $("challengeBar"),
    lockBtn: $("lockBtn"),
    lockPanel: $("lockPanel"),
    lockTime: $("lockTime"),
    lockWarn: $("lockWarn"),
    lockTask: $("lockTask"),
    lockDoneTask: $("lockDoneTask"),
    lockEmergencyBtn: $("lockEmergencyBtn"),
    lockEmergency: $("lockEmergency"),
    lockReason: $("lockReason"),
    lockTapBtn: $("lockTapBtn"),
    lockConfirm: $("lockConfirm")
  };

  var lastToggledId = null; // lets the check that was just tapped play its small animation
  var bannerTimer = null;
  var undoTimer = null;
  var pendingUndo = null;
  var deferredInstall = null;

  /* ---------- Banner and undo ---------- */
  function showBanner(text) {
    el.banner.textContent = tr(text);
    el.banner.hidden = false;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(hideBanner, BANNER_MS);
  }
  function hideBanner() {
    clearTimeout(bannerTimer);
    el.banner.hidden = true;
  }

  function showUndo(task) {
    pendingUndo = task;
    el.undoText.textContent = "تم حذف «" + task.text + "».";
    el.undo.hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(hideUndo, UNDO_MS);
  }
  // A reversible action (complete, postpone) gets the same five-second undo bar
  function showUndoAction(text, undoFn) {
    pendingUndo = { undo: undoFn };
    el.undoText.textContent = text;
    el.undo.hidden = false;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(hideUndo, UNDO_MS);
  }
  function hideUndo() {
    clearTimeout(undoTimer);
    pendingUndo = null;
    el.undo.hidden = true;
  }

  /* ---------- Voice and system notifications ---------- */
  function speak(text) {
    if (!("speechSynthesis" in window)) return false;
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = "ar-SA";
      u.rate = { slow: 0.8, normal: 0.95, fast: 1.15 }[pref("voiceRate")] || 0.95;
      window.speechSynthesis.speak(u);
      return true;
    } catch (e) {
      return false;
    }
  }

  // Shows a system notification only while the page is in the background.
  function notify(title, body) {
    if (!store.snapshot().settings.notify || !document.hidden) return;
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.ready.then(function (reg) {
          reg.showNotification(title, { body: body, icon: "icon.svg", tag: "daily-reminder", lang: "ar", dir: "rtl" });
        }).catch(function () {});
      } else {
        new Notification(title, { body: body, icon: "icon.svg" });
      }
    } catch (e) { /* notifications blocked */ }
  }

  /* ---------- Daily summaries and alerts ---------- */
  var SLOTS = ["10:00", "16:00"];
  var morningOn = document.getElementById("morningOn");
  var morningTime = document.getElementById("morningTime");
  var slotsOn = document.getElementById("slotsOn");
  var streakOn = document.getElementById("streakOn");
  var testNotify = document.getElementById("testNotify");

  function saveUi() { writeUi(ui); }

  // Filled in once the saved preferences are read (see below)
  function initSummaryControls() {
    morningOn.checked = !!ui.morningOn;
    morningTime.value = ui.morningTime || "08:00";
    slotsOn.checked = !!ui.slotsOn;
    streakOn.checked = !!ui.streakOn;
  }

  morningOn.addEventListener("change", function () { ui.morningOn = morningOn.checked; saveUi(); });
  morningTime.addEventListener("change", function () { ui.morningTime = morningTime.value || "08:00"; saveUi(); });
  slotsOn.addEventListener("change", function () { ui.slotsOn = slotsOn.checked; saveUi(); });
  streakOn.addEventListener("change", function () { ui.streakOn = streakOn.checked; saveUi(); });

  // Each alert fires once per day; the day is remembered in ui.sent
  function sentToday(key) { return !!ui.sent && ui.sent[key] === store.today(); }
  function dailyAlert(key, title, body) {
    ui.sent = ui.sent || {};
    ui.sent[key] = store.today();
    saveUi();
    showBanner(body);
    notify(title, body);
  }

  function checkSummaries(nowStr) {
    var pending = store.pendingTasks();

    if (ui.morningOn && nowStr >= (ui.morningTime || "08:00") && !sentToday("morning")) {
      var first = pending[0];
      var body = pending.length
        ? "لديك " + pending.length + " مهام اليوم" + (first ? "، أولها: " + first.text : "") + "."
        : "لا توجد مهام اليوم بعد. أضف أول مهمة.";
      dailyAlert("morning", "ملخص الصباح", body);
    }

    // Only the latest slot that has passed fires, so two slots never alert at once
    if (ui.slotsOn) {
      var passed = SLOTS.filter(function (s) { return nowStr >= s; });
      var slot = passed[passed.length - 1];
      var untimed = pending.filter(function (t) { return !t.time; });
      if (slot && untimed.length && !sentToday("slot" + slot)) {
        dailyAlert("slot" + slot, "مهام بلا وقت", "لديك " + untimed.length + " مهام بلا وقت، منها: «" + untimed[0].text + "».");
      }
    }

    var streak = store.currentStreak();
    if (ui.streakOn && nowStr >= "21:00" && streak > 0 && pending.length && !sentToday("streak")) {
      dailyAlert("streak", "سلسلتك مهددة", "سلسلتك " + streak + " أيام، أنجز مهمة قبل منتصف الليل.");
    }
  }

  testNotify.addEventListener("click", function () {
    if (!("Notification" in window)) { showBanner("الإشعارات غير مدعومة في هذا المتصفح."); return; }
    var title = "مُذكّر يومي";
    var body = "هذا إشعار تجريبي: الإشعارات تعمل.";
    Notification.requestPermission().then(function (permission) {
      if (permission !== "granted") { showBanner("لم تُمنح صلاحية الإشعارات من المتصفح."); return; }
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.ready.then(function (reg) {
          reg.showNotification(title, { body: body, icon: "icon.svg", tag: "daily-reminder-test" });
        }).catch(function () { showBanner("تعذر إرسال الإشعار."); });
      } else {
        new Notification(title, { body: body, icon: "icon.svg" });
      }
    }).catch(function () { showBanner("تعذر إرسال الإشعار."); });
  });

  // Number on the app icon (installed app on Android), cleared when nothing is left
  function updateBadge() {
    if (!("setAppBadge" in navigator)) return;
    try {
      var n = store.pendingTasks().length;
      var p = n ? navigator.setAppBadge(n) : navigator.clearAppBadge();
      if (p && p.catch) p.catch(function () {});
    } catch (e) { /* badges not supported */ }
  }

  /* ---------- Timers ---------- */
  function tick() {
    // Both checks always run so the store keeps its bookkeeping; quiet hours only hide the alerts.
    var quiet = inQuietHours();
    if (store.reminderDue() && !quiet) {
      var msg = "لا تنسَ أعمالك اليومية.";
      showBanner(msg);
      notify("مُذكّر يومي", msg);
      if (store.snapshot().settings.speak) speak(msg);
    }
    if (!quiet) checkSummaries(pad2(new Date().getHours()) + ":" + pad2(new Date().getMinutes()));
    var late = store.nextLateTask();
    if (late && !quiet) {
      var lateMsg = "تأخرت على: " + late.text + ". يمكنك إنجازها أو ترحيلها إلى الغد من القائمة.";
      showBanner(lateMsg);
      notify("مُذكّر يومي", lateMsg);
    }
  }

  /* ---------- Weekly report and challenge ---------- */
  function renderReport() {
    var r = store.weeklyReport();

    // Calendar week: starts on the chosen day and runs for seven days. Future days stay empty.
    var history = store.snapshot().progress.history || {};
    var today = new Date();
    var sinceStart = (today.getDay() - pref("weekStart") + 7) % 7;
    r.days = [];
    r.total = 0;
    for (var i = 0; i < 7; i++) {
      var d = new Date(today);
      d.setDate(today.getDate() - sinceStart + i);
      var key = Store.fmtDay(d);
      var count = i <= sinceStart ? (history[key] || 0) : 0;
      r.total += count;
      r.days.push({ day: key, count: count });
    }
    el.reportTotal.textContent = tr(r.total + " مهمة منجزة هذا الأسبوع");

    var max = 1;
    r.days.forEach(function (d) { if (d.count > max) max = d.count; });

    el.chart.textContent = "";
    r.days.forEach(function (d) {
      var col = document.createElement("div");
      col.className = "bar-col";

      var area = document.createElement("div");
      area.className = "bar-area";
      var fill = document.createElement("div");
      fill.className = "bar-fill";
      fill.style.height = (d.count / max) * 100 + "%";
      fill.title = d.count + " مهام";
      area.appendChild(fill);

      var label = document.createElement("span");
      label.className = "bar-label";
      label.textContent = new Date(d.day + "T00:00:00").toLocaleDateString(lang === "en" ? "en-US" : "ar", { weekday: "short" });

      col.appendChild(area);
      col.appendChild(label);
      el.chart.appendChild(col);
    });

    el.reportMeta.textContent = "أفضل سلسلة: " + r.bestStreak + " يومًا" +
      (r.bestDay ? " · أنشط يوم: " + r.bestDay.count + " مهام" : "");

    var c = store.challengeStatus();
    el.challengeTitle.textContent = c.title;
    el.challengeCount.textContent = c.met + " من " + c.target + " أيام";
    el.challengeBar.style.width = (c.met / c.target) * 100 + "%";
  }

  /* ---------- Focus mode: 25 minutes of work, 5 of rest ---------- */
  var WORK_SECONDS = 25 * 60;
  var BREAK_SECONDS = 5 * 60;
  var focusState = { running: false, mode: "work", left: WORK_SECONDS, index: 0, timer: null };

  function pad2(n) { return String(n).padStart(2, "0"); }

  function focusTask() {
    var list = store.pendingTasks();
    if (!list.length) return null;
    return list[focusState.index % list.length];
  }

  function renderFocus() {
    if (el.focusPanel.hidden) return;
    var t = focusTask();
    el.focusTask.textContent = t ? t.text : tr("لا توجد مهمة متبقية. أحسنت!");
    el.focusDone.disabled = !t;
    el.focusNext.disabled = !t || store.pendingTasks().length < 2;
    el.focusTime.textContent = pad2(Math.floor(focusState.left / 60)) + ":" + pad2(focusState.left % 60);
    el.focusMode.textContent = tr(focusState.mode === "work" ? "وقت العمل" : "استراحة");

    // The plant grows the longer you focus; it blooms during breaks
    var elapsed = focusState.mode === "work" ? WORK_SECONDS - focusState.left : 0;
    plantEl.textContent = focusState.mode === "break" ? "🌸" : elapsed < 300 ? "🌱" : elapsed < 900 ? "🌿" : "🌳";
    el.focusStart.textContent = tr(focusState.running ? "إيقاف مؤقت" : "ابدأ");
  }

  function stopFocus() {
    focusState.running = false;
    clearInterval(focusState.timer);
    focusState.timer = null;
  }

  function focusTick() {
    focusState.left--;
    if (focusState.left <= 0) {
      if (focusState.mode === "work") addToGarden("🌳"); // a finished work session plants a tree
      sound(focusState.mode === "work" ? "break" : "focus");
      focusState.mode = focusState.mode === "work" ? "break" : "work";
      focusState.left = focusState.mode === "work" ? WORK_SECONDS : BREAK_SECONDS;
      var msg = focusState.mode === "break" ? "انتهى وقت العمل، خذ استراحة قصيرة." : "انتهت الاستراحة، عد للعمل.";
      showBanner(msg);
      notify("مُذكّر يومي", msg);
    }
    renderFocus();
  }

  function toggleFocusTimer() {
    if (focusState.running) {
      stopFocus();
    } else {
      focusState.running = true;
      focusState.timer = setInterval(focusTick, 1000);
    }
    renderFocus();
  }

  function openFocus() {
    el.focusPanel.hidden = false;
    renderFocus();
  }

  function closeFocus() {
    stopFocus();
    el.focusPanel.hidden = true;
  }

  el.focusBtn.addEventListener("click", openFocus);
  el.focusClose.addEventListener("click", closeFocus);
  el.focusStart.addEventListener("click", toggleFocusTimer);
  el.focusNext.addEventListener("click", function () {
    focusState.index++;
    renderFocus();
  });
  el.focusDone.addEventListener("click", function () {
    var t = focusTask();
    if (!t) return;
    focusState.index = 0;
    var messages = store.toggleDone(t.id);
    if (messages.length) showBanner(messages.join(" · "));
    if (messages.some(function (m) { return m.indexOf("كأس") !== -1; })) confetti();
    renderFocus();
  });

  /* ---------- Lock: blocks the app for a set time, unlocks early by finishing a task ---------- */
  var emergencyTaps = 0;

  function updateEmergency() {
    var reasonOk = el.lockReason.value.trim().length >= 10;
    el.lockTapBtn.textContent = "اضغط للتأكيد (" + emergencyTaps + " من 10)";
    el.lockConfirm.disabled = !(reasonOk && emergencyTaps >= 10);
  }

  function renderLock() {
    var s = store.lockStatus();
    el.lockPanel.hidden = !s.active;
    if (!s.active) {
      emergencyTaps = 0;
      el.lockReason.value = "";
      el.lockEmergency.hidden = true;
      return;
    }
    el.lockTime.textContent = pad2(Math.floor(s.left / 60)) + ":" + pad2(s.left % 60);
    el.lockWarn.hidden = s.left > 120;
    var t = store.pendingTasks()[0];
    el.lockTask.textContent = t ? "المهمة التالية: " + t.text : "لا توجد مهام متبقية. انتظر انتهاء الوقت.";
    el.lockDoneTask.disabled = !t;
    updateEmergency();
  }

  function lockTick() {
    store.expireLock();
    renderLock();
  }

  el.lockBtn.addEventListener("click", function () {
    if (store.lockStatus().active) {
      showBanner("القفل مفعّل بالفعل.");
      return;
    }
    var minutes = store.nextLockMinutes();
    var ok = window.confirm("سيُقفل التطبيق لمدة " + minutes + " دقيقة. تستطيع فتحه مبكرًا بإنجاز مهمة واحدة. متابعة؟");
    if (ok) store.startLock();
  });

  el.lockDoneTask.addEventListener("click", function () {
    var t = store.pendingTasks()[0];
    if (!t) return;
    var messages = store.toggleDone(t.id);
    if (messages.length) showBanner(messages.join(" · "));
    if (messages.some(function (m) { return m.indexOf("كأس") !== -1; })) confetti();
  });

  el.lockEmergencyBtn.addEventListener("click", function () {
    el.lockEmergency.hidden = !el.lockEmergency.hidden;
  });

  el.lockTapBtn.addEventListener("click", function () {
    if (emergencyTaps < 10) emergencyTaps++;
    updateEmergency();
  });

  el.lockReason.addEventListener("input", updateEmergency);

  el.lockConfirm.addEventListener("click", function () {
    var reason = el.lockReason.value.trim();
    if (reason.length < 10 || emergencyTaps < 10) return;
    store.endLock("emergency", reason);
    showBanner("تم فتح القفل، وسجّلنا السبب.");
  });

  /* ---------- Celebration ---------- */
  function confetti() {
    sound("sticker");
    if (!pref("confetti")) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var colors = ["#2e6a4e", "#7dbd98", "#3d7f9a", "#f5d78e", "#f0a6ca", "#9ec5ff"];
    var layer = document.createElement("div");
    layer.className = "confetti";
    layer.setAttribute("aria-hidden", "true");
    for (var i = 0; i < 60; i++) {
      var piece = document.createElement("i");
      piece.style.left = (Math.random() * 100) + "%";
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = (Math.random() * 0.3) + "s";
      piece.style.setProperty("--dx", ((Math.random() - 0.5) * 160) + "px");
      piece.style.setProperty("--rot", ((Math.random() * 720) - 360) + "deg");
      layer.appendChild(piece);
    }
    document.body.appendChild(layer);
    setTimeout(function () { layer.remove(); }, 2600);
  }

  /* ---------- Rendering ---------- */
  function dayOfYear() {
    var now = new Date();
    var start = new Date(now.getFullYear(), 0, 0);
    return Math.floor((now - start) / 86400000);
  }

  /* ---------- Mascot, share card, quick search and long-press menu ---------- */
  var MOOD_MOUTH = { happy: "M20 35q12 14 24 0", good: "M22 36q10 10 20 0", calm: "M24 39h16" };
  // A small face that brightens as the day fills up
  function updateMascot(done, total) {
    var m = $("mascot");
    if (!m) return;
    var ratio = total ? done / total : 0;
    var mouth = ratio >= 1 ? MOOD_MOUTH.happy : ratio >= 0.5 ? MOOD_MOUTH.good : MOOD_MOUTH.calm;
    m.innerHTML = '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="currentColor" opacity=".14"/>' +
      '<circle cx="32" cy="32" r="20" fill="currentColor" opacity=".3"/>' +
      '<circle cx="25" cy="28" r="2.6" fill="currentColor"/><circle cx="39" cy="28" r="2.6" fill="currentColor"/>' +
      '<path d="' + mouth + '" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round"/></svg>';
  }

  // Draws today's summary on a square card, then shares it or downloads it
  function shareDay() {
    var all = store.sortedTasks();
    var doneCount = all.filter(function (t) { return store.isDone(t); }).length;
    var cv = document.createElement("canvas");
    cv.width = 1080;
    cv.height = 1080;
    var c = cv.getContext("2d");
    var g = c.createLinearGradient(0, 0, 0, 1080);
    g.addColorStop(0, "#2e6a4e");
    g.addColorStop(1, "#16352a");
    c.fillStyle = g;
    c.fillRect(0, 0, 1080, 1080);
    c.fillStyle = "#ffffff";
    c.textAlign = "center";
    c.font = "bold 110px system-ui, sans-serif";
    c.fillText("مُذكّر يومي", 540, 250);
    c.font = "bold 230px system-ui, sans-serif";
    c.fillText(doneCount + " / " + all.length, 540, 560);
    c.font = "56px system-ui, sans-serif";
    c.fillText(all.length && doneCount === all.length ? "أنجزت كل مهام اليوم" : "مهام منجزة اليوم", 540, 690);
    c.globalAlpha = 0.8;
    c.font = "40px system-ui, sans-serif";
    c.fillText(new Date().toLocaleDateString("ar"), 540, 790);
    c.globalAlpha = 1;
    cv.toBlob(function (blob) {
      if (!blob) return;
      var file = new File([blob], "daily-summary.png", { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: "مُذكّر يومي" }).catch(function () { /* cancelled */ });
        return;
      }
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "daily-summary.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    }, "image/png");
  }
  $("shareDayBtn").addEventListener("click", shareDay);

  // Quick search: finds tasks and sections as you type
  var quickSearch = $("quickSearch");
  var searchInput = $("searchInput");
  var searchResults = $("searchResults");
  var SECTIONS = [["tasks", "المهام", "Tasks"], ["achievements", "الإنجازات", "Achievements"], ["settings", "الإعدادات", "Settings"]];
  function runSearch() {
    var q = searchInput.value.trim().toLowerCase();
    searchResults.textContent = "";
    if (!q) return;
    var hits = [];
    SECTIONS.forEach(function (s) {
      if (s[1].toLowerCase().indexOf(q) !== -1 || s[2].toLowerCase().indexOf(q) !== -1) {
        hits.push({ label: s[1], run: function () { showTab(s[0]); } });
      }
    });
    store.sortedTasks().forEach(function (t) {
      if (t.text.toLowerCase().indexOf(q) !== -1) hits.push({ label: t.text, run: function () { openSheet(t); } });
    });
    if (!hits.length) {
      var none = document.createElement("li");
      none.className = "search-empty";
      none.textContent = tr("لا توجد نتائج");
      searchResults.appendChild(none);
      return;
    }
    hits.slice(0, 12).forEach(function (h) {
      var li = document.createElement("li");
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = h.label;
      b.addEventListener("click", function () {
        quickSearch.hidden = true;
        h.run();
      });
      li.appendChild(b);
      searchResults.appendChild(li);
    });
  }
  $("searchBtn").addEventListener("click", function () {
    quickSearch.hidden = !quickSearch.hidden;
    if (!quickSearch.hidden) {
      searchInput.value = "";
      runSearch();
      searchInput.focus();
    }
  });
  searchInput.addEventListener("input", runSearch);

  // Long press on a task opens a small menu with the common actions
  function openQuickMenu(t) {
    var old = document.getElementById("quickMenu");
    if (old) old.remove();
    var backdrop = document.createElement("div");
    backdrop.className = "quick-backdrop";
    var menu = document.createElement("div");
    menu.id = "quickMenu";
    menu.className = "quick-menu";
    menu.setAttribute("role", "menu");
    function close() { backdrop.remove(); menu.remove(); }
    var items = [
      [store.isDone(t) ? tr("إلغاء الإنجاز") : tr("تم الإنجاز"), function () {
        var r = store.toggleDone(t.id);
        if (r.length) showBanner(r.join(" · "));
      }],
      [tr("تعديل"), function () { openSheet(t); }],
      [tr("تأجيل"), function () { store.postpone(t.id); }],
      [tr("حذف"), function () {
        var removed = store.deleteTask(t.id);
        sound("delete");
        if (removed) showUndo(removed);
      }]
    ];
    items.forEach(function (it) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      b.textContent = it[0];
      b.addEventListener("click", function () { close(); it[1](); });
      menu.appendChild(b);
    });
    backdrop.addEventListener("click", close);
    document.body.appendChild(backdrop);
    document.body.appendChild(menu);
  }

  // Set when a task was dragged sideways, so that gesture is not also read as a tap or a section swipe
  var swipeJustEnded = false;
  var lastDone = null;
  function tweenCount(from, to, total) {
    if (motionOff()) { el.count.textContent = to + " من " + total; return; }
    var startT = null;
    var dur = 420;
    function step(t) {
      if (startT === null) startT = t;
      var k = Math.min(1, (t - startT) / dur);
      el.count.textContent = Math.round(from + (to - from) * k) + " من " + total;
      if (k < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function render() {
    var all = store.sortedTasks();
    var doneCount = all.filter(function (t) { return store.isDone(t); }).length;
    var total = all.length;

    // The number counts up or down to its new value instead of jumping
    if (lastDone === null || lastDone === doneCount) el.count.textContent = doneCount + " من " + total;
    else tweenCount(lastDone, doneCount, total);
    lastDone = doneCount;
    updateMascot(doneCount, total);

    // Progress ring and the next task in line
    var pct = total ? doneCount / total : 0;
    ringEl.style.strokeDashoffset = String(RING_C * (1 - pct));
    // The progress card tints slightly toward the accent as the day fills up
    var progressCard = document.querySelector("#page-tasks .progress");
    if (progressCard) {
      progressCard.style.background = pref("tint")
        ? "linear-gradient(135deg, var(--surface), color-mix(in srgb, var(--accent) " + Math.round(pct * 18) + "%, var(--surface)))"
        : "";
    }
    var next = store.pendingTasks()[0];
    nextEl.textContent = next
      ? "التالية: " + next.text + (next.time ? " · " + next.time : "")
      : (total ? "كل مهام اليوم منجزة." : "");
    el.bar.style.width = (total ? (doneCount / total) * 100 : 0) + "%";

    if (!total) el.msg.textContent = "أضف أول مهمة لليوم، ولتكن صغيرة.";
    else if (doneCount === total) el.msg.textContent = "أنجزت كل ما خططت له اليوم. استحقيت الراحة.";
    else if (doneCount === 0) el.msg.textContent = "ابدأ بأسهل مهمة، دقيقة واحدة تكفي.";
    else el.msg.textContent = "أحسنت، واصل فأنت على الطريق.";

    el.motivation.textContent = MOTIVATIONS[dayOfYear() % MOTIVATIONS.length];
    var streak = store.currentStreak();
    el.streak.textContent = "سلسلة الأيام: " + streak + (streak === 1 ? " يوم" : " يومًا");
    // Glow only when the streak actually changes, not on every tap
    if (streak !== lastStreak) {
      lastStreak = streak;
      el.streak.classList.remove("glow");
      void el.streak.offsetWidth;
      el.streak.classList.add("glow");
    }

    renderStickers();
    renderReport();
    renderHeat();
    renderFirstTask();

    el.list.textContent = "";
    if (!total) {
      var empty = document.createElement("li");
      empty.className = "empty";
      empty.textContent = "لا توجد مهام بعد.";
      el.list.appendChild(empty);
    } else {
      all.forEach(function (t) { el.list.appendChild(buildItem(t)); });
    }
    lastToggledId = null;
    updateBadge();
    localize();
  }

  // Sticker count last shown; a new sticker drops in once, without replaying on every render.
  var stickersShown = null;

  function renderStickers() {
    var stickers = store.snapshot().progress.stickers;
    var fresh = stickersShown !== null && stickers.length > stickersShown;
    stickersShown = stickers.length;
    el.stickerCount.textContent = stickers.length;
    el.stickerRow.textContent = "";
    if (!stickers.length) {
      var p = document.createElement("p");
      p.className = "note";
      p.textContent = "أنجز مهمة لتحصل على أول ملصق.";
      el.stickerRow.appendChild(p);
      return;
    }
    stickers.slice().reverse().slice(0, 30).forEach(function (s) {
      var span = document.createElement("span");
      span.className = "sticker";
      span.title = s.n + " · " + s.day;
      span.textContent = s.e;
      el.stickerRow.appendChild(span);
    });
    if (fresh) {
      var newest = el.stickerRow.querySelector(".sticker");
      if (newest) newest.classList.add("drop");
    }
  }

  // Tasks animate in only the first time they appear, not on every re-render.
  var seenIds = {};

  function buildItem(t) {
    var done = store.isDone(t);

    var li = document.createElement("li");
    li.className = "task" + (done ? " done" : "");
    if (!seenIds[t.id]) {
      seenIds[t.id] = true;
      li.classList.add("enter");
    }

    var check = document.createElement("button");
    check.type = "button";
    check.className = "check" + (done && t.id === lastToggledId ? " pop" : "");
    check.setAttribute("aria-pressed", String(done));
    check.setAttribute("aria-label", done ? "إلغاء الإنجاز" : "تم الإنجاز");
    check.textContent = done ? "✓" : "";
    check.addEventListener("click", function () {
      var wasDone = store.isDone(t);
      // A finished task is not unchecked from the checkbox; the details sheet handles undo
      if (wasDone) { openSheet(t); return; }
      function apply() {
        lastToggledId = t.id;
        var before = doneRatio();
        if (!wasDone) { sound("done"); pulseCount(); flyStar(check); buzz(15); }
        var messages = store.toggleDone(t.id);
        if (!wasDone) showUndoAction(tr("تم إنجاز المهمة."), function () { store.toggleDone(t.id); });
        if (!wasDone && !messages.length) {
          var pick = Math.floor(Math.random() * ENCOURAGE.length);
          messages = [lang === "en" ? ENCOURAGE_EN[pick] : ENCOURAGE[pick]];
        }
        if (messages.length) showBanner(messages.join(" · "));
        if (messages.some(function (m) { return m.indexOf("كأس") !== -1; })) confetti();
        if (!wasDone && before < 0.5 && doneRatio() >= 0.5) milestonePulse();
      }
      if (wasDone || motionOff()) { apply(); return; }
      // Let the task nudge right first, then apply the change
      li.classList.add("cashout");
      setTimeout(apply, 260);
    });

    var body = document.createElement("div");
    body.className = "text";
    body.textContent = t.text;

    var parts = [];
    // A task whose time has passed and is still open gets a calm warning mark
    var nowStr = pad2(new Date().getHours()) + ":" + pad2(new Date().getMinutes());
    var late = !done && !!t.time && t.time < nowStr;
    if (late) li.classList.add("late");
    var overdue = store.isOverdue(t);
    if (overdue) li.classList.add("overdue");
    // Within the next half hour, the task is marked as coming up
    var soon = false;
    if (!done && !late && t.time) {
      var now = new Date();
      var diff = Number(t.time.slice(0, 2)) * 60 + Number(t.time.slice(3, 5)) - (now.getHours() * 60 + now.getMinutes());
      soon = diff >= 0 && diff <= 30;
    }
    if (soon) li.classList.add("soon");
    if (t.time) parts.push("⏰ " + t.time);
    if (t.due) parts.push("📅 " + dueLabel(t.due));
    if (late) parts.push(tr("متأخرة"));
    if (soon) parts.push(tr("قريبًا"));
    var sched = scheduleLabel(t);
    if (sched) parts.push("🔁 " + sched);
    if (t.myDay) parts.push("☀ " + tr("My Day"));
    if (parts.length) {
      var meta = document.createElement("span");
      meta.className = "meta";
      meta.textContent = parts.join(" · ");
      body.appendChild(meta);
    }

    var actions = document.createElement("div");
    actions.className = "actions";

    if (!done) {
      var post = document.createElement("button");
      post.type = "button";
      post.className = "del";
      post.textContent = tr("غدًا");
      post.setAttribute("aria-label", "ترحيل المهمة إلى الغد");
      post.addEventListener("click", function () {
        store.postpone(t.id);
        sound("postpone");
        buzz(10);
        showBanner("تم ترحيل «" + t.text + "» إلى الغد.");
      });
      actions.appendChild(post);
    }

    var del = document.createElement("button");
    del.type = "button";
    del.className = "del";
    del.setAttribute("aria-label", "حذف المهمة");
    del.textContent = tr("حذف");
    del.addEventListener("click", function () {
      buzz([25, 40, 25]);
      // The task slides out first; the undo button still brings it back
      function remove() {
        var removed = store.deleteTask(t.id);
        sound("delete");
        if (removed) showUndo(removed);
      }
      if (motionOff()) { remove(); return; }
      li.classList.add("leaving");
      setTimeout(remove, 230);
    });
    actions.appendChild(del);

    // Tapping the text opens the details sheet
    body.addEventListener("click", function () { openSheet(t); });

    // Long press (about half a second) opens the quick menu; a short tap works as before
    var pressTimer = null;
    var pressX = 0;
    var pressY = 0;
    var longFired = false;
    li.addEventListener("pointerdown", function (e) {
      if (e.target.closest && e.target.closest("button")) return;
      longFired = false;
      pressX = e.clientX;
      pressY = e.clientY;
      clearTimeout(pressTimer);
      pressTimer = setTimeout(function () {
        longFired = true;
        buzz(20);
        openQuickMenu(t);
      }, 500);
    });
    li.addEventListener("pointermove", function (e) {
      if (Math.abs(e.clientX - pressX) + Math.abs(e.clientY - pressY) > 12) clearTimeout(pressTimer);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach(function (ev) {
      li.addEventListener(ev, function () { clearTimeout(pressTimer); });
    });
    // After a long press, the release should not also count as a tap
    li.addEventListener("click", function (e) {
      if (longFired) {
        longFired = false;
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);

    // Sideways drag on a task: right completes it, left postpones it. Up and down still scroll the list.
    var dragStartX = 0;
    var dragging = false;
    var dragActive = false;
    li.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 || (e.target.closest && e.target.closest("button"))) return;
      dragStartX = e.clientX;
      dragging = true;
      dragActive = false;
    });
    li.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      var dx = e.clientX - dragStartX;
      if (!dragActive && Math.abs(dx) > 12) {
        dragActive = true;
        clearTimeout(pressTimer);
        try { li.setPointerCapture(e.pointerId); } catch (err) { /* not needed */ }
      }
      if (dragActive) {
        var shown = Math.max(-120, Math.min(120, dx));
        li.style.transform = "translateX(" + shown + "px)";
        li.classList.toggle("swipe-done", dx > 0);
        li.classList.toggle("swipe-later", dx < 0);
      }
    });
    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      li.classList.remove("swipe-done", "swipe-later");
      if (!dragActive) return;
      var dx = e.clientX - dragStartX;
      li.style.transform = "";
      swipeJustEnded = true;
      if (dx > 90 && !store.isDone(t)) {
        var msgs = store.toggleDone(t.id);
        sound("done");
        buzz(15);
        if (msgs.length) showBanner(msgs.join(" · "));
        showUndoAction(tr("تم إنجاز المهمة."), function () { store.toggleDone(t.id); });
      } else if (dx < -90) {
        var previousHide = t.hideUntil;
        store.postpone(t.id);
        sound("postpone");
        buzz(12);
        showUndoAction(tr("تم تأجيل المهمة إلى الغد."), function () { store.unpostpone(t.id, previousHide); });
      }
    }
    li.addEventListener("pointerup", endDrag);
    li.addEventListener("pointercancel", function () {
      dragging = false;
      li.style.transform = "";
      li.classList.remove("swipe-done", "swipe-later");
    });
    // A drag should not also count as a tap on the task
    li.addEventListener("click", function (e) {
      if (swipeJustEnded) {
        swipeJustEnded = false;
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);

    li.appendChild(check);
    li.appendChild(body);
    li.appendChild(actions);
    return li;
  }

  /* ---------- Repeat choice: used by the add form and the edit sheet ---------- */
  var WEEKDAY_NAMES = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  var WEEKDAY_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  // Short label for a task's schedule shown in its row
  function scheduleLabel(t) {
    if (t.daily) return tr("يومية");
    if (t.days && t.days.length) {
      return t.days.map(function (d) { return lang === "en" ? WEEKDAY_EN[d] : WEEKDAY_NAMES[d]; }).join("، ");
    }
    if (t.interval >= 2) return lang === "en" ? "Every " + t.interval + " days" : "كل " + t.interval + " أيام";
    if (t.monthDay >= 1) return lang === "en" ? "Day " + t.monthDay + " monthly" : "يوم " + t.monthDay + " من كل شهر";
    return "";
  }

  // Handles the repeat choice inside one container: once, daily, specific weekdays, every N days, or monthly
  function repeatControl(segEl, daysEl, extras) {
    var state = { repeat: "once", days: [], interval: 3, monthDay: 1 };
    function paint() {
      segEl.querySelectorAll("[data-repeat]").forEach(function (b) {
        b.setAttribute("aria-pressed", String(b.getAttribute("data-repeat") === state.repeat));
      });
      daysEl.hidden = state.repeat !== "days";
      extras.every.hidden = state.repeat !== "every";
      extras.monthly.hidden = state.repeat !== "monthly";
      extras.everyInput.value = state.interval;
      extras.monthInput.value = state.monthDay;
      daysEl.querySelectorAll("[data-day]").forEach(function (b) {
        b.setAttribute("aria-pressed", String(state.days.indexOf(Number(b.getAttribute("data-day"))) !== -1));
      });
    }
    extras.everyInput.addEventListener("input", function () { state.interval = Number(extras.everyInput.value); });
    extras.monthInput.addEventListener("input", function () { state.monthDay = Number(extras.monthInput.value); });
    segEl.addEventListener("click", function (e) {
      var b = e.target.closest("[data-repeat]");
      if (!b) return;
      state.repeat = b.getAttribute("data-repeat");
      paint();
    });
    daysEl.addEventListener("click", function (e) {
      var b = e.target.closest("[data-day]");
      if (!b) return;
      var d = Number(b.getAttribute("data-day"));
      var i = state.days.indexOf(d);
      if (i === -1) state.days.push(d); else state.days.splice(i, 1);
      paint();
    });
    paint();
    return {
      get: function () {
        return {
          repeat: state.repeat,
          days: state.days.slice(),
          interval: state.interval,
          monthDay: state.monthDay
        };
      },
      set: function (repeat, days, interval, monthDay) {
        state.repeat = repeat;
        state.days = (days || []).slice();
        if (interval) state.interval = interval;
        if (monthDay) state.monthDay = monthDay;
        paint();
      }
    };
  }

  var addRepeat = repeatControl(document.getElementById("repeatSeg"), document.getElementById("weekdays"), {
    every: document.getElementById("everyBox"),
    everyInput: document.getElementById("everyN"),
    monthly: document.getElementById("monthlyBox"),
    monthInput: document.getElementById("monthDay")
  });

  /* ---------- Task editor sheet: tap a task's text to change it ---------- */
  var sheetEl = document.getElementById("sheet");
  var editForm = document.getElementById("editForm");
  var editText = document.getElementById("editText");
  var editTime = document.getElementById("editTime");
  var editError = document.getElementById("editError");
  var editCancel = document.getElementById("editCancel");
  var editDelete = document.getElementById("editDelete");
  var editRepeat = repeatControl(document.getElementById("editRepeatSeg"), document.getElementById("editWeekdays"), {
    every: document.getElementById("editEveryBox"),
    everyInput: document.getElementById("editEveryN"),
    monthly: document.getElementById("editMonthlyBox"),
    monthInput: document.getElementById("editMonthDay")
  });
  var editingId = null;
  var sheetLastFocus = null;

  var editMyDay = document.getElementById("editMyDay");
  var editDue = document.getElementById("editDue");
  var editNote = document.getElementById("editNote");
  var editNoteBtn = document.getElementById("editNoteBtn");
  var editRepeatBox = document.getElementById("editRepeatBox");
  var editRepeatToggle = document.getElementById("editRepeatToggle");
  var editRepeatLabel = document.getElementById("editRepeatLabel");
  var editCreated = document.getElementById("editCreated");
  var editTimeClear = document.getElementById("editTimeClear");
  var editDueClear = document.getElementById("editDueClear");
  var editRepeatClear = document.getElementById("editRepeatClear");

  // Shows or hides the clear (×) buttons and the repeat label in the details sheet
  function refreshEditRows() {
    var rl = repeatText(editRepeat.get());
    editRepeatLabel.textContent = rl || tr("لا يتكرر");
    editRepeatClear.hidden = !rl;
    editTimeClear.hidden = !editTime.value;
    editDueClear.hidden = !editDue.value;
  }

  function openSheet(t) {
    editingId = t.id;
    editText.value = t.text;
    editMyDay.checked = !!t.myDay;
    editTime.value = t.time || "";
    editDue.value = t.due || "";
    editNote.value = t.note || "";
    editNote.hidden = !t.note;
    editNoteBtn.setAttribute("aria-expanded", String(!!t.note));
    var mode = t.daily ? "daily" : (t.days && t.days.length ? "days" : (t.interval >= 2 ? "every" : (t.monthDay >= 1 ? "monthly" : "once")));
    editRepeat.set(mode, t.days || [], t.interval, t.monthDay);
    editRepeatBox.hidden = true;
    editRepeatToggle.setAttribute("aria-expanded", "false");
    editCreated.textContent = t.createdDay ? tr("أُنشئت في") + " " + dueLabel(t.createdDay) : "";
    refreshEditRows();
    editError.hidden = true;
    // "Undo completion" appears only for a task that is already done
    document.getElementById("editUndoDone").hidden = !store.isDone(t);
    sheetLastFocus = document.activeElement;
    sheetEl.hidden = false;
    editCancel.focus();
  }

  editRepeatToggle.addEventListener("click", function () {
    editRepeatBox.hidden = !editRepeatBox.hidden;
    editRepeatToggle.setAttribute("aria-expanded", String(!editRepeatBox.hidden));
  });
  editNoteBtn.addEventListener("click", function () {
    editNote.hidden = !editNote.hidden;
    editNoteBtn.setAttribute("aria-expanded", String(!editNote.hidden));
    if (!editNote.hidden) editNote.focus();
  });
  document.getElementById("editTimeClear").addEventListener("click", function () { editTime.value = ""; refreshEditRows(); });
  document.getElementById("editDueClear").addEventListener("click", function () { editDue.value = ""; refreshEditRows(); });
  editRepeatClear.addEventListener("click", function () { editRepeat.set("once", []); refreshEditRows(); });
  editForm.addEventListener("input", refreshEditRows);
  editForm.addEventListener("change", refreshEditRows);

  // Undoing a completion happens here, in the details, never from the checkbox
  document.getElementById("editUndoDone").addEventListener("click", function () {
    if (!editingId) return;
    var messages = store.toggleDone(editingId);
    closeSheet();
    if (messages.length) showBanner(messages.join(" · "));
    sound("postpone");
  });

  function closeSheet() {
    sheetEl.hidden = true;
    editingId = null;
    if (sheetLastFocus && sheetLastFocus.focus) sheetLastFocus.focus();
  }

  editCancel.addEventListener("click", closeSheet);
  sheetEl.addEventListener("click", function (e) { if (e.target === sheetEl) closeSheet(); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !sheetEl.hidden) closeSheet();
  });

  editForm.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!editingId) return;
    var rc = editRepeat.get();
    var res = store.updateTask(editingId, {
      text: editText.value,
      time: editTime.value,
      repeat: rc.repeat,
      days: rc.days,
      interval: rc.interval,
      monthDay: rc.monthDay,
      due: editDue.value,
      note: editNote.value,
      myDay: editMyDay.checked
    });
    if (!res.ok) {
      editError.textContent = tr(res.error);
      editError.hidden = false;
      return;
    }
    closeSheet();
    showBanner(tr("تم حفظ التعديل."));
  });

  editDelete.addEventListener("click", function () {
    if (!editingId) return;
    var removed = store.deleteTask(editingId);
    closeSheet();
    sound("delete");
    buzz([25, 40, 25]);
    if (removed) showUndo(removed);
  });

  // True when the user asked for less motion, in the app or in the phone's settings.
  // Named differently from the boolean `reduceMotion` set at startup, so the two never clash.
  function motionOff() {
    return document.documentElement.getAttribute("data-motion") === "reduce" || reduceMotion;
  }

  // Opens or closes a settings group with a smooth height, fade and stagger of its items
  function toggleGroup(d) {
    if (d.dataset.busy) return;
    var body = d.querySelector(".group-body");
    if (!body) return;
    if (motionOff() || !body.animate) { d.open = !d.open; return; }
    d.dataset.busy = "1";
    body.style.overflow = "hidden";
    var done = function () {
      body.style.overflow = "";
      delete d.dataset.busy;
    };
    if (!d.open) {
      d.open = true;
      var full = body.scrollHeight;
      var open = body.animate([
        { height: "0px", opacity: 0, transform: "translateY(-8px)" },
        { height: full + "px", opacity: 1, transform: "none" }
      ], { duration: 300, easing: "cubic-bezier(.2, .8, .2, 1)" });
      open.onfinish = done;
      Array.prototype.forEach.call(body.children, function (c, i) {
        c.animate([
          { opacity: 0, transform: "translateY(6px)" },
          { opacity: 1, transform: "none" }
        ], { duration: 240, delay: 60 + i * 30, easing: "ease-out", fill: "backwards" });
      });
    } else {
      var current = body.offsetHeight;
      var close = body.animate([
        { height: current + "px", opacity: 1, transform: "none" },
        { height: "0px", opacity: 0, transform: "translateY(-8px)" }
      ], { duration: 220, easing: "cubic-bezier(.4, 0, .6, 1)" });
      close.onfinish = function () {
        d.open = false;
        done();
      };
    }
  }

  document.querySelectorAll(".group > summary").forEach(function (s) {
    s.addEventListener("click", function (e) {
      e.preventDefault();
      toggleGroup(s.parentElement);
    });
  });

  /* ---------- Events ---------- */
  el.form.addEventListener("submit", function (e) {
    e.preventDefault();
    var value = el.text.value.trim();
    if (!value) { el.text.focus(); return; }

    var rc = addRepeat.get();
    var task = store.addTask({
      text: value,
      time: el.time.value,
      repeat: rc.repeat,
      days: rc.days,
      interval: rc.interval,
      monthDay: rc.monthDay,
      due: composeState.due,
      myDay: composeState.myDay
    });
    if (!task) { showBanner(tr("اختر يومًا واحدًا على الأقل.")); return; }

    el.text.value = "";
    el.time.value = "";
    dueInput.value = "";
    composeState.due = "";
    composeState.myDay = false;
    addRepeat.set("once", []);
    showPop(null);
    composeTools.hidden = true;
    refreshChips();
    el.text.focus();
  });

  el.undoBtn.addEventListener("click", function () {
    if (pendingUndo && pendingUndo.undo) pendingUndo.undo();
    else if (pendingUndo) store.restoreTask(pendingUndo);
    hideUndo();
  });

  // A simple speed check: how long the page took to become ready on this device
  (function () {
    try {
      var nav = performance.getEntriesByType("navigation")[0];
      var box = document.getElementById("loadStat");
      if (nav && box) box.textContent = "وقت تجهيز الصفحة الأخير: " + Math.round(nav.domContentLoadedEventEnd) + " ms";
    } catch (e) { /* not supported here */ }
  })();

  var settings = store.snapshot().settings;
  el.remind.checked = !!settings.remind;
  el.speak.checked = !!settings.speak;
  el.notify.checked = !!settings.notify;

  el.remind.addEventListener("change", function () {
    store.setSetting("remind", el.remind.checked);
    if (el.remind.checked) store.setSetting("lastReminder", Date.now()); // first reminder after 30 minutes
    else hideBanner();
  });

  el.speak.addEventListener("change", function () {
    store.setSetting("speak", el.speak.checked);
  });

  el.notify.addEventListener("change", function () {
    if (!el.notify.checked) {
      store.setSetting("notify", false);
      return;
    }
    if (!("Notification" in window)) {
      el.notify.checked = false;
      showBanner("الإشعارات غير مدعومة في هذا المتصفح.");
      return;
    }
    Notification.requestPermission().then(function (permission) {
      var granted = permission === "granted";
      el.notify.checked = granted;
      store.setSetting("notify", granted);
      showBanner(granted ? "تم تفعيل الإشعارات." : "لم تُمنح صلاحية الإشعارات من المتصفح.");
    }).catch(function () {
      el.notify.checked = false;
      store.setSetting("notify", false);
    });
  });

  el.speakBtn.addEventListener("click", function () {
    if (!speak(store.spokenSummary())) {
      showBanner("القراءة الصوتية غير مدعومة في هذا المتصفح.");
    }
  });

  /* ---------- Backup ---------- */
  el.exportBtn.addEventListener("click", function () {
    var blob = new Blob([store.exportData()], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "daily-reminder-backup-" + Store.fmtDay(new Date()) + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  });

  el.importBtn.addEventListener("click", function () {
    el.importFile.click();
  });

  el.importFile.addEventListener("change", function () {
    var file = el.importFile.files && el.importFile.files[0];
    el.importFile.value = "";
    if (!file) return;
    if (!window.confirm("الاستيراد سيستبدل مهامك وملصقاتك الحالية. هل تريد المتابعة؟")) return;

    var reader = new FileReader();
    reader.onload = function () {
      var result = store.importData(String(reader.result));
      showBanner(result.ok ? "تم استيراد " + result.count + " مهمة بنجاح." : result.error);
    };
    reader.onerror = function () { showBanner("تعذّر قراءة الملف."); };
    reader.readAsText(file);
  });

  /* ---------- Install prompt (browsers that support it, mainly Android Chrome) ---------- */
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferredInstall = e;
    el.installBtn.hidden = false;
  });

  el.installBtn.addEventListener("click", function () {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    deferredInstall.userChoice.then(function () {
      deferredInstall = null;
      el.installBtn.hidden = true;
    });
  });

  window.addEventListener("appinstalled", function () {
    el.installBtn.hidden = true;
  });

  el.banner.addEventListener("click", hideBanner);

  /* ---------- Sections, theme mode and color, opening screen ---------- */
  var UI_KEY = "daily-reminder-v2-ui";
  var TABS = ["tasks", "achievements", "settings"];
  var MODES = ["system", "light", "dark"];
  var PALETTES = ["green", "blue", "warm", "deep", "paper", "forest", "sunset"];

  function readUi() {
    try { return JSON.parse(storage.getItem(UI_KEY)) || {}; } catch (e) { return {}; }
  }
  function writeUi(prefs) {
    try { storage.setItem(UI_KEY, JSON.stringify(prefs)); } catch (e) { /* storage unavailable */ }
  }
  var ui = readUi();
  initSummaryControls();
  var RING_C = 2 * Math.PI * 34;
  var ringEl = $("ring");
  var nextEl = $("nextTask");
  var fab = $("fab");
  var lastStreak = -1;
  var currentTab = null;
  var heatEl = $("heat");
  var plantEl = $("plant");
  var moodBtns = document.querySelectorAll("[data-mood]");
  var firstEl = $("firstTask");
  var startDayBtn = $("startDayBtn");
  var gardenEl = $("garden");
  var TEMPLATES = {
    morning: ["شرب كوب ماء", "ترتيب السرير", "مراجعة مهام اليوم"],
    evening: ["مراجعة ما أنجزته اليوم", "تحضير مهام الغد", "الاستعداد للنوم مبكرًا"]
  };

  // Mood check-in: one choice per day, kept in this browser's preferences.
  function renderMood() {
    var today = Store.fmtDay(new Date());
    var value = ui.moodDay === today ? Number(ui.mood) : 0;
    moodBtns.forEach(function (b) {
      b.setAttribute("aria-pressed", String(Number(b.getAttribute("data-mood")) === value));
    });
  }
  moodBtns.forEach(function (b) {
    b.addEventListener("click", function () {
      ui.mood = Number(b.getAttribute("data-mood"));
      ui.moodDay = Store.fmtDay(new Date());
      writeUi(ui);
      renderMood();
      showBanner("سجّلنا حالتك لهذا اليوم.");
    });
  });

  // Routine templates: add a set of recurring tasks in one tap.
  document.querySelectorAll("[data-template]").forEach(function (b) {
    b.addEventListener("click", function () {
      var list = TEMPLATES[b.getAttribute("data-template")] || [];
      list.forEach(function (text) {
        store.addTask({ text: text, time: "", daily: true });
      });
      showBanner("أُضيفت مهام الروتين.");
    });
  });

  // 28-day heatmap built from the stored daily counts.
  function renderHeat() {
    var history = store.snapshot().progress.history || {};
    heatEl.textContent = "";
    for (var i = 27; i >= 0; i--) {
      var d = new Date();
      d.setDate(d.getDate() - i);
      var key = Store.fmtDay(d);
      var n = history[key] || 0;
      var cell = document.createElement("span");
      cell.className = n === 0 ? "" : n === 1 ? "l1" : n === 2 ? "l2" : "l3";
      cell.title = key + ": " + n + " مهام";
      heatEl.appendChild(cell);
    }
  }

  function applyTheme() {
    var root = document.documentElement;
    var mode = MODES.indexOf(ui.mode) !== -1 ? ui.mode : "system";
    var palette = PALETTES.indexOf(ui.palette) !== -1 ? ui.palette : "green";
    if (mode === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", mode);
    root.setAttribute("data-palette", palette);

    document.querySelectorAll("[data-mode]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-mode") === mode));
    });
    document.querySelectorAll("[data-pal]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-pal") === palette));
    });
  }

  // Where the browser supports it, section changes cross-fade smoothly; otherwise they switch at once
  function withTransition(change) {
    if (document.startViewTransition && !motionOff()) document.startViewTransition(change);
    else change();
  }
  function showTab(name) {
    withTransition(function () { showTabNow(name); });
  }
  function showTabNow(name) {
    if (TABS.indexOf(name) === -1) name = "tasks";
    // Slide toward the side of the new section: right for later tabs, left for earlier ones.
    var dir = TABS.indexOf(name) >= TABS.indexOf(currentTab) ? 1 : -1;
    currentTab = name;
    document.querySelectorAll(".page").forEach(function (p) {
      p.style.setProperty("--dir", String(dir));
      p.hidden = p.getAttribute("data-page") !== name;
    });
    document.querySelectorAll(".tab").forEach(function (b) {
      b.setAttribute("aria-selected", String(b.getAttribute("data-tab") === name));
      b.classList.remove("tick");
    });
    // A small tick on the chosen tab, so the tap feels acknowledged
    var chosen = document.querySelector('.tab[data-tab="' + name + '"]');
    if (chosen && !motionOff()) {
      void chosen.offsetWidth;
      chosen.classList.add("tick");
    }
    fab.hidden = name !== "tasks";
    window.scrollTo(0, 0);
    ui.tab = name;
    writeUi(ui);
  }

  document.querySelectorAll(".tab").forEach(function (b) {
    b.addEventListener("click", function () { showTab(b.getAttribute("data-tab")); });
  });
  document.querySelectorAll("[data-mode]").forEach(function (b) {
    b.addEventListener("click", function () {
      ui.mode = b.getAttribute("data-mode");
      writeUi(ui);
      applyTheme();
    });
  });
  document.querySelectorAll("[data-pal]").forEach(function (b) {
    b.addEventListener("click", function () {
      ui.palette = b.getAttribute("data-pal");
      writeUi(ui);
      applyTheme();
    });
  });

  /* ---------- Composer tools: appear as soon as a task is typed ---------- */
  var composeTools = document.getElementById("composeTools");
  var composePop = document.getElementById("composePop");
  var myDayChip = document.getElementById("myDayChip");
  var dueChip = document.getElementById("dueChip");
  var remindChip = document.getElementById("remindChip");
  var repeatChip = document.getElementById("repeatChip");
  var dueInput = document.getElementById("dueInput");
  var POPS = {
    due: document.getElementById("popDue"),
    remind: document.getElementById("popRemind"),
    repeat: document.getElementById("popRepeat")
  };
  var composeState = { myDay: false, due: "" };
  var openPop = null;

  function ymd(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function addDays(n) { var d = new Date(); d.setDate(d.getDate() + n); return ymd(d); }
  function dueLabel(v) {
    if (v === store.today()) return tr("اليوم");
    if (v === addDays(1)) return tr("غدًا");
    return v;
  }
  // Short text of the repeat choice, or "" when the task does not repeat
  function repeatText(rc) {
    if (rc.repeat === "once") return "";
    return scheduleLabel({
      daily: rc.repeat === "daily",
      days: rc.repeat === "days" ? rc.days : [],
      interval: rc.repeat === "every" ? rc.interval : 0,
      monthDay: rc.repeat === "monthly" ? rc.monthDay : 0
    });
  }

  function refreshChips() {
    myDayChip.setAttribute("aria-pressed", String(composeState.myDay));
    dueChip.textContent = composeState.due ? dueLabel(composeState.due) : tr("تاريخ الاستحقاق");
    dueChip.setAttribute("aria-pressed", String(!!composeState.due));
    remindChip.textContent = el.time.value || tr("ذكّرني");
    remindChip.setAttribute("aria-pressed", String(!!el.time.value));
    var rl = repeatText(addRepeat.get());
    repeatChip.textContent = rl || tr("التكرار");
    repeatChip.setAttribute("aria-pressed", String(!!rl));
  }

  // Opens one option panel at a time; a second tap on the same chip closes it
  function showPop(name) {
    openPop = name === openPop ? null : name;
    Object.keys(POPS).forEach(function (k) { POPS[k].hidden = k !== openPop; });
    composePop.hidden = !openPop;
    [["due", dueChip], ["remind", remindChip], ["repeat", repeatChip]].forEach(function (pair) {
      pair[1].setAttribute("aria-expanded", String(pair[0] === openPop));
    });
  }

  el.text.addEventListener("input", function () {
    var has = el.text.value.trim().length > 0;
    composeTools.hidden = !has;
    if (!has) showPop(null);
  });

  myDayChip.addEventListener("click", function () {
    composeState.myDay = !composeState.myDay;
    refreshChips();
  });
  dueChip.addEventListener("click", function () { showPop("due"); });
  remindChip.addEventListener("click", function () { showPop("remind"); });
  repeatChip.addEventListener("click", function () { showPop("repeat"); });

  POPS.due.addEventListener("click", function (e) {
    var b = e.target.closest("[data-due]");
    if (!b) return;
    var k = b.getAttribute("data-due");
    composeState.due = k === "today" ? ymd(new Date()) : addDays(k === "tomorrow" ? 1 : 7);
    dueInput.value = composeState.due;
    showPop(null);
    refreshChips();
  });
  dueInput.addEventListener("change", function () {
    composeState.due = dueInput.value;
    refreshChips();
  });

  POPS.remind.addEventListener("click", function (e) {
    var b = e.target.closest("[data-remind]");
    if (!b) return;
    var k = b.getAttribute("data-remind");
    if (k === "hour") {
      var d = new Date();
      d.setHours(d.getHours() + 1, 0, 0, 0);
      el.time.value = pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    } else {
      el.time.value = k;
    }
    showPop(null);
    refreshChips();
  });
  el.time.addEventListener("change", refreshChips);

  var PRESETS = {
    once: function () { addRepeat.set("once", []); },
    daily: function () { addRepeat.set("daily", []); },
    weekdays: function () { addRepeat.set("days", [1, 2, 3, 4, 5]); },
    weekly: function () { addRepeat.set("days", [new Date().getDay()]); },
    monthly: function () { addRepeat.set("monthly", [], 0, new Date().getDate()); }
  };
  POPS.repeat.addEventListener("click", function (e) {
    var b = e.target.closest("[data-preset]");
    if (!b) return;
    PRESETS[b.getAttribute("data-preset")]();
    showPop(null);
    refreshChips();
  });
  // Custom choices (weekday, every N days, monthly day) update the chip too
  composePop.addEventListener("click", refreshChips);
  composePop.addEventListener("input", refreshChips);

  // Floating button: opens the add form on the tasks section and focuses the input.
  fab.addEventListener("click", function () {
    showTab("tasks");
    el.text.focus();
    el.form.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  // Morning: show the first pending task in large text
  function renderFirstTask() {
    var next = store.pendingTasks()[0];
    var morning = new Date().getHours() < pref("cutoff");
    firstEl.hidden = !(next && morning);
    if (firstEl.hidden) return;
    firstEl.textContent = "";
    var label = document.createElement("p");
    label.className = "ft-label";
    label.textContent = tr("أول مهمة في يومك");
    var text = document.createElement("p");
    text.className = "ft-text";
    text.textContent = next.text + (next.time ? " · " + next.time : "");
    firstEl.appendChild(label);
    firstEl.appendChild(text);
  }

  // "Start my day": opens the tasks and reads the day's summary aloud
  startDayBtn.addEventListener("click", function () {
    showTab("tasks");
    if (!speak(store.spokenSummary())) showBanner("القراءة الصوتية غير مدعومة في هذا المتصفح.");
  });

  // Garden: each finished focus session adds a plant
  function renderGarden() {
    var list = Array.isArray(ui.garden) ? ui.garden : [];
    gardenEl.textContent = "";
    if (!list.length) {
      var p = document.createElement("p");
      p.className = "note";
      p.textContent = "أكمل جلسة تركيز لتزرع أول شجرة.";
      gardenEl.appendChild(p);
      return;
    }
    list.slice().reverse().forEach(function (e) {
      var s = document.createElement("span");
      s.textContent = e;
      gardenEl.appendChild(s);
    });
  }
  function addToGarden(emoji) {
    var list = Array.isArray(ui.garden) ? ui.garden : [];
    list.push(emoji);
    ui.garden = list.slice(-60);
    writeUi(ui);
    renderGarden();
  }

  /* ---------- Settings page: text size, motion, backgrounds, behavior, reset ---------- */
  var PREF_DEFAULTS = {
    size: "normal",
    reduceMotion: false,
    wavesOn: true,
    skyOn: true,
    haptics: true,
    confetti: true,
    cutoff: 12,
    quiet: false,
    density: "comfy",
    voiceRate: "normal",
    radius: "round",
    shadow: "none",
    weekStart: 6,
    chime: true,
    sounds: true,
    font: "tajawal",
    calendar: "gregory",
    tint: true
  };

  // Date line: Gregorian or Hijri, following the setting
  function renderDate() {
    var now = new Date();
    el.date.textContent = now.toLocaleDateString(lang === "en" ? "en-US" : "ar", {
      weekday: "long",
      day: "numeric",
      month: "long",
      calendar: pref("calendar") === "hijri" ? "islamic-umalqura" : "gregory"
    });
    // A short greeting that changes with the day of the week
    var greet = document.createElement("span");
    greet.className = "greet";
    var set = lang === "en" ? GREET_EN : GREET_AR;
    greet.textContent = set[now.getDay()];
    el.date.appendChild(greet);
  }

  var GREET_AR = [
    "أسبوع هادئ يبدأ من يوم الأحد.",
    "أهلًا بأول أيام الأسبوع، ابدأ بخطوة صغيرة.",
    "يوم جديد في الأسبوع، ولنجعله منتجًا.",
    "منتصف الأسبوع، أنت في الطريق الصحيح.",
    "يوم الخميس: أنجز ما بقي من الأسبوع.",
    "قبل نهاية الأسبوع، لحظة لمراجعة ما أنجزت.",
    "يوم راحة وإنجاز هادئ، خذه بروية."
  ];
  var GREET_EN = [
    "A calm week begins on Sunday.",
    "Welcome to the start of the week. Begin with one small step.",
    "A new day this week. Let's make it count.",
    "Midweek. You're on the right track.",
    "Thursday: finish what's left of the week.",
    "Before the weekend, take a moment to review what you did.",
    "A restful day with quiet progress. Take it slowly."
  ];

  // Short encouragement shown after a completion that has no other message
  var ENCOURAGE = [
    "أحسنت، خطوة أخرى نحو يومك.",
    "عمل جميل، استمر على هذا الإيقاع.",
    "هذا ما يصنع الفرق، واصل.",
    "مهمة أقل على قائمتك الآن.",
    "تقدم حقيقي، لا تستعجل التالية."
  ];
  var ENCOURAGE_EN = [
    "Well done, one step closer to your day.",
    "Nice work, keep up this rhythm.",
    "This is what makes the difference. Keep going.",
    "One less task on your list now.",
    "Real progress. Don't rush the next one."
  ];

  function buzz(pattern) {
    if (navigator.vibrate && pref("haptics")) {
      try { navigator.vibrate(pattern); } catch (e) { /* not supported */ }
    }
  }

  // Share of today's tasks that are done, from 0 to 1
  function doneRatio() {
    var all = store.sortedTasks();
    if (!all.length) return 0;
    return all.filter(function (x) { return store.isDone(x); }).length / all.length;
  }

  // A star leaves the checked task and flies to the progress ring
  function flyStar(from) {
    if (motionOff() || !from || !ringEl.getBoundingClientRect) return;
    var a = from.getBoundingClientRect();
    var b = ringEl.getBoundingClientRect();
    var star = document.createElement("span");
    star.className = "star-fly";
    star.textContent = "⭐";
    star.style.left = (a.left + a.width / 2) + "px";
    star.style.top = (a.top + a.height / 2) + "px";
    document.body.appendChild(star);
    var dx = (b.left + b.width / 2) - (a.left + a.width / 2);
    var dy = (b.top + b.height / 2) - (a.top + a.height / 2);
    var anim = star.animate([
      { transform: "translate(-50%, -50%) scale(1)", opacity: 1 },
      { transform: "translate(" + (dx * 0.6 - 0) + "px, " + (dy * 0.6 - 40) + "px) translate(-50%, -50%) scale(1.3)", opacity: 1, offset: 0.6 },
      { transform: "translate(" + dx + "px, " + dy + "px) translate(-50%, -50%) scale(.4)", opacity: 0 }
    ], { duration: 650, easing: "ease-in-out" });
    anim.onfinish = function () { star.remove(); };
  }

  // The progress card brightens once when the day passes halfway
  function milestonePulse() {
    if (motionOff()) return;
    var card = document.querySelector("#page-tasks .progress");
    if (!card) return;
    card.classList.remove("milestone");
    void card.offsetWidth;
    card.classList.add("milestone");
  }

  // Export only the look and behavior settings, never tasks or progress
  $("exportSettingsBtn").addEventListener("click", function () {
    var out = {};
    PREF_KEYS.concat(["mode", "palette"]).forEach(function (k) {
      if (ui[k] !== undefined) out[k] = ui[k];
    });
    var blob = new Blob([JSON.stringify({ app: "daily-reminder", type: "settings", settings: out }, null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "daily-reminder-settings.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  });
  var PREF_KEYS = Object.keys(PREF_DEFAULTS);

  function pref(key) {
    return ui[key] === undefined ? PREF_DEFAULTS[key] : ui[key];
  }

  function applyPrefs() {
    var root = document.documentElement;
    root.setAttribute("data-size", String(pref("size")));
    root.setAttribute("data-motion", pref("reduceMotion") ? "reduce" : "auto");
    root.setAttribute("data-waves", pref("wavesOn") ? "on" : "off");
    root.setAttribute("data-sky", pref("skyOn") ? "on" : "off");
    root.setAttribute("data-density", String(pref("density")));
    root.setAttribute("data-radius", String(pref("radius")));
    root.setAttribute("data-shadow", String(pref("shadow")));
    root.setAttribute("data-font", String(pref("font")));
    renderDate();

    document.querySelectorAll("[data-set]").forEach(function (b) {
      var key = b.getAttribute("data-set");
      b.setAttribute("aria-pressed", String(String(pref(key)) === b.getAttribute("data-val")));
    });
    document.querySelectorAll("[data-toggle]").forEach(function (c) {
      c.checked = !!pref(c.getAttribute("data-toggle"));
    });
  }

  document.querySelectorAll("[data-set]").forEach(function (b) {
    b.addEventListener("click", function () {
      var key = b.getAttribute("data-set");
      var val = b.getAttribute("data-val");
      ui[key] = key === "cutoff" || key === "weekStart" ? Number(val) : val;
      writeUi(ui);
      applyPrefs();
      renderFirstTask();
      renderReport();
    });
  });

  document.querySelectorAll("[data-toggle]").forEach(function (c) {
    c.addEventListener("change", function () {
      ui[c.getAttribute("data-toggle")] = c.checked;
      writeUi(ui);
      applyPrefs();
    });
  });

  $("resetPrefs").addEventListener("click", function () {
    if (!window.confirm("ستعود إعدادات المظهر والسلوك إلى الافتراضي. متابعة؟")) return;
    PREF_KEYS.forEach(function (k) { delete ui[k]; });
    delete ui.mode;
    delete ui.palette;
    writeUi(ui);
    applyTheme();
    applyPrefs();
    renderFirstTask();
    showBanner("أُعيدت الإعدادات إلى الافتراضي.");
  });

  $("clearGarden").addEventListener("click", function () {
    if (!window.confirm("سيُحذف كل ما زرعته في الحديقة. متابعة؟")) return;
    ui.garden = [];
    writeUi(ui);
    renderGarden();
    showBanner("تم مسح الحديقة.");
  });

  // Quiet hours: 11 PM to 7 AM, only when the user turned them on
  function inQuietHours() {
    if (!pref("quiet")) return false;
    var h = new Date().getHours();
    return h >= 23 || h < 7;
  }

  // Gentle welcome back after three or more days away, shown once per day
  function absenceCheck() {
    var last = store.snapshot().progress.lastActiveDay;
    if (!last) return;
    var today = Store.fmtDay(new Date());
    var days = Math.round((new Date(today + "T00:00:00") - new Date(last + "T00:00:00")) / 86400000);
    if (days >= 3 && ui.welcomeDay !== today) {
      ui.welcomeDay = today;
      writeUi(ui);
      showBanner("مرحبًا بعودتك. لا بأس بالغياب، ابدأ اليوم بمهمة واحدة فقط.");
    }
  }

  applyTheme();
  applyPrefs();
  renderMood();
  renderGarden();
  showTab(ui.tab);
  setTimeout(absenceCheck, 3000);

  /* ---------- Opening sound and time-of-day scenes ---------- */
  // Three soft notes on launch. Browsers may hold sound until the first tap, so it then plays on that tap.
  function playChime() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      var ctx = new Ctx();
      // Three rising notes with a soft shimmer on top
      [523.25, 659.25, 783.99, 1046.5].forEach(function (freq, i) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        var t = ctx.currentTime + i * 0.22;
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.18, t + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 1.2);
      });
      if (ctx.state === "suspended") {
        var resume = function () {
          ctx.resume();
          document.removeEventListener("pointerdown", resume);
        };
        document.addEventListener("pointerdown", resume);
      }
    } catch (e) { /* sound is optional */ }
  }

  // Morning, day and night scenes, chosen by the current hour
  function timeOfDay() {
    var h = new Date().getHours();
    if (h >= 5 && h < 11) return "morning";
    if (h >= 11 && h < 17) return "day";
    return "night";
  }
  function applyTime() {
    document.documentElement.setAttribute("data-time", timeOfDay());
  }
  applyTime();
  setInterval(applyTime, 60 * 1000);

  if (!reduceMotion && pref("chime")) playChime();

  /* ---------- Short sounds for actions, count pulse, swipe and keyboard navigation ---------- */
  var audioCtx = null;
  var SOUNDS = {
    done: [[660, 0.1, "sine"], [880, 0.14, "sine"], [1320, 0.2, "sine"]],
    sticker: [[784, 0.1, "sine"], [988, 0.1, "sine"], [1175, 0.18, "sine"]],
    postpone: [[330, 0.14, "triangle"]],
    "delete": [[220, 0.12, "triangle"]],
    "break": [[523, 0.3, "sine"], [392, 0.4, "sine"]],
    focus: [[392, 0.2, "sine"], [587, 0.3, "sine"]],
    pop: [[1046.5, 0.1, "sine"], [784, 0.14, "sine"]]
  };

  function sound(name) {
    if (!pref("sounds")) return;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();
      var t = audioCtx.currentTime;
      (SOUNDS[name] || []).forEach(function (n) {
        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.type = n[2];
        osc.frequency.value = n[0];
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.14, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + n[1]);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(t);
        osc.stop(t + n[1] + 0.02);
        t += n[1] * 0.9;
      });
    } catch (e) { /* sound is optional */ }
  }

  function pulseCount() {
    el.count.classList.remove("pulse");
    void el.count.offsetWidth;
    el.count.classList.add("pulse");
  }

  // Swipe sideways on the page to move between sections
  var touchX = null;
  var touchY = null;
  var mainEl = document.querySelector("main.wrap");
  mainEl.addEventListener("touchstart", function (e) {
    touchX = e.touches[0].clientX;
    touchY = e.touches[0].clientY;
  }, { passive: true });
  mainEl.addEventListener("touchend", function (e) {
    // A sideways drag on a task is not a section change
    if (swipeJustEnded) { swipeJustEnded = false; touchX = null; return; }
    if (touchX === null) return;
    var dx = e.changedTouches[0].clientX - touchX;
    var dy = e.changedTouches[0].clientY - touchY;
    touchX = null;
    if (Math.abs(dx) < 70 || Math.abs(dy) > 50) return;
    var next = TABS.indexOf(currentTab) + (dx < 0 ? 1 : -1);
    if (next >= 0 && next < TABS.length) showTab(TABS[next]);
  }, { passive: true });

  // Keys 1, 2, 3 jump to a section, unless the user is typing
  document.addEventListener("keydown", function (e) {
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    var n = Number(e.key);
    if (n >= 1 && n <= TABS.length) showTab(TABS[n - 1]);
  });

  // The opening screen hides itself; with reduced motion it disappears at once.
  var splash = $("splash");
  var reduceMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  // The page takes a soft tint from the time of day: morning, day, evening or night
  function setTimeOfDay() {
    var h = new Date().getHours();
    var tod = h >= 5 && h < 11 ? "morning" : h >= 11 && h < 17 ? "day" : h >= 17 && h < 20 ? "evening" : "night";
    document.documentElement.setAttribute("data-tod", tod);
  }
  setTimeOfDay();
  document.addEventListener("visibilitychange", function () { if (!document.hidden) setTimeOfDay(); });
  // Every card starts scattered around the screen and gathers into place when the opening screen leaves
  document.documentElement.classList.add("booting");
  document.querySelectorAll(".page > *").forEach(function (k) {
    var order = Array.prototype.indexOf.call(k.parentNode.children, k);
    // Scattered start point, a little tilted; the cards settle upright in their own order
    k.style.setProperty("--gx", Math.round(Math.random() * 180 - 90) + "px");
    k.style.setProperty("--gy", Math.round(Math.random() * 80 + 60) + "px");
    k.style.setProperty("--gr", (Math.random() * 16 - 8).toFixed(1) + "deg");
    k.style.setProperty("--gd", (order * 0.07).toFixed(2) + "s");
  });
  function hideSplash() {
    if (splash) splash.hidden = true;
    document.documentElement.classList.remove("booting");
  }
  if (reduceMotion) hideSplash();
  else setTimeout(hideSplash, 2600);

  // A soft "whoosh" as the opening screen leaves, like moving from one world to another
  function playWhoosh() {
    if (!pref("sounds")) return;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();
      var ctx = audioCtx;
      var len = Math.floor(ctx.sampleRate * 0.7);
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var data = buf.getChannelData(0);
      for (var i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      var src = ctx.createBufferSource();
      src.buffer = buf;
      var filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 1.2;
      var t = ctx.currentTime;
      filter.frequency.setValueAtTime(400, t);
      filter.frequency.exponentialRampToValueAtTime(2600, t + 0.6);
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.5, t + 0.15);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(t);
      src.stop(t + 0.72);
    } catch (e) { /* sound is optional */ }
  }

  // Opening feel: the colour waves flutter quickly, and the mark gives a small shake with a pop
  if (!reduceMotion) {
    document.documentElement.classList.add("flutter");
    setTimeout(function () { document.documentElement.classList.remove("flutter"); }, 1900);
    setTimeout(playWhoosh, 1900);
    setTimeout(function () {
      var inner = splash && splash.querySelector(".splash-inner");
      if (inner) inner.classList.add("impact");
      sound("pop");
      buzz([15, 30, 15]);
    }, 620);
  }

  /* ---------- Language: Arabic or English ---------- */
  var lang = ui.lang === "en" ? "en" : "ar";

  // Exact Arabic text on the page and its English counterpart
  var EN = {
    "مُذكّر يومي": "Daily Reminder",
    "My Day": "My Day", "تاريخ الاستحقاق": "Due date", "ذكّرني": "Remind me", "التكرار": "Repeat",
    "اليوم": "Today", "غدًا": "Tomorrow", "الأسبوع القادم": "Next week", "أو تاريخ محدد": "Or pick a date",
    "بعد ساعة": "In one hour", "9:00 صباحًا": "9:00 AM", "6:00 مساءً": "6:00 PM", "أو وقت محدد": "Or pick a time",
    "مرة واحدة": "Once", "يوميًا": "Daily", "أيام العمل": "Weekdays", "أسبوعيًا": "Weekly", "شهريًا": "Monthly",
    "مخصص": "Custom", "لا يتكرر": "Does not repeat", "أضف إلى يومي": "Add to My Day",
    "+ أضف ملاحظة": "+ Add note", "أُنشئت في": "Created on", "إلغاء الإتمام": "Undo completion",
    "حذف المهمة": "Delete task", "إزالة التكرار": "Remove repeat", "إزالة التذكير": "Remove reminder",
    "إزالة تاريخ الاستحقاق": "Remove due date", "متأخرة": "Late", "قريبًا": "Soon",
    "تركيز": "Focus", "قفل": "Lock", "استماع": "Listen", "ابدأ يومي": "Start my day",
    "إنجاز اليوم": "Today's progress",
    "ماذا تريد أن تنجز؟": "What do you want to get done?",
    "تتكرر يوميًا": "Repeats daily", "أضف": "Add",
    "مرة واحدة": "Once", "يوميًا": "Daily", "أيام محددة": "Specific days",
    "كل عدة أيام": "Every few days", "شهريًا": "Monthly", "كل": "Every", "أيام": "days",
    "يوم": "day", "من كل شهر": "of each month",
    "اختر عددًا من 2 إلى 30.": "Choose a number from 2 to 30.", "اختر يومًا من 1 إلى 31.": "Choose a day from 1 to 31.",
    "الأحد": "Sunday", "الاثنين": "Monday", "الثلاثاء": "Tuesday", "الأربعاء": "Wednesday",
    "الخميس": "Thursday", "الجمعة": "Friday", "السبت": "Saturday",
    "التكرار": "Repeat", "تعديل المهمة": "Edit task", "نص المهمة": "Task text", "وقت المهمة": "Task time",
    "حفظ": "Save", "إلغاء": "Cancel",
    "تم حفظ التعديل.": "Changes saved.", "اختر يومًا واحدًا على الأقل.": "Choose at least one day.",
    "اكتب نص المهمة.": "Write the task text.", "الوقت غير صحيح.": "The time is not valid.",
    "المهمة غير موجودة.": "This task no longer exists.",
    "أضف روتين الصباح": "Add morning routine", "أضف روتين المساء": "Add evening routine",
    "كيف تشعر اليوم؟": "How do you feel today?",
    "آخر 28 يومًا": "Last 28 days", "حديقتي": "My garden", "تقرير الأسبوع": "Weekly report", "ملصقاتي": "My stickers",
    "المهام": "Tasks", "الإنجازات": "Achievements", "الإعدادات": "Settings",
    "التذكير والصوت": "Reminders and sound", "المظهر": "Appearance", "البيانات": "Data",
    "الخط والحركة": "Text and motion", "السلوك": "Behavior", "إعادة الضبط": "Reset",
    "تصدير نسخة احتياطية": "Export backup", "استيراد نسخة": "Import backup",
    "تثبيت التطبيق": "Install app", "تصدير الإعدادات وحدها": "Export settings only",
    "إعادة الإعدادات الافتراضية": "Restore default settings", "مسح الحديقة": "Clear garden",
    "تراجع": "Undo", "إغلاق": "Close", "المهمة الآن": "Current task", "ابدأ": "Start",
    "أنجزت": "Done", "التالية": "Next", "التطبيق مقفل الآن": "App is locked",
    "فتح طارئ": "Emergency unlock", "فتح الآن": "Unlock now",
    "أنجزت المهمة وافتح القفل": "Finish the task to unlock",
    "تذكير داخل الصفحة كل 30 دقيقة": "Reminder inside the app every 30 minutes",
    "قراءة التذكير بصوت عالٍ": "Read reminders aloud",
    "إشعارات النظام عندما تكون الصفحة في الخلفية": "System notifications when the app is in the background",
    "حجم الخط": "Text size", "صغير": "Small", "عادي": "Normal", "كبير": "Large",
    "تقليل الحركة في التطبيق": "Reduce motion in the app",
    "الخلفية المتموجة": "Wavy background", "النجوم المتلألئة": "Twinkling stars",
    "اهتزاز خفيف عند الإنجاز": "Light vibration on completion",
    "احتفال بالقصاصات عند إنجاز كل المهام": "Confetti when all tasks are done",
    "أصوات التطبيق عند الإنجاز والحذف والاستراحة": "App sounds for completion, delete and breaks",
    "صوت خفيف عند فتح التطبيق": "Soft sound on opening",
    "ساعات الهدوء: لا تذكيرات من 11 مساءً حتى 7 صباحًا": "Quiet hours: no reminders from 11 PM to 7 AM",
    "تلوين بطاقة الإنجاز حسب التقدم": "Tint the progress card by progress",
    "بداية الأسبوع في التقرير:": "Week start in the report:",
    "سرعة صوت القراءة": "Reading speed",
    "تظهر \"أول مهمة في يومك\" حتى الساعة:": "Show \"first task of the day\" until:",
    "نوع الخط": "Font", "تاجوال": "Tajawal", "خط الجهاز": "System font",
    "شكل البطاقات": "Card shape", "مستديرة": "Rounded", "حادة": "Sharp",
    "الظل": "Shadow", "بلا ظل": "None", "خفيف": "Light", "عميق": "Deep",
    "كثافة العرض": "Display density", "مريحة": "Comfortable", "مضغوطة": "Compact",
    "التقويم": "Calendar", "ميلادي": "Gregorian", "هجري": "Hijri",
    "بطيء": "Slow", "سريع": "Fast",
    "السبت": "Saturday", "الأحد": "Sunday", "الاثنين": "Monday",
    "الوضع": "Mode", "تلقائي": "Auto", "فاتح": "Light", "داكن": "Dark",
    "لون الثيم": "Theme color", "أخضر": "Green", "أزرق": "Blue", "بني دافئ": "Warm brown",
    "ليلي عميق": "Deep night", "ورقي": "Paper", "الغابة": "Forest", "الغروب": "Sunset",
    "اللغة": "Language",
    "أول مهمة في يومك": "First task of your day",
    "أضف أول مهمة لليوم، ولتكن صغيرة.": "Add your first task for today, keep it small.",
    "أنجزت كل ما خططت له اليوم. استحقيت الراحة.": "You finished everything planned today. Rest well.",
    "ابدأ بأسهل مهمة، دقيقة واحدة تكفي.": "Start with the easiest task, one minute is enough.",
    "أحسنت، واصل فأنت على الطريق.": "Well done, keep going.",
    "لا توجد مهام بعد.": "No tasks yet.",
    "غدًا": "Tomorrow", "حذف": "Delete", "متأخرة": "Late", "قريبًا": "Soon", "يومية": "Daily",
    "وقت العمل": "Work time", "استراحة": "Break", "إيقاف مؤقت": "Pause",
    "لا توجد مهمة متبقية. أحسنت!": "No tasks left. Well done!",
    "لا تنسَ أعمالك اليومية.": "Don't forget your daily tasks.",
    "مرحبًا بعودتك. لا بأس بالغياب، ابدأ اليوم بمهمة واحدة فقط.": "Welcome back. It's fine to take a break. Start today with one task.",
    "سجّلنا حالتك لهذا اليوم.": "Your mood is saved for today.",
    "أُضيفت مهام الروتين.": "Routine tasks added.",
    "تم مسح الحديقة.": "Garden cleared.",
    "أُعيدت الإعدادات إلى الافتراضي.": "Settings restored to default.",
    "أكمل جلسة تركيز لتزرع أول شجرة.": "Finish a focus session to plant your first tree."
  };

  var EN_MOTIVATIONS = [
    "A small win today is better than a big plan that never starts.",
    "Start with the easiest task, and the rest will follow.",
    "You don't need a perfect day, just one task done.",
    "Consistency matters more than speed.",
    "Every checkmark builds a habit stronger than yesterday.",
    "Take a breath, then do only the next task.",
    "Your progress today counts, even if it's small.",
    "Don't compare your day to others, compare it to yesterday."
  ];

  // Translates one message: exact matches, plus the count phrase in the weekly report
  function tr(s) {
    if (lang !== "en") return s;
    if (s.indexOf("مهمة منجزة هذا الأسبوع") !== -1) return s.replace("مهمة منجزة هذا الأسبوع", "tasks done this week");
    return EN.hasOwnProperty(s) ? EN[s] : s;
  }

  // Translates the text that is already on the page, keeping the Arabic so it can return
  function translateStatic() {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
    var node;
    while ((node = walker.nextNode())) {
      if (node.__ar === undefined) node.__ar = node.nodeValue;
      var key = node.__ar.trim();
      if (!key) continue;
      if (lang === "en" && EN.hasOwnProperty(key)) node.nodeValue = node.__ar.replace(key, EN[key]);
      else node.nodeValue = node.__ar;
    }
  }

  function applyLang() {
    lang = ui.lang === "en" ? "en" : "ar";
    var root = document.documentElement;
    root.setAttribute("lang", lang);
    root.setAttribute("dir", lang === "en" ? "ltr" : "rtl");
    translateStatic();
    el.text.placeholder = lang === "en" ? "What do you want to get done?" : "ماذا تريد أن تنجز؟";
    document.querySelectorAll("[data-lang]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-lang") === lang));
    });
    renderDate();
  }

  // Text built from numbers and names, which the English version writes out itself
  function localize() {
    if (lang !== "en") return;
    var all = store.sortedTasks();
    var doneCount = all.filter(function (x) { return store.isDone(x); }).length;
    el.count.textContent = doneCount + " of " + all.length;
    el.msg.textContent = tr(el.msg.textContent);
    el.motivation.textContent = EN_MOTIVATIONS[dayOfYear() % EN_MOTIVATIONS.length];
    var streak = store.currentStreak();
    el.streak.textContent = "Streak: " + streak + (streak === 1 ? " day" : " days");
    var next = store.pendingTasks()[0];
    nextEl.textContent = next
      ? "Next: " + next.text + (next.time ? " · " + next.time : "")
      : (all.length ? "All of today's tasks are done." : "");
    var empty = el.list.querySelector(".empty");
    if (empty) empty.textContent = "No tasks yet.";
  }

  document.querySelectorAll("[data-lang]").forEach(function (b) {
    b.addEventListener("click", function () {
      ui.lang = b.getAttribute("data-lang");
      writeUi(ui);
      applyLang();
      render();
      renderFocus();
      renderFirstTask();
      renderReport();
    });
  });

  applyLang();

  /* ---------- Start ---------- */
  renderDate();

  store.subscribe(render);
  store.subscribe(renderFocus);
  store.subscribe(renderLock);
  renderLock();
  render();
  tick();
  setInterval(tick, CHECK_EVERY_MS);
  setInterval(lockTick, 1000);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) tick();
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () { /* offline cache optional */ });
    });
  }
})();
