let questionBank = { theory: [], coding: [] };
let theoryIndex = 0;
let codingIndex = 0;
let pendingDelete = null;

// Edit State for Question Builder
let editingTheoryIndex = null;
let editingCodingIndex = null;
let activeSavedBuilderTab = 'theory';

// Verbal Test State
let verbalTestStarted = false;
let verbalQuestionScored = false;
let verbalScores = {};
let confettiAnimId = null;

// Coding Test Progress State
let codingTestStarted = false;
let codingStatuses = {};

// Coding Timers State
let codingGlobalElapsedMs = 0;
let codingGlobalRunning = false;
let codingGlobalLastTick = null;
let codingQuestionTimers = {};
let codingTimerInterval = null;
let activeCodingTimerKey = null;

function formatDuration(ms) {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds]
    .map(v => String(v).padStart(2, '0'))
    .join(':');
}

function getCodingTimerKey(index = codingIndex) {
  const q = questionBank.coding && questionBank.coding[index];
  return q ? String(q.id || index) : String(index);
}

function getQuestionTimer(key) {
  if (!codingQuestionTimers[key]) {
    codingQuestionTimers[key] = {
      elapsedMs: 0,
      running: false,
      lastTick: null
    };
  }
  return codingQuestionTimers[key];
}

function pauseAllQuestionStopwatches() {
  const now = Date.now();
  Object.values(codingQuestionTimers).forEach(t => {
    if (t.running && t.lastTick) {
      t.elapsedMs += now - t.lastTick;
    }
    t.running = false;
    t.lastTick = null;
  });
}

function ensureCodingTimerLoop() {
  if (codingTimerInterval) return;
  codingTimerInterval = setInterval(() => {
    const now = Date.now();

    if (codingGlobalRunning && codingGlobalLastTick) {
      codingGlobalElapsedMs += now - codingGlobalLastTick;
      codingGlobalLastTick = now;
    }

    const key = getCodingTimerKey();
    const qTimer = getQuestionTimer(key);
    if (qTimer.running && qTimer.lastTick) {
      qTimer.elapsedMs += now - qTimer.lastTick;
      qTimer.lastTick = now;
    }

    updateCodingTimerUI();
  }, 250);
}

function updateCodingTimerUI() {
  const globalDisplay = document.getElementById('coding-global-timer-display');
  const globalToggleBtn = document.getElementById('btn-global-timer-toggle');
  if (globalDisplay) {
    globalDisplay.innerText = formatDuration(codingGlobalElapsedMs);
  }
  if (globalToggleBtn) {
    globalToggleBtn.innerText = codingGlobalRunning ? '⏸ Pause' : '▶ Resume';
  }

  const key = getCodingTimerKey();
  const qTimer = getQuestionTimer(key);
  const qDisplay = document.getElementById('coding-question-timer-display');
  const qStartBtn = document.getElementById('btn-q-timer-start');
  const qStopBtn = document.getElementById('btn-q-timer-stop');

  if (qDisplay) {
    qDisplay.innerText = formatDuration(qTimer.elapsedMs);
  }
  if (qStartBtn) {
    qStartBtn.disabled = qTimer.running;
  }
  if (qStopBtn) {
    qStopBtn.disabled = !qTimer.running;
  }
}

function toggleGlobalCodingTimer() {
  const now = Date.now();
  if (codingGlobalRunning) {
    if (codingGlobalLastTick) {
      codingGlobalElapsedMs += now - codingGlobalLastTick;
    }
    codingGlobalRunning = false;
    codingGlobalLastTick = null;
    pauseAllQuestionStopwatches();
  } else {
    codingGlobalRunning = true;
    codingGlobalLastTick = now;
    ensureCodingTimerLoop();
  }
  updateCodingTimerUI();
  renderCodingSidebar();
}

function resetGlobalCodingTimer() {
  codingGlobalElapsedMs = 0;
  codingGlobalLastTick = codingGlobalRunning ? Date.now() : null;
  updateCodingTimerUI();
}

function startQuestionStopwatch() {
  const now = Date.now();
  if (!codingGlobalRunning) {
    codingGlobalRunning = true;
    codingGlobalLastTick = now;
  }
  pauseAllQuestionStopwatches();
  const key = getCodingTimerKey();
  const qTimer = getQuestionTimer(key);
  qTimer.running = true;
  qTimer.lastTick = now;
  activeCodingTimerKey = key;
  ensureCodingTimerLoop();
  updateCodingTimerUI();
  renderCodingSidebar();
}

function stopQuestionStopwatch() {
  const now = Date.now();
  const key = getCodingTimerKey();
  const qTimer = getQuestionTimer(key);
  if (qTimer.running && qTimer.lastTick) {
    qTimer.elapsedMs += now - qTimer.lastTick;
  }
  qTimer.running = false;
  qTimer.lastTick = null;
  updateCodingTimerUI();
  renderCodingSidebar();
}

function resetQuestionStopwatch() {
  const key = getCodingTimerKey();
  codingQuestionTimers[key] = {
    elapsedMs: 0,
    running: false,
    lastTick: null
  };
  updateCodingTimerUI();
  renderCodingSidebar();
}

// Reliable TTS Playback State
let activeUtterance = null;
let speechSessionId = 0;
let isSpeechPaused = false;
let fullSpeechText = '';
let speechCharIndex = 0;

