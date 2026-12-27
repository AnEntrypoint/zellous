import { embed } from '../features/embed.js';

export function installEmbed() {
  if (embed) window.__zellous.helpers = Object.assign(window.__zellous.helpers || {}, { embed });
}
