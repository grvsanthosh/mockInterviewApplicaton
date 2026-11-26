# Mock Interview Studio

An Electron-based desktop mock interview studio featuring **Verbal Theory & Scenario** practice with an animated AI interviewer and offline speech recognition, **Live Coding** challenges with session and question timers, a **Question Builder** with an interactive **Study Guide**, and automatic **Cloud Folder Sync**.

---

## Features

### 1. Verbal Theory & Scenario Assessment

- **Animated AI Interviewer (TTS):** Reads interview questions aloud with synchronized mouth animation and full playback controls (**Play/Replay**, **Pause**, **Resume**, and **Stop**).
- **Offline Voice-to-Text Transcription:** Records your spoken answer natively and transcribes it locally using a quantized Whisper model (`Xenova/whisper-tiny.en`, `q8`) via `@huggingface/transformers`—no internet connection or API keys required after setup. You can also type or edit your transcript manually.
- **Automated Scoring & Keyword Feedback:** Evaluates responses using a weighted score (**70% keyword coverage** + **30% reference answer similarity**, with a **65% pass threshold**), highlighting matched and missed keywords.
- **Sidebar Navigation & Final Summary:** Jump between questions via the sidebar, retry individual questions, and view an overall pass/fail breakdown with a confetti celebration screen upon completion.

### 2. Live Coding Assessment

- **Interactive JavaScript Editor:** Includes starter code templates, quick reset, and a problem navigation sidebar showing completion status and time spent per challenge.
- **Sandboxed Test Runner:** Executes your JavaScript function in an isolated Node.js `vm` sandbox (2-second timeout per test case) against JSON test cases and displays `console.log` output alongside expected vs. actual results.
- **Right-Side Session & Question Timers:**
  - **Session Timer:** Tracks total elapsed time across your entire coding session, pauses automatically when switching tabs, and includes **Start / Pause / Resume** and **Reset** controls.
  - **Question Stopwatch:** Tracks time independently for each coding problem with a single **Start / Pause / Resume** toggle button and a **Reset** button.

### 3. Question Builder & Study Guide

- **Custom Question Management:** Create, edit, and delete **Theory/Scenario** questions (with categories, reference answers, and target keywords) and **Coding** problems (with function names, starter code, and dynamic JSON test cases).
- **Dedicated Theory Study Window (`📖 Study Theory Q&A`):** Opens a separate study guide window displaying all saved theory questions, reference answers, and keywords—complete with live search, category filtering, and a **Hide/Show Answers** toggle for self-testing.

### 4. Cloud Folder Sync & Backup

- **OneDrive / Google Drive Sync:** Point the app to any local or cloud-synced folder so `interview-questions.json` updates automatically across devices.
- **JSON Import & Export:** Export your question bank as a portable `.json` file or import existing question sets at any time.

---

## Project Structure

```text
mock-interview-app/
├── build/                    # App icons & Windows installer graphics
│   ├── icon.ico              # Windows icon (256x256 or 512x512)
│   ├── icon.icns             # macOS icon (512x512 or 1024x1024)
│   ├── icon.png              # Linux icon (512x512)
│   └── installerSidebar.bmp  # Optional Windows NSIS wizard banner (164x314)
├── models/                   # Auto-generated offline Whisper model cache (created at build)
├── dist/                     # Packaged desktop installers & executables (created at build)
├── download-model.js         # Pre-build script to download Whisper locally for offline bundling
├── index.html                # Application UI layout
├── main.js                   # Electron main process, IPC handlers, audio capture & VM runner
├── preload.js                # Context-isolated IPC bridge
├── renderer.js               # Frontend logic, timers, TTS, sidebars & Question Builder UI
└── package.json              # Dependencies, scripts & electron-builder configuration
```

---

## Prerequisites & Installation

- **Node.js:** v18 or higher (v20 LTS recommended)
- **OS Notes:**
  - **Windows 10/11:** Full support including native `winmm.dll` microphone capture via PowerShell.
  - **macOS / Linux:** Supports UI, coding sandbox, TTS, and text input; cross-platform builds require packaging on the respective OS (or Docker/CI for Linux).

### Install Dependencies

Open a terminal in the project root folder and run:

```bash
npm install
```

This installs `@huggingface/transformers`, `electron`, and `electron-builder`.

---

## Running in Development

To launch the application locally during development:

```bash
npm start
```

> **Note:** On first run, if `./models` does not exist yet, the quantized Whisper model will download automatically into your user data directory.

---

## Creating Desktop Builds

The build pipeline automatically runs `node download-model.js` first to bundle `Xenova/whisper-tiny.en` inside the installer so end users can transcribe speech completely offline on first launch.

### 1. Add Application Icons (Optional)

Before packaging, place your icon files inside the `build/` folder:

- `build/icon.ico` — Windows executable & installer icon
- `build/icon.icns` — macOS `.app` / `.dmg` icon
- `build/icon.png` — Linux AppImage / `.deb` icon
- `build/installerSidebar.bmp` — Optional `164x314` bitmap for the Windows setup wizard

### 2. Run Build Commands

Choose the build command for your target platform:

| Command | Output Target | Notes |
| :--- | :--- | :--- |
| `npm run dist` | Current OS default | Downloads model and builds for your current OS |
| `npm run dist:win` | Windows (`NSIS` installer + `Portable` `.exe`) | Outputs to `dist/` |
| `npm run dist:mac` | macOS (`.dmg` + `.zip`) | Must be run on a macOS machine |
| `npm run dist:linux` | Linux (`.AppImage` + `.deb`) | Run on Linux or WSL |
| `npm run dist:all` | Windows, macOS, and Linux | Builds all targets where supported |

### 3. Locate Your Installer

Once the build finishes, check the **`dist/`** directory:

- **Windows Installer:** `dist/Mock Interview Studio Setup 1.0.0.exe` (supports custom install paths, Desktop shortcut, and Start Menu shortcut)
- **Windows Portable:** `dist/Mock Interview Studio 1.0.0.exe` (runs standalone with no installation required)
- **macOS:** `dist/Mock Interview Studio-1.0.0.dmg`
- **Linux:** `dist/Mock Interview Studio-1.0.0.AppImage` and `.deb`

---

## Data Storage Locations

- **Default Question Bank:** Stored in your OS user data folder (e.g., `%APPDATA%\mock-interview-app\interview-questions.json` on Windows) unless changed 
via **Choose OneDrive / Google Drive Folder** in the Question Builder tab.


- **App Configuration:** Saved in `%APPDATA%\mock-interview-app\app-config.json` so your selected cloud sync folder persists across app updates.
