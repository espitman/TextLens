const youtubeOrigins = ["https://www.youtube.com", "https://youtube.com"];

// YouTube changes the watch URL without replacing the original document.
// Check the current URL of the sending tab, including during back/forward.
async function matchesVideo(tabId, id) {
  for (const delay of [0, 100, 250, 500]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url) return false;
    const url = new URL(tab.url);
    if (!youtubeOrigins.includes(url.origin)) return false;
    if (url.pathname === "/watch" && url.searchParams.get("v") === id) return true;
  }
  return false;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      !Number.isInteger(sender.tab?.id) || !sender.url ||
      !youtubeOrigins.includes(new URL(sender.url).origin)) return;
  const { action, id, position, cursor } = message;
  if (typeof id !== "string" || !/^[\w-]{11}$/.test(id) || !["start","status"].includes(action) ||
      !Number.isSafeInteger(position) || !Number.isSafeInteger(cursor)) return;

  matchesVideo(sender.tab.id, id).catch(() => false).then(async matches => {
    if (!matches) return {state:"error",error:"The video changed. Click Translate on the current video."};
    const response = await fetch(`http://127.0.0.1:41786/${action}/${id}/${position}/${cursor}`, {
      method: "POST", headers: {"X-TextLens":"1"}, credentials: "omit",
      redirect: "error", signal: AbortSignal.timeout(6000)
    });
    if (!response.ok) throw Error("TextLens unavailable");
    return response.json();
  }).then(respond).catch(() =>
    respond({state:"error",error:"Open TextLens on your Mac and retry."}));
  return true;
});

// Reloading an unpacked extension invalidates the old message channel but
// leaves its badge on already open pages. Reattach without reloading playback.
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({url:youtubeOrigins.map(origin=>origin+"/*")});
  await Promise.allSettled(tabs.filter(tab=>!tab.discarded).map(tab=>
    chrome.scripting.executeScript({target:{tabId:tab.id},files:["content.js"]})
  ));
});
