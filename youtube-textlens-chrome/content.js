// A normal page load can race with the installation-time injection.
(() => {
if (window.__textLensAttached) return;
window.__textLensAttached = true;
const BADGE_ID = "textlens-youtube-detector";
const SETTINGS_MODAL_ID = "textlens-settings-modal";
const SUBTITLE_ID = "textlens-youtube-subtitle";
const BADGE_MINIMIZED_KEY = "textLensBadgeMinimized";
const SUBTITLE_POSITION_KEY = "textLensSubtitlePosition";
const SUBTITLE_SETTINGS_KEY = "textLensSubtitleSettings";
const MANUAL_SUBTITLES_KEY = "textLensManualSubtitles";
const SETTINGS_POSITION_KEY = "textLensSettingsPosition";
const TEXT_COLOR_PRESETS = ["#ffd000", "#ffffff", "#f8fafc", "#38bdf8", "#4ade80", "#fb7185"];
const BACKGROUND_COLOR_PRESETS = ["#000000", "#111827", "#1f2937", "#3f2f00", "#052e2b", "#3b0764"];

for (const id of [BADGE_ID, SUBTITLE_ID, SETTINGS_MODAL_ID, "textlens-overlay-style"]) {
  document.getElementById(id)?.remove();
}
let lastVideoId = "";
let loadedSubtitleVideoId = "";
let subtitleCues = [];
let activeCueIndex = -1;
let subtitleDrag = null;
let subtitlePosition = {
  leftPercent: 50,
  topPercent: 76
};
let settingsDrag = null;
let settingsPosition = {
  left: null,
  top: null
};
let isBadgeMinimized = false;
let subtitleSettings = {
  backgroundColor: "#000000",
  fontSize: 34,
  opacity: 68,
  textColor: "#ffd000"
};

function extractVideoIdFromLocation() {
  const url = new URL(window.location.href);
  if (url.pathname !== "/watch") return "";
  return url.searchParams.get("v") || "";
}

function canonicalVideoUrl(videoId) {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

function getVideoTitle() {
  return (
    document.querySelector("h1.ytd-watch-metadata yt-formatted-string")?.textContent?.trim() ||
    document.querySelector("h1.title yt-formatted-string")?.textContent?.trim() ||
    document.title.replace(/\s+-\s+YouTube$/, "").trim()
  );
}

function getVideoElement() {
  return document.querySelector("video");
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";

  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

function parseTimestamp(value) {
  const match = value.trim().match(/(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})/);
  if (!match) return null;

  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  const millis = Number(match[4].padEnd(3, "0"));

  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

function stripCueSettings(value) {
  return value.trim().split(/\s+/)[0] || "";
}

function parseSrt(text) {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      const timeLineIndex = lines.findIndex((line) => line.includes("-->"));
      if (timeLineIndex === -1) return null;

      const [rawStart, rawEnd] = lines[timeLineIndex].split("-->");
      const start = parseTimestamp(stripCueSettings(rawStart));
      const end = parseTimestamp(stripCueSettings(rawEnd));
      if (start === null || end === null || end <= start) return null;

      const cueText = lines
        .slice(timeLineIndex + 1)
        .join("\n")
        .replace(/<[^>]+>/g, "")
        .trim();
      if (!cueText) return null;

      return { start, end, text: cueText };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);
}

function readPlaybackState() {
  const video = getVideoElement();
  if (!video) {
    return {
      duration: 0,
      isFound: false,
      isPaused: true,
      playbackRate: 1,
      time: 0
    };
  }

  return {
    duration: Number.isFinite(video.duration) ? video.duration : 0,
    isFound: true,
    isPaused: video.paused,
    playbackRate: video.playbackRate || 1,
    time: video.currentTime || 0
  };
}

let liveSession = null;
const intervals = [];
const navigationEvents = ["yt-page-data-updated", "yt-navigate-finish", "pageshow", "popstate"];
let stopped = false;
function detach() {
  if (stopped) return;
  stopped = true;
  liveSession = null;
  intervals.forEach(timer => clearInterval(timer));
  for (const name of navigationEvents) window.removeEventListener(name, detect);
  // Only remove this instance's UI. A replacement may already be running.
  for (const node of ownedNodes) node.remove();
  ownedNodes.clear();
  window.__textLensAttached = false;
}
const ownedNodes = new Set();
function connected() {
  if (stopped) return false;
  try { if (chrome.runtime?.id) return true; } catch {}
  detach();
  return false;
}
async function storage(method, value) {
  if (!connected()) return {};
  try { return await chrome.storage.local[method](value); }
  catch (error) {
    if (/extension context invalidated/i.test(error.message)) detach();
    else console.warn("[TextLens] Storage unavailable", error.message);
    return {};
  }
}
const translateHint = "Translate to Persian · Uses the selected model in TextLens";
function liveLabel(label, hint = translateHint) {
  const button = document.getElementById(BADGE_ID)?.querySelector('[data-role="translate"]');
  if (!button) return;
  button.textContent = label;
  button.title = hint;
  button.setAttribute("aria-label", hint);
}

function resetLive() {
  liveSession = null;
  liveLabel("Translate");
}

async function startLive() {
  detect(); // A click can precede yt-navigate-finish.
  const id = extractVideoIdFromLocation();
  if (!id || liveSession?.running) return;
  if (liveSession?.done) {
    liveSession.hidden = !liveSession.hidden;
    setSubtitleCues(liveSession.hidden ? [] : liveSession.cues, id);
    liveLabel(liveSession.hidden ? "Show FA" : "FA ✓", "Toggle Persian subtitles");
    return;
  }
  const session = {id, running:true, cursor:0, cues:[]};
  liveSession = session;
  liveLabel("Finding…", "Looking for YouTube captions");
  await pollLive(session, "start");
}

async function pollLive(session, action) {
  const current = () => connected() && liveSession === session && session.id === extractVideoIdFromLocation();
  if (!current()) return;
  const restoring = action === "restore";
  let result;
  try {
    result = await chrome.runtime.sendMessage({
      action:restoring ? "status" : action, id:session.id, cursor:session.cursor,
      position:Math.floor(readPlaybackState().time)
    });
  } catch {}
  if (!current()) return;
  if ((!result || result.error?.startsWith("The video changed")) && (session.retries || 0) < 3) {
    session.retries = (session.retries || 0) + 1;
    window.setTimeout(() => pollLive(session, action), 400 * session.retries);
    return;
  }
  session.retries = 0;
  if (restoring && (!result || ["missing","error"].includes(result.state))) {
    resetLive();
    return;
  }
  if (result?.state === "missing") {
    resetLive();
    return;
  }
  if (result?.cues?.length) {
    session.cursor = result.cursor;
    session.cues.push(...result.cues.map(cue => ({
      ...cue, text:cue.text.replace(/<[^>]+>/g, "").trim()
    })));
    session.cues.sort((a,b) => a.start-b.start);
    ensureSubtitle();
    setSubtitleCues(session.cues, session.id);
  }
  if (!result || result.state === "error") {
    session.running = false;
    const hint = result?.error || "Reload this YouTube tab and retry.";
    const label = !result ? "Reload tab" : hint.startsWith("Open ") ? "Open app" :
      hint.includes("no captions") ? "No captions" : hint.includes("Another video") ? "Busy" :
      hint.includes("translation settings") ? "Check model" : hint.includes("video changed") ? "Video changed" :
      hint.includes("sign-in") ? "Sign in" : "Retry";
    liveLabel(label, hint);
    return;
  }
  if (result.state === "done") {
    session.running = false;
    session.done = true;
    liveLabel("FA ✓", "Toggle Persian subtitles");
    return;
  }
  if (result.state === "extracting") liveLabel("Finding…", "Looking for YouTube captions");
  if (result.state === "translating") liveLabel(`FA · ${result.percent}%`, "Translating into Persian");
  session.running = true;
  window.setTimeout(() => pollLive(session, "status"), 1100);
}

function ensureBadge() {
  let badge = document.getElementById(BADGE_ID);
  if (badge) return badge;

  badge = document.createElement("div");
  ownedNodes.add(badge);
  badge.id = BADGE_ID;
  badge.dataset.version = chrome.runtime?.getManifest?.().version || "";
  badge.innerHTML = `
    <div class="textlens-card">
      <button class="textlens-mini" type="button" data-role="expand" title="Expand TextLens">T</button>
      <div class="textlens-expanded">
        <div class="textlens-mark" aria-hidden="true">T</div>
        <div class="textlens-main">
          <div class="textlens-live">
            <span class="textlens-status" data-role="state" title="Playback state">...</span>
            <span data-role="time">0:00 / 0:00</span>
            <span data-role="rate">1x</span>
          </div>
        </div>
        <div class="textlens-actions">
          <button type="button" data-role="translate" title="${translateHint}" aria-label="${translateHint}" aria-live="polite">Translate</button>
          <button class="textlens-icon-button" type="button" data-role="loadSrt" title="Load SRT file" aria-label="Load SRT file">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm-.5 2.4L16.6 8H14a.5.5 0 0 1-.5-.5V5.4ZM8 13h3v-2a1 1 0 1 1 2 0v2h3a1 1 0 1 1 0 2h-3v2a1 1 0 1 1-2 0v-2H8a1 1 0 1 1 0-2Z" fill="currentColor"/>
            </svg>
          </button>
          <input class="textlens-badge-file-input" data-role="badgeSrtFile" type="file" accept=".srt,text/plain" />
          <button class="textlens-icon-button" type="button" data-role="settings" title="Subtitle settings" aria-label="Subtitle settings">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 8.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2Zm8.2 3.6c0-.5 0-1-.1-1.4l2-1.5-2-3.5-2.4 1a8.2 8.2 0 0 0-2.4-1.4L15 2h-4l-.4 2.8c-.8.3-1.6.7-2.4 1.4l-2.4-1-2 3.5 2 1.5a9 9 0 0 0 0 2.8l-2 1.5 2 3.5 2.4-1c.7.6 1.5 1 2.4 1.4L11 22h4l.4-2.8c.8-.3 1.6-.7 2.4-1.4l2.4 1 2-3.5-2-1.5c.1-.5.1-1 .1-1.4Z" fill="currentColor"/>
            </svg>
          </button>
          <button class="textlens-icon-button" type="button" data-role="minimize" title="Minimize" aria-label="Minimize">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 11h12a1 1 0 1 1 0 2H6a1 1 0 1 1 0-2Z" fill="currentColor"/>
            </svg>
          </button>
        </div>
      </div>
    </div>
  `;

  const style = document.createElement("style");
  style.textContent = `
    @import url("https://fonts.googleapis.com/css2?family=Vazirmatn:wght@400;500;600&display=swap");
    #${BADGE_ID} {
      position: fixed;
      right: 18px;
      bottom: 18px;
      z-index: 2147483647;
      font-family: Inter, Arial, sans-serif;
      color: #fff;
      transition:
        opacity 180ms ease,
        transform 220ms cubic-bezier(0.2, 0.9, 0.2, 1);
    }
    #${BADGE_ID}.is-minimized {
      opacity: 0.25;
      transform: scale(0.96);
    }
    #${BADGE_ID}.is-minimized:hover {
      opacity: 1;
      transform: scale(1);
    }
    #${BADGE_ID} .textlens-card {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 48px;
      max-width: min(560px, calc(100vw - 36px));
      padding: 9px 10px;
      background:
        linear-gradient(135deg, rgba(255, 208, 0, 0.12), transparent 34%),
        rgba(8, 8, 8, 0.86);
      border: 1px solid rgba(255, 208, 0, 0.52);
      border-radius: 999px;
      box-shadow:
        0 18px 48px rgba(0, 0, 0, 0.42),
        inset 0 1px 0 rgba(255, 255, 255, 0.06);
      backdrop-filter: blur(18px) saturate(1.2);
      transition:
        width 240ms cubic-bezier(0.2, 0.9, 0.2, 1),
        max-width 240ms cubic-bezier(0.2, 0.9, 0.2, 1),
        height 240ms cubic-bezier(0.2, 0.9, 0.2, 1),
        min-height 240ms cubic-bezier(0.2, 0.9, 0.2, 1),
        padding 240ms cubic-bezier(0.2, 0.9, 0.2, 1),
        border-radius 240ms cubic-bezier(0.2, 0.9, 0.2, 1),
        gap 180ms ease,
        box-shadow 180ms ease;
    }
    #${BADGE_ID} .textlens-expanded {
      display: flex;
      align-items: center;
      gap: 10px;
      max-width: 520px;
      overflow: hidden;
      opacity: 1;
      transition:
        max-width 220ms cubic-bezier(0.2, 0.9, 0.2, 1),
        opacity 140ms ease;
    }
    #${BADGE_ID}.is-minimized .textlens-card {
      width: 38px;
      height: 38px;
      min-height: 38px;
      max-width: 38px;
      justify-content: center;
      gap: 0;
      padding: 0;
      border-radius: 50%;
    }
    #${BADGE_ID}.is-minimized .textlens-expanded {
      max-width: 0;
      opacity: 0;
      pointer-events: none;
    }
    #${BADGE_ID}:not(.is-minimized) .textlens-mini {
      width: 0;
      opacity: 0;
      pointer-events: none;
      transform: scale(0.72);
    }
    #${BADGE_ID} .textlens-mini {
      width: 38px;
      height: 38px;
      padding: 0;
      border-radius: 50%;
      overflow: hidden;
      font-size: 20px;
      line-height: 1;
      opacity: 1;
      transform: scale(1);
      transition:
        width 220ms cubic-bezier(0.2, 0.9, 0.2, 1),
        opacity 140ms ease,
        transform 220ms cubic-bezier(0.2, 0.9, 0.2, 1);
    }
    #${BADGE_ID} .textlens-main {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    #${BADGE_ID} .textlens-mark {
      display: grid;
      width: 30px;
      height: 30px;
      flex: 0 0 auto;
      place-items: center;
      border-radius: 50%;
      background: #ffd000;
      color: #080808;
      font-size: 18px;
      font-weight: 950;
      line-height: 1;
      box-shadow: 0 0 0 1px rgba(255, 208, 0, 0.52), 0 8px 20px rgba(255, 208, 0, 0.18);
    }
    #${BADGE_ID} .textlens-live {
      display: flex;
      align-items: center;
      gap: 5px;
      color: #f5f5f5;
      font-size: 11px;
      font-weight: 750;
    }
    #${BADGE_ID} .textlens-live span {
      display: inline-flex;
      align-items: center;
      min-height: 30px;
      padding: 0 9px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.11);
      white-space: nowrap;
    }
    #${BADGE_ID} .textlens-live .textlens-status {
      width: 30px;
      justify-content: center;
      padding: 0;
      color: #ffd000;
      font-size: 13px;
    }
    #${BADGE_ID} button {
      border: 1px solid rgba(255, 208, 0, 0.42);
      border-radius: 999px;
      background: rgba(255, 208, 0, 0.14);
      color: #ffd000;
      cursor: pointer;
      font-size: 12px;
      font-weight: 850;
      padding: 0;
      transition:
        background 140ms ease,
        border-color 140ms ease,
        color 140ms ease,
        transform 140ms ease;
    }
    #${BADGE_ID} button:hover {
      background: #ffd000;
      border-color: #ffd000;
      color: #080808;
      transform: translateY(-1px);
    }
    #${BADGE_ID} .textlens-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    #${BADGE_ID} [data-role="translate"] {
      height: 34px;
      padding: 0 11px;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    #${SUBTITLE_ID}:empty { display: none; }
    #${SUBTITLE_ID} { white-space: pre-line; }
    #${BADGE_ID} .textlens-badge-file-input {
      display: none;
    }
    #${BADGE_ID} .textlens-icon-button {
      display: grid;
      width: 34px;
      height: 34px;
      place-items: center;
      padding: 0;
      font-size: 16px;
      line-height: 1;
    }
    #${BADGE_ID} .textlens-icon-button svg {
      width: 18px;
      height: 18px;
    }
    #${BADGE_ID} .textlens-icon-button.is-flashing {
      background: #ffd000;
      border-color: #ffd000;
      color: #080808;
      box-shadow: 0 0 0 4px rgba(255, 208, 0, 0.16);
    }
    #${SETTINGS_MODAL_ID} {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      display: grid;
      place-items: center;
      padding: 24px;
      background: rgba(0, 0, 0, 0.48);
      font-family: Inter, Arial, sans-serif;
      color: #fff;
    }
    #${SETTINGS_MODAL_ID} {
      pointer-events: none;
    }
    #${SETTINGS_MODAL_ID} .textlens-modal-card {
      width: min(520px, 100%);
      padding: 22px;
      background: #101010;
      border: 1px solid rgba(255, 208, 0, 0.72);
      box-shadow: 0 24px 80px rgba(0, 0, 0, 0.46);
    }
    #${SETTINGS_MODAL_ID} .textlens-modal-card {
      width: min(560px, 100%);
      max-height: min(760px, calc(100vh - 48px));
      overflow: auto;
      overscroll-behavior: contain;
      pointer-events: auto;
      border-radius: 18px;
      background:
        radial-gradient(circle at 18% 0%, rgba(255, 208, 0, 0.18), transparent 28%),
        #101010;
      animation: textlens-modal-in 220ms cubic-bezier(0.2, 0.9, 0.2, 1) both;
    }
    #${SETTINGS_MODAL_ID} .textlens-modal-card,
    #${SETTINGS_MODAL_ID} .textlens-modal-card * {
      box-sizing: border-box;
    }
    #${SETTINGS_MODAL_ID} .textlens-settings-header {
      position: sticky;
      top: -22px;
      z-index: 1;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      margin: -6px -6px 10px;
      padding: 8px 6px;
      background:
        linear-gradient(180deg, rgba(16, 16, 16, 0.98), rgba(16, 16, 16, 0.92));
      cursor: move;
      user-select: none;
      -webkit-user-select: none;
    }
    #${SETTINGS_MODAL_ID} button {
      box-sizing: border-box;
      border: 0;
      background: #ffd000;
      color: #080808;
      cursor: pointer;
      font-family: Inter, Arial, sans-serif;
      font-size: 12px;
      font-weight: 900;
      padding: 9px 12px;
    }
    #${SETTINGS_MODAL_ID} .textlens-close-button {
      display: grid;
      width: 32px;
      height: 32px;
      place-items: center;
      padding: 0;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.12);
      color: #fff;
      font-size: 20px;
      line-height: 1;
    }
    #${SETTINGS_MODAL_ID} .textlens-close-button:hover {
      background: #ffd000;
      color: #080808;
    }
    #${SETTINGS_MODAL_ID} .textlens-modal-title {
      margin: 0;
      color: #ffd000;
      font-size: 14px;
      font-weight: 900;
      text-transform: uppercase;
    }
    #${SETTINGS_MODAL_ID} .textlens-settings-tabs {
      display: flex;
      gap: 18px;
      margin: 10px -2px 4px;
      padding: 0 2px 10px;
      border-bottom: 1px solid rgba(255, 208, 0, 0.22);
      background: transparent;
    }
    #${SETTINGS_MODAL_ID} .textlens-settings-tabs button {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      min-height: 34px;
      padding: 6px 0;
      border-radius: 0;
      background: transparent;
      color: #b8b8b8;
      font-size: 12px;
      letter-spacing: 0;
      transition:
        color 160ms ease,
        transform 160ms ease;
    }
    #${SETTINGS_MODAL_ID} .textlens-settings-tabs button::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      bottom: -11px;
      height: 3px;
      border-radius: 999px;
      background: #ffd000;
      opacity: 0;
      transform: scaleX(0.4);
      transition:
        opacity 160ms ease,
        transform 160ms ease;
    }
    #${SETTINGS_MODAL_ID} .textlens-settings-tabs button.is-active {
      background: transparent;
      color: #ffd000;
      box-shadow: none;
    }
    #${SETTINGS_MODAL_ID} .textlens-settings-tabs button.is-active::after {
      opacity: 1;
      transform: scaleX(1);
    }
    #${SETTINGS_MODAL_ID} .textlens-settings-tabs button:not(.is-active):hover {
      color: #fff;
    }
    #${SETTINGS_MODAL_ID} .textlens-tab-panel {
      display: none;
      animation: textlens-tab-in 180ms ease both;
    }
    #${SETTINGS_MODAL_ID} .textlens-tab-panel.is-active {
      display: block;
    }
    #${SETTINGS_MODAL_ID} .textlens-settings-grid {
      display: grid;
      gap: 14px;
      margin-top: 18px;
    }
    #${SETTINGS_MODAL_ID} label {
      display: grid;
      gap: 7px;
      color: #cfcfcf;
      font-size: 13px;
      font-weight: 800;
    }
    #${SETTINGS_MODAL_ID} .textlens-swatch-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    #${SETTINGS_MODAL_ID} .textlens-swatch {
      width: 30px;
      height: 30px;
      border: 2px solid rgba(255, 255, 255, 0.12);
      border-radius: 999px;
      cursor: pointer;
      box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.5);
    }
    #${SETTINGS_MODAL_ID} .textlens-swatch.is-active {
      border-color: #ffd000;
      box-shadow:
        0 0 0 2px rgba(255, 208, 0, 0.22),
        inset 0 0 0 1px rgba(0, 0, 0, 0.5);
    }
    #${SETTINGS_MODAL_ID} input[type="range"] {
      box-sizing: border-box;
      width: 100%;
      accent-color: #ffd000;
    }
    #${SETTINGS_MODAL_ID} input[type="color"] {
      box-sizing: border-box;
      width: 64px;
      height: 34px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: #060606;
      padding: 4px;
    }
    #${SETTINGS_MODAL_ID} input[type="text"],
    #${SETTINGS_MODAL_ID} input[type="password"],
    #${SETTINGS_MODAL_ID} input[type="url"],
    #${SETTINGS_MODAL_ID} select {
      box-sizing: border-box;
      width: 100%;
      min-height: 38px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 10px;
      background: rgba(0, 0, 0, 0.42);
      color: #fff;
      font: inherit;
      font-weight: 750;
      padding: 8px 10px;
      outline: none;
    }
    #${SETTINGS_MODAL_ID} input[type="text"]:focus,
    #${SETTINGS_MODAL_ID} input[type="password"]:focus,
    #${SETTINGS_MODAL_ID} input[type="url"]:focus,
    #${SETTINGS_MODAL_ID} select:focus {
      border-color: rgba(255, 208, 0, 0.8);
      box-shadow: 0 0 0 3px rgba(255, 208, 0, 0.12);
    }
    #${SETTINGS_MODAL_ID} select {
      appearance: auto;
      cursor: pointer;
    }
    #${SETTINGS_MODAL_ID} .textlens-custom-model {
      margin-top: 8px;
    }
    #${SETTINGS_MODAL_ID} .textlens-custom-model[hidden] {
      display: none;
    }
    #${SETTINGS_MODAL_ID} .textlens-setting-value {
      color: #ffd000;
      font-size: 12px;
      font-weight: 900;
    }
    #${SETTINGS_MODAL_ID} .textlens-position-action {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      padding: 12px;
      border: 1px solid rgba(255, 208, 0, 0.28);
      background: rgba(255, 208, 0, 0.06);
    }
    #${SETTINGS_MODAL_ID} .textlens-position-action span {
      color: #cfcfcf;
      font-size: 13px;
      font-weight: 800;
    }
    #${SETTINGS_MODAL_ID} .textlens-position-action span.is-error {
      color: #ff5a5f;
    }
    #${SETTINGS_MODAL_ID} .textlens-settings-divider {
      height: 1px;
      margin: 4px 0;
      background: rgba(255, 255, 255, 0.12);
    }
    #${SETTINGS_MODAL_ID} .textlens-modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      margin-top: 18px;
    }
    @keyframes textlens-backdrop-in {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    @keyframes textlens-modal-in {
      from {
        opacity: 0;
        transform: translateY(18px) scale(0.96);
      }
      to {
        opacity: 1;
        transform: translateY(0) scale(1);
      }
    }
    @keyframes textlens-tab-in {
      from {
        opacity: 0;
        transform: translateY(8px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }
    @keyframes textlens-spin {
      to { transform: rotate(360deg); }
    }
    #${SUBTITLE_ID} {
      position: absolute;
      left: 50%;
      top: 76%;
      z-index: 2147483647;
      max-width: min(82%, 960px);
      transform: translate(-50%, -50%);
      padding: 8px 18px 10px;
      background: rgba(0, 0, 0, 0.68);
      color: #ffd000;
      font-family: "Vazirmatn", Vazir, Tahoma, Arial, sans-serif;
      font-size: 34px;
      font-weight: 400;
      line-height: 1.35;
      direction: rtl;
      unicode-bidi: plaintext;
      text-align: center;
      text-shadow:
        0 2px 8px rgba(0, 0, 0, 0.95),
        0 0 2px rgba(0, 0, 0, 0.95);
      cursor: grab;
      pointer-events: auto;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
    }
    #${SUBTITLE_ID}:active {
      cursor: grabbing;
    }
  `;

  ownedNodes.add(style);
  style.id = "textlens-overlay-style";
  if (!document.getElementById(style.id)) document.documentElement.appendChild(style);
  badge.querySelector('[data-role="translate"]').addEventListener("click", event => {
    if (event.isTrusted) startLive();
  });
  document.documentElement.appendChild(badge);

  badge.querySelector('[data-role="loadSrt"]').addEventListener("click", () => {
    badge.querySelector('[data-role="badgeSrtFile"]').click();
  });
  badge.querySelector('[data-role="badgeSrtFile"]').addEventListener("change", async (event) => {
    await loadManualSrtFromInput(event.target.files?.[0], {
      triggerButton: badge.querySelector('[data-role="loadSrt"]')
    });
    event.target.value = "";
  });
  badge.querySelector('[data-role="settings"]').addEventListener("click", () => {
    showSettingsModal();
  });
  badge.querySelector('[data-role="minimize"]').addEventListener("click", async () => {
    isBadgeMinimized = true;
    applyBadgeMinimizedState();
    await saveBadgeMinimizedState();
  });
  badge.querySelector('[data-role="expand"]').addEventListener("click", async () => {
    isBadgeMinimized = false;
    applyBadgeMinimizedState();
    await saveBadgeMinimizedState();
  });

  applyBadgeMinimizedState();

  return badge;
}

function applyBadgeMinimizedState() {
  document.getElementById(BADGE_ID)?.classList.toggle("is-minimized", isBadgeMinimized);
}

async function saveBadgeMinimizedState() {
  await storage("set", {
    [BADGE_MINIMIZED_KEY]: isBadgeMinimized
  });
}

async function restoreBadgeMinimizedState() {
  const stored = await storage("get", BADGE_MINIMIZED_KEY);
  isBadgeMinimized = Boolean(stored[BADGE_MINIMIZED_KEY]);
}

function hexToRgb(hex) {
  const normalized = hex.replace("#", "");
  const value = Number.parseInt(normalized, 16);
  return {
    b: value & 255,
    g: (value >> 8) & 255,
    r: (value >> 16) & 255
  };
}

function applySubtitleSettings() {
  const subtitle = document.getElementById(SUBTITLE_ID);
  if (!subtitle) return;

  const background = hexToRgb(subtitleSettings.backgroundColor);
  subtitle.style.background =
    `rgba(${background.r}, ${background.g}, ${background.b}, ${subtitleSettings.opacity / 100})`;
  subtitle.style.color = subtitleSettings.textColor;
  subtitle.style.fontSize = `${subtitleSettings.fontSize}px`;
}

async function saveSubtitleSettings() {
  await storage("set", {
    [SUBTITLE_SETTINGS_KEY]: subtitleSettings
  });
}

async function restoreSubtitleSettings() {
  const stored = await storage("get", SUBTITLE_SETTINGS_KEY);
  const value = stored[SUBTITLE_SETTINGS_KEY];
  if (!value) return;

  subtitleSettings = {
    backgroundColor: value.backgroundColor || subtitleSettings.backgroundColor,
    fontSize: Number.isFinite(value.fontSize) ? value.fontSize : subtitleSettings.fontSize,
    opacity: Number.isFinite(value.opacity) ? value.opacity : subtitleSettings.opacity,
    textColor: value.textColor || subtitleSettings.textColor
  };
}

function applySettingsModalPosition(modal) {
  const card = modal.querySelector(".textlens-modal-card");
  if (!card) return;

  const placeCard = () => {
    const rect = card.getBoundingClientRect();
    const maxLeft = Math.max(12, window.innerWidth - rect.width - 12);
    const maxTop = Math.max(12, window.innerHeight - rect.height - 12);
    const fallbackLeft = Math.max(12, (window.innerWidth - rect.width) / 2);
    const fallbackTop = Math.max(12, (window.innerHeight - rect.height) / 2);
    const left = clamp(settingsPosition.left ?? fallbackLeft, 12, maxLeft);
    const top = clamp(settingsPosition.top ?? fallbackTop, 12, maxTop);

    modal.style.placeItems = "start";
    card.style.position = "fixed";
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    settingsPosition = { left, top };
  };

  if (settingsPosition.left === null || settingsPosition.top === null) return;
  const scheduleFrame = window.requestAnimationFrame || ((callback) => window.setTimeout(callback, 0));
  scheduleFrame(placeCard);
}

async function saveSettingsPosition() {
  await storage("set", {
    [SETTINGS_POSITION_KEY]: settingsPosition
  });
}

async function restoreSettingsPosition() {
  const stored = await storage("get", SETTINGS_POSITION_KEY);
  const value = stored[SETTINGS_POSITION_KEY];
  if (
    value &&
    (value.left === null || Number.isFinite(value.left)) &&
    (value.top === null || Number.isFinite(value.top))
  ) {
    settingsPosition = {
      left: value.left,
      top: value.top
    };
  }
}

function attachSettingsDrag(modal) {
  const card = modal.querySelector(".textlens-modal-card");
  const handle = modal.querySelector('[data-role="dragHandle"]');
  if (!card || !handle) return;

  let drag = null;

  handle.addEventListener("pointerdown", (event) => {
    if (event.target.dataset.role === "close") return;
    const rect = card.getBoundingClientRect();
    drag = {
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      pointerId: event.pointerId
    };
    handle.setPointerCapture(event.pointerId);
    modal.style.placeItems = "start";
    card.style.position = "fixed";
    card.style.left = `${rect.left}px`;
    card.style.top = `${rect.top}px`;
  });

  handle.addEventListener("pointermove", (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const rect = card.getBoundingClientRect();
    const left = clamp(event.clientX - drag.offsetX, 12, window.innerWidth - rect.width - 12);
    const top = clamp(event.clientY - drag.offsetY, 12, window.innerHeight - rect.height - 12);
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    settingsPosition = { left, top };
  });

  handle.addEventListener("pointerup", async (event) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    handle.releasePointerCapture(event.pointerId);
    drag = null;
    await saveSettingsPosition();
  });

  handle.addEventListener("pointercancel", () => {
    drag = null;
  });
}

function showSettingsModal() {
  document.getElementById(SETTINGS_MODAL_ID)?.remove();

  const modal = document.createElement("div");
  ownedNodes.add(modal);
  modal.id = SETTINGS_MODAL_ID;
  modal.innerHTML = `
    <div class="textlens-modal-card" role="dialog" aria-modal="true">
      <div class="textlens-settings-header" data-role="dragHandle">
        <p class="textlens-modal-title">Subtitle settings</p>
        <button class="textlens-close-button" type="button" data-role="close" aria-label="Close">×</button>
      </div>
      <div class="textlens-settings-grid">
        <label>
          Font size
          <span class="textlens-setting-value" data-role="fontSizeValue">${subtitleSettings.fontSize}px</span>
          <input data-role="fontSize" type="range" min="18" max="64" step="1" value="${subtitleSettings.fontSize}" />
        </label>
        <label>
          Text color
          <div class="textlens-swatch-row" data-role="textColorSwatches">
            ${TEXT_COLOR_PRESETS.map((color) => `<button class="textlens-swatch" type="button" data-role="textColorSwatch" data-color="${color}" style="background:${color}"></button>`).join("")}
          </div>
          <input data-role="textColor" type="color" value="${subtitleSettings.textColor}" />
        </label>
        <label>
          Background color
          <div class="textlens-swatch-row" data-role="backgroundColorSwatches">
            ${BACKGROUND_COLOR_PRESETS.map((color) => `<button class="textlens-swatch" type="button" data-role="backgroundColorSwatch" data-color="${color}" style="background:${color}"></button>`).join("")}
          </div>
          <input data-role="backgroundColor" type="color" value="${subtitleSettings.backgroundColor}" />
        </label>
        <label>
          Background transparency
          <span class="textlens-setting-value" data-role="opacityValue">${subtitleSettings.opacity}%</span>
          <input data-role="opacity" type="range" min="0" max="100" step="1" value="${subtitleSettings.opacity}" />
        </label>
        <div class="textlens-position-action">
          <button type="button" data-role="moveUp" aria-label="Move subtitles up" title="Move subtitles up">↑</button>
          <label style="flex:1;min-width:0">Vertical position
            <span class="textlens-setting-value" data-role="verticalValue">${Math.round(subtitlePosition.topPercent)}%</span>
            <input data-role="vertical" type="range" min="8" max="92" step="1" value="${Math.round(subtitlePosition.topPercent)}" dir="ltr" />
          </label>
          <button type="button" data-role="moveDown" aria-label="Move subtitles down" title="Move subtitles down">↓</button>
        </div>
        <div class="textlens-position-action">
          <span>Subtitle position</span>
          <button type="button" data-role="centerSubtitle">Center horizontally</button>
        </div>
      </div>
    </div>
  `;

  applySettingsModalPosition(modal);

  const syncSwatches = () => {
    modal.querySelectorAll('[data-role="textColorSwatch"]').forEach((button) => {
      button.classList.toggle("is-active", button.dataset.color === subtitleSettings.textColor);
    });
    modal.querySelectorAll('[data-role="backgroundColorSwatch"]').forEach((button) => {
      button.classList.toggle("is-active", button.dataset.color === subtitleSettings.backgroundColor);
    });
  };

  const update = async () => {
    subtitleSettings = {
      backgroundColor: modal.querySelector('[data-role="backgroundColor"]').value,
      fontSize: Number(modal.querySelector('[data-role="fontSize"]').value),
      opacity: Number(modal.querySelector('[data-role="opacity"]').value),
      textColor: modal.querySelector('[data-role="textColor"]').value
    };
    modal.querySelector('[data-role="fontSizeValue"]').textContent = `${subtitleSettings.fontSize}px`;
    modal.querySelector('[data-role="opacityValue"]').textContent = `${subtitleSettings.opacity}%`;
    applySubtitleSettings();
    syncSwatches();
    await saveSubtitleSettings();
  };

  modal.querySelectorAll('input[type="range"], input[type="color"]').forEach((input) => {
    if (input.dataset.role !== "vertical") input.addEventListener("input", update);
  });
  modal.querySelectorAll('[data-role="textColorSwatch"]').forEach((button) => {
    button.addEventListener("click", () => {
      modal.querySelector('[data-role="textColor"]').value = button.dataset.color;
      update();
    });
  });
  modal.querySelectorAll('[data-role="backgroundColorSwatch"]').forEach((button) => {
    button.addEventListener("click", () => {
      modal.querySelector('[data-role="backgroundColor"]').value = button.dataset.color;
      update();
    });
  });
  const vertical = modal.querySelector('[data-role="vertical"]');
  vertical.addEventListener("input", () => setVerticalPosition(Number(vertical.value)));
  for (const [role, delta] of [["moveUp", -2], ["moveDown", 2]]) {
    modal.querySelector(`[data-role="${role}"]`).addEventListener("click", () =>
      setVerticalPosition(subtitlePosition.topPercent + delta));
  }
  modal.querySelector('[data-role="centerSubtitle"]').addEventListener("click", async () => {
    subtitlePosition = {
      ...subtitlePosition,
      leftPercent: 50
    };
    const subtitle = document.getElementById(SUBTITLE_ID);
    if (subtitle) applySubtitlePosition(subtitle);
    await saveSubtitlePosition();
  });
  attachSettingsDrag(modal);
  modal.addEventListener("click", (event) => {
    if (event.target === modal || event.target.dataset.role === "close") {
      ownedNodes.delete(modal);
      modal.remove();
    }
  });

  document.documentElement.appendChild(modal);
  syncSwatches();
}
function updateBadge(videoId) {
  ensureBadge();
  updatePlaybackBadge();
}

function updatePlaybackBadge() {
  const badge = document.getElementById(BADGE_ID);
  if (!badge) return;

  if (badge.dataset.statusOverride) return;

  const playback = readPlaybackState();
  const stateText = playback.isFound ? (playback.isPaused ? "II" : "▶") : "...";
  badge.querySelector('[data-role="state"]').textContent = stateText;
  badge.querySelector('[data-role="time"]').textContent =
    `${formatTime(playback.time)} / ${formatTime(playback.duration)}`;
  badge.querySelector('[data-role="rate"]').textContent = `${playback.playbackRate}x`;
  renderSubtitleAt(playback.time);
}

function setBadgeStatusOverride(message, timeout = 0) {
  const badge = document.getElementById(BADGE_ID);
  if (!badge) return;

  badge.dataset.statusOverride = message;
  badge.querySelector('[data-role="state"]').textContent = message;
  if (timeout > 0) {
    window.setTimeout(() => {
      if (badge.dataset.statusOverride === message) {
        delete badge.dataset.statusOverride;
        updatePlaybackBadge();
      }
    }, timeout);
  }
}

function clearBadgeStatusOverride() {
  const badge = document.getElementById(BADGE_ID);
  if (!badge) return;
  delete badge.dataset.statusOverride;
  updatePlaybackBadge();
}

function removeBadge() {
  document.getElementById(BADGE_ID)?.remove();
  document.getElementById(SUBTITLE_ID)?.remove();
  subtitleCues = [];
  loadedSubtitleVideoId = "";
  activeCueIndex = -1;
}

async function setVerticalPosition(value) {
  subtitlePosition = {...subtitlePosition, topPercent:clamp(Math.round(value), 8, 92)};
  const subtitle = document.getElementById(SUBTITLE_ID);
  if (subtitle) applySubtitlePosition(subtitle);
  syncVerticalPosition();
  await saveSubtitlePosition();
}

function syncVerticalPosition() {
  const panel = document.getElementById(SETTINGS_MODAL_ID);
  if (!panel) return;
  const top = Math.round(subtitlePosition.topPercent);
  panel.querySelector('[data-role="vertical"]').value = String(top);
  panel.querySelector('[data-role="verticalValue"]').textContent = top + "%";
}

function applySubtitlePosition(subtitle) {
  subtitle.style.left = `${subtitlePosition.leftPercent}%`;
  subtitle.style.top = `${subtitlePosition.topPercent}%`;
}

async function saveSubtitlePosition() {
  await storage("set", {
    [SUBTITLE_POSITION_KEY]: subtitlePosition
  });
}

async function restoreSubtitlePosition() {
  const stored = await storage("get", SUBTITLE_POSITION_KEY);
  const value = stored[SUBTITLE_POSITION_KEY];
  if (
    value &&
    Number.isFinite(value.leftPercent) &&
    Number.isFinite(value.topPercent)
  ) {
    subtitlePosition = {
      leftPercent: value.leftPercent,
      topPercent: value.topPercent
    };
  }
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function attachSubtitleDrag(subtitle, player) {
  if (subtitle.dataset.dragReady === "true") return;
  subtitle.dataset.dragReady = "true";

  subtitle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    subtitle.setPointerCapture(event.pointerId);
    subtitleDrag = {
      player,
      pointerId: event.pointerId
    };
  });

  subtitle.addEventListener("pointermove", (event) => {
    if (!subtitleDrag || subtitleDrag.pointerId !== event.pointerId) return;

    const rect = player.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const leftPercent = ((event.clientX - rect.left) / rect.width) * 100;
    const topPercent = ((event.clientY - rect.top) / rect.height) * 100;

    subtitlePosition = {
      leftPercent: clamp(leftPercent, 8, 92),
      topPercent: clamp(topPercent, 8, 92)
    };
    applySubtitlePosition(subtitle);
  });

  subtitle.addEventListener("pointerup", async (event) => {
    if (!subtitleDrag || subtitleDrag.pointerId !== event.pointerId) return;
    subtitle.releasePointerCapture(event.pointerId);
    subtitleDrag = null;
    syncVerticalPosition();
    await saveSubtitlePosition();
  });

  subtitle.addEventListener("pointercancel", () => {
    subtitleDrag = null;
  });
}

function renderSubtitleAt(time) {
  const subtitle = document.getElementById(SUBTITLE_ID);
  if (!subtitle) return;

  if (subtitleCues.length === 0) {
    subtitle.textContent = "";
    return;
  }

  const activeCue = subtitleCues[activeCueIndex];
  if (activeCue && time >= activeCue.start && time <= activeCue.end) return;

  const cueIndex = subtitleCues.findIndex((cue) => time >= cue.start && time <= cue.end);
  activeCueIndex = cueIndex;
  subtitle.textContent = cueIndex === -1 ? "" : subtitleCues[cueIndex].text;
}

function setSubtitleCues(cues, videoId) {
  subtitleCues = cues;
  loadedSubtitleVideoId = videoId;
  activeCueIndex = -1;
  renderSubtitleAt(readPlaybackState().time);
}

async function getManualSubtitles() {
  const stored = await storage("get", MANUAL_SUBTITLES_KEY);
  return stored[MANUAL_SUBTITLES_KEY] || {};
}

async function saveManualSubtitle(videoId, payload) {
  const subtitles = await getManualSubtitles();
  subtitles[videoId] = payload;
  await storage("set", {
    [MANUAL_SUBTITLES_KEY]: subtitles
  });
}

async function loadManualSubtitleForVideo(videoId) {
  const subtitles = await getManualSubtitles();
  if (!connected() || videoId !== extractVideoIdFromLocation() || liveSession) return true;
  const manualSubtitle = subtitles[videoId];
  if (!manualSubtitle?.text) return false;

  const cues = parseSrt(manualSubtitle.text);
  if (cues.length === 0) return false;

  setSubtitleCues(cues, videoId);
  return true;
}

function flashSrtButton(button, label) {
  if (!button) return;
  if (button.classList.contains("textlens-icon-button")) {
    const originalTitle = button.dataset.defaultTitle || button.title || "Load SRT file";
    button.dataset.defaultTitle = originalTitle;
    button.title = label;
    button.setAttribute("aria-label", label);
    button.classList.add("is-flashing");
    window.setTimeout(() => {
      button.title = button.dataset.defaultTitle || "Load SRT file";
      button.setAttribute("aria-label", button.dataset.defaultTitle || "Load SRT file");
      button.classList.remove("is-flashing");
    }, 1600);
    return;
  }

  const originalLabel = button.dataset.defaultLabel || button.textContent;
  button.dataset.defaultLabel = originalLabel;
  button.textContent = label;
  window.setTimeout(() => {
    button.textContent = button.dataset.defaultLabel || "Load SRT";
  }, 1600);
}

async function loadManualSrtFromInput(file, options = {}) {
  const { triggerButton } = options;
  const videoId = extractVideoIdFromLocation();

  if (!file) return;

  if (!videoId) {
    flashSrtButton(triggerButton, "Open video first");
    return;
  }

  try {
    if (triggerButton && !triggerButton.classList.contains("textlens-icon-button")) {
      triggerButton.textContent = "Loading...";
    }
    const text = await file.text();
    const cues = parseSrt(text);
    if (cues.length === 0) {
      throw new Error("No valid SRT cues found.");
    }

    await saveManualSubtitle(videoId, {
      cueCount: cues.length,
      name: file.name,
      text
    });
    if (videoId !== extractVideoIdFromLocation()) return;
    resetLive();
    setSubtitleCues(cues, videoId);
    ensureSubtitle();
    flashSrtButton(triggerButton, `Loaded ${cues.length}`);
  } catch (error) {
    console.error("[TextLens] Could not load manual SRT", error);
    flashSrtButton(triggerButton, "Invalid SRT");
  }
}

async function loadSubtitleForVideo(videoId) {
  if (loadedSubtitleVideoId === videoId) return;

  const hasManualSubtitle = await loadManualSubtitleForVideo(videoId);
  if (!connected() || hasManualSubtitle || liveSession || videoId !== extractVideoIdFromLocation()) return;
  if (!/^[\w-]{11}$/.test(videoId)) return;
  const session = {id:videoId, running:false, cursor:0, cues:[]};
  liveSession = session;
  await pollLive(session, "restore");
}

function ensureSubtitle() {
  const video = getVideoElement();
  const player = document.querySelector("#movie_player") || video?.parentElement;
  if (!video || !player) return;

  if (getComputedStyle(player).position === "static") {
    player.style.position = "relative";
  }

  let subtitle = document.getElementById(SUBTITLE_ID);
  if (!subtitle) {
    subtitle = document.createElement("div");
    ownedNodes.add(subtitle);
    subtitle.id = SUBTITLE_ID;
    activeCueIndex = -1;
    player.appendChild(subtitle);
  }

  applySubtitlePosition(subtitle);
  applySubtitleSettings();
  attachSubtitleDrag(subtitle, player);
  renderSubtitleAt(video.currentTime || 0);
}

async function publishVideoState(videoId) {
  const state = videoId
    ? {
        detected: true,
        title: getVideoTitle(),
        url: canonicalVideoUrl(videoId),
        videoId
      }
    : {
        detected: false,
        title: "",
        url: "",
        videoId: ""
      };

  await storage("set", { textLensCurrentVideo: state });
}

function detect() {
  if (!connected()) return;
  const videoId = extractVideoIdFromLocation();
  if (videoId === lastVideoId) return;

  resetLive();
  setSubtitleCues([], "");
  lastVideoId = videoId;
  if (videoId) {
    updateBadge(videoId);
    loadSubtitleForVideo(videoId);
    ensureSubtitle();
  } else {
    removeBadge();
  }

  publishVideoState(videoId);
}

Promise.all([
  restoreBadgeMinimizedState(),
  restoreSettingsPosition(),
  restoreSubtitlePosition(),
  restoreSubtitleSettings()
]).then(() => {
  if (!connected()) return;
  for (const name of navigationEvents) window.addEventListener(name, detect);
  detect();
});
for (const [callback, delay] of [[detect,1200],[updatePlaybackBadge,250],[ensureSubtitle,1000]]) {
  intervals.push(setInterval(() => {
    if (!connected()) return;
    for (const node of ownedNodes) if (node.isConnected === false) ownedNodes.delete(node);
    callback();
  }, delay));
}

})();