// Native Main-Process Recording State
let isRecording = false;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ==========================================
// SIDEBAR & UNIFIED SAVED QUESTIONS LAYOUT
// ==========================================
function injectSidebarStylesAndContainers() {
  if (!document.getElementById('dynamic-sidebar-styles')) {
    const style = document.createElement('style');
    style.id = 'dynamic-sidebar-styles';
    style.textContent = `
      .split-view-layout {
        display: flex;
        gap: 20px;
        align-items: flex-start;
      }
      .question-sidebar {
        width: 270px;
        flex-shrink: 0;
        background: rgba(15, 23, 42, 0.75);
        border: 1px solid rgba(148, 163, 184, 0.2);
        border-radius: 12px;
        padding: 14px;
        max-height: calc(100vh - 150px);
        overflow-y: auto;
        position: sticky;
        top: 16px;
      }
      .question-sidebar-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding-bottom: 10px;
        margin-bottom: 10px;
        border-bottom: 1px solid rgba(148, 163, 184, 0.15);
        font-size: 14px;
        font-weight: 700;
        color: #f8fafc;
      }
      .question-sidebar-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .sidebar-q-item {
        text-align: left;
        width: 100%;
        background: rgba(30, 41, 59, 0.65);
        border: 1px solid rgba(148, 163, 184, 0.15);
        border-radius: 8px;
        padding: 10px 12px;
        color: #e2e8f0;
        cursor: pointer;
        transition: all 0.15s ease;
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .sidebar-q-item:hover {
        background: rgba(51, 65, 85, 0.85);
        border-color: rgba(96, 165, 250, 0.5);
      }
      .sidebar-q-item.active {
        background: rgba(37, 99, 235, 0.22);
        border-color: #3b82f6;
        box-shadow: 0 0 0 1px rgba(59, 130, 246, 0.4);
      }
      .sidebar-q-top {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 6px;
        font-size: 11px;
      }
      .sidebar-q-num {
        font-weight: 700;
        color: #93c5fd;
      }
      .sidebar-q-title {
        font-size: 13px;
        line-height: 1.35;
        color: #f1f5f9;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      .sidebar-pill {
        font-size: 10px;
        font-weight: 600;
        padding: 2px 6px;
        border-radius: 999px;
        background: rgba(148, 163, 184, 0.18);
        color: #cbd5e1;
      }
      .sidebar-pill.pass {
        background: rgba(16, 185, 129, 0.2);
        color: #34d399;
      }
      .sidebar-pill.fail {
        background: rgba(239, 68, 68, 0.2);
        color: #f87171;
      }
      .split-main-content {
        flex: 1;
        min-width: 0;
      }

      /* Unified Saved Questions Panel with Toggle Tabs */
      .merged-saved-wrapper {
        width: 100%;
        grid-column: 1 / -1;
        margin-top: 16px;
        background: rgba(15, 23, 42, 0.75);
        border: 1px solid rgba(148, 163, 184, 0.2);
        border-radius: 12px;
        padding: 18px;
      }
      .merged-saved-header {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        padding-bottom: 12px;
        margin-bottom: 14px;
        border-bottom: 1px solid rgba(148, 163, 184, 0.15);
      }
      .merged-saved-title {
        font-size: 16px;
        font-weight: 700;
        color: #f8fafc;
        margin: 0;
      }
      .saved-toggle-tabs {
        display: inline-flex;
        background: rgba(30, 41, 59, 0.9);
        border: 1px solid rgba(148, 163, 184, 0.2);
        border-radius: 8px;
        padding: 4px;
        gap: 4px;
      }
      .saved-toggle-btn {
        background: transparent;
        border: none;
        color: #94a3b8;
        font-size: 13px;
        font-weight: 600;
        padding: 7px 14px;
        border-radius: 6px;
        cursor: pointer;
        transition: all 0.15s ease;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .saved-toggle-btn:hover {
        color: #f8fafc;
        background: rgba(51, 65, 85, 0.5);
      }
      .saved-toggle-btn.active {
        background: #2563eb;
        color: #ffffff;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
      }
      .saved-toggle-count {
        font-size: 11px;
        padding: 1px 7px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.35);
        color: inherit;
      }
      .saved-scroll-area {
        max-height: 380px;
        overflow-y: auto;
        padding-right: 6px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .saved-scroll-area::-webkit-scrollbar,
      .question-sidebar::-webkit-scrollbar {
        width: 7px;
      }
      .saved-scroll-area::-webkit-scrollbar-track,
      .question-sidebar::-webkit-scrollbar-track {
        background: rgba(15, 23, 42, 0.4);
        border-radius: 6px;
      }
      .saved-scroll-area::-webkit-scrollbar-thumb,
      .question-sidebar::-webkit-scrollbar-thumb {
        background: rgba(100, 116, 139, 0.55);
        border-radius: 6px;
      }
      .saved-scroll-area::-webkit-scrollbar-thumb:hover,
      .question-sidebar::-webkit-scrollbar-thumb:hover {
        background: rgba(148, 163, 184, 0.8);
      }
      .saved-scroll-area .list-item {
        width: 100%;
        box-sizing: border-box;
      }

      @media (max-width: 860px) {
        .split-view-layout {
          flex-direction: column;
        }
        .question-sidebar {
          width: 100%;
          position: static;
          max-height: 240px;
        }
              .coding-global-bar {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        background: rgba(15, 23, 42, 0.85);
        border: 1px solid rgba(59, 130, 246, 0.35);
        border-radius: 12px;
        padding: 12px 18px;
        margin-bottom: 16px;
      }
      .coding-question-timer-bar {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        background: rgba(15, 23, 42, 0.7);
        border: 1px solid rgba(148, 163, 184, 0.2);
        border-radius: 10px;
        padding: 10px 14px;
        margin-bottom: 14px;
      }
      .timer-label-group {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .timer-title {
        font-size: 13px;
        font-weight: 600;
        color: #cbd5e1;
      }
      .timer-readout {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 18px;
        font-weight: 700;
        color: #38bdf8;
        background: rgba(2, 6, 23, 0.65);
        padding: 4px 10px;
        border-radius: 6px;
        border: 1px solid rgba(56, 189, 248, 0.25);
        letter-spacing: 0.04em;
      }
      .timer-readout.question-readout {
        font-size: 16px;
        color: #34d399;
        border-color: rgba(52, 211, 153, 0.25);
      }
      .timer-btn-group {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .timer-btn {
        padding: 5px 10px;
        font-size: 12px;
        border-radius: 6px;
      }
      }`;
    document.head.appendChild(style);
  }

  // Wrap Theory Test Container with Sidebar
  const theoryContainer = document.getElementById('theory-test-container');
  if (theoryContainer && !document.getElementById('theory-sidebar')) {
    const existingChildren = Array.from(theoryContainer.childNodes);
    const layout = document.createElement('div');
    layout.className = 'split-view-layout';

    const sidebar = document.createElement('aside');
    sidebar.id = 'theory-sidebar';
    sidebar.className = 'question-sidebar';
    sidebar.innerHTML = `
      <div class="question-sidebar-header">
        <span>Theory Questions</span>
        <span id="theory-sidebar-count" class="sidebar-pill">0</span>
      </div>
      <div id="theory-sidebar-list" class="question-sidebar-list"></div>
    `;

    const mainContent = document.createElement('div');
    mainContent.className = 'split-main-content';
    existingChildren.forEach(node => mainContent.appendChild(node));

    layout.appendChild(sidebar);
    layout.appendChild(mainContent);
    theoryContainer.appendChild(layout);
  }

  // Wrap Coding View Container with Start Screen + Sidebar
  const codingCounter = document.getElementById('coding-counter');
  const codingView = codingCounter ? codingCounter.closest('.view') : null;
  if (codingView && !document.getElementById('coding-test-container')) {
    const existingChildren = Array.from(codingView.childNodes);

    const startScreen = document.createElement('div');
    startScreen.id = 'coding-start-screen';
    startScreen.className = 'card';
    startScreen.style.cssText = 'text-align:center; padding:36px 24px;';
    startScreen.innerHTML = `
      <h2 style="margin-bottom:10px;">Live Coding Assessment</h2>
      <p style="color:var(--muted); max-width:560px; margin:0 auto 16px;">
        Solve JavaScript coding challenges in the live editor and validate your solution against automated test cases.
      </p>
      <div id="coding-start-count" style="font-weight:600; margin-bottom:20px; color:#93c5fd;">
        Loading problems...
      </div>
      <button type="button" id="btn-start-coding-test" class="btn btn-primary" onclick="startCodingTest()">
        ▶ Start Coding Test
      </button>
    `;
        const codingTestContainer = document.createElement('div');
    codingTestContainer.id = 'coding-test-container';
    codingTestContainer.style.display = 'none';

    const globalTimerBar = document.createElement('div');
    globalTimerBar.id = 'coding-global-timer-bar';
    globalTimerBar.className = 'coding-global-bar';
    globalTimerBar.innerHTML = `
      <div class="timer-label-group">
        <span class="timer-title">⏱ Global Coding Session Timer</span>
        <span id="coding-global-timer-display" class="timer-readout">00:00:00</span>
      </div>
      <div class="timer-btn-group">
        <button type="button" id="btn-global-timer-toggle" class="btn timer-btn" onclick="toggleGlobalCodingTimer()">⏸ Pause</button>
        <button type="button" class="btn timer-btn" onclick="resetGlobalCodingTimer()">↻ Reset Session</button>
      </div>
    `;

    const layout = document.createElement('div');
    layout.className = 'split-view-layout';

    const sidebar = document.createElement('aside');
    sidebar.id = 'coding-sidebar';
    sidebar.className = 'question-sidebar';
    sidebar.innerHTML = `
      <div class="question-sidebar-header">
        <span>Coding Problems</span>
        <span id="coding-sidebar-count" class="sidebar-pill">0</span>
      </div>
      <div id="coding-sidebar-list" class="question-sidebar-list"></div>
    `;

    const mainContent = document.createElement('div');
    mainContent.className = 'split-main-content';

    const questionTimerBar = document.createElement('div');
    questionTimerBar.id = 'coding-question-timer-bar';
    questionTimerBar.className = 'coding-question-timer-bar';
    questionTimerBar.innerHTML = `
      <div class="timer-label-group">
        <span class="timer-title">⏲ Question Stopwatch</span>
        <span id="coding-question-timer-display" class="timer-readout question-readout">00:00:00</span>
      </div>
      <div class="timer-btn-group">
        <button type="button" id="btn-q-timer-start" class="btn btn-primary timer-btn" onclick="startQuestionStopwatch()">▶ Start</button>
        <button type="button" id="btn-q-timer-stop" class="btn btn-danger timer-btn" onclick="stopQuestionStopwatch()" disabled>⏹ Stop</button>
        <button type="button" id="btn-q-timer-reset" class="btn timer-btn" onclick="resetQuestionStopwatch()">↻ Reset</button>
      </div>
    `;

    mainContent.appendChild(questionTimerBar);
    existingChildren.forEach(node => mainContent.appendChild(node));

    layout.appendChild(sidebar);
    layout.appendChild(mainContent);
    codingTestContainer.appendChild(globalTimerBar);
    codingTestContainer.appendChild(layout);

    codingView.appendChild(startScreen);
    codingView.appendChild(codingTestContainer);

  }

  setupMergedSavedQuestionsUI();
}

