const { app, BrowserWindow, ipcMain, dialog, session, Menu } = require('electron');

const path = require('path');
const fs = require('fs');
const vm = require('vm');
const { spawn } = require('child_process');
const CONFIG_FILE = path.join(app.getPath('userData'), 'app-config.json');
const DEFAULT_DATA_DIR = app.getPath('userData');
const DATA_FILENAME = 'interview-questions.json';

let whisperTranscriber = null;
let transcriberPromise = null;

async function getTranscriber() {
  if (whisperTranscriber) return whisperTranscriber;
  if (!transcriberPromise) {
    transcriberPromise = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');

      const bundledModelDir = app.isPackaged
        ? path.join(process.resourcesPath, 'models')
        : path.join(__dirname, 'models');

      if (fs.existsSync(bundledModelDir)) {
        env.cacheDir = bundledModelDir;
        env.allowRemoteModels = false;
        env.allowLocalModels = true;
      } else {
        env.cacheDir = path.join(app.getPath('userData'), 'whisper-models');
      }

      whisperTranscriber = await pipeline(
        'automatic-speech-recognition',
        'Xenova/whisper-tiny.en',
        {
          dtype: {
            encoder_model: 'q8',
            decoder_model_merged: 'q8'
          },
          device: 'cpu'
        }
      );
      return whisperTranscriber;
    })().catch((err) => {
      transcriberPromise = null;
      throw err;
    });
  }
  return transcriberPromise;
}


// ==========================================
// PERSISTENT WINDOWS WINMM.DLL MIC RECORDER
// ==========================================
let recorderProc = null;
let currentWavPath = null;
let pendingResolve = null;

