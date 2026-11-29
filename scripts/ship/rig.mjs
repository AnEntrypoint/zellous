import { spawn } from 'node:child_process';

export const root = new URL('../..', import.meta.url).pathname;

export const launchOptions = { headless: true, args: ['--no-sandbox'], ...(process.env.CHROME_EXE ? { executablePath: process.env.CHROME_EXE } : {}) };

export const startDevServer = (port, { detached = false, args = [], env = {} } = {}) =>
  spawn('node', ['scripts/dev-server.mjs', ...args], { cwd: root, env: { ...process.env, ZELLOUS_LOCAL_DEPS: '1', PORT: String(port), ...env }, stdio: 'ignore', detached });

export const remapWebSockets = (port) => {
  const W = window.WebSocket;
  window.WebSocket = function (u, p) { return new W('ws://127.0.0.1:' + port, p); };
  window.WebSocket.prototype = W.prototype;
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
};