function setupMergedSavedQuestionsUI() {
  if (document.getElementById('merged-saved-panel')) return;

  const tList = document.getElementById('saved-theory-list');
  const cList = document.getElementById('saved-coding-list');
  if (!tList || !cList) return;

  const tSection = tList.closest('.card') || tList.parentElement;
  const cSection = cList.closest('.card') || cList.parentElement;
  const parentContainer = tSection ? tSection.parentElement : null;
  if (!parentContainer) return;

  const mergedPanel = document.createElement('div');
  mergedPanel.id = 'merged-saved-panel';
  mergedPanel.className = 'merged-saved-wrapper';
  mergedPanel.innerHTML = `
    <div class="merged-saved-header">
      <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
        <h3 class="merged-saved-title">Saved Question Bank</h3>
        <button type="button" id="btn-open-theory-study" class="btn" style="background:#059669; border-color:#059669; color:#fff; padding:6px 12px; font-size:13px;" onclick="openTheoryStudyWindow()">
          📖 Study Theory Q&A
        </button>
      </div>
      <div class="saved-toggle-tabs" role="tablist">
        <button type="button" id="tab-saved-theory" class="saved-toggle-btn active" onclick="switchSavedBuilderTab('theory')">
          Theory Questions <span id="merged-count-theory" class="saved-toggle-count">0</span>
        </button>
        <button type="button" id="tab-saved-coding" class="saved-toggle-btn" onclick="switchSavedBuilderTab('coding')">
          Coding Questions <span id="merged-count-coding" class="saved-toggle-count">0</span>
        </button>
      </div>
    </div>
  `;

  tList.classList.add('saved-scroll-area');
  cList.classList.add('saved-scroll-area');
  cList.style.display = 'none';

  mergedPanel.appendChild(tList);
  mergedPanel.appendChild(cList);

  parentContainer.insertBefore(mergedPanel, tSection);

  if (tSection && tSection !== mergedPanel) tSection.style.display = 'none';
  if (cSection && cSection !== mergedPanel && cSection !== tSection) cSection.style.display = 'none';
}

async function openTheoryStudyWindow() {
  if (!questionBank.theory || questionBank.theory.length === 0) {
    alert('No theory questions saved yet. Add a theory question first.');
    return;
  }
  await window.api.openTheoryStudyWindow();
}


function switchSavedBuilderTab(tab) {
  activeSavedBuilderTab = tab === 'coding' ? 'coding' : 'theory';

  const tTabBtn = document.getElementById('tab-saved-theory');
  const cTabBtn = document.getElementById('tab-saved-coding');
  const tList = document.getElementById('saved-theory-list');
  const cList = document.getElementById('saved-coding-list');

  if (tTabBtn) tTabBtn.classList.toggle('active', activeSavedBuilderTab === 'theory');
  if (cTabBtn) cTabBtn.classList.toggle('active', activeSavedBuilderTab === 'coding');

  if (tList) tList.style.display = activeSavedBuilderTab === 'theory' ? 'flex' : 'none';
  if (cList) cList.style.display = activeSavedBuilderTab === 'coding' ? 'flex' : 'none';
}

function renderTheorySidebar() {
  const listEl = document.getElementById('theory-sidebar-list');
  const countEl = document.getElementById('theory-sidebar-count');
  if (!listEl) return;

  const list = questionBank.theory || [];
  if (countEl) countEl.innerText = list.length;

  if (list.length === 0) {
    listEl.innerHTML = '<div style="font-size:12px; color:var(--muted);">No theory questions available.</div>';
    return;
  }

  listEl.innerHTML = list.map((q, idx) => {
    const isActive = idx === theoryIndex;
    const scoreEntry = verbalScores[idx];
    let statusBadge = `<span class="sidebar-pill">${escapeHtml(q.category || 'General')}</span>`;
    if (scoreEntry) {
      statusBadge = `<span class="sidebar-pill ${scoreEntry.passed ? 'pass' : 'fail'}">${scoreEntry.score}%</span>`;
    }

    return `
      <button type="button" class="sidebar-q-item ${isActive ? 'active' : ''}" onclick="selectTheoryFromSidebar(${idx})">
        <div class="sidebar-q-top">
          <span class="sidebar-q-num">Q${idx + 1}</span>
          ${statusBadge}
        </div>
        <div class="sidebar-q-title">${escapeHtml(q.question)}</div>
      </button>
    `;
  }).join('');
}

function selectTheoryFromSidebar(idx) {
  if (idx < 0 || idx >= questionBank.theory.length) return;
  stopQuestionAudio();
  if (isRecording) stopListening();
  theoryIndex = idx;
  renderTheoryView(true);
}

function renderCodingSidebar() {
  const listEl = document.getElementById('coding-sidebar-list');
  const countEl = document.getElementById('coding-sidebar-count');
  if (!listEl) return;

  const list = questionBank.coding || [];
  if (countEl) countEl.innerText = list.length;

  if (list.length === 0) {
    listEl.innerHTML = '<div style="font-size:12px; color:var(--muted);">No coding problems available.</div>';
    return;
  }

  listEl.innerHTML = list.map((q, idx) => {
    const isActive = idx === codingIndex;
    const key = String(q.id || idx);
    const status = codingStatuses[q.id || idx];
    const qTimer = codingQuestionTimers[key];

    let statusBadge = `<span class="sidebar-pill">${q.testCases ? q.testCases.length : 0} tests</span>`;
    if (status) {
      statusBadge = status.passed
        ? '<span class="sidebar-pill pass">Solved</span>'
        : `<span class="sidebar-pill fail">${status.passedCount}/${status.totalCount}</span>`;
    }

    const timeBadge = qTimer && qTimer.elapsedMs > 0
      ? `<span class="sidebar-pill">${formatDuration(qTimer.elapsedMs)}</span>`
      : '';

    return `
      <button type="button" class="sidebar-q-item ${isActive ? 'active' : ''}" onclick="selectCodingFromSidebar(${idx})">
        <div class="sidebar-q-top">
          <span class="sidebar-q-num">#${idx + 1}</span>
          <div style="display:flex; gap:4px; align-items:center;">
            ${timeBadge}
            ${statusBadge}
          </div>
        </div>
        <div class="sidebar-q-title">${escapeHtml(q.title)}</div>
      </button>
    `;
  }).join('');
}


function selectCodingFromSidebar(idx) {
  if (idx < 0 || idx >= questionBank.coding.length) return;
  codingIndex = idx;
  renderCodingView();
}

// Initialize App
window.addEventListener('DOMContentLoaded', async () => {
  injectSidebarStylesAndContainers();

  const storageInfo = await window.api.getStorageInfo();
  document.getElementById('storage-path-display').innerText = storageInfo.filePath;

  questionBank = await window.api.loadQuestions();
  setupSpeechRecognition();
  addTestCaseRow();
  renderAll();
});

