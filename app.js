/* =========================================================
   QLDAPM Quiz Studio — Application Logic
   Works 100% offline (file://) with localStorage persistence
   ========================================================= */

(function () {
  "use strict";

  const STORAGE_KEYS = {
    PROGRESS: "qldapm_quiz_progress_v1",
    SESSION: "qldapm_quiz_active_session_v1",
    HISTORY: "qldapm_quiz_history_v1",
    THEME: "qldapm_quiz_theme_v1",
  };

  const LETTERS = ["A", "B", "C", "D"];

  // Ensure question bank loaded
  if (!window.QUIZ_DATA || !Array.isArray(window.QUIZ_DATA.questions)) {
    document.body.innerHTML =
      '<div style="max-width:600px;margin:60px auto;font-family:sans-serif;padding:24px;border:1px solid #ccc;border-radius:12px;">' +
      "<h2>Không tải được bộ câu hỏi (questions.js)</h2>" +
      "<p>Vui lòng đảm bảo file <code>questions.js</code> nằm cùng thư mục với <code>index.html</code>.</p></div>";
    return;
  }

  const DATA = window.QUIZ_DATA;
  const QUESTIONS = DATA.questions;
  const QUESTION_MAP = new Map(QUESTIONS.map((q) => [q.id, q]));
  const CHAPTERS = DATA.chapters;

  // Persistent state
  let progress = loadJSON(STORAGE_KEYS.PROGRESS, {}); // { [qId]: { attempts, correct, lastCorrect, bookmarked } }
  let history = loadJSON(STORAGE_KEYS.HISTORY, []);
  let activeSession = loadJSON(STORAGE_KEYS.SESSION, null);
  let lastResult = null;
  let timerHandle = null;
  let bankRevealAll = false;

  // DOM helpers
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // Utilities
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, val) {
    try {
      if (val === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(val));
    } catch {
      // Ignore storage quota errors
    }
  }

  function escapeHTML(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normalizeVN(str) {
    return String(str ?? "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d");
  }

  function shuffleArray(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function formatTime(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  }

  function getQStat(qId) {
    return progress[qId] || { attempts: 0, correct: 0, lastCorrect: null, bookmarked: false };
  }

  function recordAnswer(qId, isCorrect) {
    const cur = getQStat(qId);
    progress[qId] = {
      ...cur,
      attempts: (cur.attempts || 0) + 1,
      correct: (cur.correct || 0) + (isCorrect ? 1 : 0),
      lastCorrect: isCorrect,
    };
    saveJSON(STORAGE_KEYS.PROGRESS, progress);
  }

  function toggleBookmark(qId) {
    const cur = getQStat(qId);
    progress[qId] = { ...cur, bookmarked: !cur.bookmarked };
    saveJSON(STORAGE_KEYS.PROGRESS, progress);
    return progress[qId].bookmarked;
  }

  // Theme
  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = saved || (prefersDark ? "dark" : "light");
    applyTheme(theme);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
    $("themeIcon").textContent = theme === "dark" ? "☀️" : "🌙";
  }

  // View navigation
  function showView(viewId) {
    stopTimer();
    $$(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${viewId}`));
    $$(".nav-tab").forEach((t) => t.classList.toggle("active", t.dataset.view === viewId));

    if (viewId === "home") renderHome();
    if (viewId === "practice-setup") updatePracticeMatchCount();
    if (viewId === "exam-setup") updateExamPoolCount();
    if (viewId === "bank") renderBank();
    if (viewId === "history") renderHistory();

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // =========================================================
  // HOME / DASHBOARD
  // =========================================================
  function renderHome() {
    const total = QUESTIONS.length;
    const caseCount = QUESTIONS.filter((q) => q.type === "case_study").length;
    const theoryCount = total - caseCount;
    $("brandSubtitle").textContent = `${CHAPTERS.length} chuyên đề · ${total} câu (${caseCount} Case Study · ${theoryCount} Lý thuyết)`;

    let answered = 0;
    let lastCorrectCount = 0;
    let wrongCount = 0;
    let bookmarkedCount = 0;

    QUESTIONS.forEach((q) => {
      const st = getQStat(q.id);
      if (st.attempts > 0) {
        answered++;
        if (st.lastCorrect) lastCorrectCount++;
        else wrongCount++;
      }
      if (st.bookmarked) bookmarkedCount++;
    });

    const accPct = answered > 0 ? Math.round((lastCorrectCount / answered) * 100) : 0;

    $("homeStatsGrid").innerHTML = `
      <div class="stat-tile primary">
        <div class="stat-val">${total}</div>
        <div class="stat-label">Tổng câu hỏi (${caseCount} Case Study)</div>
      </div>
      <div class="stat-tile">
        <div class="stat-val">${answered}/${total}</div>
        <div class="stat-label">Đã luyện (${Math.round((answered / total) * 100)}%)</div>
      </div>
      <div class="stat-tile success">
        <div class="stat-val">${answered ? accPct + "%" : "—"}</div>
        <div class="stat-label">Tỉ lệ đúng hiện tại</div>
      </div>
      <div class="stat-tile danger">
        <div class="stat-val">${wrongCount}</div>
        <div class="stat-label">Câu sai cần ôn · ${bookmarkedCount} đánh dấu</div>
      </div>
    `;

    // Quick wrong button
    const quickWrongBtn = $("quickWrongBtn");
    if (wrongCount > 0) {
      $("quickWrongCount").textContent = wrongCount;
      quickWrongBtn.classList.remove("hidden");
    } else {
      quickWrongBtn.classList.add("hidden");
    }

    // Resume banner
    const resumeBanner = $("resumeBanner");
    if (activeSession && activeSession.items && activeSession.items.length > 0) {
      const ansNum = Object.keys(activeSession.answers || {}).length;
      const modeName = activeSession.mode === "exam" ? "Thi thử" : "Luyện tập";
      const timeInfo =
        activeSession.mode === "exam" && typeof activeSession.remainingSec === "number"
          ? ` · Còn ${formatTime(activeSession.remainingSec)}`
          : "";
      resumeBanner.innerHTML = `
        <div>
          <strong>Bạn đang có phiên ${modeName} làm dở</strong>
          <div class="muted">Đã trả lời ${ansNum}/${activeSession.items.length} câu${timeInfo}</div>
        </div>
        <div class="resume-actions">
          <button id="resumeContinueBtn" class="btn btn-sm btn-primary" type="button">Tiếp tục làm</button>
          <button id="resumeDiscardBtn" class="btn btn-sm btn-outline" type="button">Hủy phiên</button>
        </div>
      `;
      resumeBanner.classList.remove("hidden");
      $("resumeContinueBtn").onclick = () => openRunner(activeSession);
      $("resumeDiscardBtn").onclick = () => {
        activeSession = null;
        saveJSON(STORAGE_KEYS.SESSION, null);
        renderHome();
      };
    } else {
      resumeBanner.classList.add("hidden");
    }

    // Chapter overview cards
    const weakChapters = [];
    $("chapterOverviewGrid").innerHTML = CHAPTERS.map((ch) => {
      const chQs = QUESTIONS.filter((q) => q.chapter === ch.id);
      const chAns = chQs.filter((q) => getQStat(q.id).attempts > 0);
      const chRight = chAns.filter((q) => getQStat(q.id).lastCorrect);
      const pctDone = chQs.length ? Math.round((chAns.length / chQs.length) * 100) : 0;
      const pctAcc = chAns.length ? Math.round((chRight.length / chAns.length) * 100) : null;
      if (pctAcc !== null && pctAcc < 70) weakChapters.push(ch.id);

      const barClass = pctAcc === null ? "" : pctAcc >= 80 ? "good" : pctAcc >= 60 ? "warn" : "bad";
      const chCase = chQs.filter((q) => q.type === "case_study").length;

      return `
        <button class="chapter-card" type="button" data-quick-ch="${ch.id}">
          <div class="chapter-card-top">
            <span class="chapter-num">Chương ${ch.id}</span>
            <span class="chapter-count">${chQs.length} câu · ${chCase} CS</span>
          </div>
          <div class="chapter-name">${escapeHTML(ch.shortTitle)}</div>
          <div class="chapter-progress-meta">
            <span>Đã làm ${chAns.length}/${chQs.length}</span>
            <span>${pctAcc !== null ? `Đúng ${pctAcc}%` : "Chưa luyện"}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill ${barClass}" style="width: ${pctDone}%"></div>
          </div>
        </button>
      `;
    }).join("");

    $$("[data-quick-ch]").forEach((btn) => {
      btn.onclick = () => {
        const chId = Number(btn.dataset.quickCh);
        startSession({
          mode: "practice",
          questions: QUESTIONS.filter((q) => q.chapter === chId),
          shuffleQ: true,
          shuffleOpt: true,
          title: `Luyện tập Chương ${chId}`,
        });
      };
    });

    const weakBtn = $("practiceWeakBtn");
    if (weakChapters.length > 0) {
      weakBtn.classList.remove("hidden");
      weakBtn.onclick = () => {
        startSession({
          mode: "practice",
          questions: QUESTIONS.filter((q) => weakChapters.includes(q.chapter)),
          shuffleQ: true,
          shuffleOpt: true,
          title: `Ôn tập ${weakChapters.length} chương điểm dưới 70%`,
        });
      };
    } else {
      weakBtn.classList.add("hidden");
    }
  }

  // =========================================================
  // PRACTICE & EXAM SETUP
  // =========================================================
  function buildChapterPickers() {
    const buildInto = (containerId, prefix, onChange) => {
      const container = $(containerId);
      container.innerHTML = CHAPTERS.map((ch) => {
        const cnt = QUESTIONS.filter((q) => q.chapter === ch.id).length;
        return `
          <label class="chapter-check selected">
            <input type="checkbox" name="${prefix}_ch" value="${ch.id}" checked />
            <span><strong>Ch ${ch.id}:</strong> ${escapeHTML(ch.shortTitle)}</span>
            <small>${cnt}</small>
          </label>
        `;
      }).join("");

      $$(`input[name="${prefix}_ch"]`, container).forEach((cb) => {
        cb.onchange = () => {
          cb.closest(".chapter-check").classList.toggle("selected", cb.checked);
          onChange();
        };
      });
    };

    buildInto("pracChapterList", "prac", updatePracticeMatchCount);
    buildInto("examChapterList", "exam", updateExamPoolCount);

    // Populate Bank chapter dropdown
    const bankCh = $("bankChapter");
    CHAPTERS.forEach((ch) => {
      const opt = document.createElement("option");
      opt.value = String(ch.id);
      opt.textContent = `Chương ${ch.id}: ${ch.shortTitle}`;
      bankCh.appendChild(opt);
    });
  }

  function getSelectedChapters(prefix) {
    return $$(`input[name="${prefix}_ch"]:checked`).map((el) => Number(el.value));
  }

  function setAllChapters(prefix, checked, cb) {
    $$(`input[name="${prefix}_ch"]`).forEach((el) => {
      el.checked = checked;
      el.closest(".chapter-check").classList.toggle("selected", checked);
    });
    cb();
  }

  function getPracticeFilteredQuestions() {
    const chs = new Set(getSelectedChapters("prac"));
    const typeVal = getActiveSeg("pracTypeFilter");
    const statusVal = getActiveSeg("pracStatusFilter");

    return QUESTIONS.filter((q) => {
      if (!chs.has(q.chapter)) return false;
      if (typeVal !== "all" && q.type !== typeVal) return false;
      const st = getQStat(q.id);
      if (statusVal === "unanswered" && st.attempts > 0) return false;
      if (statusVal === "wrong" && !(st.attempts > 0 && st.lastCorrect === false)) return false;
      if (statusVal === "bookmarked" && !st.bookmarked) return false;
      return true;
    });
  }

  function getActiveSeg(containerId) {
    const btn = $(containerId).querySelector(".seg-btn.active");
    return btn ? btn.dataset.val : "all";
  }

  function updatePracticeMatchCount() {
    const list = getPracticeFilteredQuestions();
    $("pracMatchCount").textContent = list.length;
    $("startPracticeBtn").disabled = list.length === 0;
  }

  function updateExamPoolCount() {
    const chs = new Set(getSelectedChapters("exam"));
    const pool = QUESTIONS.filter((q) => chs.has(q.chapter));
    $("examPoolCount").textContent = pool.length;
    $("startExamBtn").disabled = pool.length === 0;
  }

  function selectStratifiedQuestions(pool, count) {
    if (count >= pool.length) return shuffleArray(pool);
    const byChapter = new Map();
    pool.forEach((q) => {
      if (!byChapter.has(q.chapter)) byChapter.set(q.chapter, []);
      byChapter.get(q.chapter).push(q);
    });

    // Shuffle inside each chapter
    for (const [k, arr] of byChapter.entries()) {
      byChapter.set(k, shuffleArray(arr));
    }

    const picked = [];
    const chKeys = shuffleArray(Array.from(byChapter.keys()));
    let progressMade = true;
    while (picked.length < count && progressMade) {
      progressMade = false;
      for (const k of chKeys) {
        if (picked.length >= count) break;
        const arr = byChapter.get(k);
        if (arr.length > 0) {
          picked.push(arr.pop());
          progressMade = true;
        }
      }
    }
    return shuffleArray(picked);
  }

  // =========================================================
  // SESSION ENGINE & QUIZ RUNNER
  // =========================================================
  function startSession({ mode, questions, shuffleQ, shuffleOpt, durationSec = null, title = "" }) {
    if (!questions.length) return;
    const ordered = shuffleQ ? shuffleArray(questions) : questions.slice();
    const items = ordered.map((q) => {
      const optOrder = shuffleOpt ? shuffleArray([0, 1, 2, 3]) : [0, 1, 2, 3];
      return { qId: q.id, optOrder };
    });

    activeSession = {
      id: "sess_" + Date.now(),
      mode,
      title: title || (mode === "exam" ? `Thi thử (${items.length} câu)` : `Luyện tập (${items.length} câu)`),
      startedAt: Date.now(),
      durationSec,
      remainingSec: durationSec,
      currentIndex: 0,
      items,
      answers: {}, // { [qId]: originalOptionIndex }
      flagged: {}, // { [qId]: true }
    };

    saveJSON(STORAGE_KEYS.SESSION, activeSession);
    openRunner(activeSession);
  }

  function openRunner(session) {
    activeSession = session;
    $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-runner"));
    $$(".nav-tab").forEach((t) => t.classList.remove("active"));

    const isExam = session.mode === "exam";
    $("runnerModeBadge").textContent = isExam ? "Thi thử" : "Luyện tập";
    $("runnerModeBadge").className = "badge " + (isExam ? "badge-accent" : "badge-primary");
    $("runnerSubmitBtn").textContent = isExam ? "Nộp bài thi" : "Kết thúc phiên";
    $("paletteFinishBtn").textContent = isExam ? "Nộp bài & Chấm điểm" : "Kết thúc & Xem tổng kết";

    $("runnerTimer").classList.toggle("hidden", !isExam);
    $("runnerLiveScore").classList.toggle("hidden", isExam);

    renderRunnerQuestion();
    renderPalette();
    updateRunnerHeader();

    if (isExam && typeof session.remainingSec === "number") {
      startTimer();
    }
  }

  function startTimer() {
    stopTimer();
    updateTimerDisplay();
    timerHandle = setInterval(() => {
      if (!activeSession || activeSession.mode !== "exam") {
        stopTimer();
        return;
      }
      activeSession.remainingSec = Math.max(0, activeSession.remainingSec - 1);
      if (activeSession.remainingSec % 5 === 0) {
        saveJSON(STORAGE_KEYS.SESSION, activeSession);
      }
      updateTimerDisplay();
      if (activeSession.remainingSec <= 0) {
        stopTimer();
        finalizeSession(true);
      }
    }, 1000);
  }

  function stopTimer() {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
  }

  function updateTimerDisplay() {
    if (!activeSession || typeof activeSession.remainingSec !== "number") return;
    const el = $("runnerTimer");
    const sec = activeSession.remainingSec;
    el.textContent = "⏱ " + formatTime(sec);
    el.classList.remove("warn", "danger");
    if (sec <= 60) el.classList.add("danger");
    else if (sec <= 300) el.classList.add("warn");
  }

  function updateRunnerHeader() {
    if (!activeSession) return;
    const idx = activeSession.currentIndex;
    const total = activeSession.items.length;
    const ansCount = Object.keys(activeSession.answers).length;
    $("runnerCounter").textContent = `Câu ${idx + 1} / ${total}`;
    $("runnerProgressBar").style.width = `${Math.round((ansCount / total) * 100)}%`;
    $("paletteAnsweredStats").textContent = `${ansCount}/${total} đã chọn`;

    if (activeSession.mode === "practice") {
      let correctCount = 0;
      for (const [qIdStr, chosenOrig] of Object.entries(activeSession.answers)) {
        const q = QUESTION_MAP.get(Number(qIdStr));
        if (q && q.correctIndex === chosenOrig) correctCount++;
      }
      $("runnerLiveScore").textContent = `Đúng: ${correctCount} / ${ansCount}`;
    }
  }

  function renderRunnerQuestion() {
    if (!activeSession) return;
    const item = activeSession.items[activeSession.currentIndex];
    const q = QUESTION_MAP.get(item.qId);
    const isPractice = activeSession.mode === "practice";
    const chosenOrig = activeSession.answers[q.id];
    const hasAnswered = chosenOrig !== undefined;

    // Bookmark / Flag button
    const isFlagged = isPractice ? getQStat(q.id).bookmarked : Boolean(activeSession.flagged[q.id]);
    const bmBtn = $("qBookmarkBtn");
    bmBtn.classList.toggle("active", isFlagged);
    $("qBookmarkIcon").textContent = isFlagged ? "★" : "☆";
    $("qBookmarkLabel").textContent = isPractice
      ? isFlagged
        ? "Đã đánh dấu"
        : "Đánh dấu"
      : isFlagged
      ? "Đã gắn cờ"
      : "Gắn cờ xem lại";

    // Question stem
    $("qStem").textContent = `Câu ${activeSession.currentIndex + 1}. ${q.question}`;

    // Options
    const optsContainer = $("qOptions");
    optsContainer.innerHTML = item.optOrder
      .map((origIdx, dispIdx) => {
        let cls = "option-btn";
        let disabledAttr = "";

        if (isPractice && hasAnswered) {
          disabledAttr = "disabled";
          if (origIdx === q.correctIndex) cls += " correct";
          else if (origIdx === chosenOrig) cls += " wrong";
        } else if (origIdx === chosenOrig) {
          cls += " selected";
        }

        return `
          <button type="button" class="${cls}" data-orig-idx="${origIdx}" ${disabledAttr}>
            <span class="option-key">${LETTERS[dispIdx]}</span>
            <span class="option-text">${escapeHTML(q.options[origIdx])}</span>
          </button>
        `;
      })
      .join("");

    $$(".option-btn", optsContainer).forEach((btn) => {
      btn.onclick = () => handleSelectOption(Number(btn.dataset.origIdx));
    });

    // Explanation box (Practice mode only, once answered)
    const expBox = $("qExplanationBox");
    if (isPractice && hasAnswered) {
      const isRight = chosenOrig === q.correctIndex;
      const rightDispIdx = item.optOrder.indexOf(q.correctIndex);
      const rightLetter = LETTERS[rightDispIdx];
      expBox.className = "explanation-box " + (isRight ? "is-correct" : "is-wrong");
      expBox.innerHTML = `
        <div class="exp-header">
          <span>${isRight ? "✅ Chính xác!" : `❌ Chưa chính xác — Đáp án đúng là ${rightLetter}`}</span>
        </div>
        <div>${escapeHTML(q.explanation)}</div>
        <div class="exp-ref">📚 Dẫn chiếu: ${escapeHTML(q.reference)}</div>
      `;
    } else {
      expBox.className = "explanation-box hidden";
      expBox.innerHTML = "";
    }

    // Prev / Next buttons
    $("qPrevBtn").disabled = activeSession.currentIndex === 0;
    const isLast = activeSession.currentIndex === activeSession.items.length - 1;
    $("qNextBtn").textContent = isLast ? "Hoàn tất →" : "Câu tiếp →";
  }

  function handleSelectOption(origIdx) {
    if (!activeSession) return;
    const item = activeSession.items[activeSession.currentIndex];
    const q = QUESTION_MAP.get(item.qId);
    const isPractice = activeSession.mode === "practice";

    // In practice mode, lock once answered
    if (isPractice && activeSession.answers[q.id] !== undefined) return;

    activeSession.answers[q.id] = origIdx;
    saveJSON(STORAGE_KEYS.SESSION, activeSession);

    if (isPractice) {
      recordAnswer(q.id, origIdx === q.correctIndex);
    }

    renderRunnerQuestion();
    renderPalette();
    updateRunnerHeader();
  }

  function renderPalette() {
    if (!activeSession) return;
    const isPractice = activeSession.mode === "practice";
    const grid = $("paletteGrid");

    grid.innerHTML = activeSession.items
      .map((item, idx) => {
        const q = QUESTION_MAP.get(item.qId);
        const chosen = activeSession.answers[q.id];
        const cls = ["pal-btn"];
        if (idx === activeSession.currentIndex) cls.push("current");
        if (chosen !== undefined) {
          if (isPractice) cls.push(chosen === q.correctIndex ? "correct" : "wrong");
          else cls.push("answered");
        }
        const flagged = isPractice ? getQStat(q.id).bookmarked : Boolean(activeSession.flagged[q.id]);
        if (flagged) cls.push("flagged");
        return `<button type="button" class="${cls.join(" ")}" data-pal-idx="${idx}">${idx + 1}</button>`;
      })
      .join("");

    $$(".pal-btn", grid).forEach((btn) => {
      btn.onclick = () => {
        activeSession.currentIndex = Number(btn.dataset.palIdx);
        saveJSON(STORAGE_KEYS.SESSION, activeSession);
        renderRunnerQuestion();
        renderPalette();
        updateRunnerHeader();
      };
    });
  }

  function confirmSubmitSession() {
    if (!activeSession) return;
    const total = activeSession.items.length;
    const answered = Object.keys(activeSession.answers).length;
    const unanswered = total - answered;
    const isExam = activeSession.mode === "exam";

    if (unanswered > 0) {
      openModal({
        title: isExam ? "Xác nhận nộp bài thi" : "Kết thúc phiên luyện tập",
        bodyHTML: `<p>Bạn đã trả lời <strong>${answered}/${total}</strong> câu. Còn <strong>${unanswered}</strong> câu chưa chọn đáp án.</p><p>Bạn có chắc chắn muốn nộp bài ngay bây giờ không?</p>`,
        footerButtons: [
          { label: "Quay lại làm tiếp", className: "btn btn-outline", onClick: closeModal },
          {
            label: isExam ? "Nộp bài & Chấm điểm" : "Xem tổng kết",
            className: "btn btn-accent",
            onClick: () => {
              closeModal();
              finalizeSession(false);
            },
          },
        ],
      });
    } else {
      finalizeSession(false);
    }
  }

  function finalizeSession(autoSubmitted) {
    if (!activeSession) return;
    stopTimer();

    const sess = activeSession;
    const isExam = sess.mode === "exam";
    const total = sess.items.length;
    let correct = 0;
    let wrong = 0;
    let skipped = 0;
    const perChapter = {};

    const details = sess.items.map((item, idx) => {
      const q = QUESTION_MAP.get(item.qId);
      const chosenOrig = sess.answers[q.id];
      let status = "skipped";
      if (chosenOrig === undefined) {
        skipped++;
      } else if (chosenOrig === q.correctIndex) {
        status = "correct";
        correct++;
        if (isExam) recordAnswer(q.id, true);
      } else {
        status = "wrong";
        wrong++;
        if (isExam) recordAnswer(q.id, false);
      }

      // Sync exam flags into bookmarks if user flagged them? Keep separate flag in result, user can bookmark in review
      if (!perChapter[q.chapter]) {
        const chMeta = CHAPTERS.find((c) => c.id === q.chapter);
        perChapter[q.chapter] = {
          chapter: q.chapter,
          shortTitle: chMeta ? chMeta.shortTitle : `Chương ${q.chapter}`,
          total: 0,
          correct: 0,
        };
      }
      perChapter[q.chapter].total++;
      if (status === "correct") perChapter[q.chapter].correct++;

      return {
        index: idx + 1,
        q,
        optOrder: item.optOrder,
        chosenOrig,
        status,
        flagged: isExam ? Boolean(sess.flagged[q.id]) : getQStat(q.id).bookmarked,
      };
    });

    const elapsedSec =
      isExam && typeof sess.durationSec === "number"
        ? sess.durationSec - (sess.remainingSec || 0)
        : Math.max(1, Math.floor((Date.now() - sess.startedAt) / 1000));

    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const score10 = total > 0 ? ((correct / total) * 10).toFixed(2) : "0.00";

    lastResult = {
      id: sess.id,
      mode: sess.mode,
      title: sess.title,
      finishedAt: Date.now(),
      autoSubmitted,
      elapsedSec,
      total,
      correct,
      wrong,
      skipped,
      pct,
      score10,
      perChapter: Object.values(perChapter).sort((a, b) => a.chapter - b.chapter),
      details,
    };

    // Save summary to history
    history.unshift({
      id: lastResult.id,
      mode: lastResult.mode,
      title: lastResult.title,
      finishedAt: lastResult.finishedAt,
      elapsedSec: lastResult.elapsedSec,
      total,
      correct,
      wrong,
      skipped,
      pct,
      score10,
    });
    if (history.length > 30) history = history.slice(0, 30);
    saveJSON(STORAGE_KEYS.HISTORY, history);

    // Clear active session
    activeSession = null;
    saveJSON(STORAGE_KEYS.SESSION, null);

    renderResult(lastResult);
  }

  // =========================================================
  // RESULT & REVIEW VIEW
  // =========================================================
  function renderResult(res) {
    $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-result"));
    $$(".nav-tab").forEach((t) => t.classList.remove("active"));

    const circleClass = res.pct >= 80 ? "good" : res.pct >= 60 ? "warn" : "bad";
    const gradeLabel =
      res.pct >= 85
        ? "Xuất sắc — Nắm rất chắc kiến thức!"
        : res.pct >= 70
        ? "Khá tốt — Sẵn sàng cho bài thi!"
        : res.pct >= 50
        ? "Trung bình — Cần ôn lại các chương còn yếu."
        : "Cần củng cố — Hãy xem kỹ giải thích từng câu sai.";

    $("resultHero").innerHTML = `
      <div class="result-score-ring">
        <div class="score-circle ${circleClass}">${res.pct}%</div>
        <div class="result-summary-text">
          <span class="badge ${res.mode === "exam" ? "badge-accent" : "badge-primary"}">
            ${res.mode === "exam" ? "Kết quả Thi thử" : "Tổng kết Luyện tập"}${res.autoSubmitted ? " (Hết giờ)" : ""}
          </span>
          <h2>${res.correct} / ${res.total} câu đúng (Thang 10: ${res.score10})</h2>
          <p>${gradeLabel}</p>
          <p class="muted">Đúng: ${res.correct} · Sai: ${res.wrong} · Bỏ qua: ${res.skipped} · Thời gian: ${formatTime(res.elapsedSec)}</p>
        </div>
      </div>
      <div class="result-actions">
        <button class="btn btn-outline" id="resBackHomeBtn" type="button">Về Tổng quan</button>
        <button class="btn btn-primary" id="resNewExamBtn" type="button">Làm đề mới</button>
      </div>
    `;

    $("resBackHomeBtn").onclick = () => showView("home");
    $("resNewExamBtn").onclick = () => showView(res.mode === "exam" ? "exam-setup" : "practice-setup");

    const wrongQs = res.details.filter((d) => d.status !== "correct").map((d) => d.q);
    const retryBtn = $("retryWrongFromResultBtn");
    if (wrongQs.length > 0) {
      retryBtn.classList.remove("hidden");
      retryBtn.textContent = `Luyện lại ${wrongQs.length} câu chưa đúng`;
      retryBtn.onclick = () =>
        startSession({
          mode: "practice",
          questions: wrongQs,
          shuffleQ: true,
          shuffleOpt: true,
          title: `Ôn lại ${wrongQs.length} câu làm sai`,
        });
    } else {
      retryBtn.classList.add("hidden");
    }

    // Per-chapter breakdown
    $("resultChapterBreakdown").innerHTML = res.perChapter
      .map((ch) => {
        const p = Math.round((ch.correct / ch.total) * 100);
        const cls = p >= 80 ? "good" : p >= 60 ? "warn" : "bad";
        return `
          <div class="breakdown-item">
            <div class="breakdown-top">
              <span>Ch ${ch.chapter}: ${escapeHTML(ch.shortTitle)}</span>
              <span>${ch.correct}/${ch.total} (${p}%)</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${cls}" style="width: ${p}%"></div>
            </div>
          </div>
        `;
      })
      .join("");

    // Reset filter to "all" (or "wrong" if there are wrong answers)
    $$("#resultReviewFilter .seg-btn").forEach((b) =>
      b.classList.toggle("active", b.dataset.val === "all")
    );
    renderResultReviewList("all");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderResultReviewList(filterVal) {
    if (!lastResult) return;
    const filtered = lastResult.details.filter((d) => {
      if (filterVal === "wrong") return d.status === "wrong" || d.status === "skipped";
      if (filterVal === "correct") return d.status === "correct";
      if (filterVal === "flagged") return d.flagged;
      return true;
    });

    const container = $("resultReviewList");
    if (filtered.length === 0) {
      container.innerHTML = '<div class="empty-state">Không có câu hỏi nào thuộc bộ lọc này.</div>';
      return;
    }

    container.innerHTML = filtered
      .map((d) => {
        const q = d.q;
        const statusText =
          d.status === "correct"
            ? '<span class="badge badge-diff-easy">Đúng</span>'
            : d.status === "wrong"
            ? '<span class="badge badge-diff-hard">Sai</span>'
            : '<span class="badge badge-diff-medium">Bỏ qua</span>';
        const typeBadge =
          q.type === "case_study"
            ? '<span class="badge badge-case">Case Study</span>'
            : '<span class="badge badge-theory">Lý thuyết</span>';
        const isBm = getQStat(q.id).bookmarked;

        const optsHTML = d.optOrder
          .map((origIdx, dispIdx) => {
            let cls = "review-opt";
            let tag = "";
            if (origIdx === q.correctIndex) {
              cls += " is-correct";
              tag = " ✓ Đáp án đúng";
            } else if (origIdx === d.chosenOrig) {
              cls += " is-user-wrong";
              tag = " ✕ Bạn chọn";
            }
            return `<div class="${cls}"><strong>${LETTERS[dispIdx]}.</strong> ${escapeHTML(q.options[origIdx])}${tag}</div>`;
          })
          .join("");

        return `
          <article class="review-item status-${d.status}">
            <div class="question-meta-row" style="margin-bottom:6px">
              <div class="question-badges">
                <span class="badge badge-primary">Câu ${d.index} · Ch ${q.chapter}</span>
                ${statusText}
                ${typeBadge}
                <span class="badge badge-theory">${escapeHTML(q.topic)}</span>
              </div>
              <button class="bookmark-btn ${isBm ? "active" : ""}" type="button" data-bm-qid="${q.id}">
                ${isBm ? "★ Đã đánh dấu" : "☆ Đánh dấu"}
              </button>
            </div>
            <div class="review-stem">${escapeHTML(q.question)}</div>
            <div class="review-options">${optsHTML}</div>
            <div class="explanation-box" style="margin-bottom:0">
              <div><strong>Giải thích:</strong> ${escapeHTML(q.explanation)}</div>
              <div class="exp-ref">📚 Dẫn chiếu: ${escapeHTML(q.reference)}</div>
            </div>
          </article>
        `;
      })
      .join("");

    $$("[data-bm-qid]", container).forEach((btn) => {
      btn.onclick = () => {
        const bm = toggleBookmark(Number(btn.dataset.bmQid));
        btn.classList.toggle("active", bm);
        btn.textContent = bm ? "★ Đã đánh dấu" : "☆ Đánh dấu";
      };
    });
  }

  // =========================================================
  // QUESTION BANK / STUDY BROWSER
  // =========================================================
  function getBankFiltered() {
    const kw = normalizeVN($("bankSearch").value.trim());
    const ch = $("bankChapter").value;
    const type = $("bankType").value;
    const stFilter = $("bankStatus").value;

    return QUESTIONS.filter((q) => {
      if (ch !== "all" && q.chapter !== Number(ch)) return false;
      if (type !== "all" && q.type !== type) return false;
      const st = getQStat(q.id);
      if (stFilter === "bookmarked" && !st.bookmarked) return false;
      if (stFilter === "wrong" && !(st.attempts > 0 && st.lastCorrect === false)) return false;
      if (stFilter === "unanswered" && st.attempts > 0) return false;
      if (kw) {
        const hay = normalizeVN(
          `${q.question} ${q.options.join(" ")} ${q.explanation} ${q.reference} ${q.topic}`
        );
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }

  function renderBank() {
    const list = getBankFiltered();
    $("bankCount").textContent = list.length;
    $("bankPracticeFiltered").disabled = list.length === 0;
    const container = $("bankList");

    if (list.length === 0) {
      container.innerHTML = '<div class="card empty-state">Không tìm thấy câu hỏi nào khớp điều kiện lọc.</div>';
      return;
    }

    container.innerHTML = list
      .map((q) => {
        const isBm = getQStat(q.id).bookmarked;
        const typeBadge =
          q.type === "case_study"
            ? '<span class="badge badge-case">Case Study</span>'
            : '<span class="badge badge-theory">Lý thuyết</span>';
        const diffLabels = { easy: "Cơ bản", medium: "Trung bình", hard: "Nâng cao" };

        const optsHTML = q.options
          .map((opt, idx) => {
            const cls = bankRevealAll && idx === q.correctIndex ? "review-opt is-correct" : "review-opt";
            return `<div class="${cls}" data-opt-correct="${idx === q.correctIndex ? "1" : "0"}"><strong>${LETTERS[idx]}.</strong> ${escapeHTML(opt)}</div>`;
          })
          .join("");

        return `
          <article class="review-item" data-bank-card="${q.id}">
            <div class="question-meta-row" style="margin-bottom:6px">
              <div class="question-badges">
                <span class="badge badge-primary">#${q.id} · Chương ${q.chapter}</span>
                ${typeBadge}
                <span class="badge badge-diff-${q.difficulty}">${diffLabels[q.difficulty] || "Trung bình"}</span>
                <span class="badge badge-theory">${escapeHTML(q.topic)}</span>
              </div>
              <div class="chip-actions">
                <button class="btn btn-xs btn-outline" type="button" data-toggle-ans="${q.id}">
                  ${bankRevealAll ? "Ẩn đáp án" : "Xem đáp án"}
                </button>
                <button class="bookmark-btn ${isBm ? "active" : ""}" type="button" data-bm-qid="${q.id}">
                  ${isBm ? "★" : "☆"}
                </button>
              </div>
            </div>
            <div class="review-stem">${escapeHTML(q.question)}</div>
            <div class="review-options">${optsHTML}</div>
            <div class="explanation-box ${bankRevealAll ? "" : "hidden"}" data-exp-box="${q.id}" style="margin-bottom:0">
              <div><strong>Đáp án đúng: ${LETTERS[q.correctIndex]}.</strong> ${escapeHTML(q.explanation)}</div>
              <div class="exp-ref">📚 Dẫn chiếu: ${escapeHTML(q.reference)}</div>
            </div>
          </article>
        `;
      })
      .join("");

    $$("[data-toggle-ans]", container).forEach((btn) => {
      btn.onclick = () => {
        const qId = btn.dataset.toggleAns;
        const card = container.querySelector(`[data-bank-card="${qId}"]`);
        const exp = card.querySelector(`[data-exp-box="${qId}"]`);
        const isShowing = !exp.classList.contains("hidden");
        exp.classList.toggle("hidden", isShowing);
        btn.textContent = isShowing ? "Xem đáp án" : "Ẩn đáp án";
        $$('[data-opt-correct="1"]', card).forEach((el) =>
          el.classList.toggle("is-correct", !isShowing)
        );
      };
    });

    $$("[data-bm-qid]", container).forEach((btn) => {
      btn.onclick = () => {
        const bm = toggleBookmark(Number(btn.dataset.bmQid));
        btn.classList.toggle("active", bm);
        btn.textContent = bm ? "★" : "☆";
      };
    });
  }

  // =========================================================
  // HISTORY
  // =========================================================
  function renderHistory() {
    const container = $("historyList");
    if (!history.length) {
      container.innerHTML =
        '<div class="empty-state">Chưa có phiên làm bài nào được hoàn thành. Hãy thử làm một bài Luyện tập hoặc Thi thử!</div>';
      return;
    }

    container.innerHTML = history
      .map((h) => {
        const dt = new Date(h.finishedAt).toLocaleString("vi-VN");
        const scoreCls = h.pct >= 80 ? "badge-diff-easy" : h.pct >= 60 ? "badge-diff-medium" : "badge-diff-hard";
        return `
          <div class="history-row">
            <div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:4px">
                <span class="badge ${h.mode === "exam" ? "badge-accent" : "badge-primary"}">
                  ${h.mode === "exam" ? "Thi thử" : "Luyện tập"}
                </span>
                <strong>${escapeHTML(h.title)}</strong>
              </div>
              <div class="muted">${dt} · Thời gian: ${formatTime(h.elapsedSec)}</div>
            </div>
            <div style="display:flex;align-items:center;gap:12px">
              <span class="badge ${scoreCls}" style="font-size:0.86rem;padding:5px 11px">
                ${h.correct}/${h.total} (${h.pct}% · ${h.score10}đ)
              </span>
            </div>
          </div>
        `;
      })
      .join("");
  }

  // =========================================================
  // MODAL & DATA MANAGEMENT
  // =========================================================
  function openModal({ title, bodyHTML, footerButtons = [] }) {
    $("modalTitle").textContent = title;
    $("modalBody").innerHTML = bodyHTML;
    const footer = $("modalFooter");
    footer.innerHTML = "";
    footerButtons.forEach((b) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = b.className || "btn btn-outline";
      btn.textContent = b.label;
      btn.onclick = b.onClick;
      footer.appendChild(btn);
    });
    $("modalBackdrop").classList.remove("hidden");
  }

  function closeModal() {
    $("modalBackdrop").classList.add("hidden");
  }

  function openDataSettingsModal() {
    openModal({
      title: "Quản lý dữ liệu & Tiến độ học tập",
      bodyHTML: `
        <p class="muted" style="margin-top:0">Tiến độ trả lời, câu đánh dấu và lịch sử thi được lưu tự động trên trình duyệt (localStorage). Bạn có thể sao lưu ra file JSON để chuyển máy.</p>
        <div class="modal-stack">
          <button id="exportProgressBtn" class="btn btn-outline" type="button">⬇ Xuất file sao lưu tiến độ (.json)</button>
          <button id="importProgressBtn" class="btn btn-outline" type="button">⬆ Nhập file sao lưu tiến độ (.json)</button>
          <button id="resetProgressBtn" class="btn btn-danger" type="button">🗑 Xóa toàn bộ tiến độ &amp; lịch sử</button>
        </div>
      `,
      footerButtons: [{ label: "Đóng", className: "btn btn-outline", onClick: closeModal }],
    });

    $("exportProgressBtn").onclick = () => {
      const payload = {
        exportedAt: new Date().toISOString(),
        progress,
        history,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `qldapm-progress-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    };

    $("importProgressBtn").onclick = () => $("importProgressInput").click();

    $("resetProgressBtn").onclick = () => {
      if (confirm("Bạn có chắc muốn xóa toàn bộ tiến độ, đánh dấu và lịch sử thi không?")) {
        progress = {};
        history = [];
        activeSession = null;
        saveJSON(STORAGE_KEYS.PROGRESS, null);
        saveJSON(STORAGE_KEYS.HISTORY, null);
        saveJSON(STORAGE_KEYS.SESSION, null);
        closeModal();
        showView("home");
      }
    };
  }

  // =========================================================
  // EVENT BINDINGS
  // =========================================================
  function bindEvents() {
    $("brandBtn").onclick = () => showView("home");
    $$(".nav-tab").forEach((t) => (t.onclick = () => showView(t.dataset.view)));
    $$("[data-goto]").forEach((b) => (b.onclick = () => showView(b.dataset.goto)));

    $("themeToggleBtn").onclick = () => {
      const cur = document.documentElement.getAttribute("data-theme");
      applyTheme(cur === "dark" ? "light" : "dark");
    };

    $("dataModalBtn").onclick = openDataSettingsModal;
    $("modalCloseBtn").onclick = closeModal;
    $("modalBackdrop").onclick = (e) => {
      if (e.target === $("modalBackdrop")) closeModal();
    };

    $("importProgressInput").onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const obj = JSON.parse(reader.result);
          if (obj.progress && typeof obj.progress === "object") {
            progress = obj.progress;
            saveJSON(STORAGE_KEYS.PROGRESS, progress);
          }
          if (Array.isArray(obj.history)) {
            history = obj.history;
            saveJSON(STORAGE_KEYS.HISTORY, history);
          }
          closeModal();
          showView("home");
          alert("Đã khôi phục tiến độ thành công!");
        } catch {
          alert("File JSON không hợp lệ.");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    };

    // Quick review wrong questions from Home
    $("quickWrongBtn").onclick = () => {
      const wrongQs = QUESTIONS.filter((q) => {
        const st = getQStat(q.id);
        return st.attempts > 0 && st.lastCorrect === false;
      });
      startSession({
        mode: "practice",
        questions: wrongQs,
        shuffleQ: true,
        shuffleOpt: true,
        title: `Ôn lại ${wrongQs.length} câu làm sai`,
      });
    };

    // Practice setup bindings
    $("pracSelectAll").onclick = () => setAllChapters("prac", true, updatePracticeMatchCount);
    $("pracClearAll").onclick = () => setAllChapters("prac", false, updatePracticeMatchCount);

    ["pracTypeFilter", "pracStatusFilter"].forEach((id) => {
      $$(".seg-btn", $(id)).forEach((btn) => {
        btn.onclick = () => {
          $$(".seg-btn", $(id)).forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          updatePracticeMatchCount();
        };
      });
    });

    $("startPracticeBtn").onclick = () => {
      let pool = getPracticeFilteredQuestions();
      const shuffleQ = $("pracShuffleQ").checked;
      const shuffleOpt = $("pracShuffleOpt").checked;
      const limitVal = $("pracLimit").value;
      if (shuffleQ) pool = shuffleArray(pool);
      if (limitVal !== "all") pool = pool.slice(0, Number(limitVal));
      startSession({
        mode: "practice",
        questions: pool,
        shuffleQ: false, // already shuffled if requested
        shuffleOpt,
        title: `Luyện tập (${pool.length} câu)`,
      });
    };

    // Exam setup bindings
    $("examSelectAll").onclick = () => setAllChapters("exam", true, updateExamPoolCount);
    $("examClearAll").onclick = () => setAllChapters("exam", false, updateExamPoolCount);

    $$("#examPresets .preset-card").forEach((card) => {
      card.onclick = () => {
        $$("#examPresets .preset-card").forEach((c) => c.classList.remove("active"));
        card.classList.add("active");
        const cnt = card.dataset.count === "all" ? QUESTIONS.length : Number(card.dataset.count);
        $("examCount").value = cnt;
        $("examMinutes").value = Number(card.dataset.mins);
      };
    });

    $("startExamBtn").onclick = () => {
      const chs = new Set(getSelectedChapters("exam"));
      const pool = QUESTIONS.filter((q) => chs.has(q.chapter));
      const count = Math.min(pool.length, Math.max(1, Number($("examCount").value) || 60));
      const mins = Math.max(1, Number($("examMinutes").value) || 50);
      const stratified = $("examStratified").checked;
      const shuffleQ = $("examShuffleQ").checked;
      const shuffleOpt = $("examShuffleOpt").checked;

      const selected = stratified
        ? selectStratifiedQuestions(pool, count)
        : (shuffleQ ? shuffleArray(pool) : pool.slice()).slice(0, count);

      startSession({
        mode: "exam",
        questions: selected,
        shuffleQ,
        shuffleOpt,
        durationSec: mins * 60,
        title: `Thi thử ${selected.length} câu (${mins} phút)`,
      });
    };

    // Runner bindings
    $("qBookmarkBtn").onclick = () => {
      if (!activeSession) return;
      const qId = activeSession.items[activeSession.currentIndex].qId;
      if (activeSession.mode === "practice") {
        toggleBookmark(qId);
      } else {
        activeSession.flagged[qId] = !activeSession.flagged[qId];
        saveJSON(STORAGE_KEYS.SESSION, activeSession);
      }
      renderRunnerQuestion();
      renderPalette();
    };

    $("qPrevBtn").onclick = () => {
      if (!activeSession || activeSession.currentIndex === 0) return;
      activeSession.currentIndex--;
      saveJSON(STORAGE_KEYS.SESSION, activeSession);
      renderRunnerQuestion();
      renderPalette();
      updateRunnerHeader();
    };

    $("qNextBtn").onclick = () => {
      if (!activeSession) return;
      if (activeSession.currentIndex < activeSession.items.length - 1) {
        activeSession.currentIndex++;
        saveJSON(STORAGE_KEYS.SESSION, activeSession);
        renderRunnerQuestion();
        renderPalette();
        updateRunnerHeader();
      } else {
        confirmSubmitSession();
      }
    };

    $("runnerSubmitBtn").onclick = confirmSubmitSession;
    $("paletteFinishBtn").onclick = confirmSubmitSession;
    $("runnerExitBtn").onclick = () => {
      stopTimer();
      saveJSON(STORAGE_KEYS.SESSION, activeSession);
      showView("home");
    };

    // Result review filter
    $$("#resultReviewFilter .seg-btn").forEach((btn) => {
      btn.onclick = () => {
        $$("#resultReviewFilter .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        renderResultReviewList(btn.dataset.val);
      };
    });

    // Bank browser bindings
    $("bankSearch").oninput = renderBank;
    $("bankChapter").onchange = renderBank;
    $("bankType").onchange = renderBank;
    $("bankStatus").onchange = renderBank;

    $("bankToggleAllAns").onclick = () => {
      bankRevealAll = !bankRevealAll;
      $("bankToggleAllAns").textContent = bankRevealAll ? "Ẩn tất cả đáp án" : "Hiện tất cả đáp án";
      renderBank();
    };

    $("bankPracticeFiltered").onclick = () => {
      const list = getBankFiltered();
      if (!list.length) return;
      startSession({
        mode: "practice",
        questions: list,
        shuffleQ: true,
        shuffleOpt: true,
        title: `Luyện theo bộ lọc (${list.length} câu)`,
      });
    };

    // Keyboard shortcuts in Runner
    document.addEventListener("keydown", (e) => {
      if (!$("view-runner").classList.contains("active")) return;
      if (!$("modalBackdrop").classList.contains("hidden")) return;
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;

      const key = e.key.toLowerCase();
      if (key === "arrowleft") {
        e.preventDefault();
        $("qPrevBtn").click();
      } else if (key === "arrowright") {
        e.preventDefault();
        $("qNextBtn").click();
      } else if (key === "f") {
        e.preventDefault();
        $("qBookmarkBtn").click();
      } else {
        const idxMap = { a: 0, b: 1, c: 2, d: 3, "1": 0, "2": 1, "3": 2, "4": 3 };
        if (key in idxMap && activeSession) {
          const item = activeSession.items[activeSession.currentIndex];
          const origIdx = item.optOrder[idxMap[key]];
          if (origIdx !== undefined) handleSelectOption(origIdx);
        }
      }
    });
  }

  // Boot
  initTheme();
  buildChapterPickers();
  bindEvents();
  showView("home");
})();
