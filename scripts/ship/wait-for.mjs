export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const waitFor = async (read, { timeout = 15000, interval = 100, what } = {}) => {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = await read();
    if (last) return last;
    await pause(interval);
  }
  throw new Error('waitFor timed out after ' + timeout + ' ms: ' + what);
};

export const waitInPage = (page, fn, arg, { timeout = 15000, what } = {}) =>
  page.waitForFunction(fn, arg, { timeout, polling: 100 }).catch((e) => {
    throw new Error('waitInPage timed out after ' + timeout + ' ms: ' + what + ' (' + String(e.message).split('\n')[0] + ')');
  });