function ensureRecorderProcess() {
  if (recorderProc && !recorderProc.killed) return recorderProc;

  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinMM {
    [DllImport("winmm.dll", EntryPoint = "mciSendStringA", CharSet = CharSet.Ansi)]
    public static extern int mciSendString(string command, StringBuilder buffer, int bufferSize, IntPtr hwndCallback);
}
"@
$sb = New-Object System.Text.StringBuilder 256
while (($line = [Console]::ReadLine()) -ne $null) {
    if ($line -eq "START") {
        [WinMM]::mciSendString("close micrec", $sb, 256, [IntPtr]::Zero) | Out-Null
        $r1 = [WinMM]::mciSendString("open new Type waveaudio Alias micrec", $sb, 256, [IntPtr]::Zero)
        [WinMM]::mciSendString("set micrec time format ms bitspersample 16 channels 1 samplespersec 16000 bytespersec 32000 alignment 2", $sb, 256, [IntPtr]::Zero) | Out-Null
        $r2 = [WinMM]::mciSendString("record micrec", $sb, 256, [IntPtr]::Zero)
        if ($r1 -eq 0 -and $r2 -eq 0) {
            [Console]::WriteLine("STARTED")
        } else {
            [Console]::WriteLine("ERR:" + $r1 + ":" + $r2)
        }
    } elseif ($line.StartsWith("STOP|")) {
        $outPath = $line.Substring(5)
        [WinMM]::mciSendString("stop micrec", $sb, 256, [IntPtr]::Zero) | Out-Null
        $r3 = [WinMM]::mciSendString('save micrec "' + $outPath + '"', $sb, 256, [IntPtr]::Zero)
        [WinMM]::mciSendString("close micrec", $sb, 256, [IntPtr]::Zero) | Out-Null
        if ($r3 -eq 0) {
            [Console]::WriteLine("STOPPED")
        } else {
            [Console]::WriteLine("ERR_SAVE:" + $r3)
        }
    }
}
`;

  recorderProc = spawn('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    psScript
  ]);

  let stdoutBuffer = '';
  recorderProc.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk.toString();
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = lines.pop();
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed && pendingResolve) {
        const resolveFn = pendingResolve;
        pendingResolve = null;
        resolveFn(trimmed);
      }
    }
  });

  recorderProc.on('exit', () => {
    recorderProc = null;
    if (pendingResolve) {
      const resolveFn = pendingResolve;
      pendingResolve = null;
      resolveFn('ERR_EXIT');
    }
  });

  return recorderProc;
}

function sendRecorderCommand(cmd) {
  return new Promise((resolve) => {
    const proc = ensureRecorderProcess();
    pendingResolve = resolve;
    proc.stdin.write(cmd + '\n');
  });
}

function wavBufferToFloat32(buffer) {
  let offset = 12; // Skip RIFF header
  let sampleRate = 16000;
  let numChannels = 1;
  let bitsPerSample = 16;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);

    if (chunkId === 'fmt ') {
      numChannels = buffer.readUInt16LE(offset + 10);
      sampleRate = buffer.readUInt32LE(offset + 12);
      bitsPerSample = buffer.readUInt16LE(offset + 22);
    } else if (chunkId === 'data') {
      const dataStart = offset + 8;
      const dataEnd = Math.min(dataStart + chunkSize, buffer.length);
      const bytesPerSample = bitsPerSample / 8;
      const totalFrames = Math.floor((dataEnd - dataStart) / (bytesPerSample * numChannels));
      const mono = new Float32Array(totalFrames);

      for (let i = 0; i < totalFrames; i++) {
        let sum = 0;
        for (let ch = 0; ch < numChannels; ch++) {
          const pos = dataStart + (i * numChannels + ch) * bytesPerSample;
          if (bitsPerSample === 16) {
            sum += buffer.readInt16LE(pos) / 32768.0;
          } else if (bitsPerSample === 8) {
            sum += (buffer.readUInt8(pos) - 128) / 128.0;
          }
        }
        mono[i] = sum / numChannels;
      }

      if (sampleRate === 16000) return mono;

      const ratio = sampleRate / 16000;
      const newLen = Math.round(mono.length / ratio);
      const resampled = new Float32Array(newLen);
      for (let i = 0; i < newLen; i++) {
        const src = i * ratio;
        const idx0 = Math.floor(src);
        const idx1 = Math.min(idx0 + 1, mono.length - 1);
        const frac = src - idx0;
        resampled[i] = mono[idx0] * (1 - frac) + mono[idx1] * frac;
      }
      return resampled;
    }

    offset += 8 + chunkSize + (chunkSize % 2);
  }

  return new Float32Array(0);
}

const DEFAULT_QUESTIONS = {
  theory: [
    {
      id: 'T1',
      category: 'Playwright Architecture',
      question: 'How do you handle multi-role authentication efficiently across a large Playwright test suite?',
      answer: 'Use a global setup script to log in once per role via UI or API, save the browser cookies and local storage using storageState into JSON files, and reuse those state files across test projects.',
      keywords: ['global setup', 'storageState', 'cookies', 'local storage', 'reuse']
    },
    {
      id: 'T2',
      category: 'Cucumber BDD Scenario',
      question: 'Two step definition files need to share a dynamically generated order ID during a scenario without using static variables. How do you design this?',
      answer: 'Use Dependency Injection such as PicoContainer or Spring to inject a shared scenario context object into the constructors of both step definition classes so each scenario gets an isolated state.',
      keywords: ['dependency injection', 'picocontainer', 'scenario context', 'constructor', 'isolated']
    }
  ],
  coding: [
    {
      id: 'C1',
      title: 'First Non-Repeating Character',
      difficulty: 'Medium',
      prompt: 'Write a function firstUniqueChar(str) that returns the first character that does not repeat in a lowercase string, or null if all characters repeat.',
      functionName: 'firstUniqueChar',
      starterCode: 'function firstUniqueChar(str) {\n  // Write your solution here\n  \n}',
      testCases: [
        { input: ['automation'], expected: 'u' },
        { input: ['aabbcc'], expected: null },
        { input: ['swiss'], expected: 'w' }
      ]
    }
  ]
};

function getConfig() {
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
    } catch (e) {
      return { storageDir: DEFAULT_DATA_DIR };
    }
  }
  return { storageDir: DEFAULT_DATA_DIR };
}

function saveConfig(config) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf-8');
}

function getDataFilePath() {
  const config = getConfig();
  const dir = config.storageDir && fs.existsSync(config.storageDir) ? config.storageDir : DEFAULT_DATA_DIR;
  return path.join(dir, DATA_FILENAME);
}

function ensureDataFile() {
  const filePath = getDataFilePath();
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, JSON.stringify(DEFAULT_QUESTIONS, null, 2), 'utf-8');
  }
  return filePath;
}

function createWindow() {
    const win = new BrowserWindow({
    width: 1280,
    height: 860,
    fullscreen: true,
    show: false,
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  // Keyboard shortcuts: F11 (Fullscreen), Escape (Exit Fullscreen), F5 / Ctrl+R (Reload)
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;

    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'Escape' && win.isFullScreen()) {
      win.setFullScreen(false);
    } else if (input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r')) {
      win.reload();
      event.preventDefault();
    }
  });


  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    return permission === 'media';
  });

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'media') {
      return callback(true);
    }
    callback(false);
  });

    // Show Reload / Quit prompt if the renderer crashes
  win.webContents.on('render-process-gone', async (event, details) => {
    console.error('Renderer process gone:', details);
    if (details.reason === 'clean-exit') return;

    const { response } = await dialog.showMessageBox(win, {
      type: 'error',
      title: 'Application Crashed',
      message: 'Mock Interview Studio encountered an unexpected error.',
      detail: `Crash reason: ${details.reason}`,
      buttons: ['Reload Application', 'Quit'],
      defaultId: 0,
      cancelId: 1
    });

    if (response === 0) {
      win.reload();
    } else {
      app.quit();
    }
  });

  // Show Reload / Wait prompt if the UI freezes
  win.on('unresponsive', async () => {
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      title: 'Application Not Responding',
      message: 'The window has stopped responding.',
      buttons: ['Reload Application', 'Keep Waiting'],
      defaultId: 0,
      cancelId: 1
    });

    if (response === 0) {
      win.reload();
    }
  });


  win.loadFile('index.html');
}


app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  ensureDataFile();
  createWindow();

  // Warm up quantized Whisper model & recorder in the background on startup
  ensureRecorderProcess();
  getTranscriber().catch((err) => {
    console.error('Whisper background preload failed:', err);
  });
});

app.on('window-all-closed', () => {
  if (recorderProc && !recorderProc.killed) {
    recorderProc.kill();
  }
  if (process.platform !== 'darwin') app.quit();
});

// IPC: Start Main-Process Windows Microphone Recording
ipcMain.handle('start-recording', async () => {
  try {
    currentWavPath = path.join(app.getPath('temp'), `mock-interview-${Date.now()}.wav`);
    const response = await sendRecorderCommand('START');
    if (response === 'STARTED') {
      return { success: true };
    }
    return { success: false, error: `Microphone start failed (${response})` };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: Stop Recording & Transcribe Offline with Quantized Whisper (q8)
ipcMain.handle('stop-and-transcribe', async () => {
  try {
    if (!currentWavPath) {
      return { success: false, error: 'No active recording found.' };
    }

    const wavPath = currentWavPath;
    currentWavPath = null;

    const response = await sendRecorderCommand(`STOP|${wavPath}`);
    if (response !== 'STOPPED' || !fs.existsSync(wavPath)) {
      return { success: false, error: `Failed to save audio (${response})` };
    }

    const wavBuffer = fs.readFileSync(wavPath);
    try { fs.unlinkSync(wavPath); } catch (e) {}

    const float32Audio = wavBufferToFloat32(wavBuffer);
    if (float32Audio.length === 0) {
      return { success: false, error: 'Recorded audio was empty.' };
    }

    const transcriber = await getTranscriber();
    const output = await transcriber(float32Audio, {
      chunk_length_s: 30,
      stride_length_s: 5
    });

    const text = (output && output.text ? output.text : '').trim();
    return { success: true, text };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: Fallback Direct Audio Buffer Transcription
ipcMain.handle('transcribe-audio', async (event, audioSamples) => {
  try {
    const transcriber = await getTranscriber();
    const float32Audio = audioSamples instanceof Float32Array
      ? audioSamples
      : new Float32Array(audioSamples);

    const output = await transcriber(float32Audio, {
      chunk_length_s: 30,
      stride_length_s: 5
    });
    const text = (output && output.text ? output.text : '').trim();
    return { success: true, text };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: Get Current Storage Path
ipcMain.handle('get-storage-info', () => {
  const filePath = ensureDataFile();
  return { filePath, dir: path.dirname(filePath) };
});

// IPC: Choose Cloud Sync Folder (OneDrive / Google Drive)
ipcMain.handle('select-storage-folder', async () => {
  const { filePaths } = await dialog.showOpenDialog({
    title: 'Select OneDrive or Google Drive Sync Folder',
    properties: ['openDirectory', 'createDirectory']
  });

  if (filePaths && filePaths.length > 0) {
    const newDir = filePaths[0];
    const oldFilePath = getDataFilePath();
    const newFilePath = path.join(newDir, DATA_FILENAME);

    if (!fs.existsSync(newFilePath) && fs.existsSync(oldFilePath)) {
      fs.copyFileSync(oldFilePath, newFilePath);
    }

    saveConfig({ storageDir: newDir });
    const actualPath = ensureDataFile();
    const data = JSON.parse(fs.readFileSync(actualPath, 'utf-8'));
    return { success: true, filePath: actualPath, data };
  }
  return { success: false };
});

// IPC: Load & Save Questions
ipcMain.handle('load-questions', () => {
  const filePath = ensureDataFile();
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
});

ipcMain.handle('save-questions', (event, data) => {
  const filePath = ensureDataFile();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
  return { success: true, filePath };
});

// IPC: Open Theory Questions, Answers & Keywords Study Window
let studyWindow = null;

ipcMain.handle('open-theory-study-window', () => {
  if (studyWindow && !studyWindow.isDestroyed()) {
    studyWindow.focus();
    studyWindow.reload();
    return { success: true };
  }

  const filePath = ensureDataFile();
  const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  const theoryList = Array.isArray(data.theory) ? data.theory : [];

  studyWindow = new BrowserWindow({
    width: 980,
    height: 800,
    title: 'Theory Interview Study Guide',
    backgroundColor: '#0f172a',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  studyWindow.setMenuBarVisibility(false);

  const safeJson = JSON.stringify(theoryList).replace(/</g, '\\u003c');

  const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Theory Interview Study Guide</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0f172a;
      color: #f8fafc;
      padding: 24px;
      line-height: 1.6;
    }
    .header {
      max-width: 900px;
      margin: 0 auto 20px;
      background: rgba(30, 41, 59, 0.85);
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 12px;
      padding: 18px 20px;
      position: sticky;
      top: 12px;
      z-index: 10;
      backdrop-filter: blur(8px);
    }
    .header-top {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 14px;
    }
    h1 {
      margin: 0;
      font-size: 20px;
      color: #f8fafc;
    }
    .count-badge {
      font-size: 12px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(59, 130, 246, 0.2);
      color: #93c5fd;
    }
    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    input, select, button {
      background: #0f172a;
      border: 1px solid rgba(148, 163, 184, 0.3);
      color: #f8fafc;
      border-radius: 8px;
      padding: 8px 12px;
      font-size: 13px;
    }
    input { flex: 1; min-width: 200px; }
    button {
      background: #2563eb;
      border-color: #2563eb;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #1d4ed8; }
    .container {
      max-width: 900px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .card {
      background: rgba(30, 41, 59, 0.7);
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 12px;
      padding: 20px;
    }
    .card-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10px;
    }
    .q-num {
      font-weight: 700;
      color: #93c5fd;
      font-size: 13px;
    }
    .cat-badge {
      font-size: 11px;
      font-weight: 600;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(148, 163, 184, 0.18);
      color: #cbd5e1;
    }
    .question-text {
      font-size: 16px;
      font-weight: 600;
      color: #ffffff;
      margin: 0 0 14px;
    }
    .answer-box {
      background: rgba(15, 23, 42, 0.75);
      border-left: 3px solid #10b981;
      border-radius: 6px;
      padding: 12px 14px;
      margin-bottom: 14px;
      font-size: 14px;
      color: #e2e8f0;
      white-space: pre-wrap;
    }
    .answer-label {
      display: block;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #34d399;
      margin-bottom: 4px;
    }
    .hidden-answer {
      filter: blur(6px);
      user-select: none;
      cursor: pointer;
    }
    .keywords-wrap {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .kw-label {
      font-size: 12px;
      font-weight: 600;
      color: #94a3b8;
      margin-right: 4px;
    }
    .kw-pill {
      font-size: 12px;
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(59, 130, 246, 0.18);
      border: 1px solid rgba(96, 165, 250, 0.35);
      color: #bfdbfe;
    }
    .empty {
      text-align: center;
      color: #94a3b8;
      padding: 40px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="header-top">
      <h1>📖 Theory Interview Study Guide</h1>
      <span id="visible-count" class="count-badge">0 Questions</span>
    </div>
    <div class="controls">
      <input type="text" id="search-input" placeholder="Search questions, answers, or keywords..." />
      <select id="category-filter">
        <option value="">All Categories</option>
      </select>
      <button type="button" id="toggle-answers-btn">Hide Answers (Self-Test)</button>
    </div>
  </div>

  <div id="questions-container" class="container"></div>

  <script>
    const questions = ${safeJson};
    let hideAnswers = false;

    const container = document.getElementById('questions-container');
    const searchInput = document.getElementById('search-input');
    const categoryFilter = document.getElementById('category-filter');
    const toggleBtn = document.getElementById('toggle-answers-btn');
    const countBadge = document.getElementById('visible-count');

    function escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    const categories = [...new Set(questions.map(q => q.category || 'General'))];
    categories.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      categoryFilter.appendChild(opt);
    });

    function render() {
      const term = searchInput.value.toLowerCase().trim();
      const selectedCat = categoryFilter.value;

      const filtered = questions.filter(q => {
        const cat = q.category || 'General';
        if (selectedCat && cat !== selectedCat) return false;
        if (!term) return true;
        const kws = Array.isArray(q.keywords) ? q.keywords.join(' ') : '';
        return (
          (q.question || '').toLowerCase().includes(term) ||
          (q.answer || '').toLowerCase().includes(term) ||
          cat.toLowerCase().includes(term) ||
          kws.toLowerCase().includes(term)
        );
      });

      countBadge.textContent = filtered.length + ' Question' + (filtered.length === 1 ? '' : 's');

      if (filtered.length === 0) {
        container.innerHTML = '<div class="card empty">No theory questions match your filter.</div>';
        return;
      }

      container.innerHTML = filtered.map((q, idx) => {
        const keywords = Array.isArray(q.keywords) && q.keywords.length > 0
          ? q.keywords.map(k => '<span class="kw-pill">' + escapeHtml(k) + '</span>').join('')
          : '<span style="font-size:12px;color:#64748b;">None specified</span>';

        return \`
          <div class="card">
            <div class="card-meta">
              <span class="q-num">Question #\${idx + 1}</span>
              <span class="cat-badge">\${escapeHtml(q.category || 'General')}</span>
            </div>
            <div class="question-text">\${escapeHtml(q.question)}</div>
            <div class="answer-box">
              <span class="answer-label">Reference Answer</span>
              <div class="answer-content \${hideAnswers ? 'hidden-answer' : ''}" onclick="this.classList.remove('hidden-answer')">\${escapeHtml(q.answer)}</div>
            </div>
            <div class="keywords-wrap">
              <span class="kw-label">Keywords:</span>
              \${keywords}
            </div>
          </div>
        \`;
      }).join('');
    }

    searchInput.addEventListener('input', render);
    categoryFilter.addEventListener('change', render);
    toggleBtn.addEventListener('click', () => {
      hideAnswers = !hideAnswers;
      toggleBtn.textContent = hideAnswers ? 'Show All Answers' : 'Hide Answers (Self-Test)';
      render();
    });

    render();
  </script>
</body>
</html>`;

  studyWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlContent));
  studyWindow.on('closed', () => {
    studyWindow = null;
  });

  return { success: true };
});


