/* ==========================================================================
   SECPLUS.SYS™ — Interactive Exam Engine, SM-2 Deck, PBQ Labs & Persistence
   ========================================================================== */

(function () {
  'use strict';

  const STORAGE_KEY = 'secplus_sys_state_v1';
  const DATA = window.SECPLUS_DATA;

  function defaultExamDate() {
    const d = new Date();
    d.setDate(d.getDate() + 28);
    return d.toISOString().slice(0, 10);
  }

  function todayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  function defaultState() {
    return {
      theme: 'paper',
      track: '801',
      examDate: defaultExamDate(),
      masteredTopics: {},
      roadmapDone: {},
      fcState: {}, // { [id]: { reps, intervalDays, dueTs } }
      qHistory: {}, // { [id]: { correct: boolean, attempts: number } }
      pbqPassed: {}, // { firewall, logs, arch, ir, crypto, cli }
      gauntletHistory: [], // [{ date, track, scaled, pct }]
      cramIds: [], // bookmarked question IDs for exam-morning Cram Sheet
      drillBest: 0,
      studyDates: [todayKey()]
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const merged = Object.assign(defaultState(), parsed);
      if (!Array.isArray(merged.studyDates)) merged.studyDates = [todayKey()];
      if (!Array.isArray(merged.gauntletHistory)) merged.gauntletHistory = [];
      if (!Array.isArray(merged.cramIds)) merged.cramIds = [];
      if (!merged.studyDates.includes(todayKey())) merged.studyDates.push(todayKey());
      return merged;
    } catch (e) {
      return defaultState();
    }
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      const el = document.getElementById('footerStatus');
      if (el) el.textContent = 'SAVED · ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      // ignore quota errors
    }
    updateAllMetrics();
  }

  function showToast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add('hidden'), 2400);
  }

  // =========================================================================
  // THEME & EXAM TRACK SWITCHING
  // =========================================================================
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    document.querySelectorAll('#themeToggle .hdr-seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.themeSet === theme);
    });
  }

  function applyTrack(track) {
    state.track = track;
    document.querySelectorAll('#examTrackToggle .hdr-seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.track === track);
    });
    const is801 = track === '801';
    document.getElementById('headerTrackMeta').textContent = is801 ? '[SY0-801]' : '[SY0-701]';
    document.getElementById('trackTitleTag').textContent = is801 ? 'SY0-801' : 'SY0-701';
    const gl = document.getElementById('gauntletTrackLabel');
    if (gl) gl.textContent = is801 ? 'SY0-801' : 'SY0-701';
    document.getElementById('trackHint').textContent = is801
      ? 'V8 (Launched Nov 2026) · 5 Domains · Includes AI Security & Cloud/OT Focus · Passing Target: 750 / 900'
      : 'V7 (Valid through June 11, 2027) · 5 Domains · Matches Prof. Messer V7 Playlist · Passing Target: 750 / 900';
    renderDomainBreakdown();
    renderStudyDomainTabs();
    updateAllMetrics();
  }

  // =========================================================================
  // NAVIGATION
  // =========================================================================
  let currentView = 'dashboard';

  function switchView(viewId) {
    currentView = viewId;
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + viewId));
    document.querySelectorAll('#navList .hdr-btn').forEach(b => b.classList.toggle('active', b.dataset.view === viewId));
    document.querySelector('.sys-stage').scrollTop = 0;

    if (viewId === 'flashcards') renderFlashcard();
    if (viewId === 'study') renderStudyView();
    if (viewId === 'pbq') renderPbqWorkspace();
    if (viewId === 'reference') { renderReference(); updateRiskCalc(); }
    if (viewId === 'cram') renderCramSheet();
  }

  // =========================================================================
  // METRICS & SCALED SCORE CALCULATION (100 - 900)
  // =========================================================================
  function getDomainWeight(domainObj) {
    return state.track === '801' ? domainObj.w801 : domainObj.w701;
  }

  function getDomainStats(domainId) {
    const qs = DATA.questions.filter(q => q.domain === domainId && (state.track === '801' || !q.is801));
    const answered = qs.filter(q => state.qHistory[q.id]);
    const correct = answered.filter(q => state.qHistory[q.id].correct);
    const topics = DATA.topics.filter(t => t.domain === domainId);
    const topicsDone = topics.filter(t => state.masteredTopics[t.id]);
    const quizAcc = answered.length ? correct.length / answered.length : 0;
    const topicPct = topics.length ? topicsDone.length / topics.length : 0;
    const mastery = Math.round((quizAcc * 0.7 + topicPct * 0.3) * 100);
    return {
      totalQ: qs.length,
      answeredQ: answered.length,
      correctQ: correct.length,
      quizAcc: Math.round(quizAcc * 100),
      topicsTotal: topics.length,
      topicsDone: topicsDone.length,
      mastery
    };
  }

  function computeEstimatedScore() {
    let weightedSum = 0;
    let totalWeight = 0;
    let totalAnswered = 0;

    DATA.domains.forEach(d => {
      const w = getDomainWeight(d);
      const s = getDomainStats(d.id);
      totalAnswered += s.answeredQ;
      weightedSum += (s.mastery / 100) * w;
      totalWeight += w;
    });

    const domainRatio = totalWeight ? weightedSum / totalWeight : 0;
    const pbqRatio = Object.values(state.pbqPassed).filter(Boolean).length / 6;
    const masteredCards = Object.values(state.fcState).filter(c => c.reps >= 2).length;
    const fcRatio = Math.min(1, masteredCards / 35);

    const composite = domainRatio * 0.72 + pbqRatio * 0.16 + fcRatio * 0.12;
    const base = totalAnswered === 0 && pbqRatio === 0 && masteredCards === 0 ? 420 : Math.round(420 + composite * 480);
    return Math.min(900, Math.max(100, base));
  }

  function getDueCardCount() {
    const now = Date.now();
    return DATA.flashcards.filter(c => {
      const s = state.fcState[c.id];
      return !s || s.dueTs <= now;
    }).length;
  }

  function getMissedQuestions() {
    return DATA.questions.filter(q => state.qHistory[q.id] && !state.qHistory[q.id].correct);
  }

  function updateAllMetrics() {
    const score = computeEstimatedScore();
    const pctBar = Math.round(((score - 100) / 800) * 100);

    document.getElementById('sidebarScore').textContent = `EST ${score}/900`;
    document.getElementById('kpiScore').textContent = score;
    document.getElementById('sidebarScoreBar').style.width = `${Math.max(4, pctBar)}%`;
    document.getElementById('kpiScoreStatus').textContent = score >= 750
      ? 'PASSING RANGE (≥750) — READY TO BOOK'
      : `${750 - score} PTS BELOW 750 PASS TARGET`;

    // Quiz KPI
    const allTrackedQs = DATA.questions.filter(q => state.track === '801' || !q.is801);
    const ansQs = allTrackedQs.filter(q => state.qHistory[q.id]);
    const corQs = ansQs.filter(q => state.qHistory[q.id].correct);
    const acc = ansQs.length ? Math.round((corQs.length / ansQs.length) * 100) : 0;

    document.getElementById('kpiAccuracy').textContent = `${acc}%`;
    document.getElementById('kpiAnswered').textContent = `${ansQs.length} / ${allTrackedQs.length} QUESTIONS LOGGED`;
    document.getElementById('badgeQuiz').textContent = `${acc}%`;

    // Flashcards KPI
    const dueCount = getDueCardCount();
    const masteredCount = Object.values(state.fcState).filter(c => c.reps >= 2).length;
    document.getElementById('kpiCards').textContent = masteredCount;
    document.getElementById('kpiCardsTotal').textContent = `/${DATA.flashcards.length}`;
    document.getElementById('kpiDueText').textContent = `${dueCount} DUE FOR REVIEW`;
    document.getElementById('badgeDue').textContent = dueCount;

    // Topics badge
    const topicDone = Object.values(state.masteredTopics).filter(Boolean).length;
    const topicPct = Math.round((topicDone / DATA.topics.length) * 100);
    document.getElementById('badgeTopics').textContent = `${topicPct}%`;

    // PBQ badge
    const pbqKeys = ['firewall', 'logs', 'arch', 'ir', 'crypto', 'cli'];
    const pbqDone = pbqKeys.filter(k => state.pbqPassed[k]).length;
    document.getElementById('badgePbq').textContent = `${pbqDone}/6`;
    pbqKeys.forEach(k => {
      const el = document.getElementById('pbqStat-' + k);
      if (el) el.textContent = state.pbqPassed[k] ? '[✓]' : '[ ]';
    });

    // Cram badge
    const cramBadge = document.getElementById('badgeCram');
    if (cramBadge) cramBadge.textContent = state.cramIds.length;

    // Countdown & Streak
    const target = new Date(state.examDate + 'T00:00:00');
    const diffDays = Math.max(0, Math.ceil((target - new Date()) / 86400000));
    document.getElementById('kpiDaysLeft').textContent = `${diffDays}D`;
    document.getElementById('kpiStreak').textContent = `ACTIVE DAYS: ${state.studyDates.length} · ${pbqDone}/6 PBQS PASSED`;

    // Missed label
    const missed = getMissedQuestions().length;
    const missedEl = document.getElementById('missedCountLabel');
    if (missedEl) {
      missedEl.textContent = missed > 0
        ? `${missed} missed question${missed === 1 ? '' : 's'} waiting in queue.`
        : 'Zero missed questions right now — nice work.';
    }

    renderDomainBreakdown();
    renderGauntletPanel();
  }

  function getConsecutiveGauntletPasses() {
    let streak = 0;
    for (let i = state.gauntletHistory.length - 1; i >= 0; i--) {
      if (state.gauntletHistory[i].scaled >= 780) streak++;
      else break;
    }
    return streak;
  }

  function renderGauntletPanel() {
    const badge = document.getElementById('gauntletStatusBadge');
    const locks = document.getElementById('gauntletLocks');
    const histLine = document.getElementById('gauntletHistoryLine');
    if (!badge || !locks || !histLine) return;

    const streak = getConsecutiveGauntletPasses();
    const ready = streak >= 3;
    badge.textContent = ready
      ? '✓ PASS-READY · 3/3 LOCKS CLEARED'
      : `${streak} / 3 PASS LOCKS (NEED ≥780)`;
    badge.className = ready ? 'spec-tag invert' : 'spec-tag signal';

    locks.innerHTML = [1, 2, 3].map(n => {
      const ok = streak >= n;
      return `<div class="lock-slot ${ok ? 'unlocked' : ''}">${ok ? '✓ ' : ''}PASS 0${n} · ≥780</div>`;
    }).join('');

    if (!state.gauntletHistory.length) {
      histLine.textContent = 'NO MAIN EXAM RUNS LOGGED YET — LAUNCH YOUR FIRST BASELINE RUN.';
    } else {
      const recent = state.gauntletHistory.slice(-5).map(r => `${r.scaled}/900 (${r.pct}%)`).join('  →  ');
      histLine.textContent = `RECENT RUNS (${state.gauntletHistory.length} TOTAL): ${recent}`;
    }
  }

  // =========================================================================
  // DASHBOARD RENDERERS
  // =========================================================================
  function renderDomainBreakdown() {
    const container = document.getElementById('domainBreakdown');
    if (!container) return;
    container.innerHTML = DATA.domains.map(d => {
      const w = getDomainWeight(d);
      const s = getDomainStats(d.id);
      return `
        <div>
          <div class="domain-row-top">
            <span class="domain-row-name">${d.code} ${d.name} <span class="domain-weight">${w}%</span></span>
            <span class="domain-pct">${s.mastery}% · ${s.correctQ}/${s.totalQ} Qs</span>
          </div>
          <div class="meter-bar">
            <div class="meter-fill" style="width:${Math.max(2, s.mastery)}%"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderRoadmap() {
    const grid = document.getElementById('roadmapGrid');
    let total = 0;
    let done = 0;

    grid.innerHTML = DATA.roadmap.map(wk => {
      const items = wk.tasks.map(t => {
        total++;
        const checked = !!state.roadmapDone[t.id];
        if (checked) done++;
        return `
          <label class="task-item ${checked ? 'done' : ''}">
            <input type="checkbox" data-task-id="${t.id}" ${checked ? 'checked' : ''} />
            <span>${t.text}</span>
          </label>
        `;
      }).join('');
      return `
        <div class="week-col">
          <div class="week-title">${wk.week}</div>
          <div class="week-sub">${wk.focus}</div>
          ${items}
        </div>
      `;
    }).join('');

    document.getElementById('roadmapProgressPill').textContent = `${done} / ${total} MILESTONES`;

    grid.querySelectorAll('input[type="checkbox"]').forEach(cb => {
      cb.addEventListener('change', () => {
        state.roadmapDone[cb.dataset.taskId] = cb.checked;
        saveState();
        renderRoadmap();
      });
    });
  }

  // =========================================================================
  // VIEW 2: STUDY DOSSIER
  // =========================================================================
  let activeStudyDomain = 'all';
  let activeTopicId = DATA.topics[0].id;

  function renderStudyDomainTabs() {
    const wrap = document.getElementById('studyDomainTabs');
    if (!wrap) return;
    const tabs = [{ id: 'all', label: 'ALL DOMAINS' }].concat(
      DATA.domains.map(d => ({ id: d.id, label: `${d.code} (${getDomainWeight(d)}%)` }))
    );
    wrap.innerHTML = tabs.map(t =>
      `<button class="tab-btn ${activeStudyDomain === t.id ? 'active' : ''}" data-dom="${t.id}">${t.label}</button>`
    ).join('');
    wrap.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        activeStudyDomain = btn.dataset.dom;
        renderStudyDomainTabs();
        renderStudyView();
      });
    });
  }

  function renderStudyView() {
    const query = (document.getElementById('studySearch').value || '').trim().toLowerCase();
    const filtered = DATA.topics.filter(t => {
      if (activeStudyDomain !== 'all' && t.domain !== activeStudyDomain) return false;
      if (!query) return true;
      const blob = (t.title + ' ' + t.trap + ' ' + t.sections.map(s => s.heading + ' ' + s.bullets.join(' ')).join(' ')).toLowerCase();
      return blob.includes(query);
    });

    const list = document.getElementById('topicList');
    const reader = document.getElementById('topicReader');

    if (!filtered.length) {
      list.innerHTML = '<div style="padding:14px;color:var(--ink-muted)">NO MATCHING TOPICS</div>';
      reader.innerHTML = '<p style="color:var(--ink-muted)">Clear your search filter to view study dossiers.</p>';
      return;
    }

    if (!filtered.some(t => t.id === activeTopicId)) {
      activeTopicId = filtered[0].id;
    }

    list.innerHTML = filtered.map(t => {
      const done = !!state.masteredTopics[t.id];
      return `
        <button class="topic-btn ${t.id === activeTopicId ? 'active' : ''}" data-topic="${t.id}">
          <span><strong>${t.code}</strong> · ${t.title}</span>
          <span class="check-dot">${done ? '[✓]' : ''}</span>
        </button>
      `;
    }).join('');

    list.querySelectorAll('.topic-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        activeTopicId = btn.dataset.topic;
        renderStudyView();
      });
    });

    const topic = filtered.find(t => t.id === activeTopicId) || filtered[0];
    const domObj = DATA.domains.find(d => d.id === topic.domain);
    const isMastered = !!state.masteredTopics[topic.id];

    reader.innerHTML = `
      <div class="topic-meta">
        <div>
          <span class="spec-tag invert">DOMAIN ${domObj.code}</span>
          <span class="spec-tag">${topic.code}</span>
        </div>
        <button class="sys-btn ${isMastered ? 'invert' : ''} sm" id="toggleMasterTopicBtn">
          ${isMastered ? '✓ MASTERED' : 'MARK AS MASTERED'}
        </button>
      </div>
      <h2>${topic.title}</h2>
      ${topic.sections.map(sec => `
        <div class="concept-block">
          <h3>${sec.heading}</h3>
          <ul>${sec.bullets.map(b => `<li>${b}</li>`).join('')}</ul>
        </div>
      `).join('')}
      <div class="exam-trap-box">${topic.trap}</div>
    `;

    document.getElementById('toggleMasterTopicBtn').addEventListener('click', () => {
      state.masteredTopics[topic.id] = !state.masteredTopics[topic.id];
      saveState();
      renderStudyView();
      showToast(state.masteredTopics[topic.id] ? 'Topic marked mastered' : 'Topic unmarked');
    });
  }

  // =========================================================================
  // VIEW 3: SPACED-REPETITION FLASHCARDS (SM-2)
  // =========================================================================
  let fcDeck = [];
  let fcIdx = 0;

  function buildFcDeck(shuffle) {
    const filter = document.getElementById('fcFilter').value;
    const now = Date.now();
    fcDeck = DATA.flashcards.filter(c => {
      if (filter === 'all') return true;
      if (filter === 'due') {
        const s = state.fcState[c.id];
        return !s || s.dueTs <= now;
      }
      if (filter === 'ports' || filter === 'acronyms' || filter === 'ai') return c.cat === filter;
      return c.domain === filter;
    });
    if (shuffle) {
      for (let i = fcDeck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [fcDeck[i], fcDeck[j]] = [fcDeck[j], fcDeck[i]];
      }
    }
    fcIdx = 0;
  }

  function renderFlashcard() {
    if (!fcDeck.length) buildFcDeck(false);
    const cardEl = document.getElementById('flashcard');
    cardEl.classList.remove('flipped');

    const mastered = Object.values(state.fcState).filter(c => c.reps >= 2).length;
    const learning = Object.values(state.fcState).filter(c => c.reps === 1).length;
    document.getElementById('fcDeckStats').textContent = `${mastered} MASTERED · ${learning} LEARNING`;

    if (!fcDeck.length) {
      document.getElementById('fcCounter').textContent = 'QUEUE CLEAR';
      document.getElementById('fcDomainTag').textContent = 'COMPLETE';
      document.getElementById('fcCategoryTag').textContent = '0 DUE';
      document.getElementById('fcPrompt').textContent = 'All due flashcards reviewed! Switch filter to "ALL CARDS" to keep drilling.';
      document.getElementById('fcAnswer').textContent = 'Nice consistency — spaced intervals are scheduled automatically.';
      document.getElementById('fcTrick').textContent = 'Tip: Hit the 60s Port Blitz or Practice Exam Sim next.';
      return;
    }

    if (fcIdx >= fcDeck.length) fcIdx = 0;
    const card = fcDeck[fcIdx];
    const domObj = DATA.domains.find(d => d.id === card.domain);
    const s = state.fcState[card.id];

    document.getElementById('fcCounter').textContent = `CARD ${String(fcIdx + 1).padStart(2, '0')} / ${String(fcDeck.length).padStart(2, '0')}`;
    document.getElementById('fcDomainTag').textContent = `DOMAIN ${domObj.code}`;
    document.getElementById('fcDomainTagBack').textContent = `DOMAIN ${domObj.code}`;
    document.getElementById('fcCategoryTag').textContent = card.cat.toUpperCase();
    document.getElementById('fcIntervalTag').textContent = s ? `REPS: ${s.reps} · INT: ${s.intervalDays}D` : 'NEW CARD';
    document.getElementById('fcPrompt').textContent = card.q;
    document.getElementById('fcAnswer').textContent = card.a;
    document.getElementById('fcTrick').textContent = 'EXAM MEMORY HOOK: ' + card.trick;
  }

  function rateFlashcard(rating) {
    if (!fcDeck.length) return;
    const card = fcDeck[fcIdx];
    const prev = state.fcState[card.id] || { reps: 0, intervalDays: 0, dueTs: 0 };
    const now = Date.now();
    let reps = prev.reps;
    let intervalDays = prev.intervalDays;

    if (rating === 1) {
      reps = 0;
      intervalDays = 0;
      // Put back 2 slots later in session
      const removed = fcDeck.splice(fcIdx, 1)[0];
      fcDeck.splice(Math.min(fcDeck.length, fcIdx + 2), 0, removed);
    } else if (rating === 2) {
      reps = Math.max(1, reps);
      intervalDays = 0.5;
      fcIdx++;
    } else if (rating === 3) {
      reps += 1;
      intervalDays = reps === 1 ? 2 : Math.round(Math.max(2, intervalDays * 2.2));
      fcIdx++;
    } else {
      reps += 2;
      intervalDays = reps <= 2 ? 5 : Math.round(Math.max(5, intervalDays * 2.8));
      fcIdx++;
    }

    state.fcState[card.id] = {
      reps,
      intervalDays,
      dueTs: now + intervalDays * 86400000
    };
    saveState();

    if (document.getElementById('fcFilter').value === 'due' && rating > 1) {
      fcDeck.splice(fcIdx - 1, 1);
      fcIdx = Math.max(0, fcIdx - 1);
    }
    renderFlashcard();
  }

  // =========================================================================
  // VIEW 4: PRACTICE QUIZ & TIMED EXAM SIMULATOR + MAIN PASSING EXAM
  // =========================================================================
  let quizMode = 'gauntlet';
  let quizSession = null;
  let quizTimerHandle = null;

  function shuffleArr(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function prepareQuestion(q) {
    const pairs = q.options.map((text, idx) => ({ text, isCorrect: idx === q.answer }));
    const mixed = shuffleArr(pairs);
    return {
      ...q,
      options: mixed.map(p => p.text),
      answer: mixed.findIndex(p => p.isCorrect)
    };
  }

  function buildWeightedGauntletItems(totalTarget) {
    const allPool = DATA.questions.filter(q => state.track === '801' || !q.is801);
    const chosen = [];
    const chosenIds = new Set();

    DATA.domains.forEach(d => {
      const weight = getDomainWeight(d);
      const quota = Math.max(1, Math.round((weight / 100) * totalTarget));
      const domQs = allPool.filter(q => q.domain === d.id);
      const missed = shuffleArr(domQs.filter(q => state.qHistory[q.id] && !state.qHistory[q.id].correct));
      const unseen = shuffleArr(domQs.filter(q => !state.qHistory[q.id]));
      const seenOk = shuffleArr(domQs.filter(q => state.qHistory[q.id] && state.qHistory[q.id].correct));
      const prioritized = missed.concat(unseen, seenOk);
      prioritized.slice(0, quota).forEach(q => {
        if (!chosenIds.has(q.id)) {
          chosenIds.add(q.id);
          chosen.push(q);
        }
      });
    });

    // Top up or trim to exact target
    if (chosen.length < totalTarget) {
      const rest = shuffleArr(allPool.filter(q => !chosenIds.has(q.id)));
      rest.slice(0, totalTarget - chosen.length).forEach(q => chosen.push(q));
    }
    return shuffleArr(chosen.slice(0, totalTarget)).map(prepareQuestion);
  }

  function launchMainExam() {
    switchView('quiz');
    quizMode = 'gauntlet';
    document.querySelectorAll('#quizModeGroup .mode-card').forEach(c =>
      c.classList.toggle('active', c.dataset.mode === 'gauntlet')
    );
    startQuiz('all', 'gauntlet');
  }

  function matchTopicForQuestion(q) {
    const domTopics = DATA.topics.filter(t => t.domain === q.domain);
    if (!domTopics.length) return DATA.topics[0];
    if (domTopics.length === 1) return domTopics[0];
    const haystack = (q.stem + ' ' + q.options.join(' ') + ' ' + q.exp).toLowerCase();
    let best = domTopics[0];
    let bestScore = -1;
    domTopics.forEach(t => {
      const words = (t.title + ' ' + t.trap + ' ' + t.sections.map(s => s.heading + ' ' + s.bullets.join(' ')).join(' '))
        .toLowerCase()
        .replace(/<[^>]+>/g, ' ')
        .split(/[^a-z0-9]+/)
        .filter(w => w.length >= 4);
      const unique = new Set(words);
      let score = 0;
      unique.forEach(w => {
        if (haystack.includes(w)) score += w.length > 6 ? 2 : 1;
      });
      if (q.is801 && t.id === 't-d2-ai') score += 25;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    });
    return best;
  }

  function startQuiz(overrideDomain, overrideMode) {
    const mode = overrideMode || quizMode;
    const dom = overrideDomain || document.getElementById('quizDomainSelect').value;
    const lenVal = document.getElementById('quizLengthSelect').value;

    let items;
    if (mode === 'gauntlet') {
      items = buildWeightedGauntletItems(35);
    } else {
      let pool = DATA.questions.filter(q => state.track === '801' || !q.is801);
      if (dom !== 'all') pool = pool.filter(q => q.domain === dom);
      if (mode === 'missed') {
        pool = pool.filter(q => state.qHistory[q.id] && !state.qHistory[q.id].correct);
        if (!pool.length) {
          showToast('No missed questions right now — try the Main Exam!');
          return;
        }
      }
      pool = shuffleArr(pool);
      const count = lenVal === 'all' ? pool.length : Math.min(pool.length, parseInt(lenVal, 10));
      items = pool.slice(0, count).map(prepareQuestion);
    }

    const isTimed = mode === 'exam' || mode === 'gauntlet';

    quizSession = {
      mode,
      isTimed,
      paused: false,
      items,
      index: 0,
      selected: {}, // { idx: optionIdx } (draft pick before submit)
      answers: {}, // { idx: optionIdx } (submitted & graded)
      struck: {}, // { idx: { optIdx: true } }
      flagged: {},
      secondsLeft: items.length * 60 // 60s per question pace
    };

    document.getElementById('quizSetup').classList.add('hidden');
    document.getElementById('quizResults').classList.add('hidden');
    document.getElementById('quizRunner').classList.remove('hidden');

    const timerEl = document.getElementById('quizTimer');
    const pauseBtn = document.getElementById('pauseTimerBtn');
    clearInterval(quizTimerHandle);
    if (isTimed) {
      timerEl.classList.remove('hidden');
      pauseBtn.classList.remove('hidden');
      pauseBtn.textContent = '❚❚ PAUSE';
      updateQuizTimerText();
      quizTimerHandle = setInterval(() => {
        if (quizSession.paused) return;
        quizSession.secondsLeft--;
        updateQuizTimerText();
        if (quizSession.secondsLeft <= 0) {
          clearInterval(quizTimerHandle);
          finishQuiz();
        }
      }, 1000);
    } else {
      timerEl.classList.add('hidden');
      pauseBtn.classList.add('hidden');
    }

    renderQuizQuestion();
  }

  function updateQuizTimerText() {
    const m = Math.floor(quizSession.secondsLeft / 60);
    const s = quizSession.secondsLeft % 60;
    document.getElementById('quizTimer').textContent =
      `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function submitCurrentAnswer() {
    if (!quizSession) return;
    const idx = quizSession.index;
    const picked = quizSession.selected[idx];
    if (picked === undefined || quizSession.answers[idx] !== undefined) return;
    const q = quizSession.items[idx];
    quizSession.answers[idx] = picked;
    recordQuestionResult(q.id, picked === q.answer);
    renderQuizQuestion();
  }

  function renderQuizQuestion() {
    const idx = quizSession.index;
    const q = quizSession.items[idx];
    const dom = DATA.domains.find(d => d.id === q.domain);
    const submitted = quizSession.answers[idx];
    const draft = quizSession.selected[idx];
    const isGraded = submitted !== undefined;
    const letters = ['A', 'B', 'C', 'D'];

    document.getElementById('quizQNum').textContent =
      `ITEM ${String(idx + 1).padStart(2, '0')} / ${String(quizSession.items.length).padStart(2, '0')}`;
    document.getElementById('quizQDomain').textContent = `DOMAIN ${dom.code}`;
    document.getElementById('quizNewTag').classList.toggle('hidden', !q.is801);
    document.getElementById('quizStem').textContent = q.stem;

    const flagBtn = document.getElementById('flagBtn');
    flagBtn.textContent = quizSession.flagged[idx] ? '⚑ FLAGGED' : '⚑ FLAG';
    flagBtn.classList.toggle('signal-fill', !!quizSession.flagged[idx]);

    // Live session score HUD
    let liveOk = 0;
    let liveBad = 0;
    Object.keys(quizSession.answers).forEach(k => {
      const i = parseInt(k, 10);
      if (quizSession.answers[i] === quizSession.items[i].answer) liveOk++;
      else liveBad++;
    });
    const liveTotal = liveOk + liveBad;
    const livePct = liveTotal ? ` (${Math.round((liveOk / liveTotal) * 100)}%)` : '';
    document.getElementById('quizLiveScore').textContent = `${liveOk}✓ · ${liveBad}✕${livePct}`;

    // Cram bookmark state
    const isCrammed = state.cramIds.includes(q.id);
    const cramBtn = document.getElementById('cramSaveQBtn');
    cramBtn.textContent = isCrammed ? '★ IN CRAM' : '☆ CRAM';
    cramBtn.classList.toggle('invert', isCrammed);

    const struckMap = quizSession.struck[idx] || {};
    const optWrap = document.getElementById('quizOptions');
    optWrap.innerHTML = q.options.map((opt, i) => {
      let cls = 'option-btn';
      if (isGraded) {
        if (i === q.answer) cls += ' correct';
        else if (i === submitted) cls += ' wrong';
      } else {
        if (i === draft) cls += ' selected';
        if (struckMap[i]) cls += ' struck';
      }
      return `
        <div class="option-row">
          <button class="${cls}" data-opt="${i}" ${isGraded ? 'disabled' : ''}>
            <span class="opt-letter">${letters[i]}.</span>
            <span>${opt}</span>
          </button>
          ${isGraded ? '' : `<button class="strike-btn" data-strike="${i}" title="Eliminate / strike out distractor">×</button>`}
        </div>
      `;
    }).join('');

    optWrap.querySelectorAll('.option-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (isGraded) return;
        const optIdx = parseInt(btn.dataset.opt, 10);
        if (quizSession.struck[idx]) delete quizSession.struck[idx][optIdx];
        quizSession.selected[idx] = optIdx;
        renderQuizQuestion();
      });
      btn.addEventListener('contextmenu', e => {
        if (isGraded) return;
        e.preventDefault();
        const optIdx = parseInt(btn.dataset.opt, 10);
        if (!quizSession.struck[idx]) quizSession.struck[idx] = {};
        quizSession.struck[idx][optIdx] = !quizSession.struck[idx][optIdx];
        renderQuizQuestion();
      });
    });

    optWrap.querySelectorAll('.strike-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const optIdx = parseInt(btn.dataset.strike, 10);
        if (!quizSession.struck[idx]) quizSession.struck[idx] = {};
        quizSession.struck[idx][optIdx] = !quizSession.struck[idx][optIdx];
        renderQuizQuestion();
      });
    });

    const submitRow = document.getElementById('quizSubmitRow');
    const submitBtn = document.getElementById('submitAnswerBtn');
    const submitHint = document.getElementById('submitHint');
    submitRow.classList.toggle('hidden', isGraded);
    submitBtn.disabled = draft === undefined;
    submitHint.textContent = draft !== undefined
      ? `SELECTED ${letters[draft]} — CLICK SUBMIT (OR PRESS ENTER) TO CHECK ANSWER`
      : 'SELECT AN OPTION, THEN SUBMIT TO CHECK & LEARN';

    const expBox = document.getElementById('quizExplanation');
    const learnPanel = document.getElementById('quizLearnPanel');

    if (isGraded) {
      const ok = submitted === q.answer;
      expBox.classList.remove('hidden');
      expBox.style.borderLeftColor = ok ? 'var(--pass-color)' : 'var(--signal)';
      expBox.innerHTML = `
        <strong>${ok ? '✓ CORRECT!' : `✕ INCORRECT — CORRECT ANSWER IS ${letters[q.answer]}. ${q.options[q.answer]}`}</strong><br>
        ${q.exp}
      `;

      const topic = matchTopicForQuestion(q);
      learnPanel.classList.remove('hidden');
      learnPanel.innerHTML = `
        <div class="learn-head">
          <span class="learn-title">▤ LEARN THE MATERIAL · ${topic.code} ${topic.title}</span>
          <button class="sys-btn sm" id="jumpTopicFromQuizBtn">OPEN FULL DOSSIER →</button>
        </div>
        <div class="learn-body">
          ${topic.sections.map(sec => `
            <h4>${sec.heading}</h4>
            <ul>${sec.bullets.map(b => `<li>${b}</li>`).join('')}</ul>
          `).join('')}
          <div class="learn-trap">${topic.trap}</div>
        </div>
      `;

      document.getElementById('jumpTopicFromQuizBtn').addEventListener('click', () => {
        activeStudyDomain = topic.domain;
        activeTopicId = topic.id;
        renderStudyDomainTabs();
        switchView('study');
      });
    } else {
      expBox.classList.add('hidden');
      learnPanel.classList.add('hidden');
    }

    document.getElementById('prevQBtn').disabled = idx === 0;
    const isLast = idx === quizSession.items.length - 1;
    document.getElementById('nextQBtn').classList.toggle('hidden', isLast);
    document.getElementById('finishExamBtn').classList.toggle('hidden', !isLast && !quizSession.isTimed);

    // Navigator dots show live correct/wrong status
    const dots = document.getElementById('quizNavDots');
    dots.innerHTML = quizSession.items.map((item, i) => {
      const classes = ['nav-dot'];
      const ans = quizSession.answers[i];
      if (i === idx) classes.push('current');
      else if (quizSession.flagged[i]) classes.push('flagged');
      else if (ans !== undefined) classes.push(ans === item.answer ? 'correct-dot' : 'wrong-dot');
      else if (quizSession.selected[i] !== undefined) classes.push('answered');
      return `<button class="${classes.join(' ')}" data-idx="${i}">${i + 1}</button>`;
    }).join('');

    dots.querySelectorAll('.nav-dot').forEach(d => {
      d.addEventListener('click', () => {
        quizSession.index = parseInt(d.dataset.idx, 10);
        renderQuizQuestion();
      });
    });
  }

  function recordQuestionResult(qId, isCorrect) {
    const prev = state.qHistory[qId] || { attempts: 0, correct: false };
    state.qHistory[qId] = { attempts: prev.attempts + 1, correct: isCorrect };
    saveState();
  }

  function finishQuiz() {
    clearInterval(quizTimerHandle);
    let correct = 0;
    const domTotals = {};
    const missedList = [];

    quizSession.items.forEach((q, idx) => {
      let picked = quizSession.answers[idx];
      if (picked === undefined && quizSession.selected[idx] !== undefined) {
        picked = quizSession.selected[idx];
        quizSession.answers[idx] = picked;
        recordQuestionResult(q.id, picked === q.answer);
      } else if (picked === undefined) {
        recordQuestionResult(q.id, false);
      }
      const ok = picked === q.answer;
      if (ok) correct++;
      else missedList.push({ q, picked });

      if (!domTotals[q.domain]) domTotals[q.domain] = { right: 0, total: 0 };
      domTotals[q.domain].total++;
      if (ok) domTotals[q.domain].right++;
    });

    const pct = Math.round((correct / quizSession.items.length) * 100);
    const scaled = Math.round(100 + (correct / quizSession.items.length) * 800);
    const passed = scaled >= 750;
    const isGauntlet = quizSession.mode === 'gauntlet';

    if (isGauntlet) {
      state.gauntletHistory.push({
        date: todayKey(),
        track: state.track,
        scaled,
        pct
      });
      saveState();
    }
    const streak = getConsecutiveGauntletPasses();

    document.getElementById('quizRunner').classList.add('hidden');
    const resEl = document.getElementById('quizResults');
    resEl.classList.remove('hidden');

    const domRows = Object.keys(domTotals).map(dId => {
      const d = DATA.domains.find(x => x.id === dId);
      const t = domTotals[dId];
      const dp = Math.round((t.right / t.total) * 100);
      return `<div class="formula-row"><strong>${d.code} ${d.name}</strong><span>${t.right} / ${t.total} correct (${dp}%)</span></div>`;
    }).join('');

    const letters = ['A', 'B', 'C', 'D'];
    const reviewHtml = missedList.length ? missedList.map(({ q, picked }) => `
      <div class="pbq-card-item">
        <div style="font-weight:600;margin-bottom:6px">${q.stem}</div>
        <div style="font-size:11px;margin-bottom:4px;color:var(--signal)">Your answer: ${picked !== undefined ? letters[picked] + '. ' + q.options[picked] : 'Unanswered'}</div>
        <div style="font-size:11px;margin-bottom:6px;color:var(--pass-color)">Correct answer: ${letters[q.answer]}. ${q.options[q.answer]}</div>
        <div style="font-size:11px;color:var(--ink-muted)">${q.exp}</div>
      </div>
    `).join('') : '<div class="pbq-feedback pass"><strong>100% CLEAN SWEEP!</strong> Zero missed items in this session.</div>';

    resEl.innerHTML = `
      <div class="panel-head">
        <span class="panel-title">EXAMINATION REPORT · ${passed ? 'PASSING SCORE' : 'KEEP DRILLING'}</span>
        <span class="spec-tag ${passed ? 'invert' : 'signal'}">${scaled} / 900</span>
      </div>
      <div class="panel-body">
        <div class="kpi-strip" style="margin-bottom:16px">
          <div class="kpi-cell accent-cell">
            <div class="micro-label">SCALED SCORE</div>
            <div class="kpi-big">${scaled}<span class="kpi-denom">/900</span></div>
            <div class="kpi-foot">${passed ? 'PASS (≥750)' : 'NEEDS 750 TO PASS'}</div>
          </div>
          <div class="kpi-cell">
            <div class="micro-label">RAW ACCURACY</div>
            <div class="kpi-big">${pct}%</div>
            <div class="kpi-foot">${correct} OF ${quizSession.items.length} CORRECT</div>
          </div>
          <div class="kpi-cell">
            <div class="micro-label">MISSED ITEMS</div>
            <div class="kpi-big">${missedList.length}</div>
            <div class="kpi-foot">ADDED TO MISSED QUEUE</div>
          </div>
          <div class="kpi-cell" style="display:flex;flex-direction:column;gap:8px;justify-content:center">
            <button class="sys-btn signal-fill full" id="rerunGauntletBtn">RE-RUN MAIN EXAM →</button>
            <button class="sys-btn full" id="newQuizBtn">CHANGE MODE</button>
          </div>
        </div>
        ${isGauntlet ? `<div class="pbq-feedback ${scaled >= 780 ? 'pass' : 'fail'}" style="margin-bottom:16px"><strong>${scaled >= 780 ? `✓ PASS LOCK PROGRESS: ${streak} / 3 CONSECUTIVE ≥780` : 'MAIN EXAM LOCK RESET — TARGET ≥780/900 FOR SAFE PASS BUFFER'}</strong>${streak >= 3 ? ' — YOU ARE EXAM-READY! BOOK YOUR OFFICIAL SECURITY+ EXAM.' : ' · Missed questions below will automatically reappear first on your next Main Exam run.'}</div>` : ''}
        <div class="micro-label">DOMAIN BREAKDOWN</div>
        <div class="formula-stack" style="margin-bottom:18px">${domRows}</div>
        <div class="micro-label">MISSED QUESTION REVIEW</div>
        ${reviewHtml}
      </div>
    `;

    document.getElementById('rerunGauntletBtn').addEventListener('click', launchMainExam);
    document.getElementById('newQuizBtn').addEventListener('click', () => {
      resEl.classList.add('hidden');
      document.getElementById('quizSetup').classList.remove('hidden');
    });
  }

  // =========================================================================
  // VIEW 5: INTERACTIVE PBQ LABS (4 AUTHENTIC HANDS-ON LABS)
  // =========================================================================
  let activePbq = 'firewall';

  function renderPbqWorkspace() {
    document.querySelectorAll('#pbqTabs .strip-tab').forEach(b =>
      b.classList.toggle('active', b.dataset.pbq === activePbq)
    );
    const ws = document.getElementById('pbqWorkspace');
    if (activePbq === 'firewall') renderPbqFirewall(ws);
    else if (activePbq === 'logs') renderPbqLogs(ws);
    else if (activePbq === 'arch') renderPbqArch(ws);
    else if (activePbq === 'ir') renderPbqIr(ws);
    else if (activePbq === 'crypto') renderPbqCrypto(ws);
    else renderPbqCli(ws);
  }

  // PBQ 1: Firewall ACL Builder
  function renderPbqFirewall(ws) {
    const rules = [
      { id: 'r1', req: '1. Allow public internet users to access the DMZ Web Server over encrypted HTTP only.', src: ['Any (Internet)', 'Admin Jump Box (10.0.5.10)', 'Internal LAN'], dst: ['DMZ Web (172.16.1.10)', 'Internal DB (10.0.2.20)', 'Any'], port: ['TCP 80', 'TCP 443', 'TCP 22', 'TCP 23', 'Any'], act: ['ALLOW', 'DENY'], ans: { src: 'Any (Internet)', dst: 'DMZ Web (172.16.1.10)', port: 'TCP 443', act: 'ALLOW' } },
      { id: 'r2', req: '2. Allow ONLY the Admin Jump Box to administer the DMZ Web Server securely via CLI.', src: ['Any (Internet)', 'Admin Jump Box (10.0.5.10)', 'Internal LAN'], dst: ['DMZ Web (172.16.1.10)', 'Internal DB (10.0.2.20)', 'Any'], port: ['TCP 22', 'TCP 23', 'TCP 3389', 'TCP 443'], act: ['ALLOW', 'DENY'], ans: { src: 'Admin Jump Box (10.0.5.10)', dst: 'DMZ Web (172.16.1.10)', port: 'TCP 22', act: 'ALLOW' } },
      { id: 'r3', req: '3. Explicitly block insecure legacy Telnet traffic from anywhere to anywhere.', src: ['Any (Internet)', 'Admin Jump Box (10.0.5.10)', 'Any'], dst: ['DMZ Web (172.16.1.10)', 'Any'], port: ['TCP 22', 'TCP 23', 'TCP 445', 'UDP 53'], act: ['ALLOW', 'DENY'], ans: { src: 'Any', dst: 'Any', port: 'TCP 23', act: 'DENY' } },
      { id: 'r4', req: '4. Allow the DMZ Web Server to query the Internal MySQL Database server only.', src: ['Any (Internet)', 'DMZ Web (172.16.1.10)', 'Internal LAN'], dst: ['Internal DB (10.0.2.20)', 'DMZ Web (172.16.1.10)', 'Any'], port: ['TCP 3306', 'TCP 445', 'TCP 80', 'TCP 1433'], act: ['ALLOW', 'DENY'], ans: { src: 'DMZ Web (172.16.1.10)', dst: 'Internal DB (10.0.2.20)', port: 'TCP 3306', act: 'ALLOW' } },
      { id: 'r5', req: '5. Enforce least privilege at the bottom of the ACL (Implicit Deny / Cleanup Rule).', src: ['Any', 'Internal LAN', 'DMZ Web (172.16.1.10)'], dst: ['Any', 'Internal DB (10.0.2.20)'], port: ['Any', 'TCP 443', 'TCP 22'], act: ['ALLOW', 'DENY'], ans: { src: 'Any', dst: 'Any', port: 'Any', act: 'DENY' } }
    ];

    ws.innerHTML = `
      <div class="pbq-scenario">
        <strong>SCENARIO — PERIMETER FIREWALL ACL CONFIGURATION:</strong> Configure the 5 ordered firewall rules below to satisfy corporate least-privilege policy. Remember: top-down evaluation, encrypted protocols only, and explicit cleanup rule at the bottom.
      </div>
      <div class="pbq-body">
        <table class="pbq-table">
          <thead>
            <tr><th>Policy Requirement</th><th>Source</th><th>Destination</th><th>Port</th><th>Action</th></tr>
          </thead>
          <tbody>
            ${rules.map(r => `
              <tr>
                <td>${r.req}</td>
                <td><select class="sys-input full" data-f="${r.id}-src"><option value="">-- Select --</option>${r.src.map(o => `<option>${o}</option>`).join('')}</select></td>
                <td><select class="sys-input full" data-f="${r.id}-dst"><option value="">-- Select --</option>${r.dst.map(o => `<option>${o}</option>`).join('')}</select></td>
                <td><select class="sys-input full" data-f="${r.id}-port"><option value="">-- Select --</option>${r.port.map(o => `<option>${o}</option>`).join('')}</select></td>
                <td><select class="sys-input full" data-f="${r.id}-act"><option value="">-- Select --</option>${r.act.map(o => `<option>${o}</option>`).join('')}</select></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <button class="sys-btn invert" id="gradePbqBtn">GRADE FIREWALL ACL →</button>
        <div id="pbqResult"></div>
      </div>
    `;

    document.getElementById('gradePbqBtn').addEventListener('click', () => {
      let score = 0;
      const details = [];
      rules.forEach((r, idx) => {
        const s = ws.querySelector(`[data-f="${r.id}-src"]`).value;
        const d = ws.querySelector(`[data-f="${r.id}-dst"]`).value;
        const p = ws.querySelector(`[data-f="${r.id}-port"]`).value;
        const a = ws.querySelector(`[data-f="${r.id}-act"]`).value;
        const ok = s === r.ans.src && d === r.ans.dst && p === r.ans.port && a === r.ans.act;
        if (ok) score++;
        else details.push(`Rule ${idx + 1} expected: ${r.ans.src} → ${r.ans.dst} on ${r.ans.port} [${r.ans.act}]`);
      });
      const pass = score === rules.length;
      if (pass) { state.pbqPassed.firewall = true; saveState(); }
      document.getElementById('pbqResult').innerHTML = `
        <div class="pbq-feedback ${pass ? 'pass' : 'fail'}">
          <strong>${pass ? '✓ PBQ 01 PASSED (5/5)' : `✕ ${score}/5 RULES CORRECT`}</strong>
          ${details.length ? '<br>' + details.join('<br>') : '<br>Clean least-privilege ACL with HTTPS (443), SSH Jump Box (22), Telnet blocked (23), MySQL (3306), and Any/Any DENY.'}
        </div>
      `;
    });
  }

  // PBQ 2: SOC Log Triage
  function renderPbqLogs(ws) {
    const cases = [
      {
        id: 'l1',
        log: `2026-12-03 02:14:09 198.51.100.44 GET /products?id=12%27%20OR%201%3D1%20UNION%20SELECT%20user,pass%20FROM%20accounts-- 200 OK`,
        attackAns: 'SQL Injection (SQLi)',
        fixAns: 'Implement parameterized queries / prepared statements'
      },
      {
        id: 'l2',
        log: `2026-12-03 02:15:31 203.0.113.77 GET /download?file=../../../../etc/passwd HTTP/1.1 200 OK`,
        attackAns: 'Directory / Path Traversal',
        fixAns: 'Validate/canonicalize file paths & restrict root directory'
      },
      {
        id: 'l3',
        log: `Dec 03 02:18:01 dc01 auth: Failed password for jsmith from 185.220.101.9 (pass: Winter2026!)\nDec 03 02:18:03 dc01 auth: Failed password for mgarcia from 185.220.101.9 (pass: Winter2026!)\nDec 03 02:18:05 dc01 auth: Failed password for rchen from 185.220.101.9 (pass: Winter2026!)`,
        attackAns: 'Password Spraying',
        fixAns: 'Enforce MFA, block source IP & monitor smart lockout'
      },
      {
        id: 'l4',
        log: `2026-12-03 02:22:14 dns01 query: 4a7f9c2e1b88a019d3e4.exfil.bad-actor.xyz TXT IN from 10.0.4.55 (412 queries/min)`,
        attackAns: 'DNS Tunneling / Exfiltration',
        fixAns: 'Isolate host 10.0.4.55, sinkhole malicious domain & inspect DNS'
      }
    ];
    const attacks = ['SQL Injection (SQLi)', 'Directory / Path Traversal', 'Password Spraying', 'DNS Tunneling / Exfiltration', 'Cross-Site Request Forgery (CSRF)'];
    const fixes = [
      'Implement parameterized queries / prepared statements',
      'Validate/canonicalize file paths & restrict root directory',
      'Enforce MFA, block source IP & monitor smart lockout',
      'Isolate host 10.0.4.55, sinkhole malicious domain & inspect DNS',
      'Disable TLS 1.3 on the load balancer'
    ];

    ws.innerHTML = `
      <div class="pbq-scenario">
        <strong>SCENARIO — SOC SIEM LOG TRIAGE:</strong> Analyze each raw log snippet collected by your SIEM. Identify BOTH the exact attack pattern and the BEST immediate remediation.
      </div>
      <div class="pbq-body">
        ${cases.map((c, i) => `
          <div class="pbq-card-item">
            <div class="micro-label">LOG EVENT 0${i + 1}</div>
            <pre class="log-snippet">${c.log}</pre>
            <div class="pbq-select-row">
              <div>
                <label class="micro-label">ATTACK TYPE</label>
                <select class="sys-input full" data-l="${c.id}-atk"><option value="">-- Identify Attack --</option>${attacks.map(a => `<option>${a}</option>`).join('')}</select>
              </div>
              <div>
                <label class="micro-label">BEST REMEDIATION</label>
                <select class="sys-input full" data-l="${c.id}-fix"><option value="">-- Select Remediation --</option>${fixes.map(f => `<option>${f}</option>`).join('')}</select>
              </div>
            </div>
          </div>
        `).join('')}
        <button class="sys-btn invert" id="gradeLogsBtn">GRADE LOG TRIAGE →</button>
        <div id="pbqResult"></div>
      </div>
    `;

    document.getElementById('gradeLogsBtn').addEventListener('click', () => {
      let score = 0;
      const misses = [];
      cases.forEach((c, i) => {
        const atk = ws.querySelector(`[data-l="${c.id}-atk"]`).value;
        const fix = ws.querySelector(`[data-l="${c.id}-fix"]`).value;
        if (atk === c.attackAns && fix === c.fixAns) score++;
        else misses.push(`Event 0${i + 1}: ${c.attackAns} → ${c.fixAns}`);
      });
      const pass = score === cases.length;
      if (pass) { state.pbqPassed.logs = true; saveState(); }
      document.getElementById('pbqResult').innerHTML = `
        <div class="pbq-feedback ${pass ? 'pass' : 'fail'}">
          <strong>${pass ? '✓ PBQ 02 PASSED (4/4)' : `✕ ${score}/4 EVENTS CORRECT`}</strong>
          ${misses.length ? '<br>' + misses.join('<br>') : '<br>Spot-on SOC triage across SQLi, Path Traversal, Password Spraying, and DNS Exfiltration.'}
        </div>
      `;
    });
  }

  // PBQ 3: Network Zone Architecture
  function renderPbqArch(ws) {
    const assets = [
      { id: 'a1', name: 'Web Application Firewall (WAF) & Public Web Server', zone: 'DMZ / Screened Subnet' },
      { id: 'a2', name: 'Customer PostgreSQL Production Database', zone: 'Internal Protected LAN' },
      { id: 'a3', name: 'Hardened SSH/RDP Admin Jump Server (Bastion)', zone: 'Management VLAN' },
      { id: 'a4', name: 'Legacy Water Pump SCADA PLC Controllers', zone: 'Air-Gapped / Segmented OT Zone' },
      { id: 'a5', name: 'Decoy Server Attracting External Scanners (Honeypot)', zone: 'DMZ / Screened Subnet' },
      { id: 'a6', name: 'Active Directory Domain Controller & Root CA', zone: 'Internal Protected LAN' }
    ];
    const zones = ['DMZ / Screened Subnet', 'Internal Protected LAN', 'Management VLAN', 'Air-Gapped / Segmented OT Zone'];

    ws.innerHTML = `
      <div class="pbq-scenario">
        <strong>SCENARIO — SECURE NETWORK SEGMENTATION:</strong> Assign each enterprise asset to the correct security zone to minimize attack surface and enforce defense in depth.
      </div>
      <div class="pbq-body">
        <table class="pbq-table">
          <thead><tr><th>Enterprise Asset / Appliance</th><th>Target Security Zone</th></tr></thead>
          <tbody>
            ${assets.map(a => `
              <tr>
                <td><strong>${a.name}</strong></td>
                <td><select class="sys-input full" data-a="${a.id}"><option value="">-- Assign Zone --</option>${zones.map(z => `<option>${z}</option>`).join('')}</select></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <button class="sys-btn invert" id="gradeArchBtn">VALIDATE ARCHITECTURE →</button>
        <div id="pbqResult"></div>
      </div>
    `;

    document.getElementById('gradeArchBtn').addEventListener('click', () => {
      let score = 0;
      const misses = [];
      assets.forEach(a => {
        const val = ws.querySelector(`[data-a="${a.id}"]`).value;
        if (val === a.zone) score++;
        else misses.push(`${a.name} belongs in: ${a.zone}`);
      });
      const pass = score === assets.length;
      if (pass) { state.pbqPassed.arch = true; saveState(); }
      document.getElementById('pbqResult').innerHTML = `
        <div class="pbq-feedback ${pass ? 'pass' : 'fail'}">
          <strong>${pass ? '✓ PBQ 03 PASSED (6/6)' : `✕ ${score}/6 ASSETS PLACED CORRECTLY`}</strong>
          ${misses.length ? '<br>' + misses.join('<br>') : '<br>Textbook defense-in-depth zoning across DMZ, Internal LAN, Management VLAN, and OT.'}
        </div>
      `;
    });
  }

  // PBQ 4: Incident Response Lifecycle + Control Classification
  function renderPbqIr(ws) {
    const actions = [
      { id: 'ir1', text: 'Conduct tabletop exercises, build jump kits, and document escalation contacts.', phase: '1. Preparation' },
      { id: 'ir2', text: 'Triage SIEM alerts and confirm IOCs match active C2 beaconing.', phase: '2. Detection & Analysis' },
      { id: 'ir3', text: 'Network-isolate the infected endpoint via EDR while keeping RAM intact.', phase: '3. Containment' },
      { id: 'ir4', text: 'Reimage the compromised host, patch the zero-day, and rotate stolen keys.', phase: '4. Eradication' },
      { id: 'ir5', text: 'Restore verified clean backups into production under heightened monitoring.', phase: '5. Recovery' },
      { id: 'ir6', text: 'Hold a blameless post-mortem and update SOC playbooks to prevent recurrence.', phase: '6. Lessons Learned' }
    ];
    const phases = ['1. Preparation', '2. Detection & Analysis', '3. Containment', '4. Eradication', '5. Recovery', '6. Lessons Learned'];

    const controls = [
      { id: 'c1', text: 'Concrete bollards blocking vehicle entry to lobby', ans: 'Physical · Preventive' },
      { id: 'c2', text: 'Login banner stating "Unauthorized access will be prosecuted"', ans: 'Administrative · Deterrent' },
      { id: 'c3', text: 'SIEM alerting on 50 failed admin logins in 1 minute', ans: 'Technical · Detective' },
      { id: 'c4', text: 'VLAN isolation for an unpatchable legacy X-ray workstation', ans: 'Technical · Compensating' }
    ];
    const ctrlOpts = ['Physical · Preventive', 'Administrative · Deterrent', 'Technical · Detective', 'Technical · Compensating', 'Physical · Corrective'];

    ws.innerHTML = `
      <div class="pbq-scenario">
        <strong>SCENARIO — INCIDENT RESPONSE PHASES &amp; CONTROL MATRIX:</strong> Match each SOC action to its exact NIST/CompTIA IR phase (Part A) and classify each security control by Category × Type (Part B).
      </div>
      <div class="pbq-body">
        <div class="micro-label">PART A — INCIDENT RESPONSE LIFECYCLE (PICERL)</div>
        <table class="pbq-table">
          <thead><tr><th>Responder Activity</th><th>IR Phase</th></tr></thead>
          <tbody>
            ${shuffleArr(actions).map(a => `
              <tr>
                <td>${a.text}</td>
                <td><select class="sys-input full" data-ir="${a.id}"><option value="">-- Select Phase --</option>${phases.map(p => `<option>${p}</option>`).join('')}</select></td>
              </tr>
            `).join('')}
          </tbody>
        </table>

        <div class="micro-label">PART B — SECURITY CONTROL CLASSIFICATION</div>
        <table class="pbq-table">
          <thead><tr><th>Control Implementation</th><th>Category · Functional Type</th></tr></thead>
          <tbody>
            ${controls.map(c => `
              <tr>
                <td>${c.text}</td>
                <td><select class="sys-input full" data-ctrl="${c.id}"><option value="">-- Classify Control --</option>${ctrlOpts.map(o => `<option>${o}</option>`).join('')}</select></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <button class="sys-btn invert" id="gradeIrBtn">GRADE IR &amp; CONTROLS →</button>
        <div id="pbqResult"></div>
      </div>
    `;

    document.getElementById('gradeIrBtn').addEventListener('click', () => {
      let score = 0;
      const total = actions.length + controls.length;
      const misses = [];
      actions.forEach(a => {
        if (ws.querySelector(`[data-ir="${a.id}"]`).value === a.phase) score++;
        else misses.push(`"${a.text.slice(0, 42)}..." → ${a.phase}`);
      });
      controls.forEach(c => {
        if (ws.querySelector(`[data-ctrl="${c.id}"]`).value === c.ans) score++;
        else misses.push(`"${c.text}" → ${c.ans}`);
      });
      const pass = score === total;
      if (pass) { state.pbqPassed.ir = true; saveState(); }
      document.getElementById('pbqResult').innerHTML = `
        <div class="pbq-feedback ${pass ? 'pass' : 'fail'}">
          <strong>${pass ? `✓ PBQ 04 PASSED (${score}/${total})` : `✕ ${score}/${total} CORRECT`}</strong>
          ${misses.length ? '<br>' + misses.join('<br>') : '<br>Perfect mastery of PICERL phases and security control classification.'}
        </div>
      `;
    });
  }

  // PBQ 5: PKI & Cryptography Architecture Matrix
  function renderPbqCrypto(ws) {
    const reqs = [
      { id: 'cr1', desc: 'Fast bulk encryption of sensitive database volumes with built-in authenticated integrity.', ans: 'AES-256-GCM (Symmetric AEAD)' },
      { id: 'cr2', desc: 'Ensure stolen server private keys next year cannot decrypt TLS sessions recorded today.', ans: 'ECDHE (Perfect Forward Secrecy)' },
      { id: 'cr3', desc: 'Store user passwords safely against BOTH precomputed rainbow tables and GPU cracking rigs.', ans: 'Argon2id + Unique Random Salt' },
      { id: 'cr4', desc: 'Hardware appliance to protect an enterprise Root CA private key and accelerate signing.', ans: 'Hardware Security Module (HSM)' },
      { id: 'cr5', desc: 'Eliminate browser-to-CA latency and preserve privacy when validating TLS certificate revocation.', ans: 'OCSP Stapling' },
      { id: 'cr6', desc: 'Export a wildcard TLS certificate AND its matching private key together to a new load balancer.', ans: 'PKCS#12 (.PFX / .P12)' }
    ];
    const opts = [
      'AES-256-GCM (Symmetric AEAD)',
      'ECDHE (Perfect Forward Secrecy)',
      'Argon2id + Unique Random Salt',
      'Hardware Security Module (HSM)',
      'OCSP Stapling',
      'PKCS#12 (.PFX / .P12)',
      'AES-128-ECB',
      'MD5 Hash'
    ];

    ws.innerHTML = `
      <div class="pbq-scenario">
        <strong>SCENARIO — ENTERPRISE PKI &amp; CRYPTOGRAPHY DEPLOYMENT:</strong> Select the exact cryptographic algorithm, protocol, or certificate format that fulfills each engineering requirement.
      </div>
      <div class="pbq-body">
        <table class="pbq-table">
          <thead><tr><th>Security Requirement</th><th>Best Cryptographic Solution</th></tr></thead>
          <tbody>
            ${reqs.map(r => `
              <tr>
                <td>${r.desc}</td>
                <td><select class="sys-input full" data-cr="${r.id}"><option value="">-- Select Mechanism --</option>${opts.map(o => `<option>${o}</option>`).join('')}</select></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <button class="sys-btn invert" id="gradeCryptoBtn">GRADE PKI &amp; CRYPTO LAB →</button>
        <div id="pbqResult"></div>
      </div>
    `;

    document.getElementById('gradeCryptoBtn').addEventListener('click', () => {
      let score = 0;
      const misses = [];
      reqs.forEach(r => {
        if (ws.querySelector(`[data-cr="${r.id}"]`).value === r.ans) score++;
        else misses.push(`${r.desc.slice(0, 48)}... → ${r.ans}`);
      });
      const pass = score === reqs.length;
      if (pass) { state.pbqPassed.crypto = true; saveState(); }
      document.getElementById('pbqResult').innerHTML = `
        <div class="pbq-feedback ${pass ? 'pass' : 'fail'}">
          <strong>${pass ? '✓ PBQ 05 PASSED (6/6)' : `✕ ${score}/6 CORRECT`}</strong>
          ${misses.length ? '<br>' + misses.join('<br>') : '<br>Locked down: AES-GCM, ECDHE PFS, Argon2id+Salt, HSM, OCSP Stapling, and PKCS#12.'}
        </div>
      `;
    });
  }

  // PBQ 6: CLI Output & Network Forensics Lab
  function renderPbqCli(ws) {
    const items = [
      {
        id: 'cli1',
        cmd: `$ nmap -sS -sV 172.16.1.10\nPORT     STATE SERVICE VERSION\n22/tcp   open  ssh     OpenSSH 9.3\n23/tcp   open  telnet  Linux telnetd\n443/tcp  open  https   nginx 1.26\n445/tcp  open  smb     Samba 4.17`,
        findingAns: 'Insecure cleartext Telnet (23) and SMB (445) exposed on DMZ host',
        actionAns: 'Disable telnetd & block TCP 23 and 445 on the perimeter firewall'
      },
      {
        id: 'cli2',
        cmd: `C:\\> netstat -ano | findstr ESTABLISHED\n  TCP  10.0.4.22:51904   185.220.101.44:4444   ESTABLISHED   4812`,
        findingAns: 'Active suspicious outbound reverse shell / C2 channel on port 4444 (PID 4812)',
        actionAns: 'Inspect PID 4812 binary, capture RAM if needed & network-isolate host via EDR'
      },
      {
        id: 'cli3',
        cmd: `$ dig TXT company.com +short\n"v=spf1 ip4:203.0.113.10 +all"`,
        findingAns: 'Misconfigured SPF record using "+all" (authorizes ANY server to spoof email)',
        actionAns: 'Change "+all" to "-all" (hard fail) and enforce DKIM + DMARC policy'
      },
      {
        id: 'cli4',
        cmd: `$ openssl s_client -connect portal.company.com:443\nverify error:num=10:certificate has expired\nnotAfter=Aug 14 23:59:59 2025 GMT`,
        findingAns: 'Expired TLS/X.509 certificate causing browser trust failures',
        actionAns: 'Generate CSR, renew/install valid CA-signed cert & enable automated renewal alerts'
      }
    ];
    const findings = [
      'Insecure cleartext Telnet (23) and SMB (445) exposed on DMZ host',
      'Active suspicious outbound reverse shell / C2 channel on port 4444 (PID 4812)',
      'Misconfigured SPF record using "+all" (authorizes ANY server to spoof email)',
      'Expired TLS/X.509 certificate causing browser trust failures',
      'Normal encrypted NTP time synchronization'
    ];
    const actions = [
      'Disable telnetd & block TCP 23 and 445 on the perimeter firewall',
      'Inspect PID 4812 binary, capture RAM if needed & network-isolate host via EDR',
      'Change "+all" to "-all" (hard fail) and enforce DKIM + DMARC policy',
      'Generate CSR, renew/install valid CA-signed cert & enable automated renewal alerts',
      'Degauss the server SSD immediately'
    ];

    ws.innerHTML = `
      <div class="pbq-scenario">
        <strong>SCENARIO — CLI OUTPUT &amp; FORENSICS DIAGNOSIS:</strong> Review each terminal output from <code>nmap</code>, <code>netstat</code>, <code>dig</code>, and <code>openssl</code>. Identify the exact security finding and the BEST corrective action.
      </div>
      <div class="pbq-body">
        ${items.map((it, i) => `
          <div class="pbq-card-item">
            <div class="micro-label">TERMINAL CAPTURE 0${i + 1}</div>
            <pre class="log-snippet">${it.cmd}</pre>
            <div class="pbq-select-row">
              <div>
                <label class="micro-label">SECURITY FINDING</label>
                <select class="sys-input full" data-cli="${it.id}-f"><option value="">-- Diagnose Finding --</option>${findings.map(f => `<option>${f}</option>`).join('')}</select>
              </div>
              <div>
                <label class="micro-label">CORRECTIVE ACTION</label>
                <select class="sys-input full" data-cli="${it.id}-a"><option value="">-- Select Remediation --</option>${actions.map(a => `<option>${a}</option>`).join('')}</select>
              </div>
            </div>
          </div>
        `).join('')}
        <button class="sys-btn invert" id="gradeCliBtn">GRADE CLI FORENSICS →</button>
        <div id="pbqResult"></div>
      </div>
    `;

    document.getElementById('gradeCliBtn').addEventListener('click', () => {
      let score = 0;
      const misses = [];
      items.forEach((it, i) => {
        const f = ws.querySelector(`[data-cli="${it.id}-f"]`).value;
        const a = ws.querySelector(`[data-cli="${it.id}-a"]`).value;
        if (f === it.findingAns && a === it.actionAns) score++;
        else misses.push(`Capture 0${i + 1}: ${it.findingAns} → ${it.actionAns}`);
      });
      const pass = score === items.length;
      if (pass) { state.pbqPassed.cli = true; saveState(); }
      document.getElementById('pbqResult').innerHTML = `
        <div class="pbq-feedback ${pass ? 'pass' : 'fail'}">
          <strong>${pass ? '✓ PBQ 06 PASSED (4/4)' : `✕ ${score}/4 CAPTURES CORRECT`}</strong>
          ${misses.length ? '<br>' + misses.join('<br>') : '<br>Strong command-line diagnostic mastery across nmap, netstat, dig, and openssl.'}
        </div>
      `;
    });
  }

  // =========================================================================
  // QUANTITATIVE RISK MATH LAB (SLE / ALE / COST-BENEFIT)
  // =========================================================================
  let currentRiskProblem = null;

  function updateRiskCalc() {
    const av = parseFloat(document.getElementById('riskAv').value) || 0;
    const efPct = parseFloat(document.getElementById('riskEf').value) || 0;
    const aro = parseFloat(document.getElementById('riskAro').value) || 0;
    const cost = parseFloat(document.getElementById('riskCost').value) || 0;
    const sle = Math.round(av * (efPct / 100));
    const ale = Math.round(sle * aro);
    const worthIt = cost < ale;
    const out = document.getElementById('riskCalcOutput');
    if (!out) return;
    out.innerHTML = `
      <div><strong>SLE = AV × EF:</strong> $${av.toLocaleString()} × ${(efPct / 100).toFixed(2)} = <strong>$${sle.toLocaleString()}</strong></div>
      <div><strong>ALE = SLE × ARO:</strong> $${sle.toLocaleString()} × ${aro} = <strong style="color:var(--sel-color)">$${ale.toLocaleString()} / yr</strong></div>
      <div><strong>DECISION:</strong> Control costs $${cost.toLocaleString()}/yr → <strong style="color:${worthIt ? 'var(--pass-color)' : 'var(--signal)'}">${worthIt ? 'IMPLEMENT CONTROL (SAVES $' + (ale - cost).toLocaleString() + '/YR)' : 'DO NOT BUY — CONSIDER RISK ACCEPTANCE'}</strong></div>
    `;
  }

  function generateRiskProblem() {
    const avs = [50000, 80000, 100000, 120000, 200000, 250000, 400000];
    const efs = [20, 25, 30, 40, 50, 75];
    const aros = [
      { label: 'once every 4 years (ARO = 0.25)', val: 0.25 },
      { label: 'once every 2 years (ARO = 0.5)', val: 0.5 },
      { label: 'once per year (ARO = 1)', val: 1 },
      { label: 'twice per year (ARO = 2)', val: 2 },
      { label: 'three times per year (ARO = 3)', val: 3 }
    ];
    const av = avs[Math.floor(Math.random() * avs.length)];
    const ef = efs[Math.floor(Math.random() * efs.length)];
    const aro = aros[Math.floor(Math.random() * aros.length)];
    const sle = Math.round(av * (ef / 100));
    const ale = Math.round(sle * aro.val);
    currentRiskProblem = { av, ef, aro, sle, ale };

    document.getElementById('riskProblemText').innerHTML =
      `An enterprise database is valued at <strong>$${av.toLocaleString()}</strong>. A ransomware outage causes a <strong>${ef}%</strong> Exposure Factor and is expected to occur <strong>${aro.label}</strong>. What is the <strong>Annualized Loss Expectancy (ALE)</strong>?`;
    document.getElementById('riskProblemActions').classList.remove('hidden');
    document.getElementById('riskAnswerInput').value = '';
    document.getElementById('riskProblemFeedback').innerHTML = '';
    document.getElementById('riskAnswerInput').focus();
  }

  function checkRiskAnswer() {
    if (!currentRiskProblem) return;
    const guess = parseFloat(document.getElementById('riskAnswerInput').value);
    const ok = Math.abs(guess - currentRiskProblem.ale) < 1;
    const fb = document.getElementById('riskProblemFeedback');
    fb.innerHTML = `
      <div class="pbq-feedback ${ok ? 'pass' : 'fail'}" style="margin-top:4px;padding:9px 11px;">
        <strong>${ok ? '✓ EXACT!' : `✕ EXPECTED $${currentRiskProblem.ale.toLocaleString()}`}</strong><br>
        SLE = $${currentRiskProblem.av.toLocaleString()} × ${(currentRiskProblem.ef / 100).toFixed(2)} = $${currentRiskProblem.sle.toLocaleString()} → ALE = $${currentRiskProblem.sle.toLocaleString()} × ${currentRiskProblem.aro.val} = <strong>$${currentRiskProblem.ale.toLocaleString()}</strong>
      </div>
    `;
  }

  // =========================================================================
  // VIEW 7: EXAM-MORNING CRAM SHEET
  // =========================================================================
  function renderCramSheet() {
    const wrap = document.getElementById('cramContent');
    if (!wrap) return;
    const savedQs = state.cramIds
      .map(id => DATA.questions.find(q => q.id === id))
      .filter(Boolean);

    if (!savedQs.length) {
      wrap.innerHTML = `
        <div class="panel">
          <div class="panel-body">
            <p style="color:var(--ink-muted);margin-bottom:10px;">Your Exam-Morning Cram Sheet is empty. Click <strong>[☆ CRAM]</strong> on any tricky question during a quiz, or click <strong>IMPORT ALL MISSED QUESTIONS</strong> above to populate it automatically.</p>
          </div>
        </div>
      `;
      return;
    }

    const letters = ['A', 'B', 'C', 'D'];
    wrap.innerHTML = savedQs.map((q, idx) => {
      const dom = DATA.domains.find(d => d.id === q.domain);
      const topic = matchTopicForQuestion(q);
      return `
        <div class="cram-card">
          <div class="cram-card-head">
            <div>
              <span class="spec-tag invert">CRAM #${String(idx + 1).padStart(2, '0')}</span>
              <span class="spec-tag">DOMAIN ${dom.code}</span>
              <span class="spec-tag ghost">${topic.code} ${topic.title}</span>
            </div>
            <button class="sys-btn sm signal-outline" data-remove-cram="${q.id}">REMOVE</button>
          </div>
          <div class="cram-card-body">
            <div style="font-weight:700;margin-bottom:8px;">${q.stem}</div>
            <div style="color:var(--pass-color);font-weight:700;margin-bottom:6px;">✓ ANSWER: ${letters[q.answer]}. ${q.options[q.answer]}</div>
            <div style="color:var(--ink-muted);margin-bottom:8px;">${q.exp}</div>
            <div class="learn-trap">${topic.trap}</div>
          </div>
        </div>
      `;
    }).join('');

    wrap.querySelectorAll('[data-remove-cram]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.cramIds = state.cramIds.filter(id => id !== btn.dataset.removeCram);
        saveState();
        renderCramSheet();
      });
    });
  }

  // =========================================================================
  // VIEW 6: REFERENCE SHEET & 60-SECOND SPEED BLITZ
  // =========================================================================
  function renderReference() {
    const q = (document.getElementById('refSearch').value || '').trim().toLowerCase();

    const tbody = document.querySelector('#portsTable tbody');
    tbody.innerHTML = DATA.ports
      .filter(p => !q || (p.port + ' ' + p.proto + ' ' + p.note).toLowerCase().includes(q))
      .map(p => `<tr><td>${p.port}</td><td><strong>${p.proto}</strong></td><td>${p.transport}</td><td>${p.note}</td></tr>`)
      .join('');

    const acr = document.getElementById('acronymList');
    acr.innerHTML = DATA.acronyms
      .filter(([k, v]) => !q || (k + ' ' + v).toLowerCase().includes(q))
      .map(([k, v]) => `<div class="acronym-row"><span class="acronym-key">${k}</span><span>${v}</span></div>`)
      .join('');

    document.getElementById('drillBest').textContent = state.drillBest;
  }

  let drillTimer = null;
  let drillState = null;

  function startDrill() {
    const type = document.getElementById('drillType').value;
    let bank = [];
    if (type === 'ports' || type === 'mixed') {
      bank = bank.concat(DATA.ports.map(p => ({ prompt: `PORT ${p.port} (${p.transport})`, answer: p.proto })));
    }
    if (type === 'acronyms' || type === 'mixed') {
      bank = bank.concat(DATA.acronyms.map(([k, v]) => ({ prompt: `ACRONYM: ${k}`, answer: v })));
    }

    drillState = { bank, score: 0, timeLeft: 60 };
    document.getElementById('drillArena').classList.remove('hidden');
    document.getElementById('drillScore').textContent = '0';
    document.getElementById('drillTime').textContent = '60S';
    document.getElementById('drillBest').textContent = state.drillBest;

    clearInterval(drillTimer);
    drillTimer = setInterval(() => {
      drillState.timeLeft--;
      document.getElementById('drillTime').textContent = drillState.timeLeft + 'S';
      if (drillState.timeLeft <= 0) {
        clearInterval(drillTimer);
        if (drillState.score > state.drillBest) {
          state.drillBest = drillState.score;
          saveState();
        }
        document.getElementById('drillBest').textContent = state.drillBest;
        document.getElementById('drillPrompt').textContent = `TIME UP — FINAL SCORE: ${drillState.score}`;
        document.getElementById('drillOptions').innerHTML = '';
        showToast(`60s Blitz complete: ${drillState.score} correct!`);
      }
    }, 1000);

    nextDrillItem();
  }

  function nextDrillItem() {
    const target = drillState.bank[Math.floor(Math.random() * drillState.bank.length)];
    const distractors = shuffleArr(drillState.bank.filter(x => x.answer !== target.answer)).slice(0, 3).map(x => x.answer);
    const options = shuffleArr([target.answer].concat(distractors));

    document.getElementById('drillPrompt').textContent = target.prompt;
    const wrap = document.getElementById('drillOptions');
    wrap.innerHTML = options.map(o => `<button class="option-btn" data-ans="${o.replace(/"/g, '&quot;')}">${o}</button>`).join('');

    wrap.querySelectorAll('.option-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (drillState.timeLeft <= 0) return;
        if (btn.dataset.ans === target.answer) {
          drillState.score++;
          document.getElementById('drillScore').textContent = drillState.score;
          nextDrillItem();
        } else {
          btn.classList.add('wrong');
          btn.disabled = true;
        }
      });
    });
  }

  // =========================================================================
  // EVENT WIRING & BOOTSTRAP
  // =========================================================================
  function init() {
    // Theme
    applyTheme(state.theme);
    document.querySelectorAll('#themeToggle .hdr-seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        applyTheme(btn.dataset.themeSet);
        saveState();
      });
    });

    // Track
    applyTrack(state.track);
    document.querySelectorAll('#examTrackToggle .hdr-seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        applyTrack(btn.dataset.track);
        saveState();
        showToast(`Switched exam track to SY0-${btn.dataset.track}`);
      });
    });

    // Nav
    document.querySelectorAll('#navList .hdr-btn').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    document.querySelectorAll('[data-jump]').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.jump));
    });

    // Target Exam Date
    const dateInput = document.getElementById('examDateInput');
    dateInput.value = state.examDate;
    dateInput.addEventListener('change', () => {
      if (dateInput.value) {
        state.examDate = dateInput.value;
        saveState();
      }
    });

    // Main Passing Exam buttons
    document.getElementById('launchMainExamBtn').addEventListener('click', launchMainExam);
    document.getElementById('launchMainExamTopBtn').addEventListener('click', launchMainExam);

    // Weakest Domain Quick Drill
    document.getElementById('quickDrillBtn').addEventListener('click', () => {
      const sorted = DATA.domains.slice().sort((a, b) => getDomainStats(a.id).mastery - getDomainStats(b.id).mastery);
      const weakest = sorted[0];
      document.getElementById('quizDomainSelect').value = weakest.id;
      document.getElementById('quizLengthSelect').value = '10';
      switchView('quiz');
      startQuiz(weakest.id, 'study');
      showToast(`Drilling weakest domain: ${weakest.code} ${weakest.name}`);
    });

    // Study search
    document.getElementById('studySearch').addEventListener('input', renderStudyView);

    // Flashcards
    document.getElementById('fcFilter').addEventListener('change', () => {
      buildFcDeck(false);
      renderFlashcard();
    });
    document.getElementById('fcShuffleBtn').addEventListener('click', () => {
      buildFcDeck(true);
      renderFlashcard();
      showToast('Deck shuffled');
    });
    document.getElementById('flashcard').addEventListener('click', () => {
      document.getElementById('flashcard').classList.toggle('flipped');
    });
    document.querySelectorAll('#fcControls .rate-btn').forEach(btn => {
      btn.addEventListener('click', () => rateFlashcard(parseInt(btn.dataset.rate, 10)));
    });

    // Keyboard shortcuts for flashcards & quiz submit
    document.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (currentView === 'flashcards') {
        if (e.code === 'Space') {
          e.preventDefault();
          document.getElementById('flashcard').classList.toggle('flipped');
        } else if (['1', '2', '3', '4'].includes(e.key)) {
          rateFlashcard(parseInt(e.key, 10));
        }
      } else if (currentView === 'quiz' && quizSession && !document.getElementById('quizRunner').classList.contains('hidden')) {
        const idx = quizSession.index;
        const isGraded = quizSession.answers[idx] !== undefined;
        const keyMap = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 };
        const low = e.key.toLowerCase();
        if (!isGraded && low in keyMap) {
          const optIdx = keyMap[low];
          if (optIdx < quizSession.items[idx].options.length) {
            quizSession.selected[idx] = optIdx;
            renderQuizQuestion();
          }
        } else if (low === 'f') {
          quizSession.flagged[idx] = !quizSession.flagged[idx];
          renderQuizQuestion();
        } else if (e.key === 'ArrowLeft' && idx > 0) {
          quizSession.index--;
          renderQuizQuestion();
        } else if (e.key === 'ArrowRight' && idx < quizSession.items.length - 1) {
          quizSession.index++;
          renderQuizQuestion();
        } else if (e.key === 'Enter') {
          if (!isGraded && quizSession.selected[idx] !== undefined) {
            e.preventDefault();
            submitCurrentAnswer();
          } else if (isGraded && idx < quizSession.items.length - 1) {
            e.preventDefault();
            quizSession.index++;
            renderQuizQuestion();
          }
        }
      }
    });

    // Quiz setup & controls
    document.querySelectorAll('#quizModeGroup .mode-card').forEach(card => {
      card.addEventListener('click', () => {
        quizMode = card.dataset.mode;
        document.querySelectorAll('#quizModeGroup .mode-card').forEach(c => c.classList.toggle('active', c === card));
      });
    });
    document.getElementById('startQuizBtn').addEventListener('click', () => startQuiz());
    document.getElementById('submitAnswerBtn').addEventListener('click', submitCurrentAnswer);
    document.getElementById('pauseTimerBtn').addEventListener('click', () => {
      if (!quizSession) return;
      quizSession.paused = !quizSession.paused;
      const btn = document.getElementById('pauseTimerBtn');
      btn.textContent = quizSession.paused ? '▶ RESUME' : '❚❚ PAUSE';
      btn.classList.toggle('invert', quizSession.paused);
      showToast(quizSession.paused ? 'Timer paused while reading' : 'Timer resumed');
    });
    document.getElementById('cramSaveQBtn').addEventListener('click', () => {
      if (!quizSession) return;
      const q = quizSession.items[quizSession.index];
      if (state.cramIds.includes(q.id)) {
        state.cramIds = state.cramIds.filter(id => id !== q.id);
        showToast('Removed from Cram Sheet');
      } else {
        state.cramIds.push(q.id);
        showToast('Saved to Exam-Morning Cram Sheet');
      }
      saveState();
      renderQuizQuestion();
    });
    document.getElementById('prevQBtn').addEventListener('click', () => {
      if (quizSession.index > 0) { quizSession.index--; renderQuizQuestion(); }
    });
    document.getElementById('nextQBtn').addEventListener('click', () => {
      if (quizSession.index < quizSession.items.length - 1) { quizSession.index++; renderQuizQuestion(); }
    });
    document.getElementById('flagBtn').addEventListener('click', () => {
      quizSession.flagged[quizSession.index] = !quizSession.flagged[quizSession.index];
      renderQuizQuestion();
    });
    document.getElementById('finishExamBtn').addEventListener('click', finishQuiz);
    document.getElementById('quitQuizBtn').addEventListener('click', () => {
      clearInterval(quizTimerHandle);
      document.getElementById('quizRunner').classList.add('hidden');
      document.getElementById('quizSetup').classList.remove('hidden');
    });

    // PBQ tabs
    document.querySelectorAll('#pbqTabs .strip-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        activePbq = tab.dataset.pbq;
        renderPbqWorkspace();
      });
    });

    // Reference, Drill & Risk Lab
    document.getElementById('refSearch').addEventListener('input', renderReference);
    document.getElementById('startDrillBtn').addEventListener('click', startDrill);
    ['riskAv', 'riskEf', 'riskAro', 'riskCost'].forEach(id => {
      document.getElementById(id).addEventListener('input', updateRiskCalc);
    });
    document.getElementById('genRiskProblemBtn').addEventListener('click', generateRiskProblem);
    document.getElementById('checkRiskBtn').addEventListener('click', checkRiskAnswer);
    document.getElementById('riskAnswerInput').addEventListener('keydown', e => {
      if (e.key === 'Enter') checkRiskAnswer();
    });

    // Cram Sheet controls
    document.getElementById('autoPopulateCramBtn').addEventListener('click', () => {
      const missed = getMissedQuestions();
      let added = 0;
      missed.forEach(q => {
        if (!state.cramIds.includes(q.id)) {
          state.cramIds.push(q.id);
          added++;
        }
      });
      saveState();
      renderCramSheet();
      showToast(added ? `Added ${added} missed question${added === 1 ? '' : 's'} to Cram Sheet` : 'All missed questions already in Cram Sheet');
    });
    document.getElementById('printCramBtn').addEventListener('click', () => window.print());

    // Export / Import / Reset
    document.getElementById('exportBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `secplus-progress-${todayKey()}.json`;
      a.click();
      showToast('Progress exported');
    });
    document.getElementById('importInput').addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          state = Object.assign(defaultState(), JSON.parse(reader.result));
          saveState();
          applyTheme(state.theme);
          applyTrack(state.track);
          renderRoadmap();
          showToast('Progress imported');
        } catch (err) {
          showToast('Invalid JSON file');
        }
      };
      reader.readAsText(file);
    });
    document.getElementById('resetBtn').addEventListener('click', () => {
      if (!confirm('Reset all SECPLUS.SYS study progress, flashcards, and quiz history?')) return;
      state = defaultState();
      saveState();
      applyTheme(state.theme);
      applyTrack(state.track);
      renderRoadmap();
      buildFcDeck(false);
      showToast('All progress reset');
    });

    renderRoadmap();
    renderStudyDomainTabs();
    renderReference();
    updateRiskCalc();
    renderCramSheet();
    updateAllMetrics();
  }

  init();
})();
