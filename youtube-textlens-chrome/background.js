// The page cannot choose the destination or submit a different video's ID.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab) return;
  const url = new URL(sender.url);
  const { action, id, position, cursor } = message;
  if (!["https://www.youtube.com","https://youtube.com"].includes(url.origin) ||
      url.pathname !== "/watch" || url.searchParams.get("v") !== id ||
      !/^[\w-]{11}$/.test(id) || !["start","status"].includes(action) ||
      !Number.isSafeInteger(position) || !Number.isSafeInteger(cursor)) return;
  fetch(`http://127.0.0.1:41786/${action}/${id}/${position}/${cursor}`, {
    method: "POST", headers: {"X-TextLens":"1"}, credentials: "omit",
    redirect: "error", signal: AbortSignal.timeout(6000)
  }).then(response => response.json()).then(respond).catch(() =>
    respond({state:"error",error:"Open TextLens on your Mac and retry."}));
  return true;
});
