let seq = 0;

export const evalPoll = async (page, fn, arg, timeoutMs = 30000) => {
  const id = 'p' + Date.now().toString(36) + '-' + seq++;
  await page.evaluate(([src, a, key]) => {
    const slots = (window.__evalPoll = window.__evalPoll || {});
    const slot = (slots[key] = { done: false, value: null, error: null });
    const run = (0, eval)('(' + src + ')');
    new Promise((resolve) => resolve(run(a))).then(
      (v) => { slot.value = v === undefined ? null : v; slot.done = true; },
      (e) => { slot.error = String((e && e.message) || e); slot.done = true; }
    );
  }, [fn.toString(), arg === undefined ? null : arg, id]);
  await page.waitForFunction((key) => window.__evalPoll[key].done, id, { timeout: timeoutMs, polling: 100 });
  const slot = await page.evaluate((key) => { const s = window.__evalPoll[key]; delete window.__evalPoll[key]; return s; }, id);
  if (slot.error !== null) throw new Error(slot.error);
  return slot.value;
};
