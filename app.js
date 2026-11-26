// app.js — quiz engine. Reads COURSES_DATA from questions.js.
"use strict";

(() => {
  // ==================== helpers ====================
  const $ = (id) => document.getElementById(id);

  /** Build a DOM node. Text is always inserted as text, never as HTML. */
  function h(tag, props = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(props)) {
      if (val == null || val === false) continue;
      if (key === "class") node.className = val;
      else if (key === "text") node.textContent = val;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), val);
      else node.setAttribute(key, val === true ? "" : val);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return node;
  }

  function shuffled(list) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  const pad2 = (n) => String(n).padStart(2, "0");
  const fmtTime = (s) => `${pad2(Math.floor(s / 60))}:${pad2(s % 60)}`;
  const LETTERS = ["A", "B", "C", "D", "E", "F"];

  // ==================== storage ====================
  // Key names and shapes are kept stable so existing browser data keeps working.
  const KEY = {
    stats: (id) => `exam_stats_${id}`,
    prefs: (id) => `exam_prefs_${id}`,
    live: (id) => `exam_livesession_${id}`,
  };

  const store = {
    get(key, fallback = null) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
    },
    del(key) {
      try { localStorage.removeItem(key); } catch { /* ignore */ }
    },
  };

  function readStats(courseId) {
    const s = store.get(KEY.stats(courseId), {}) || {};
    return {
      total: s.total | 0,
      correct: s.correct | 0,
      wrong: s.wrong | 0,
      wrongQuestionIds: Array.isArray(s.wrongQuestionIds) ? s.wrongQuestionIds : [],
    };
  }

  /**
   * Record one answer in the persistent course record.
   * `previous` is undefined on the first answer to a question in the current
   * session, otherwise whether that earlier answer was correct.
   */
  function recordAnswer(courseId, qid, isCorrect, previous) {
    const s = readStats(courseId);
    const bank = new Set(s.wrongQuestionIds);
    const inBank = bank.has(qid);

    if (previous === undefined) {
      if (isCorrect) {
        if (inBank) {            // a previously missed question, now answered right
          bank.delete(qid);
          s.wrong = Math.max(0, s.wrong - 1);
          s.correct += 1;
        } else {
          s.total += 1;
          s.correct += 1;
        }
      } else if (!inBank) {
        s.total += 1;
        s.wrong += 1;
        bank.add(qid);
      }
    } else if (previous !== isCorrect) {   // the student changed their answer
      if (isCorrect) {
        s.correct += 1;
        s.wrong = Math.max(0, s.wrong - 1);
        bank.delete(qid);
      } else {
        s.wrong += 1;
        s.correct = Math.max(0, s.correct - 1);
        bank.add(qid);
      }
    }

    s.wrongQuestionIds = [...bank];
    store.set(KEY.stats(courseId), s);
  }

  // ==================== state ====================
  const state = {
    courseId: null,
    questions: [],
    index: 0,
    answers: {},        // question position -> chosen option index
    instant: true,      // show correctness immediately
    seconds: 0,
    timer: null,
    wrongOnly: false,
  };

  const course = () => COURSES_DATA[state.courseId];

  // ==================== screens ====================
  const screens = ["courses", "setup", "exam", "result", "wrong", "sources"];

  function show(name) {
    for (const s of screens) $(`screen-${s}`).hidden = s !== name;
    $("coursesNavBtn").hidden = name === "courses";
    const inExam = name === "exam";
    $("liveBadge").hidden = !inExam;
    if (!inExam) stopTimer();
    window.scrollTo({ top: 0 });
  }

  // ==================== theme ====================
  function applyTheme(dark) {
    document.documentElement.classList.toggle("dark", dark);
    $("themeIcon").textContent = dark ? "☀️" : "🌙";
    try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch { /* ignore */ }
  }

  $("themeBtn").addEventListener("click", () => {
    applyTheme(!document.documentElement.classList.contains("dark"));
  });
  applyTheme(document.documentElement.classList.contains("dark"));

  // ==================== courses ====================
  function renderCourses() {
    const grid = $("coursesGrid");
    grid.replaceChildren(
      ...Object.values(COURSES_DATA).map((c) => {
        const s = readStats(c.id);
        return h("button", { class: "course", type: "button", onclick: () => openCourse(c.id) },
          h("div", {},
            h("div", { class: "avatar", "aria-hidden": "true", text: c.icon }),
            h("h3", { text: c.title }),
            h("p", { text: c.desc }),
          ),
          h("div", { class: "course__foot" },
            h("span", { class: "course__count", text: `الأسئلة: ${c.questions.length}` }),
            h("span", { class: "course__record" },
              "سجلك: ",
              h("span", { class: "good", text: `${s.correct}✓` }),
              " / ",
              h("span", { class: "bad", text: `${s.wrong}✕` }),
            ),
          ),
        );
      }),
    );
  }

  function showCourses() {
    renderCourses();
    show("courses");
  }

  // ==================== setup ====================
  function loadPrefs(id) {
    const p = store.get(KEY.prefs(id), {}) || {};
    const mode = ["all", "25", "50", "100"].includes(p.mode) ? p.mode : "all";
    document.querySelector(`input[name="mode"][value="${mode}"]`).checked = true;
    $("optInstant").checked = p.immediate !== undefined ? !!p.immediate : true;
    $("optShuffle").checked = !!p.shuffle;
  }

  function savePrefs(id) {
    const mode = document.querySelector('input[name="mode"]:checked')?.value || "all";
    store.set(KEY.prefs(id), {
      mode,
      immediate: $("optInstant").checked,
      shuffle: $("optShuffle").checked,
    });
  }

  function refreshSetupStats() {
    if (!state.courseId) return;
    const s = readStats(state.courseId);
    $("statTotal").textContent = s.total;
    $("statCorrect").textContent = s.correct;
    $("statWrong").textContent = s.wrong;
    $("statBank").textContent = s.wrongQuestionIds.length;
  }

  function openCourse(id) {
    state.courseId = id;
    const c = course();
    $("setupIcon").textContent = c.icon;
    $("setupTitle").textContent = c.title;
    $("setupDesc").textContent = `${c.desc} • يحتوي على ${c.questions.length} سؤالاً`;
    $("sourcesCount").textContent = (c.sources || []).length;

    const live = store.get(KEY.live(id));
    $("resumeAlert").hidden = !(live && live.userAnswers && Object.keys(live.userAnswers).length > 0);

    loadPrefs(id);
    refreshSetupStats();
    show("setup");
  }

  $("startBtn").addEventListener("click", () => {
    const id = state.courseId;
    savePrefs(id);
    store.del(KEY.live(id));

    const mode = document.querySelector('input[name="mode"]:checked')?.value || "all";
    state.instant = $("optInstant").checked;

    let pool = $("optShuffle").checked ? shuffled(course().questions) : [...course().questions];
    if (mode !== "all") pool = pool.slice(0, parseInt(mode, 10));

    state.questions = pool;
    state.index = 0;
    state.answers = {};
    state.seconds = 0;
    beginExam();
  });

  $("resumeBtn").addEventListener("click", () => {
    const live = store.get(KEY.live(state.courseId));
    if (!live) return;
    state.questions = live.questions;
    state.index = live.currentIndex || 0;
    state.answers = live.userAnswers || {};
    state.seconds = live.secondsElapsed || 0;
    state.instant = live.isImmediateFeedback !== false;
    beginExam();
  });

  $("discardBtn").addEventListener("click", () => {
    store.del(KEY.live(state.courseId));
    $("resumeAlert").hidden = true;
  });

  $("setupBackBtn").addEventListener("click", showCourses);

  // ==================== exam ====================
  function saveLive() {
    if (!state.courseId || state.questions.length === 0) return;
    store.set(KEY.live(state.courseId), {
      courseId: state.courseId,
      questions: state.questions,
      currentIndex: state.index,
      userAnswers: state.answers,
      secondsElapsed: state.seconds,
      isImmediateFeedback: state.instant,
    });
  }

  function stopTimer() {
    clearInterval(state.timer);
    state.timer = null;
  }

  function startTimer() {
    stopTimer();
    $("liveTime").textContent = fmtTime(state.seconds);
    state.timer = setInterval(() => {
      state.seconds += 1;
      $("liveTime").textContent = fmtTime(state.seconds);
      if (state.seconds % 10 === 0) saveLive();
    }, 1000);
  }

  function beginExam() {
    show("exam");
    $("examCourse").textContent = course().title.split("-")[0].trim();
    $("examCount").textContent = state.questions.length;
    $("liveTotal").textContent = state.questions.length;
    buildPalette();
    renderQuestion();
    updateLive();
    startTimer();
    saveLive();
  }

  function buildPalette() {
    $("palette").replaceChildren(
      ...state.questions.map((_, i) =>
        h("button", {
          class: "pal",
          type: "button",
          id: `pal-${i}`,
          "aria-label": `الانتقال إلى السؤال ${i + 1}`,
          text: i + 1,
          onclick: () => goTo(i),
        }),
      ),
    );
    paintPalette();
  }

  function paintPalette() {
    state.questions.forEach((q, i) => {
      const b = $(`pal-${i}`);
      if (!b) return;
      const ans = state.answers[i];
      let cls = "pal";
      if (ans !== undefined) {
        cls += state.instant ? (ans === q.c ? " pal--right" : " pal--wrong") : " pal--done";
      }
      if (i === state.index) cls += " pal--current";
      b.className = cls;
    });
    const cur = $(`pal-${state.index}`);
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function goTo(i) {
    state.index = i;
    saveLive();
    renderQuestion();
  }

  function renderQuestion() {
    const q = state.questions[state.index];
    const n = state.questions.length;
    const chosen = state.answers[state.index];
    const answered = chosen !== undefined;

    $("examIndex").textContent = state.index + 1;
    $("examQid").textContent = `سؤال #${q.id}`;
    $("questionText").textContent = `${state.index + 1}. ${q.q}`;
    const pct = Math.round(((state.index + 1) / n) * 100);
    $("progressBar").style.width = `${pct}%`;
    document.querySelector("#screen-exam .progress").setAttribute("aria-valuenow", pct);

    $("options").replaceChildren(
      ...q.opts.map((text, i) => {
        let cls = "option";
        let mark = LETTERS[i] || String(i + 1);
        let locked = false;

        if (answered && state.instant) {
          locked = true;
          if (i === q.c) { cls += " option--correct"; mark = "✓"; }
          else if (i === chosen) { cls += " option--wrong"; mark = "✕"; }
          else cls += " option--dim";
        } else if (answered && i === chosen) {
          cls += " option--selected";
        }

        return h("button", {
          class: cls,
          type: "button",
          disabled: locked,
          "aria-pressed": answered && i === chosen ? "true" : "false",
          onclick: () => choose(i),
        }, h("span", { text }), h("span", { class: "option__mark", "aria-hidden": "true", text: mark }));
      }),
    );

    const box = $("explain");
    if (answered && state.instant) {
      const ok = chosen === q.c;
      box.hidden = false;
      box.className = `explain ${ok ? "explain--good" : "explain--bad"}`;
      $("explainTitle").textContent = ok ? "✅ إجابة صحيحة!" : "❌ إجابة غير دقيقة!";
      $("explainText").textContent = q.exp || "";
    } else {
      box.hidden = true;
    }

    const last = state.index === n - 1;
    $("prevBtn").disabled = state.index === 0;
    $("nextBtn").hidden = last;
    $("finishBtn").hidden = !last;
    paintPalette();
  }

  function choose(optIndex) {
    const q = state.questions[state.index];
    const prev = state.answers[state.index];
    if (prev === optIndex) return;

    const isCorrect = optIndex === q.c;
    const prevCorrect = prev !== undefined ? prev === q.c : undefined;
    state.answers[state.index] = optIndex;

    recordAnswer(state.courseId, q.id, isCorrect, prevCorrect);
    saveLive();
    updateLive();
    renderQuestion();
  }

  function updateLive() {
    const keys = Object.keys(state.answers);
    $("liveAnswered").textContent = keys.length;
    $("liveScore").textContent = keys.filter((k) => state.answers[k] === state.questions[k].c).length;
  }

  $("prevBtn").addEventListener("click", () => { if (state.index > 0) goTo(state.index - 1); });
  $("nextBtn").addEventListener("click", () => {
    if (state.index < state.questions.length - 1) goTo(state.index + 1);
  });

  $("resetBtn").addEventListener("click", () => {
    if (!confirm("هل أنت متأكد من رغبتك في إعادة بدء هذا الاختبار وتصفير تقدمه؟")) return;
    state.answers = {};
    state.index = 0;
    state.seconds = 0;
    saveLive();
    renderQuestion();
    updateLive();
    $("liveTime").textContent = fmtTime(0);
  });

  $("homeBtn").addEventListener("click", showCourses);
  $("coursesNavBtn").addEventListener("click", showCourses);

  // ==================== results ====================
  $("finishBtn").addEventListener("click", () => {
    stopTimer();
    const total = state.questions.length;
    const score = state.questions.filter((q, i) => state.answers[i] === q.c).length;

    store.del(KEY.live(state.courseId));
    refreshSetupStats();

    $("resScore").textContent = `${score}/${total}`;
    $("resPercent").textContent = `${Math.round((score / total) * 100)}%`;
    $("resAnswered").textContent = Object.keys(state.answers).length;

    state.wrongOnly = false;
    $("reviewToggleBtn").textContent = "عرض الأسئلة الخاطئة فقط";
    renderReview();
    show("result");
  });

  function renderReview() {
    const items = [];
    state.questions.forEach((q, i) => {
      const chosen = state.answers[i];
      const ok = chosen === q.c;
      if (state.wrongOnly && ok) return;

      items.push(
        h("div", { class: `item ${ok ? "item--good" : "item--bad"}` },
          h("div", { class: "item__head" },
            h("span", { text: `السؤال ${i + 1} (سؤال #${q.id})` }),
            h("span", { class: `badge ${ok ? "good" : "bad"}`, text: ok ? "صحيحة" : "خاطئة / غير مجاب" }),
          ),
          h("div", { class: "item__q", text: q.q }),
          h("div", { class: "item__line" },
            h("b", { text: "إجابتك: " }),
            h("span", { class: ok ? "good" : "bad", text: chosen !== undefined ? q.opts[chosen] : "لم تجب" }),
          ),
          !ok && h("div", { class: "item__line" },
            h("b", { text: "الإجابة المعتمدة: " }),
            h("span", { class: "good", text: q.opts[q.c] }),
          ),
          q.exp && h("div", { class: "item__exp" }, h("b", { text: "💡 الشرح: " }), q.exp),
        ),
      );
    });

    $("review").replaceChildren(
      ...(items.length ? items : [h("div", { class: "empty" }, "🎉", h("b", { text: "لا توجد أسئلة خاطئة في هذا الاختبار." }))]),
    );
  }

  $("reviewToggleBtn").addEventListener("click", () => {
    state.wrongOnly = !state.wrongOnly;
    $("reviewToggleBtn").textContent = state.wrongOnly ? "عرض كل الأسئلة" : "عرض الأسئلة الخاطئة فقط";
    renderReview();
  });

  $("retryBtn").addEventListener("click", () => openCourse(state.courseId));
  $("resultBackBtn").addEventListener("click", showCourses);

  // ==================== wrong-answer bank ====================
  $("wrongBtn").addEventListener("click", () => {
    const c = course();
    const ids = readStats(state.courseId).wrongQuestionIds;
    $("wrongCourse").textContent = c.title;

    const cards = ids
      .map((id) => c.questions.find((q) => q.id === id))
      .filter(Boolean)
      .map((q) =>
        h("div", { class: "item item--bad" },
          h("div", { class: "item__head" },
            h("span", { text: `سؤال #${q.id}` }),
            h("span", { class: "badge bad", text: "إجابة خاطئة مسجلة" }),
          ),
          h("div", { class: "item__q", text: q.q }),
          h("div", { class: "item__line" },
            h("b", { text: "الإجابة الصحيحة المعتمدة: " }),
            h("span", { class: "good", text: q.opts[q.c] }),
          ),
          q.exp && h("div", { class: "item__exp" }, h("b", { text: "💡 الشرح: " }), q.exp),
        ),
      );

    $("wrongList").replaceChildren(
      ...(cards.length ? cards : [h("div", { class: "empty" }, "🎉", h("b", { text: "رائع! ليس لديك أي أسئلة مسجلة في بنك الأخطاء." }))]),
    );
    show("wrong");
  });

  $("wrongBackBtn").addEventListener("click", () => show("setup"));

  // ==================== sources ====================
  $("sourcesBtn").addEventListener("click", () => {
    const c = course();
    const sources = c.sources || [];
    $("sourcesCourse").textContent = c.title;

    const cards = sources.map((src) =>
      h("div", { class: "item source" },
        h("div", {},
          h("div", { class: "source__name", text: `📄 ${src.name}` }),
          src.author && h("div", { class: "source__meta", text: src.author }),
          src.details && h("div", { class: "source__meta", text: src.details }),
        ),
        src.url && src.url !== "#"
          ? h("a", { class: "btn btn--primary btn--sm", href: src.url, target: "_blank", rel: "noopener" }, "📥 فتح الملف")
          : h("span", { class: "badge", text: "ملف تجميعي معتمد" }),
      ),
    );

    $("sourcesList").replaceChildren(
      ...(cards.length ? cards : [h("div", { class: "empty" }, "📄", h("b", { text: "لا توجد مصادر ملفات مسجلة لهذا المقرر حالياً." }))]),
    );
    show("sources");
  });

  $("sourcesBackBtn").addEventListener("click", () => show("setup"));

  // ==================== manual record editor ====================
  $("manualBtn").addEventListener("click", () => {
    const live = store.get(KEY.live(state.courseId));
    const s = readStats(state.courseId);
    $("manualTotal").value = live && live.userAnswers ? Object.keys(live.userAnswers).length : s.total;
    $("manualWrong").value = s.wrongQuestionIds.join(", ");
    $("modal").hidden = false;
    $("manualTotal").focus();
  });

  const closeModal = () => { $("modal").hidden = true; };
  $("manualCancelBtn").addEventListener("click", closeModal);
  $("modal").addEventListener("click", (e) => { if (e.target === $("modal")) closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("modal").hidden) closeModal(); });

  $("manualSaveBtn").addEventListener("click", () => {
    const c = course();
    const done = Math.max(0, Math.min(parseInt($("manualTotal").value, 10) || 0, c.questions.length));
    const wrongIds = new Set(
      $("manualWrong").value
        .split(/[,،\s]+/)
        .map((t) => parseInt(t, 10))
        .filter((n) => Number.isInteger(n) && n > 0),
    );

    state.questions = [...c.questions];
    state.answers = {};
    const bank = [];
    let correct = 0;

    for (let i = 0; i < done; i++) {
      const q = state.questions[i];
      if (wrongIds.has(q.id)) {
        state.answers[i] = q.c === 0 ? 1 : 0;      // any option other than the right one
        bank.push(q.id);
      } else {
        state.answers[i] = q.c;
        correct += 1;
      }
    }

    store.set(KEY.stats(state.courseId), {
      total: done,
      correct,
      wrong: bank.length,
      wrongQuestionIds: bank,
    });

    state.index = done < state.questions.length ? done : state.questions.length - 1;
    state.seconds = 0;
    state.instant = true;

    closeModal();
    refreshSetupStats();
    beginExam();
  });

  // ==================== boot ====================
  showCourses();
})();
