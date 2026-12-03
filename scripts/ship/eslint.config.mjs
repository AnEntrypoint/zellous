const browserGlobals = ['XMLHttpRequest','Notification','window','document','navigator','localStorage','sessionStorage','location','console','setTimeout','clearTimeout','setInterval','clearInterval','requestAnimationFrame','cancelAnimationFrame','queueMicrotask','URL','URLSearchParams','Blob','File','FileReader','FormData','Image','Audio','AudioContext','MediaRecorder','MediaStream','RTCPeerConnection','RTCDataChannel','HTMLMediaElement','HTMLElement','Element','Node','Event','CustomEvent','KeyboardEvent','MouseEvent','MutationObserver','ResizeObserver','IntersectionObserver','WebSocket','AbortController','Response','Request','Headers','TextEncoder','TextDecoder','DOMParser','CSS','Intl','fetch','matchMedia','getComputedStyle','alert','confirm','atob','btoa','crypto','structuredClone','globalThis','Uint8Array','RTCRtpSender','webkitAudioContext','AudioWorkletNode','Worker','MessageChannel','self','EventTarget','performance','prompt','customElements','RTCSessionDescription','RTCIceCandidate','requestIdleCallback','indexedDB','NodeFilter','Float32Array','Infinity','NaN','undefined','Symbol','WeakMap','Set','Map','Promise','JSON','Math','Object','Array','String','Number','Date','RegExp','Error','Boolean','parseInt','parseFloat','isNaN','encodeURIComponent','decodeURIComponent'];
const classicGlobals = ['state', 'ui', 'chat', 'config'];
const classicScriptGlobals = ['auth', 'channelManager', 'serverManager', 'serverRoles', 'serverSettings', 'nostrNet', 'escHtml', '_mkMenu', '_invalidInput'];
const readonly = (names) => Object.fromEntries(names.map((n) => [n, 'readonly']));
const globals = Object.fromEntries([...browserGlobals, ...classicGlobals].map((n) => [n, 'readonly']));
const nodeOnly = readonly(['process', 'Buffer']);
export default [
  { files: ['**/*.js'], languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals }, rules: { 'no-undef': 'error', 'no-global-assign': 'error' } },
  { files: ['design/page-html.js', 'ww/feedback-cli.js'], languageOptions: { globals: { ...globals, ...nodeOnly } } },
  { files: ['zjs/page/{theme,globals,boot,start}.js'], languageOptions: { sourceType: 'script', globals: { ...globals, ...readonly([...classicScriptGlobals, 'nostrVoice', 'queue', 'message', 'nostrMedia']) } } },
  { files: ['ww/vad/*-worklet.js'], languageOptions: { globals: { ...globals, ...readonly(['AudioWorkletProcessor', 'registerProcessor']) } } },
  { files: ['zjs/features/rnnoise-worklet.js'], languageOptions: { globals: { ...globals, ...readonly(['AudioWorkletProcessor', 'registerProcessor']) } } },
  { files: ['zjs/ui/**/*.js', 'zjs/legacy/**/*.js'], languageOptions: { sourceType: 'script', globals: { ...globals, ...readonly(classicScriptGlobals) } } },
];