function switchTab(viewId, btn) {
  stopQuestionAudio();
  if (isRecording) stopListening();
  stopConfetti();

  const codingCounter = document.getElementById('coding-counter');
  const codingView = codingCounter ? codingCounter.closest('.view') : null;
  const codingViewId = codingView ? codingView.id : null;

  if (codingViewId && viewId !== codingViewId) {
    if (codingGlobalRunning) {
      const now = Date.now();
      if (codingGlobalLastTick) {
        codingGlobalElapsedMs += now - codingGlobalLastTick;
      }
      codingGlobalRunning = false;
      codingGlobalLastTick = null;
      pauseAllQuestionStopwatches();
      updateCodingTimerUI();
    }
  } else if (codingViewId && viewId === codingViewId && codingTestStarted) {
    if (!codingGlobalRunning) {
      codingGlobalRunning = true;
      codingGlobalLastTick = Date.now();
      ensureCodingTimerLoop();
      updateCodingTimerUI();
    }
  }

  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.getElementById(viewId).classList.add('active');
  btn.classList.add('active');
}


function renderAll() {
  renderTheoryView();
  renderCodingView();
  renderBuilderLists();
}

// ==========================================
// CLOUD FOLDER SELECTION (OneDrive / GDrive)
// ==========================================
async function chooseCloudFolder() {
  const res = await window.api.selectStorageFolder();
  if (res.success) {
    document.getElementById('storage-path-display').innerText = res.filePath;
    questionBank = res.data;
    theoryIndex = 0;
    codingIndex = 0;
    verbalTestStarted = false;
    codingTestStarted = false;
    verbalScores = {};
    codingStatuses = {};
    cancelEditTheory();
    cancelEditCoding();
    renderAll();
    alert('Storage folder updated! Your questions are now synced to:\n' + res.filePath);
  }
}

// ==========================================
// 1. MICROPHONE RECORDING & OFFLINE TRANSCRIPTION
// ==========================================
function setupSpeechRecognition() {
  const startBtn = document.getElementById('btn-start-mic');
  const stopBtn = document.getElementById('btn-stop-mic');
  if (startBtn) startBtn.disabled = false;
  if (stopBtn) stopBtn.disabled = true;
}

async function startListening() {
  if (isRecording) return;

  // Stop interviewer TTS cleanly before recording
  stopQuestionAudio();

  document.getElementById('btn-start-mic').disabled = true;
  document.getElementById('mic-status').innerText = 'Starting microphone...';

  const res = await window.api.startRecording();
  if (res && res.success) {
    isRecording = true;
    document.getElementById('mic-status').innerHTML =
      '<span class="recording-pulse">● Listening... Click "Stop Mic" when finished</span>';
    document.getElementById('btn-stop-mic').disabled = false;
  } else {
    isRecording = false;
    document.getElementById('mic-status').innerText = `Microphone error: ${res ? res.error : 'Failed to start'}`;
    document.getElementById('btn-start-mic').disabled = false;
    document.getElementById('btn-stop-mic').disabled = true;
  }
}

async function stopListening() {
  if (!isRecording) return;
  isRecording = false;

  document.getElementById('btn-start-mic').disabled = true;
  document.getElementById('btn-stop-mic').disabled = true;
  document.getElementById('mic-status').innerText = 'Transcribing your voice to text...';

  const result = await window.api.stopAndTranscribe();

  if (result && result.success) {
    const transcriptBox = document.getElementById('spoken-transcript');
    const existingText = transcriptBox.value.trim();
    transcriptBox.value = existingText
      ? `${existingText} ${result.text}`.trim()
      : result.text;

    document.getElementById('mic-status').innerText = result.text
      ? 'Transcription complete.'
      : 'No speech detected. Try speaking closer to the mic.';
  } else {
    document.getElementById('mic-status').innerText = `Transcription failed: ${result ? result.error : 'Unknown error'}`;
  }

  document.getElementById('btn-start-mic').disabled = false;
}

// ==========================================
// 2. ANIMATED FACE & RELIABLE TTS CONTROLS
// ==========================================
function setAvatarSpeaking(isSpeaking, statusLabel) {
  const avatarBox = document.getElementById('interviewer-avatar');
  const mouth = document.getElementById('avatar-mouth');
  const statusEl = document.getElementById('audio-status-text');

  if (!avatarBox || !mouth) return;

  if (isSpeaking) {
    avatarBox.classList.add('speaking');
    mouth.classList.add('mouth-talking');
    if (statusEl) statusEl.innerText = statusLabel || 'Interviewer speaking...';
  } else {
    avatarBox.classList.remove('speaking');
    mouth.classList.remove('mouth-talking');
    if (statusEl) statusEl.innerText = statusLabel || 'Audio stopped';
  }
}

function startUtteranceFromOffset(startOffset) {
  speechSessionId++;
  const currentSession = speechSessionId;

  window.speechSynthesis.cancel();
  isSpeechPaused = false;

  const textToSpeak = fullSpeechText.slice(startOffset);
  if (!textToSpeak.trim()) {
    setAvatarSpeaking(false, 'Finished reading');
    return;
  }

  const utterance = new SpeechSynthesisUtterance(textToSpeak);
  utterance.rate = 0.98;
  utterance.pitch = 1.0;

  activeUtterance = utterance;

  utterance.onstart = () => {
    if (currentSession !== speechSessionId) return;
    setAvatarSpeaking(true, 'Interviewer speaking...');
  };

  utterance.onboundary = (event) => {
    if (currentSession !== speechSessionId) return;
    if (typeof event.charIndex === 'number') {
      speechCharIndex = startOffset + event.charIndex;
    }
  };

  utterance.onpause = () => {
    if (currentSession !== speechSessionId) return;
    isSpeechPaused = true;
    setAvatarSpeaking(false, 'Audio paused');
  };

  utterance.onresume = () => {
    if (currentSession !== speechSessionId) return;
    isSpeechPaused = false;
    setAvatarSpeaking(true, 'Interviewer speaking...');
  };

  utterance.onend = () => {
    if (currentSession !== speechSessionId || isSpeechPaused) return;
    activeUtterance = null;
    speechCharIndex = 0;
    setAvatarSpeaking(false, 'Finished reading');
  };

  utterance.onerror = (e) => {
    if (currentSession !== speechSessionId) return;
    if (e.error === 'canceled' || e.error === 'interrupted') return;
    activeUtterance = null;
    setAvatarSpeaking(false, 'Audio ready');
  };

  window.speechSynthesis.speak(utterance);
}

function speakQuestion() {
  const q = questionBank.theory[theoryIndex];
  if (!q) return;

  fullSpeechText = q.question;
  speechCharIndex = 0;
  startUtteranceFromOffset(0);
}

function pauseQuestionAudio() {
  if (!activeUtterance || isSpeechPaused) return;

  isSpeechPaused = true;
  setAvatarSpeaking(false, 'Audio paused');

  if (window.speechSynthesis.speaking) {
    window.speechSynthesis.pause();
  }
}

function resumeQuestionAudio() {
  if (!isSpeechPaused || !fullSpeechText) return;

  isSpeechPaused = false;
  if (window.speechSynthesis.paused) {
    window.speechSynthesis.resume();
    setAvatarSpeaking(true, 'Interviewer speaking...');
  } else {
    startUtteranceFromOffset(speechCharIndex);
  }
}

function stopQuestionAudio() {
  speechSessionId++;
  isSpeechPaused = false;
  activeUtterance = null;
  speechCharIndex = 0;
  window.speechSynthesis.cancel();
  setAvatarSpeaking(false, 'Audio stopped');
}

// ==========================================
// 3. VERBAL TEST FLOW & SCORING
// ==========================================
function startVerbalTest() {
  if (questionBank.theory.length === 0) {
    alert('No theory questions available. Please add some in the Question Builder tab first.');
    return;
  }
  verbalTestStarted = true;
  theoryIndex = 0;
  verbalScores = {};
  stopConfetti();
  renderTheoryView(true);
}

