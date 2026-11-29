// The share and authorization pages use inline styles on their own hosts.
export const standaloneStyle = `
  :root { color-scheme: dark; --bg: #0f1011; --text: #ececed; --muted: #9b9b9f; --faint: #797a7e; --line: #242528; --control: #5f6064; --panel: #151617; --danger: #d88b8b; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.6 system-ui, sans-serif; }
  a { color: inherit; text-underline-offset: 3px; }
  :is(a, button, input):focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
  :is(button, input, .page-action) { min-height: 40px; padding: 8px 12px; border: 1px solid var(--control); border-radius: 9px; background: var(--bg); color: var(--text); font: inherit; }
  button, .page-action { cursor: pointer; }
  .page-action { display: inline-flex; align-items: center; justify-content: center; text-decoration: none; }
  :is(button, .page-action):hover { border-color: var(--muted); background: var(--panel); }
`;
