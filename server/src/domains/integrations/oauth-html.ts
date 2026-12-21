import type { FastifyReply } from "fastify";
import { standaloneStyle } from "../../shared/standalone-style.js";

const connectionStyle = `
main.connections { max-width:860px; margin:clamp(16px,5vh,64px) auto; padding:24px; }
.connections h1 { font-size:clamp(1.7rem,4vw,2.2rem); margin:18px 0 4px; }
.connections .intro { color:var(--muted); margin:0 0 24px; }
.connections .back { font-size:.9rem; color:var(--muted); }
.connections .app-card { background:var(--panel); border:1px solid var(--line); border-radius:14px; padding:20px; margin:16px 0; }
.connections .app-heading { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
.connections .app-mark { display:grid; place-items:center; width:44px; height:44px; border:1px solid var(--control); border-radius:11px; font-weight:650; font-size:1rem; }
.connections .app-heading > div { flex:1; min-width:0; }
.connections h2 { margin:0; font-size:1.1rem; }
.connections .meta { display:flex; flex-wrap:wrap; gap:10px 24px; margin:18px 0; }
.connections .meta div { min-width:130px; }
.connections dt { font-size:.75rem; color:var(--muted); }
.connections dd { margin:2px 0 0; font-size:.9rem; }
.connections .state { color:var(--muted); font-size:.85rem; border:1px solid var(--line); border-radius:20px; padding:3px 10px; }
.connections details { border-top:1px solid var(--line); padding:12px 0; }
.connections summary { cursor:pointer; font-size:.94rem; font-weight:550; }
.connections summary:focus-visible { outline:2px solid var(--text); outline-offset:3px; }
.connections .permission-group { margin:12px 0 0; }
.connections h3 { margin:0 0 5px; font-size:.88rem; font-weight:600; }
.connections ul { margin:0; padding-left:19px; color:var(--muted); font-size:.87rem; }
.connections li { margin:4px 0; }
.connections .permission-list { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px 24px; }
.connections .card-footer { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:8px 16px; border-top:1px solid var(--line); padding-top:12px; }
.connections .card-footer small { flex:1; min-width:150px; }
.connections button { color:var(--danger); margin:0; }
@media(max-width:540px) { main.connections { padding:16px; } .connections .app-card { padding:16px; } .connections .permission-list { grid-template-columns:1fr; } }
@media(prefers-color-scheme:light) { :root:has(.connections) { color-scheme:light; --bg:#fafafa; --text:#19191b; --muted:#5e6065; --line:#dedfe2; --control:#b6b8bf; --panel:#fff; --danger:#a43838; } }
`;

const page = (title: string, body: string, head = "", connections = false) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${title} · dacho.me</title>${head}<style>${standaloneStyle}main{max-width:640px;margin:8vh auto;padding:24px}h1{line-height:1.2}button{margin:12px 8px 12px 0}li{margin:12px 0}small{color:var(--muted);overflow-wrap:anywhere}section{border-top:1px solid var(--line);padding:16px 0}${connections ? connectionStyle : ""}</style></head><body><main${connections ? ' class="connections"' : ""}>${body}</main></body></html>`;
export function oauthHtml(
  reply: FastifyReply,
  title: string,
  body: string,
  head = "",
  connections = false,
) {
  return reply
    .header(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    )
    .header("Referrer-Policy", "same-origin")
    .header("X-Content-Type-Options", "nosniff")
    .type("text/html; charset=utf-8")
    .send(page(title, body, head, connections));
}