function restartVerbalTest() {
  startVerbalTest();
}

function updateTheoryNavigationState() {
  const prevBtn = document.getElementById('btn-prev-theory');
  const nextBtn = document.getElementById('btn-next-theory');
  const cardNextBtn = document.getElementById('btn-card-next');
  const finishBtn = document.getElementById('btn-finish-verbal');

  const isLast = theoryIndex === questionBank.theory.length - 1;

  prevBtn.disabled = !verbalQuestionScored || theoryIndex === 0;
  nextBtn.disabled = !verbalQuestionScored || isLast;

  if (cardNextBtn && finishBtn) {
    cardNextBtn.style.display = isLast ? 'none' : 'inline-block';
    finishBtn.style.display = isLast ? 'inline-block' : 'none';
  }
}

function renderTheoryView(autoSpeak = false) {
  const list = questionBank.theory;
  const startScreen = document.getElementById('theory-start-screen');
  const testContainer = document.getElementById('theory-test-container');
  const celebrationScreen = document.getElementById('theory-celebration-screen');

  document.getElementById('theory-start-count').innerText =
    list.length > 0 ? `${list.length} Question${list.length > 1 ? 's' : ''} Ready` : '0 Questions Available (Add questions in Question Builder)';
  document.getElementById('btn-start-verbal-test').disabled = list.length === 0;

  if (!verbalTestStarted) {
    startScreen.style.display = 'block';
    testContainer.style.display = 'none';
    celebrationScreen.style.display = 'none';
    renderTheorySidebar();
    return;
  }

  startScreen.style.display = 'none';
  celebrationScreen.style.display = 'none';
  testContainer.style.display = 'block';

  verbalQuestionScored = false;
  document.getElementById('theory-result-card').style.display = 'none';
  document.getElementById('spoken-transcript').value = '';
  document.getElementById('mic-status').innerText = '';

  if (theoryIndex >= list.length) theoryIndex = 0;
  const current = list[theoryIndex];
  document.getElementById('theory-counter').innerText = `Question ${theoryIndex + 1} of ${list.length}`;
  document.getElementById('theory-category').innerText = current.category || 'General';
  document.getElementById('theory-question').innerText = current.question;

  renderTheorySidebar();
  updateTheoryNavigationState();

  if (autoSpeak) {
    setTimeout(() => speakQuestion(), 250);
  }
}

function retryTheoryQuestion() {
  if (isRecording) stopListening();
  delete verbalScores[theoryIndex];
  verbalQuestionScored = false;
  document.getElementById('theory-result-card').style.display = 'none';
  document.getElementById('spoken-transcript').value = '';
  document.getElementById('mic-status').innerText = 'Ready to retry question.';
  renderTheorySidebar();
  updateTheoryNavigationState();
  speakQuestion();
}

function nextTheory() {
  if (!verbalQuestionScored || questionBank.theory.length === 0) return;
  if (theoryIndex < questionBank.theory.length - 1) {
    theoryIndex++;
    renderTheoryView(true);
  }
}

function prevTheory() {
  if (!verbalQuestionScored || questionBank.theory.length === 0) return;
  if (theoryIndex > 0) {
    theoryIndex--;
    renderTheoryView(true);
  }
}

function evaluateSpokenAnswer() {
  const current = questionBank.theory[theoryIndex];
  if (!current) return;

  const userText = document.getElementById('spoken-transcript').value.toLowerCase().trim();
  if (!userText) {
    alert('Please speak or enter an answer first.');
    return;
  }

  stopQuestionAudio();
  if (isRecording) stopListening();

  const keywords = (current.keywords || []).map(k => k.toLowerCase().trim()).filter(Boolean);
  const matchedKeywords = [];
  const missedKeywords = [];

  keywords.forEach(kw => {
    if (userText.includes(kw)) matchedKeywords.push(kw);
    else missedKeywords.push(kw);
  });

  const keywordScore = keywords.length > 0 ? (matchedKeywords.length / keywords.length) * 100 : 100;

  const stopWords = new Set(['the', 'is', 'at', 'which', 'on', 'a', 'an', 'and', 'or', 'to', 'in', 'of', 'for', 'with', 'as', 'by']);
  const refTokens = new Set(current.answer.toLowerCase().replace(/[^\w\s]/g, '').split(/\s+/).filter(w => w.length > 2 && !stopWords.has(w)));
  const userTokens = new Set(userText.replace(/[^\w\s]/g, '').split(/\s+/).filter(w => w.length > 2 && !stopWords.has(w)));

  let overlapCount = 0;
  refTokens.forEach(token => { if (userTokens.has(token)) overlapCount++; });
  const similarityScore = refTokens.size > 0 ? (overlapCount / refTokens.size) * 100 : 0;

  const finalScore = Math.round((keywordScore * 0.7) + (similarityScore * 0.3));
  const passed = finalScore >= 65;

  verbalScores[theoryIndex] = {
    score: finalScore,
    passed,
    question: current.question,
    matched: matchedKeywords,
    missed: missedKeywords
  };

  const badge = document.getElementById('theory-score-badge');
  badge.innerText = `${finalScore}% Score (${passed ? 'PASS' : 'NEEDS REVIEW'})`;
  badge.className = `badge ${passed ? 'badge-pass' : 'badge-fail'}`;

  let feedbackHtml = `
    <div style="margin-bottom:6px;">
      <strong>Overall Feedback:</strong> ${
        finalScore >= 80
          ? 'Excellent response! You covered the core concepts clearly.'
          : finalScore >= 65
          ? 'Good effort! Review any missed keywords below to strengthen your answer.'
          : 'Your answer missed several essential concepts. Try clicking "Retry This Question" after reviewing the feedback.'
      }
    </div>
    <div><strong>Matched Keywords:</strong> <span style="color:#34d399;">${matchedKeywords.length ? matchedKeywords.join(', ') : 'None'}</span></div>
  `;

  if (missedKeywords.length > 0) {
    feedbackHtml += `<div style="margin-top:4px; color:#f87171;"><strong>Missed Keywords:</strong> ${missedKeywords.join(', ')}</div>`;
  } else {
    feedbackHtml += `<div style="margin-top:4px; color:#34d399;"><strong>Missed Keywords:</strong> None — all key terms included!</div>`;
  }

  document.getElementById('theory-feedback').innerHTML = feedbackHtml;
  document.getElementById('theory-ref-answer').innerText = current.answer;
  document.getElementById('theory-result-card').style.display = 'block';

  verbalQuestionScored = true;
  renderTheorySidebar();
  updateTheoryNavigationState();
}

function finishVerbalTest() {
  stopQuestionAudio();
  document.getElementById('theory-test-container').style.display = 'none';
  document.getElementById('theory-celebration-screen').style.display = 'block';

  const totalQuestions = questionBank.theory.length;
  let sumScore = 0;
  let passedCount = 0;

  const breakdownHtml = questionBank.theory.map((q, idx) => {
    const entry = verbalScores[idx] || { score: 0, passed: false, missed: q.keywords || [] };
    sumScore += entry.score;
    if (entry.passed) passedCount++;

    return `
      <div class="list-item" style="flex-direction:column; align-items:flex-start; gap:6px;">
        <div style="display:flex; justify-content:space-between; width:100%;">
          <strong>Q${idx + 1}: ${escapeHtml(q.category || 'General')}</strong>
          <span class="badge ${entry.passed ? 'badge-pass' : 'badge-fail'}">${entry.score}%</span>
        </div>
        <div style="font-size:13px; color:var(--muted);">${escapeHtml(q.question)}</div>
        ${entry.missed && entry.missed.length > 0
          ? `<div style="font-size:12px; color:#f87171;">Missed keywords: ${escapeHtml(entry.missed.join(', '))}</div>`
          : `<div style="font-size:12px; color:#34d399;">All keywords covered!</div>`
        }
      </div>
    `;
  }).join('');

  const avgScore = totalQuestions > 0 ? Math.round(sumScore / totalQuestions) : 0;
  document.getElementById('verbal-total-score').innerText = `${avgScore}%`;
  document.getElementById('verbal-summary-stats').innerText =
    `You passed ${passedCount} out of ${totalQuestions} questions with an overall score of ${avgScore}%.`;
  document.getElementById('verbal-breakdown-list').innerHTML = breakdownHtml;

  launchConfetti();
}

