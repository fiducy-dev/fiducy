import type { WindowConfiguration } from './types.ts';

const STYLES = `
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:#fff;color:#171717;font:15px/1.5 system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:360px}
section{display:grid;gap:16px;animation:appear .45s ease-out}
h1{margin:0;font-size:20px;line-height:1.3;font-weight:600;letter-spacing:-.01em;text-wrap:balance}
p{margin:0;color:#5e5e5e;text-wrap:pretty}
label{display:grid;gap:6px;font-size:13px;font-weight:500}
label.choice{display:flex;align-items:center;gap:8px;font-weight:400;color:#5e5e5e}
input:not([type=checkbox]),select{width:100%;height:44px;padding:0 12px;border:1px solid #c4c4c4;border-radius:0;background:#fff;color:inherit;font:inherit;font-size:16px}
button{height:44px;padding:0 16px;border:1px solid #000;border-radius:0;background:#000;color:#fff;font:inherit;font-weight:500;white-space:nowrap;cursor:pointer;transition:background .3s,opacity .3s}
button:hover{background:#333}
button.quiet{border-color:transparent;background:transparent;color:#5e5e5e}
button.quiet:hover{color:#171717}
button:disabled{opacity:.55;cursor:progress}
:focus-visible{outline:2px solid #171717;outline-offset:2px}
code{display:block;padding:14px;border:1px solid #c4c4c4;border-radius:0;background:#fff;font:16px/1.7 ui-monospace,monospace;text-align:center;overflow-wrap:anywhere;user-select:all}
#problem{margin-top:16px;color:#a1121b}
.bar{height:14px;border-radius:0;background:#ebebeb;animation:breathe 1.6s ease-in-out infinite}
.bar.title{height:24px;width:70%}
.bar.button{height:44px}
@keyframes appear{from{opacity:0;transform:translateY(6px)}}
@keyframes breathe{50%{opacity:.5}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

const SECTIONS = `
<section id="loading" aria-label="Loading"><div class="bar title"></div><div class="bar"></div><div class="bar button"></div></section>
<section id="connect" hidden>
<h1>Connect your API key to <span data-app></span></h1>
<p>Your passkey locks the key. <span data-app></span> can only use it while you allow it.</p>
<button id="prepare">Continue with passkey</button>
</section>
<section id="key" hidden>
<h1>Add your API key</h1>
<form id="key-form" style="display:grid;gap:16px" autocomplete="off">
<label>Provider<select id="provider"><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Google Gemini</option><option value="openrouter">OpenRouter</option></select></label>
<label>API key<input id="api-key" type="password" required spellcheck="false" autocapitalize="off"></label>
<button>Connect key</button>
</form>
</section>
<section id="unlock" hidden>
<h1>Unlock your key for <span data-app></span></h1>
<p>This lasts seven days on this device.</p>
<button id="use-passkey">Unlock</button>
<label class="choice"><input id="remember" type="checkbox">Skip the passkey here for 14 days</label>
<button id="lost" class="quiet">Use a recovery code</button>
</section>
<section id="recover" hidden>
<h1>Enter your recovery code</h1>
<form id="recovery-form" style="display:grid;gap:16px" autocomplete="off">
<label>Recovery code<input id="recovery-code" required spellcheck="false" autocapitalize="characters"></label>
<button>Unlock</button>
</form>
</section>
<section id="new-passkey" hidden>
<h1>Add a passkey on this device?</h1>
<p>You will not need the recovery code here next time.</p>
<button id="add-passkey">Add passkey</button>
<button id="skip-passkey" class="quiet">Not now</button>
</section>
<section id="code" hidden>
<h1>Save your recovery code</h1>
<p>This device can't use a passkey for this. The code is the only way in from another device, and it is shown once.</p>
<code id="new-code"></code>
<button id="code-saved">I saved it</button>
</section>
<section id="done" hidden><h1>Done</h1><p>You can close this window.</p></section>
<section id="stopped" hidden><h1>This window can't continue</h1><p>Close it and start again from the app.</p></section>
`;

export function renderWindowHTML(configuration: WindowConfiguration, scriptURL: string): string {
  const json = JSON.stringify(configuration).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Fiducy</title>
<style>${STYLES}</style>
</head>
<body>
<main>${SECTIONS}<p id="problem" role="alert" hidden></p></main>
<script id="configuration" type="application/json">${json}</script>
<script type="module" src="${scriptURL}"></script>
</body>
</html>`;
}
