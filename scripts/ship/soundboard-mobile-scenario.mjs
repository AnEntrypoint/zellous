import { evalPoll, wait, report, bootRoom, closeAll } from './voice-room-rig.mjs';
import { wavBytes, openPane, closePane } from './soundboard-ui-scenario.mjs';

const MIN_TARGET = 44;
const small = (page, selector) => page.evaluate(({ selector, min }) => [...document.querySelectorAll(selector)].filter((el) => el.getClientRects().length).map((el) => { const r = el.getBoundingClientRect(); return { text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24), w: Math.round(r.width), h: Math.round(r.height) }; }).filter((t) => t.h < min || t.w < min), { selector, min: MIN_TARGET });
const overflow = (page, root) => page.evaluate((root) => { const pane = document.querySelector(root); const over = [...pane.querySelectorAll('*')].filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.right > window.innerWidth + 1 || r.left < -1); }).map((el) => el.className || el.tagName).slice(0, 5); return { over, doc: document.documentElement.scrollWidth - window.innerWidth }; }, root);

export const soundboardMobileScenario = async () => {
  console.log('--- sbmobile: voice row and Soundboard and Radio panes at phone widths');
  const { peers } = await bootRoom(2);
  const [A, B] = peers;
  try {
    for (const p of peers) { await evalPoll(p.page, () => { window.nostrVoice.session().setMuted(true); }); await p.page.locator('#frSkip').click({ timeout: 1500 }).catch(() => {}); }
    await A.page.evaluate(async (bytes) => {
      const sb = window.__zellous.wireweave.soundboard; const sid = window.state.currentServerId;
      for (const n of ['one', 'two']) await sb.addClip(sid, new File([new Uint8Array(bytes)], n + '.wav', { type: 'audio/wav' }), { name: 'phone clip ' + n });
    }, [...wavBytes(900, 1)]).catch((e) => console.log('upload skipped: ' + e.message));
    for (const [w, h] of [[390, 800], [360, 640]]) {
      await A.page.setViewportSize({ width: w, height: h });
      await wait(800);
      const voiceSmall = await small(A.page, '.ds-g3-sboard [role="button"]');
      const voiceOver = await overflow(A.page, '.ds-g3-voice');
      report(voiceSmall.length === 0, 'sbmobile ' + w + ': voice sound buttons are at least ' + MIN_TARGET + ' px tall and wide (small: ' + JSON.stringify(voiceSmall.slice(0, 3)) + ')');
      report(voiceOver.over.length === 0 && voiceOver.doc <= 1, 'sbmobile ' + w + ': the voice view does not overflow (' + JSON.stringify(voiceOver) + ')');
      await openPane(A);
      const paneSmall = await small(A.page, '.ds-g3-set-pane .ds-g3-sbm-btn, .ds-g3-set-pane .ds-g3-tgl, .ds-g3-set-pane select, .ds-g3-set-pane .ds-g3-filebtn, .ds-g3-set-pane .ds-g3-sbm-name');
      const paneOver = await overflow(A.page, '.ds-g3-set-pane');
      report(paneSmall.length === 0, 'sbmobile ' + w + ': Soundboard pane controls are at least ' + MIN_TARGET + ' px (small: ' + JSON.stringify(paneSmall.slice(0, 6)) + ')');
      report(paneOver.over.length === 0 && paneOver.doc <= 1, 'sbmobile ' + w + ': the Soundboard pane does not overflow (' + JSON.stringify(paneOver) + ')');
      await A.page.locator('.ds-g3-set select[aria-label="settings section"]').selectOption({ label: 'Radio' });
      await A.page.waitForSelector('.ds-g3-rad-card');
      const radSmall = await small(A.page, '.ds-g3-rad-card .ds-g3-tgl, .ds-g3-rad-card input');
      const radOver = await overflow(A.page, '.ds-g3-set-pane');
      report(radSmall.length === 0 && radOver.over.length === 0, 'sbmobile ' + w + ': Radio pane targets and layout (small: ' + JSON.stringify(radSmall.slice(0, 4)) + ', overflow ' + JSON.stringify(radOver) + ')');
      await closePane(A);
    }
  } finally { await closeAll(peers); }
};