function launchConfetti() {
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas) return;
  canvas.style.display = 'block';
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  const colors = ['#10b981', '#3b82f6', '#f59e0b', '#ec4899', '#8b5cf6', '#fcd34d'];
  const particles = Array.from({ length: 140 }, () => ({
    x: Math.random() * canvas.width,
    y: Math.random() * canvas.height - canvas.height,
    w: Math.random() * 10 + 6,
    h: Math.random() * 6 + 4,
    color: colors[Math.floor(Math.random() * colors.length)],
    speedY: Math.random() * 3 + 2,
    speedX: (Math.random() - 0.5) * 2,
    angle: Math.random() * 360,
    spin: (Math.random() - 0.5) * 8
  }));

  function renderConfetti() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    particles.forEach(p => {
      p.y += p.speedY;
      p.x += p.speedX;
      p.angle += p.spin;
      if (p.y > canvas.height) {
        p.y = -10;
        p.x = Math.random() * canvas.width;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate((p.angle * Math.PI) / 180);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });
    confettiAnimId = requestAnimationFrame(renderConfetti);
  }

  stopConfetti();
  canvas.style.display = 'block';
  renderConfetti();
}

function stopConfetti() {
  if (confettiAnimId) {
    cancelAnimationFrame(confettiAnimId);
    confettiAnimId = null;
  }
  const canvas = document.getElementById('confetti-canvas');
  if (canvas) canvas.style.display = 'none';
}

// ==========================================
// 4. LIVE CODING ENGINE
// ==========================================
function startCodingTest() {
  if (questionBank.coding.length === 0) {
    alert('No coding problems available. Please add some in the Question Builder tab first.');
    return;
  }
  codingTestStarted = true;
  codingIndex = 0;
  codingQuestionTimers = {};
  activeCodingTimerKey = null;
  codingGlobalElapsedMs = 0;
  codingGlobalRunning = true;
  codingGlobalLastTick = Date.now();
  ensureCodingTimerLoop();
  renderCodingView();
}


function formatTestInputValues(inputArr) {
  if (!Array.isArray(inputArr)) {
    return JSON.stringify(inputArr);
  }
  if (inputArr.length === 0) {
    return '(no arguments)';
  }
  return inputArr.map(arg => JSON.stringify(arg)).join(', ');
}

function renderCodingTestCasesPreview(problem) {
  const container = document.getElementById('coding-results');
  if (!container) return;

  const testCases = problem && Array.isArray(problem.testCases) ? problem.testCases : [];
  if (testCases.length === 0) {
    container.innerHTML = '<p style="color:var(--muted);">No test cases configured for this problem.</p>';
    return;
  }

  container.innerHTML = testCases.map((tc, idx) => `
    <div style="padding:10px; margin-bottom:8px; border-radius:6px; background:#0f172a; border-left:4px solid #64748b;">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <strong>Test Case #${idx + 1}</strong>
        <span class="badge" style="background:rgba(148, 163, 184, 0.2); color:#cbd5e1;">PENDING</span>
      </div>
      <div style="font-size:13px; margin-top:6px; font-family:monospace; color:#cbd5e1;">
        Input: ${escapeHtml(formatTestInputValues(tc.input))}<br/>
        Expected: ${escapeHtml(JSON.stringify(tc.expected))}
      </div>
    </div>
  `).join('');
}

function renderCodingView() {
  const list = questionBank.coding;
  const startScreen = document.getElementById('coding-start-screen');
  const testContainer = document.getElementById('coding-test-container');
  const startCountEl = document.getElementById('coding-start-count');
  const startBtn = document.getElementById('btn-start-coding-test');

  if (startCountEl) {
    startCountEl.innerText = list.length > 0
      ? `${list.length} Problem${list.length > 1 ? 's' : ''} Ready`
      : '0 Problems Available (Add problems in Question Builder)';
  }
  if (startBtn) {
    startBtn.disabled = list.length === 0;
  }

  if (!codingTestStarted) {
    if (startScreen) startScreen.style.display = 'block';
    if (testContainer) testContainer.style.display = 'none';
    renderCodingSidebar();
    return;
  }

  if (startScreen) startScreen.style.display = 'none';
  if (testContainer) testContainer.style.display = 'block';

  const promptEl = document.getElementById('coding-prompt');

  if (list.length === 0) {
    document.getElementById('coding-counter').innerText = '0 Problems';
    document.getElementById('coding-title').innerText = 'No coding problems available';
    promptEl.innerText = 'Add coding challenges in the Question Builder tab.';
    document.getElementById('code-editor').value = '';
    document.getElementById('coding-results').innerHTML = '<p style="color:var(--muted);">Click "Run & Validate Code" to execute test cases.</p>';
    updateCodingTimerUI();
    renderCodingSidebar();
    return;
  }

  if (codingIndex >= list.length) codingIndex = 0;
  const current = list[codingIndex];
  const currentKey = getCodingTimerKey(codingIndex);

  if (activeCodingTimerKey && activeCodingTimerKey !== currentKey) {
    pauseAllQuestionStopwatches();
  }
  activeCodingTimerKey = currentKey;

  document.getElementById('coding-counter').innerText = `Problem ${codingIndex + 1} of ${list.length}`;
  document.getElementById('coding-title').innerText = current.title;
  promptEl.innerText = current.prompt;
  document.getElementById('code-editor').value = current.starterCode;

  renderCodingTestCasesPreview(current);
  updateCodingTimerUI();
  renderCodingSidebar();
}


function resetStarterCode() {
  const current = questionBank.coding[codingIndex];
  if (current) {
    document.getElementById('code-editor').value = current.starterCode;
    renderCodingTestCasesPreview(current);
  }
}

function nextCoding() {
  if (questionBank.coding.length === 0) return;
  codingIndex = (codingIndex + 1) % questionBank.coding.length;
  renderCodingView();
}

function prevCoding() {
  if (questionBank.coding.length === 0) return;
  codingIndex = (codingIndex - 1 + questionBank.coding.length) % questionBank.coding.length;
  renderCodingView();
}

async function runUserCode() {
  const current = questionBank.coding[codingIndex];
  if (!current) return;

  const code = document.getElementById('code-editor').value;
  const results = await window.api.runCode({
    code,
    functionName: current.functionName,
    testCases: current.testCases
  });

  const container = document.getElementById('coding-results');
  container.innerHTML = '';

  let passedCount = 0;
  results.forEach(res => {
    if (res.passed) passedCount++;
    const div = document.createElement('div');
    div.style.padding = '10px';
    div.style.marginBottom = '8px';
    div.style.borderRadius = '6px';
    div.style.background = '#0f172a';
    div.style.borderLeft = `4px solid ${res.passed ? '#10b981' : '#ef4444'}`;

    div.innerHTML = `
      <div style="display:flex; justify-content:space-between;">
        <strong>Test Case #${res.caseNumber}</strong>
        <span class="badge ${res.passed ? 'badge-pass' : 'badge-fail'}">${res.passed ? 'PASSED' : 'FAILED'}</span>
      </div>
      <div style="font-size:13px; margin-top:6px; font-family:monospace; color:#cbd5e1;">
        Input: ${escapeHtml(formatTestInputValues(res.input))}<br/>
        Expected: ${escapeHtml(JSON.stringify(res.expected))}<br/>
        Actual: ${escapeHtml(typeof res.actual === 'string' && res.actual.startsWith('Error:') ? res.actual : JSON.stringify(res.actual))}
        ${res.logs.length ? `<br/><span style="color:#94a3b8;">Console: ${escapeHtml(res.logs.join(' | '))}</span>` : ''}
      </div>
    `;
    container.appendChild(div);
  });

  codingStatuses[current.id || codingIndex] = {
    passed: results.length > 0 && passedCount === results.length,
    passedCount,
    totalCount: results.length
  };
  renderCodingSidebar();
}