// IPC: Export / Import JSON
ipcMain.handle('export-json', async (event, data) => {
  const { filePath } = await dialog.showSaveDialog({
    title: 'Export Question Bank',
    defaultPath: 'mock-interview-questions.json',
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (filePath) {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    return { success: true, filePath };
  }
  return { success: false };
});

ipcMain.handle('import-json', async () => {
  const { filePaths } = await dialog.showOpenDialog({
    title: 'Import Question Bank',
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile']
  });
  if (filePaths && filePaths.length > 0) {
    const content = JSON.parse(fs.readFileSync(filePaths[0], 'utf-8'));
    if (content.theory && content.coding) {
      const targetPath = ensureDataFile();
      fs.writeFileSync(targetPath, JSON.stringify(content, null, 2), 'utf-8');
      return { success: true, data: content };
    }
    return { success: false, error: 'Invalid JSON structure. Must contain "theory" and "coding" arrays.' };
  }
  return { success: false };
});

// IPC: Execute & Validate JavaScript Code
ipcMain.handle('run-code', (event, { code, functionName, testCases }) => {
  const results = [];

  for (let i = 0; i < testCases.length; i++) {
    const tc = testCases[i];
    const caseLogs = [];
    const sandbox = {
      console: {
        log: (...args) => caseLogs.push(args.map(a => JSON.stringify(a)).join(' '))
      },
      __input: JSON.parse(JSON.stringify(tc.input)),
      __output: undefined
    };

    try {
      vm.createContext(sandbox);
      const scriptCode = `
        ${code}
        if (typeof ${functionName} !== 'function') {
          throw new Error("Function '${functionName}' is not defined.");
        }
        __output = ${functionName}(...__input);
      `;
      const script = new vm.Script(scriptCode);
      script.runInContext(sandbox, { timeout: 2000 });

      const passed = JSON.stringify(sandbox.__output) === JSON.stringify(tc.expected);
      results.push({
        caseNumber: i + 1,
        input: tc.input,
        expected: tc.expected,
        actual: sandbox.__output,
        passed,
        logs: caseLogs
      });
    } catch (err) {
      results.push({
        caseNumber: i + 1,
        input: tc.input,
        expected: tc.expected,
        actual: `Error: ${err.message}`,
        passed: false,
        logs: caseLogs
      });
    }
  }  

  return results;
});

// IPC: Quit Application
ipcMain.handle('quit-app', () => {
  if (recorderProc && !recorderProc.killed) {
    recorderProc.kill();
  }
  app.quit();
});
