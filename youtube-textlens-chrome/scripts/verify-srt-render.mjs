import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function createNoopElement(overrides = {}) {
  const element = {
    addEventListener() {},
    appendChild() {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    dataset: {},
    querySelector() { return createNoopElement(); },
    querySelectorAll() { return []; },
    releasePointerCapture() {},
    remove() {},
    setAttribute() {},
    setPointerCapture() {},
    style: {},
    textContent: ""
  };
  return Object.assign(element, overrides);
}

function loadContentSandbox() {
  const code = fs.readFileSync(path.join(root, "content.js"), "utf8");
  const store = {};
  const createdElements = [];
  const documentElements = new Map();
  const player = createNoopElement({
    appendChild(element) {
      if (element.id) documentElements.set(element.id, element);
      createdElements.push(element);
    }
  });
  const video = {
    currentTime: 0,
    duration: 12,
    paused: false,
    playbackRate: 1,
    parentElement: player
  };
  const documentElement = createNoopElement({
    appendChild(element) {
      if (element.id) documentElements.set(element.id, element);
      createdElements.push(element);
    }
  });
  const sandbox = {
    chrome: {
      storage: {
        local: {
          get: async (key) => {
            if (typeof key === "string") return { [key]: store[key] };
            if (Array.isArray(key)) {
              return Object.fromEntries(key.map((item) => [item, store[item]]));
            }
            if (key && typeof key === "object") {
              return Object.fromEntries(Object.keys(key).map((item) => [item, store[item] ?? key[item]]));
            }
            return { ...store };
          },
          set: async (value) => {
            Object.assign(store, value);
          }
        }
      }
    },
    console,
    URL,
    document: {
      createElement() {
        const element = createNoopElement();
        createdElements.push(element);
        return element;
      },
      documentElement,
      getElementById(id) { return documentElements.get(id) || null; },
      querySelector(selector) {
        if (selector === "video") return video;
        if (selector === "#movie_player") return player;
        return null;
      },
      title: "TextLens test - YouTube"
    },
    getComputedStyle() { return { position: "relative" }; },
    history: { pushState() {}, replaceState() {} },
    setInterval() {},
    setTimeout() {},
    window: {
      addEventListener() {},
      location: { href: "https://www.youtube.com/watch?v=abcdefghijk" },
      setTimeout() {}
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  sandbox.__store = store;
  sandbox.__video = video;
  return sandbox;
}

async function verifySrtLoadAndRender() {
  const sandbox = loadContentSandbox();
  const sampleSrt = [
    "1",
    "00:00:00,440 --> 00:00:02,800",
    "سلام",
    "",
    "2",
    "00:00:04,080 --> 00:00:05,640",
    "خداحافظ",
    ""
  ].join("\n");

  const cues = sandbox.parseSrt(sampleSrt);
  if (cues.length !== 2) throw new Error(`Expected 2 cues, got ${cues.length}`);

  await sandbox.loadManualSrtFromInput({
    name: "sample.srt",
    text: async () => sampleSrt
  });

  const saved = sandbox.__store.textLensManualSubtitles?.abcdefghijk;
  if (!saved) throw new Error("SRT was not saved for the active video.");
  if (saved.cueCount !== 2) throw new Error(`Expected 2 saved cues, got ${saved.cueCount}`);

  const subtitle = sandbox.document.getElementById("textlens-youtube-subtitle");
  if (!subtitle) throw new Error("Subtitle overlay was not created.");

  sandbox.renderSubtitleAt(1);
  if (subtitle.textContent !== "سلام") {
    throw new Error(`Expected first cue text, got: ${subtitle.textContent}`);
  }

  sandbox.renderSubtitleAt(5);
  if (subtitle.textContent !== "خداحافظ") {
    throw new Error(`Expected second cue text, got: ${subtitle.textContent}`);
  }
}

await verifySrtLoadAndRender();
console.log("ok srt load + render");

async function verifyProgressivePlayback() {
  const page = loadContentSandbox();
  await new Promise(setImmediate);
  let tick;
  page.window.setTimeout = fn => { tick = fn; };
  page.chrome.runtime = {sendMessage: async ({cursor}) => cursor === 0
    ? {state:"translating",percent:50,cursor:1,cues:[{start:0,end:2,text:"سلام"}]}
    : {state:"done",cursor:2,cues:[{start:3,end:5,text:"دنیا"}]}};
  await page.startLive();
  const subtitle = page.document.getElementById("textlens-youtube-subtitle");
  if (subtitle.textContent !== "سلام") throw Error("First batch missing during translation");
  page.__video.currentTime = 4;
  await tick();
  if (subtitle.textContent !== "دنیا") throw Error("Next batch missing");
  await page.startLive();
  if (subtitle.textContent) throw Error("Hide failed");
  await page.startLive();
  page.window.location.href = "https://www.youtube.com/watch?v=01234567890";
  page.detect();
  if (subtitle.textContent) throw Error("Previous video's translation remained visible");
}
await verifyProgressivePlayback();
console.log("ok progressive playback + navigation");

const fresh = loadContentSandbox();
const actions = [];
fresh.chrome.runtime = {sendMessage:async ({action})=>{
  actions.push(action);
  return {state:"done",cursor:1,cues:[{start:0,end:2,text:"درود"}]};
}};
await new Promise(setImmediate);
if (actions.join() !== "status" || fresh.document.getElementById("textlens-youtube-subtitle").textContent !== "درود")
  throw Error("Page reload did not restore subtitles without translation");
console.log("ok reload from disk via status");

const overlay = fresh.document.getElementById("textlens-youtube-subtitle");
await fresh.setVerticalPosition(32);
if (overlay.style.top !== "32%" || overlay.style.left !== "50%") throw Error("Vertical move failed");
await fresh.setVerticalPosition(101);
if (overlay.style.top !== "92%") throw Error("Lower bound failed");
await fresh.setVerticalPosition(0);
if (fresh.__store.textLensSubtitlePosition.topPercent !== 8) throw Error("Position not saved");
console.log("ok subtitle height, bounds and persistence");