// ==========================================
// 5. QUESTION BUILDER UI, EDIT & DELETE MODAL
// ==========================================
function addTestCaseRow(inputVal = '', expectedVal = '') {
  const container = document.getElementById('tc-builder-list');
  const row = document.createElement('div');
  row.className = 'tc-row';
  row.innerHTML = `
    <input type="text" class="tc-input" placeholder='Args JSON array e.g. ["hello"]' />
    <input type="text" class="tc-expected" placeholder='Expected JSON e.g. true or "h"' />
    <button class="btn btn-danger" style="padding:10px;" onclick="promptDeleteTestCaseRow(this)">X</button>
  `;
  row.querySelector('.tc-input').value = inputVal;
  row.querySelector('.tc-expected').value = expectedVal;
  container.appendChild(row);
}

function promptDeleteTestCaseRow(btnElement) {
  const row = btnElement.parentElement;
  const inp = row.querySelector('.tc-input').value.trim();
  const exp = row.querySelector('.tc-expected').value.trim();
  const label = (inp || exp) ? `Input: ${inp || '(empty)'} | Expected: ${exp || '(empty)'}` : 'Empty test case row';

  pendingDelete = { type: 'testcase-row', rowElement: row };
  document.getElementById('delete-modal-message').innerText = 'Are you sure you want to remove this test case row?';
  document.getElementById('delete-modal-preview').innerText = label;
  document.getElementById('delete-modal').classList.add('open');
}

function setTheoryEditUI(isEditing) {
  const saveBtn = document.querySelector('button[onclick="addTheoryQuestion()"]');
  if (!saveBtn) return;

  let cancelBtn = document.getElementById('btn-cancel-edit-theory');
  if (isEditing) {
    saveBtn.innerText = '💾 Update Theory Question';
    if (!cancelBtn) {
      cancelBtn = document.createElement('button');
      cancelBtn.id = 'btn-cancel-edit-theory';
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn';
      cancelBtn.style.marginLeft = '8px';
      cancelBtn.innerText = 'Cancel Edit';
      cancelBtn.onclick = cancelEditTheory;
      saveBtn.insertAdjacentElement('afterend', cancelBtn);
    }
  } else {
    saveBtn.innerText = '+ Save Theory Question';
    if (cancelBtn) cancelBtn.remove();
  }
}

function editTheoryQuestion(index) {
  const item = questionBank.theory[index];
  if (!item) return;

  switchSavedBuilderTab('theory');
  editingTheoryIndex = index;
  const catEl = document.getElementById('b-t-category');
  const qEl = document.getElementById('b-t-question');
  const aEl = document.getElementById('b-t-answer');
  const kwEl = document.getElementById('b-t-keywords');

  catEl.value = item.category || 'General';
  qEl.value = item.question || '';
  aEl.value = item.answer || '';
  kwEl.value = Array.isArray(item.keywords) ? item.keywords.join(', ') : '';

  setTheoryEditUI(true);
  renderBuilderLists();
  catEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  qEl.focus();
}

function cancelEditTheory() {
  editingTheoryIndex = null;
  const catEl = document.getElementById('b-t-category');
  const qEl = document.getElementById('b-t-question');
  const aEl = document.getElementById('b-t-answer');
  const kwEl = document.getElementById('b-t-keywords');

  if (catEl) catEl.value = '';
  if (qEl) qEl.value = '';
  if (aEl) aEl.value = '';
  if (kwEl) kwEl.value = '';

  setTheoryEditUI(false);
  renderBuilderLists();
}

async function addTheoryQuestion() {
  const category = document.getElementById('b-t-category').value.trim() || 'General';
  const question = document.getElementById('b-t-question').value.trim();
  const answer = document.getElementById('b-t-answer').value.trim();
  const keywordsRaw = document.getElementById('b-t-keywords').value.trim();

  if (!question || !answer) {
    alert('Please fill in both the Question and Reference Answer.');
    return;
  }

  const keywords = keywordsRaw ? keywordsRaw.split(',').map(k => k.trim()).filter(Boolean) : [];
  const isUpdating = editingTheoryIndex !== null && questionBank.theory[editingTheoryIndex];

  if (isUpdating) {
    const existing = questionBank.theory[editingTheoryIndex];
    questionBank.theory[editingTheoryIndex] = {
      ...existing,
      category,
      question,
      answer,
      keywords
    };
  } else {
    questionBank.theory.push({
      id: 'T' + Date.now(),
      category,
      question,
      answer,
      keywords
    });
  }

  await window.api.saveQuestions(questionBank);
  editingTheoryIndex = null;
  setTheoryEditUI(false);
  switchSavedBuilderTab('theory');

  document.getElementById('b-t-category').value = '';
  document.getElementById('b-t-question').value = '';
  document.getElementById('b-t-answer').value = '';
  document.getElementById('b-t-keywords').value = '';
  renderAll();
  alert(isUpdating ? 'Theory question updated in your storage folder!' : 'Theory question saved to your storage folder!');
}

function setCodingEditUI(isEditing) {
  const saveBtn = document.querySelector('button[onclick="addCodingQuestion()"]');
  if (!saveBtn) return;

  let cancelBtn = document.getElementById('btn-cancel-edit-coding');
  if (isEditing) {
    saveBtn.innerText = '💾 Update Coding Question';
    if (!cancelBtn) {
      cancelBtn = document.createElement('button');
      cancelBtn.id = 'btn-cancel-edit-coding';
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn';
      cancelBtn.style.marginLeft = '8px';
      cancelBtn.innerText = 'Cancel Edit';
      cancelBtn.onclick = cancelEditCoding;
      saveBtn.insertAdjacentElement('afterend', cancelBtn);
    }
  } else {
    saveBtn.innerText = '+ Save Coding Question';
    if (cancelBtn) cancelBtn.remove();
  }
}

function editCodingQuestion(index) {
  const item = questionBank.coding[index];
  if (!item) return;

  switchSavedBuilderTab('coding');
  editingCodingIndex = index;
  const titleEl = document.getElementById('b-c-title');
  const funcEl = document.getElementById('b-c-func');
  const promptEl = document.getElementById('b-c-prompt');
  const starterEl = document.getElementById('b-c-starter');
  const tcListEl = document.getElementById('tc-builder-list');

  titleEl.value = item.title || '';
  funcEl.value = item.functionName || '';
  promptEl.value = item.prompt || '';
  starterEl.value = item.starterCode || '';

  tcListEl.innerHTML = '';
  if (Array.isArray(item.testCases) && item.testCases.length > 0) {
    item.testCases.forEach(tc => {
      addTestCaseRow(JSON.stringify(tc.input), JSON.stringify(tc.expected));
    });
  } else {
    addTestCaseRow();
  }

  setCodingEditUI(true);
  renderBuilderLists();
  titleEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  titleEl.focus();
}

function cancelEditCoding() {
  editingCodingIndex = null;
  const titleEl = document.getElementById('b-c-title');
  const funcEl = document.getElementById('b-c-func');
  const promptEl = document.getElementById('b-c-prompt');
  const starterEl = document.getElementById('b-c-starter');
  const tcListEl = document.getElementById('tc-builder-list');

  if (titleEl) titleEl.value = '';
  if (funcEl) funcEl.value = '';
  if (promptEl) promptEl.value = '';
  if (starterEl) starterEl.value = '';
  if (tcListEl) {
    tcListEl.innerHTML = '';
    addTestCaseRow();
  }

  setCodingEditUI(false);
  renderBuilderLists();
}

async function addCodingQuestion() {
  const title = document.getElementById('b-c-title').value.trim();
  const functionName = document.getElementById('b-c-func').value.trim();
  const prompt = document.getElementById('b-c-prompt').value.trim();
  const starterCode = document.getElementById('b-c-starter').value.trim();

  if (!title || !functionName || !prompt || !starterCode) {
    alert('Please complete Title, Function Name, Description, and Starter Code.');
    return;
  }

  const testCases = [];
  const rows = document.querySelectorAll('#tc-builder-list .tc-row');
  try {
    rows.forEach(row => {
      const inpStr = row.querySelector('.tc-input').value.trim();
      const expStr = row.querySelector('.tc-expected').value.trim();
      if (inpStr && expStr) {
        const parsedInput = JSON.parse(inpStr);
        if (!Array.isArray(parsedInput)) throw new Error('Input arguments must be a JSON array, e.g., ["abc"]');
        const parsedExpected = JSON.parse(expStr);
        testCases.push({ input: parsedInput, expected: parsedExpected });
      }
    });
  } catch (err) {
    alert('Test Case JSON Error: ' + err.message + '\nMake sure strings use double quotes, e.g. ["test"]');
    return;
  }

  if (testCases.length === 0) {
    alert('Please add at least one valid test case.');
    return;
  }

  const isUpdating = editingCodingIndex !== null && questionBank.coding[editingCodingIndex];

  if (isUpdating) {
    const existing = questionBank.coding[editingCodingIndex];
    questionBank.coding[editingCodingIndex] = {
      ...existing,
      title,
      functionName,
      prompt,
      starterCode,
      testCases
    };
  } else {
    questionBank.coding.push({
      id: 'C' + Date.now(),
      title,
      functionName,
      prompt,
      starterCode,
      testCases
    });
  }

  await window.api.saveQuestions(questionBank);
  editingCodingIndex = null;
  setCodingEditUI(false);
  switchSavedBuilderTab('coding');

  document.getElementById('b-c-title').value = '';
  document.getElementById('b-c-func').value = '';
  document.getElementById('b-c-prompt').value = '';
  document.getElementById('b-c-starter').value = '';
  document.getElementById('tc-builder-list').innerHTML = '';
  addTestCaseRow();
  renderAll();
  alert(isUpdating ? 'Coding question updated in your storage folder!' : 'Coding question saved to your storage folder!');
}

function renderBuilderLists() {
  const tList = document.getElementById('saved-theory-list');
  const cList = document.getElementById('saved-coding-list');
  const countTheoryEl = document.getElementById('count-theory');
  const countCodingEl = document.getElementById('count-coding');
  const mergedCountTheoryEl = document.getElementById('merged-count-theory');
  const mergedCountCodingEl = document.getElementById('merged-count-coding');

  if (countTheoryEl) countTheoryEl.innerText = questionBank.theory.length;
  if (countCodingEl) countCodingEl.innerText = questionBank.coding.length;
  if (mergedCountTheoryEl) mergedCountTheoryEl.innerText = questionBank.theory.length;
  if (mergedCountCodingEl) mergedCountCodingEl.innerText = questionBank.coding.length;

  tList.innerHTML = questionBank.theory.map((q, idx) => {
    const isEditing = editingTheoryIndex === idx;
    return `
      <div class="list-item" style="${isEditing ? 'border: 1px solid #3b82f6;' : ''}">
        <div style="flex: 1; min-width: 0; padding-right: 12px;">
          <span class="badge">${escapeHtml(q.category)}</span>
          ${isEditing ? '<span class="badge" style="background:#1d4ed8; color:#fff; margin-left:6px;">Editing</span>' : ''}
          <div style="margin-top:6px; font-size:14px; word-break:break-word;">${escapeHtml(q.question)}</div>
        </div>
        <div style="display:flex; gap:6px; flex-shrink:0;">
          <button class="btn" style="padding:6px 10px;" onclick="editTheoryQuestion(${idx})">Edit</button>
          <button class="btn btn-danger" style="padding:6px 10px;" onclick="promptDeleteQuestion('theory', ${idx})">Delete</button>
        </div>
      </div>
    `;
  }).join('') || '<p style="color:var(--muted);">No theory questions yet.</p>';

  cList.innerHTML = questionBank.coding.map((q, idx) => {
    const isEditing = editingCodingIndex === idx;
    return `
      <div class="list-item" style="${isEditing ? 'border: 1px solid #3b82f6;' : ''}">
        <div style="flex: 1; min-width: 0; padding-right: 12px;">
          <strong>${escapeHtml(q.title)}</strong> <small style="color:var(--muted);">(${escapeHtml(q.functionName)})</small>
          ${isEditing ? '<span class="badge" style="background:#1d4ed8; color:#fff; margin-left:6px;">Editing</span>' : ''}
          <div style="font-size:12px; color:var(--muted); margin-top:4px;">${q.testCases.length} test cases</div>
        </div>
        <div style="display:flex; gap:6px; flex-shrink:0;">
          <button class="btn" style="padding:6px 10px;" onclick="editCodingQuestion(${idx})">Edit</button>
          <button class="btn btn-danger" style="padding:6px 10px;" onclick="promptDeleteQuestion('coding', ${idx})">Delete</button>
        </div>
      </div>
    `;
  }).join('') || '<p style="color:var(--muted);">No coding questions yet.</p>';

  switchSavedBuilderTab(activeSavedBuilderTab);
}

function promptDeleteQuestion(type, index) {
  const item = questionBank[type][index];
  if (!item) return;

  pendingDelete = { type, index };
  const label = type === 'theory'
    ? `[${item.category}] ${item.question}`
    : `${item.title} (${item.functionName})`;

  document.getElementById('delete-modal-message').innerText =
    `Are you sure you want to permanently delete this ${type === 'theory' ? 'Theory / Scenario' : 'Coding'} question?`;
  document.getElementById('delete-modal-preview').innerText = label;
  document.getElementById('delete-modal').classList.add('open');
}

function closeDeleteModal() {
  pendingDelete = null;
  document.getElementById('delete-modal').classList.remove('open');
}

async function confirmDelete() {
  if (!pendingDelete) return;

  if (pendingDelete.type === 'testcase-row') {
    if (pendingDelete.rowElement) {
      pendingDelete.rowElement.remove();
    }
    closeDeleteModal();
    return;
  }

  const { type, index } = pendingDelete;

  if (type === 'theory' && editingTheoryIndex !== null) {
    if (editingTheoryIndex === index) {
      cancelEditTheory();
    } else if (editingTheoryIndex > index) {
      editingTheoryIndex--;
    }
  }

  if (type === 'coding' && editingCodingIndex !== null) {
    if (editingCodingIndex === index) {
      cancelEditCoding();
    } else if (editingCodingIndex > index) {
      editingCodingIndex--;
    }
  }

  questionBank[type].splice(index, 1);
  await window.api.saveQuestions(questionBank);
  closeDeleteModal();
  renderAll();
}

async function exportBank() {
  const res = await window.api.exportJson(questionBank);
  if (res.success) alert('Exported successfully to: ' + res.filePath);
}

async function importBank() {
  const res = await window.api.importJson();
  if (res.success) {
    questionBank = res.data;
    theoryIndex = 0;
    codingIndex = 0;
    verbalTestStarted = false;
    codingTestStarted = false;
    verbalScores = {};
    codingStatuses = {};
    cancelEditTheory();
    cancelEditCoding();
    renderAll();
    alert('Question bank imported and synced to your active storage folder!');
  } else if (res.error) {
    alert(res.error);
  }
}
