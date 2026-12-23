/**
 * The web UI page (Modelo C, "conversa limpa"): soft gray, black pill,
 * lots of air — in a light and a black theme. Self-contained: no external
 * fonts or scripts, so it works offline and never leaks the local token.
 */
export const PAGE_HTML = `<!doctype html>
<html lang="pt-BR" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RUNE</title>
<script>
(function(){try{var p=new URLSearchParams(location.search);var t=p.get('theme')||document.documentElement.dataset.themePref||localStorage.getItem('rune-web-theme')||'system';
var dark=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);
document.documentElement.dataset.theme=dark?'dark':'light';document.documentElement.dataset.themePref=t;}catch(e){}})();
</script>
<style>
/* ===== RUNE web — one design system, no stacked patches =====
   Spacing scale: 4/8/12/16/24/32. Radius by size: 6 meta, 8 controls,
   12 panels, 16 composer/modal. One neutral family (warm paper / soft
   black) + one blue accent (same as the TUI) spent only on live state and auto-approve.
   Depth from hairlines and surface steps, not shadows. Mono only for
   meta (paths, tool names, counts). Motion from the forja reference:
   strong ease, blur-rise entrances, theme wave, blurred popovers. */
:root{
 --bg:#ffffff;--panel:#f5f5f6;--panel-2:#ebebed;--card:#ffffff;--ink:#17171a;--muted:#5f5f66;--faint:#9a9aa3;
 --line:#e6e6e8;--line-2:#d4d4d8;--bubble:#f0f0f2;--pill:#17171a;--pill-ink:#ffffff;--chip:#ffffff;
 --accent:#4d6bfe;--accent-bg:rgba(77,107,254,.10);
 --ok:#177245;--ok-bg:#e6f4ec;--bad:#b42318;--bad-bg:#fbeeec;--warn:#96600a;--warn-bg:#faf2dd;
 --diff-add:#e8f6ee;--diff-add-ink:#116b3f;--diff-del:#fbecec;--diff-del-ink:#a12a21;--code:#f6f6f7;
 --shadow:0 1px 2px rgba(20,18,14,.05),0 10px 28px -12px rgba(20,18,14,.16);
 --shadow-lg:0 2px 6px rgba(20,18,14,.06),0 24px 56px -16px rgba(20,18,14,.24);
 --ease:cubic-bezier(.2,0,0,1);
 --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;
}
html[data-theme="dark"]{
 --bg:#0a0a0b;--panel:#101012;--panel-2:#1c1c1f;--card:#161618;--ink:#f4f4f5;--muted:#a1a1aa;--faint:#71717a;
 --line:#232327;--line-2:#2e2e33;--bubble:#1c1c1f;--pill:#f4f4f5;--pill-ink:#0a0a0b;--chip:#161618;
 --accent:#7d95ff;--accent-bg:rgba(125,149,255,.14);
 --ok:#4cc38a;--ok-bg:#0f2418;--bad:#f08a80;--bad-bg:#2a1414;--warn:#e5b95c;--warn-bg:#2a2110;
 --diff-add:#0d2818;--diff-add-ink:#6ee7a0;--diff-del:#2d1414;--diff-del-ink:#fca5a5;--code:#131315;
 --shadow:0 1px 2px rgba(0,0,0,.35),0 10px 28px -12px rgba(0,0,0,.55);
 --shadow-lg:0 2px 6px rgba(0,0,0,.45),0 24px 56px -16px rgba(0,0,0,.7);
}
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%}
body{font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,"Helvetica Neue",Arial,sans-serif;
 letter-spacing:-.006em;background:var(--bg);color:var(--ink);-webkit-font-smoothing:antialiased;overflow:hidden}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
input,textarea,select{font:inherit;color:inherit}
.chip:active,.send:active,.iconbtn:active,.newbtn:active,.btn:active,.connectbtn:active,.themeseg button:active{transform:scale(.96)}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px;border-radius:6px}
::selection{background:var(--ink);color:var(--bg)}
.app{display:grid;grid-template-columns:264px minmax(0,1fr);height:100dvh}
.app.sidehidden{grid-template-columns:minmax(0,1fr)}
.app.sidehidden .side{display:none}
@media (min-width:1281px){
 .app.panelopen{grid-template-columns:264px minmax(0,1fr) 300px}
 .app.sidehidden.panelopen{grid-template-columns:minmax(0,1fr) 300px}
}
/* ---------- sidebar ---------- */
.side{background:var(--panel);border-right:1px solid var(--line);display:flex;flex-direction:column;
 padding:16px 12px 12px;gap:12px;min-height:0;min-width:0;overflow:hidden;transition:transform .3s var(--ease)}
.brand{display:flex;align-items:center;gap:10px;padding:0 6px}
.logo{width:30px;height:30px;border-radius:8px;background:var(--pill);color:var(--pill-ink);
 display:grid;place-items:center;font-weight:600;font-size:14px;flex:none;position:relative;overflow:hidden}
.logo.bot i{position:absolute;top:38%;width:10%;height:15%;border-radius:999px;background:var(--pill-ink);z-index:1;
 transform:translate(var(--eye-x,0px),var(--eye-y,0px));will-change:transform}
.logo.bot i:first-child{left:32%}.logo.bot i:last-child{right:32%}
.logo.bot::after{content:'';position:absolute;left:41%;right:41%;bottom:26%;height:10%;
 border-bottom:2px solid var(--pill-ink);border-radius:50%;z-index:1}
body.busy .logo.bot{box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 32%,transparent)}
.brand b{font-size:14px;font-weight:600;letter-spacing:.02em}
.brand span{font-size:12px;color:var(--muted)}
.newbtn{background:var(--pill);color:var(--pill-ink);border-radius:8px;padding:8px 12px;font-weight:500;font-size:13px;
 display:flex;align-items:center;gap:8px;transition:opacity .15s var(--ease),transform .15s var(--ease)}
.newbtn:hover{opacity:.88}
.search{display:flex;align-items:center;gap:8px;background:transparent;border:1px solid var(--line);
 border-radius:8px;padding:6px 10px;color:var(--muted);transition:border-color .15s var(--ease),background-color .15s var(--ease)}
.search:focus-within{border-color:var(--line-2);background:var(--card)}
.search input{border:0;background:none;outline:none;width:100%;font-size:13px}
.search input::placeholder{color:var(--faint)}
.side h3{font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--faint);padding:6px 6px 0}
.scroll{overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--line-2) transparent;min-height:0}
.scroll::-webkit-scrollbar{width:5px}.scroll::-webkit-scrollbar-thumb{background:var(--line-2);border-radius:99px}
.sessions{display:flex;flex-direction:column;gap:1px}
.session{text-align:left;padding:7px 9px;border-radius:7px;width:100%;position:relative;
 transition:background-color .13s var(--ease)}
.session:hover{background:color-mix(in srgb,var(--ink) 5%,transparent)}
.session.on{background:var(--panel-2)}
.session b{font-size:13px;font-weight:500;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.session span{font-size:12px;color:var(--muted);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}
.workdot{position:absolute;left:9px;top:13px;width:7px;height:7px;border-radius:50%;background:var(--accent);
 animation:workpulse 2.2s ease-in-out infinite}
.session:has(.workdot) b{padding-left:14px}
@keyframes workpulse{0%,100%{opacity:1}50%{opacity:.5}}
.session .del{position:absolute;right:5px;top:7px;width:22px;height:22px;border-radius:6px;color:var(--muted);
 opacity:0;display:grid;place-items:center;font-size:14px;transition:opacity .15s var(--ease)}
.session:hover .del,.session:focus-within .del{opacity:1}
.session .del:hover{background:var(--card);color:var(--bad)}
.providers{display:flex;flex-direction:column;gap:1px;flex:none;max-height:30dvh;overflow-y:auto;scrollbar-width:thin}
.prov{display:flex;align-items:center;gap:9px;padding:6px 9px;border-radius:7px;font-size:13px;text-align:left;
 width:100%;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background-color .13s var(--ease)}
.prov:hover{background:color-mix(in srgb,var(--ink) 5%,transparent)}
.dot{width:6px;height:6px;border-radius:50%;background:var(--faint);flex:none}
.dot.on{background:var(--ok)}
.prov small{margin-left:auto;color:var(--faint);font-size:11px;flex:none}
.free{color:var(--faint);font-size:12px}
.sidefoot{margin-top:auto;border-top:1px solid var(--line);padding-top:12px;display:flex;flex-direction:column;gap:10px}
.themeseg{display:flex;background:var(--panel-2);border-radius:8px;padding:2px;gap:2px;position:relative}
.themeseg::before{content:'';position:absolute;top:2px;bottom:2px;left:2px;width:calc((100% - 4px)/3);
 border-radius:6px;background:var(--card);border:1px solid var(--line);transition:transform .3s var(--ease)}
.themeseg[data-pref="light"]::before{transform:translateX(100%)}
.themeseg[data-pref="dark"]::before{transform:translateX(200%)}
.themeseg button{flex:1;position:relative;z-index:1;border-radius:6px;padding:4px 0;font-size:12px;color:var(--muted);
 transition:color .18s var(--ease)}
.themeseg button.on{color:var(--ink);font-weight:600}
.footrow{display:flex;align-items:center;gap:9px;padding:0 4px;font-size:12px;color:var(--muted)}
.avatar{width:26px;height:26px;border-radius:7px;background:var(--pill);color:var(--pill-ink);
 display:grid;place-items:center;font-size:12px;font-weight:600;flex:none}
/* ---------- main ---------- */
.main{display:flex;flex-direction:column;min-width:0;min-height:0}
.banner{display:none;background:var(--panel);color:var(--ink);border-bottom:1px solid var(--line);padding:7px 18px;align-items:center;
 justify-content:center;gap:14px;font-size:13px;font-weight:500;animation:drop .4s var(--ease)}
.banner.show{display:flex}
.banner button{background:none;color:var(--accent);padding:3px 6px;font-weight:600;font-size:13px}
.banner button:hover{opacity:.85}
@keyframes drop{from{transform:translateY(-100%);opacity:0}to{transform:none;opacity:1}}
.top{display:flex;align-items:center;gap:8px;padding:0 20px;height:52px;flex:none;border-bottom:1px solid var(--line)}
.modelbtn{display:flex;align-items:baseline;gap:8px;padding:6px 10px;border-radius:7px;min-width:0;
 transition:background-color .13s var(--ease)}
.modelbtn:hover{background:var(--panel)}
.modelbtn b{font-size:14px;font-weight:600;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.modelbtn span{color:var(--muted);font-size:12px;white-space:nowrap}
.top .sp{flex:1}
.iconbtn{width:32px;height:32px;border-radius:8px;border:1px solid transparent;background:transparent;
 display:grid;place-items:center;font-size:14px;flex:none;transition:background-color .15s var(--ease),transform .15s var(--ease)}
.iconbtn:hover{background:var(--panel)}
.connectbtn{border:1px solid var(--line);background:transparent;border-radius:8px;padding:6px 14px;
 font-weight:500;font-size:13px;transition:border-color .15s var(--ease),transform .15s var(--ease)}
.connectbtn:hover{border-color:var(--faint)}
.burger{display:none}
.chat{flex:1;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--line-2) transparent;overscroll-behavior:contain}
.chat::-webkit-scrollbar{width:6px}.chat::-webkit-scrollbar-thumb{background:var(--line-2);border-radius:99px}
.thread{max-width:740px;margin:0 auto;padding:28px 24px 36px;display:flex;flex-direction:column;gap:24px}
.msg{animation:inb .5s var(--ease) both}
.thread.noanim .msg,.thread.noanim .empty{animation:none}
@keyframes inb{from{opacity:0;transform:translateY(14px);filter:blur(7px)}to{opacity:1;transform:none;filter:none}}
.userwrap{align-self:flex-end;max-width:76%;display:flex;flex-direction:column;align-items:flex-end}
.user{background:var(--bubble);border-radius:16px;padding:10px 15px;
 max-width:100%;white-space:pre-wrap;word-break:break-word}
.useracts{margin-top:6px;justify-content:flex-end}
.assistant{max-width:100%;word-break:break-word;line-height:1.65;position:relative}
.assistant p{margin:0 0 10px}.assistant p:last-child{margin:0}
.assistant code{background:var(--code);border:1px solid var(--line);border-radius:5px;padding:1px 5px;font:12px var(--mono)}
.assistant pre{background:var(--code);border:1px solid var(--line);border-radius:10px;padding:13px 15px;overflow-x:auto;margin:10px 0}
.assistant pre code{background:none;border:0;padding:0;font-size:12px;line-height:1.6}
.assistant ul,.assistant ol{margin:0 0 10px 20px}
.assistant h1,.assistant h2,.assistant h3{margin:18px 0 8px;line-height:1.3;letter-spacing:-.015em;font-weight:600}
.assistant a{color:inherit;text-decoration:underline;text-underline-offset:3px}
.assistant .tblwrap{overflow-x:auto;margin:10px 0;border:1px solid var(--line);border-radius:10px}
.assistant table{border-collapse:collapse;width:100%;font-size:13px}
.assistant th,.assistant td{padding:7px 12px;text-align:left;border-bottom:1px solid var(--line);vertical-align:top}
.assistant tr:last-child td{border-bottom:0}
.assistant th{font-weight:600;background:var(--panel)}
.assistant.streaming>p:last-child::after,.assistant.streaming:empty::after{content:'';display:inline-block;
 width:7px;height:15px;margin-left:3px;vertical-align:-2px;background:var(--ink);border-radius:2px;
 animation:caret 1.8s ease-in-out infinite}
@keyframes caret{0%,100%{opacity:.85}50%{opacity:.35}}
/* copy actions: quiet, always visible (hover-only read as missing) */
.msgacts{display:flex;gap:6px;margin-top:10px;opacity:.82;transition:opacity .18s var(--ease)}
.assistant:hover .msgacts,.msgacts:focus-within{opacity:1}
.msgacts button{border:1px solid var(--line);background:transparent;border-radius:6px;padding:2px 10px;
 font-size:12px;color:var(--muted);transition:color .15s var(--ease),border-color .15s var(--ease)}
.msgacts button:hover{color:var(--ink);border-color:var(--line-2)}
.msgacts button.copied{color:var(--ink);border-color:var(--line-2)}
/* reasoning: one quiet line, expands in place */
.think{color:var(--muted);font-size:13px}
.think summary{cursor:pointer;list-style:none;display:flex;gap:7px;align-items:center;font-weight:500;font-size:13px;
 transition:color .15s var(--ease)}
.think summary::-webkit-details-marker{display:none}
.think summary::before{content:'▸';color:var(--faint);font-size:10px;transition:transform .18s var(--ease)}
.think[open] summary::before{transform:rotate(90deg)}
.think summary:hover{color:var(--ink)}
.think .body{margin:8px 0 0 17px;white-space:pre-wrap;
 max-height:180px;overflow:auto;scrollbar-width:thin;scrollbar-color:var(--line-2) transparent;
 animation:accordion .3s var(--ease);transform-origin:top}
@keyframes accordion{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
.thinkhint{color:var(--faint);font-size:12px;font-weight:400}
/* tool calls: ledger rows, one-line summary, output on demand */
.tool{display:flex;gap:10px;align-items:flex-start}
.tool .ic{display:none}
.tool .toolmain{min-width:0;flex:1}
.toolhead{display:flex;align-items:center;gap:8px;width:100%;min-width:0;text-align:left;padding:2px 0;border-radius:6px}
.toolhead:not(:disabled){cursor:pointer}
.toolhead .chev{color:var(--faint);font-size:10px;flex:none;transition:transform .18s var(--ease)}
.tool.open .chev{transform:rotate(90deg)}
.tool .tdot{width:7px;height:7px;border-radius:50%;background:var(--faint);flex:none}
.tool[data-status="running"] .tdot{background:var(--warn);animation:tdotpulse 1.2s var(--ease) infinite}
.tool[data-status="done"] .tdot{background:var(--ok)}
.tool[data-status="error"] .tdot,.tool[data-status="denied"] .tdot{background:var(--bad)}
@keyframes tdotpulse{0%,100%{opacity:.35;transform:scale(.7)}50%{opacity:1;transform:scale(1)}}
.toolhead .toolname{flex:none;font:500 13px inherit;letter-spacing:.01em;transition:color .15s var(--ease)}
.toolhead:not(:disabled):hover .toolname{color:var(--ink);text-decoration:underline;text-underline-offset:3px}
.toolhead .sum{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
 color:var(--muted);font:12px var(--mono)}
.toolhead .meta{flex:none;color:var(--faint);font-size:12px;white-space:nowrap}
.toolhead .hint{display:none}
.tool .out{max-height:220px;overflow:auto;margin:8px 0 2px 18px;background:var(--code);border:1px solid var(--line);
 border-radius:8px;padding:10px 13px;font:12px/1.6 var(--mono);white-space:pre-wrap;word-break:break-word;
 scrollbar-width:thin;scrollbar-color:var(--line-2) transparent}
.tool .out[hidden]{display:none}
.tool .out.err{border-color:color-mix(in srgb,var(--bad) 35%,var(--line));color:var(--bad)}
@media (max-width:640px){.toolhead .hint{display:none}.toolhead .meta{display:none}}
.badge{margin-left:auto;flex:none;padding-top:3px;font-size:12px;font-weight:500;color:var(--muted)}
.badge.done,.badge.running{display:none}
.badge.done{color:var(--ok);animation:popin .32s var(--ease)}
.badge.error,.badge.denied{color:var(--bad);animation:shake .35s var(--ease)}
.badge.running{color:var(--warn)}
@keyframes popin{0%{transform:scale(.8);opacity:0}60%{transform:scale(1.07)}100%{transform:scale(1);opacity:1}}
@keyframes shake{0%,100%{transform:none}25%{transform:translateX(-3px)}55%{transform:translateX(3px)}80%{transform:translateX(-1px)}}
.spin{display:inline-block;width:10px;height:10px;border:2px solid var(--line-2);border-top-color:var(--ink);
 border-radius:50%;animation:sp 1s linear infinite;vertical-align:-1px}
@keyframes sp{to{transform:rotate(360deg)}}
.todobox{border-left:2px solid var(--line-2);padding:2px 0 2px 14px;font-size:13px;white-space:pre-wrap;color:var(--muted)}
/* approval: compact panel, accent edge, path wraps anywhere */
.approve{border:1px solid var(--line-2);background:var(--card);
 border-radius:12px;padding:16px;animation:inb .4s var(--ease) both}
.approve .head{display:flex;gap:12px;align-items:flex-start}
.approve .seal{display:none;width:24px;height:24px;border-radius:7px;background:var(--panel-2);color:var(--muted);
 display:grid;place-items:center;flex:none;font-weight:600;font-size:13px}
.approve .htext{min-width:0;flex:1}
.approve b{font-size:14px}
.approve .sub{color:var(--muted);font-size:12px}
.approve .file{margin:6px 0 0;font:12px var(--mono);color:var(--muted);overflow-wrap:anywhere;word-break:break-all}
.diff{margin-top:12px;border:1px solid var(--line);border-radius:8px;overflow:hidden;font:12.5px/1.65 var(--mono)}
.diff div{padding:1px 13px;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere}
.diff .add{background:var(--diff-add);color:var(--diff-add-ink)}
.diff .del{background:var(--diff-del);color:var(--diff-del-ink)}
.diff .ctx{color:var(--muted)}
.cmd{margin-top:12px;background:var(--code);border:1px solid var(--line);border-radius:8px;padding:11px 14px;
 font:12.5px/1.6 var(--mono);white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere}
.danger{margin-top:12px;color:var(--warn);padding:2px 0;
 font-size:13px;font-weight:500}
.approve .acts{display:flex;gap:8px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap}
.btn{border:1px solid var(--line-2);background:transparent;border-radius:8px;padding:7px 16px;font-weight:500;
 font-size:13px;transition:border-color .15s var(--ease),opacity .15s var(--ease),transform .15s var(--ease)}
.btn:hover{border-color:var(--faint)}
.btn.primary{background:var(--pill);color:var(--pill-ink);border-color:var(--pill)}
.btn.primary:hover{opacity:.88}
.btn:disabled{opacity:.45;cursor:default}
.notice{border:1px solid var(--line);border-radius:10px;padding:10px 14px;font-size:13px;color:var(--muted)}
.notice.error{background:var(--bad-bg);border-color:transparent;color:var(--bad)}
.notice .retrybtn{margin-left:12px;border:1px solid currentColor;border-radius:6px;padding:3px 12px;font-weight:600;font-size:12px}
/* empty state: action cards (forja pattern), hairlines, no decoration */
.empty{padding:8vh 0 0}
.empty>*{animation:inb .7s var(--ease) both}
.empty .cards{animation-delay:.1s}
.emptyhead{display:flex;gap:16px;align-items:flex-start}
.empty .logo{width:42px;height:42px;border-radius:11px;margin-top:2px}
.empty h1{font-size:24px;font-weight:600;letter-spacing:-.025em;line-height:1.15}
.empty p{color:var(--muted);max-width:52ch;margin-top:6px}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:28px}
.card{border:1px solid var(--line);border-radius:12px;padding:14px;text-align:left;background:var(--card);
 transition:border-color .15s var(--ease),background-color .15s var(--ease),transform .15s var(--ease);
 animation:inb .6s var(--ease) both}
.card:nth-child(2){animation-delay:.08s}.card:nth-child(3){animation-delay:.16s}
.card:hover{border-color:var(--line-2);background:var(--panel)}
.card:active{transform:scale(.98)}
.card b{display:block;font-size:14px;font-weight:600;letter-spacing:-.01em}
.card span{display:block;color:var(--muted);font-size:12.5px;line-height:1.45;margin-top:4px}
.connectcard{display:none;margin-top:10px;border:1px solid var(--line-2);border-radius:12px;padding:14px;
 align-items:center;gap:14px;background:var(--panel)}
.connectcard.show{display:flex}
.connectcard b{font-size:14px;font-weight:600}
.connectcard p{margin-top:2px;font-size:13px}
.connectcard button{margin-left:auto;flex:none;background:var(--pill);color:var(--pill-ink);border-radius:8px;
 padding:7px 16px;font-weight:500;font-size:13px;transition:opacity .15s var(--ease)}
.connectcard button:hover{opacity:.88}
.shortcuts{margin-top:18px;color:var(--faint);font-size:12px}
.shortcuts b{color:var(--muted);font-weight:500}
@media (max-width:640px){.cards{grid-template-columns:1fr}}
.skel{border-radius:7px;background:var(--panel-2);height:15px;margin:9px 9px;
 animation:skelpulse 2.2s ease-in-out infinite,skelin .6s var(--ease) both}
@keyframes skelpulse{0%,100%{opacity:.45}50%{opacity:.85}}
@keyframes skelin{from{opacity:0}to{opacity:1}}
.sessions .skel{height:44px;margin:0}
.providers .skel{height:30px;margin:0}
/* working indicator: integrated row, no floating pill. Same element the
   whole turn; only the dots and shimmer inside it move. */
.working{position:sticky;bottom:8px;z-index:5;box-sizing:border-box;height:46px;padding:8px 22px 8px 10px;
 width:fit-content;max-width:100%;display:flex;align-items:center;gap:11px;color:var(--muted);font-size:13px;
 background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(8px);border-radius:10px;
 transition:opacity .3s var(--ease)}
.working.gone{opacity:0}
.working .wlabel{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.working .wtime{color:var(--faint);font:12px var(--mono);font-variant-numeric:tabular-nums;min-width:4ch;text-align:right;margin-left:auto;flex:none}
.orbs{display:inline-flex;gap:5px;align-items:center;height:20px;flex:none}
.orbs i{width:7px;height:7px;border-radius:50%;background:var(--ink);opacity:.35;will-change:opacity,transform;
 animation:orb 1.2s ease-in-out infinite}
.orbs i:nth-child(2){animation-delay:-.4s}.orbs i:nth-child(3){animation-delay:-.8s}
@keyframes orb{0%,100%{transform:translateY(3px) scale(.85);opacity:.35}50%{transform:translateY(-3px) scale(1.1);opacity:1}}
/* shimmer-text (transitions.dev): masked gradient sweep; highlight starts
   and ends fully off the text, so the loop has no jump and no blink. */
.shimmer{color:var(--muted);
 background-image:linear-gradient(100deg,var(--muted) 0%,var(--muted) 44%,var(--ink) 50%,var(--muted) 56%,var(--muted) 100%);
 background-size:200% 100%;background-repeat:no-repeat;background-position:115% 0;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;
 animation:shim 2.2s linear infinite}
@keyframes shim{from{background-position:115% 0}to{background-position:-15% 0}}
@supports not ((background-clip:text) or (-webkit-background-clip:text)){
 .shimmer{animation:none;background-image:none;color:var(--muted);-webkit-text-fill-color:currentColor}}
/* ---------- composer ---------- */
.composerwrap{padding:8px 24px 12px}
.composer{max-width:740px;margin:0 auto;background:var(--card);border:1px solid var(--line-2);border-radius:16px;
 padding:12px 12px 8px 16px;position:relative;transition:border-color .15s var(--ease),box-shadow .2s var(--ease)}
.composer:focus-within{border-color:var(--faint);
 box-shadow:0 0 0 1px var(--line-2),0 2px 6px rgb(0 0 0/.05),0 16px 40px -12px rgb(0 0 0/.16)}
.composer textarea{width:100%;border:0;outline:none;background:none;resize:none;font-size:15px;line-height:1.5;
 max-height:180px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--line-2) transparent}
.composer textarea::-webkit-scrollbar{width:4px}
.composer textarea::-webkit-scrollbar-thumb{background:var(--line-2);border-radius:99px}
.composer textarea::-webkit-scrollbar-track{background:transparent}
.composer textarea::placeholder{color:var(--faint)}
.comprow{display:flex;align-items:center;gap:4px;margin-top:8px;flex-wrap:wrap}
.chip{border:1px solid transparent;background:transparent;border-radius:7px;padding:5px 9px;font-size:12px;
 font-weight:500;color:var(--muted);display:flex;gap:7px;align-items:center;
 transition:background-color .15s var(--ease),border-color .15s var(--ease),color .15s var(--ease),transform .15s var(--ease)}
.chip:hover{background:var(--panel);color:var(--ink)}
.chip.on{background:var(--panel-2);color:var(--ink);border-color:var(--line)}
.chip.seg{background:var(--panel);border-color:transparent}
.chip.segl{border-radius:8px 0 0 8px;margin-right:-4px}
.chip.segr{border-radius:0 8px 8px 0}
.chip.seg.on{background:var(--card);border-color:var(--line);color:var(--ink)}
/* auto-approve: the switch itself is the signal — no warning banner.
   On = rust switch + rust label, obvious at a glance, nothing else moves. */
.autochip{gap:8px}
.autochip .switch{width:26px;height:15px;border-radius:999px;background:var(--panel-2);border:1px solid var(--line-2);
 position:relative;flex:none;transition:background-color .2s var(--ease),border-color .2s var(--ease)}
.autochip .switch i{position:absolute;top:2px;left:2px;width:9px;height:9px;border-radius:50%;background:var(--muted);
 transition:transform .22s var(--ease),background-color .2s var(--ease)}
.autochip.on{background:var(--accent-bg);border-color:color-mix(in srgb,var(--accent) 45%,transparent);
 color:var(--accent);font-weight:600}
.autochip.on .switch{background:var(--accent);border-color:var(--accent)}
.autochip.on .switch i{transform:translateX(11px);background:#fff}
.send{margin-left:auto;width:32px;height:32px;border-radius:8px;background:var(--accent);color:#fff;
 display:grid;place-items:center;font-size:16px;flex:none;
 transition:opacity .15s var(--ease),transform .15s var(--ease)}
.send:hover:not(:disabled){opacity:.88}
.send:disabled{background:var(--panel-2);color:var(--faint);cursor:default}
.fine{text-align:center;color:var(--faint);font-size:12px;margin-top:9px}
.attachrow{display:none;gap:8px;flex-wrap:wrap;padding:2px 2px 10px}
.attachrow.show{display:flex}
.attachchip{display:flex;gap:8px;align-items:center;border:1px solid var(--line);background:var(--panel);
 border-radius:10px;padding:5px 8px 5px 5px;font-size:12px;color:var(--muted)}
.attachchip img{width:34px;height:34px;object-fit:cover;border-radius:7px;cursor:zoom-in}
.attachchip button{color:var(--muted);font-size:15px;line-height:1}
.msg .imgs{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.msg .imgs img{max-width:220px;max-height:180px;border-radius:10px;display:block;cursor:zoom-in}
.queuechip{max-width:740px;margin:0 auto 8px;color:var(--muted);font-size:12px;padding:0 6px;animation:inb .3s var(--ease) both}
.suggest{max-width:740px;margin:0 auto 8px;border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);
 overflow:hidden;animation:inb .25s var(--ease) both;
 background:color-mix(in srgb,var(--card) 92%,transparent);backdrop-filter:blur(18px) saturate(1.3)}
.suggest button{display:flex;gap:10px;width:100%;text-align:left;padding:9px 15px;font-size:13px;
 transition:background-color .13s var(--ease)}
.suggest button.on,.suggest button:hover{background:var(--panel)}
.suggest small{color:var(--muted)}
/* ---------- right panel: Arquivos / Tarefas / Memória ---------- */
.panel{display:none;flex-direction:column;min-height:0;min-width:0;background:var(--panel);
 border-left:1px solid var(--line)}
.app.panelopen .panel{display:flex}
.panelhead{display:flex;align-items:center;gap:4px;padding:10px 12px;border-bottom:1px solid var(--line)}
.paneltabs{display:flex;gap:2px;background:var(--panel-2);border-radius:8px;padding:2px}
.paneltabs button{border-radius:6px;padding:4px 11px;font-size:12.5px;color:var(--muted);
 transition:color .15s var(--ease),background-color .15s var(--ease)}
.paneltabs button.on{background:var(--card);color:var(--ink);font-weight:600;border:1px solid var(--line)}
.panelclose{margin-left:auto;width:28px;height:28px;border-radius:7px;color:var(--muted);font-size:15px}
.panelclose:hover{background:var(--panel-2);color:var(--ink)}
.panelbody{flex:1;overflow-y:auto;padding:14px;scrollbar-width:thin;scrollbar-color:var(--line-2) transparent}
.panelbody .pempty{color:var(--muted);font-size:13px;line-height:1.55}
.panelbody .pfile{font:12.5px var(--mono);padding:7px 9px;border:1px solid var(--line);border-radius:8px;
 background:var(--card);margin-bottom:6px;overflow-wrap:anywhere}
.panelbody .ptext{white-space:pre-wrap;word-break:break-word;font-size:13px;line-height:1.6;color:var(--ink)}
.panelbody .pundo{margin-top:14px;width:100%}
@media (max-width:1280px){
 .panel{position:fixed;top:0;right:0;bottom:0;width:min(320px,88vw);z-index:58;box-shadow:var(--shadow-lg)}
}
/* ---------- composer chips / changed bar / home warning ---------- */
.compchips{max-width:740px;margin:8px auto 0;display:flex;align-items:center;gap:6px;padding:0 4px;
 color:var(--faint);font-size:12px;flex-wrap:wrap}
.cwdchip{border:1px solid var(--line);border-radius:999px;padding:2px 10px;font:12px var(--mono);
 color:var(--muted);max-width:46ch;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
 transition:border-color .15s var(--ease),color .15s var(--ease)}
.cwdchip:hover{border-color:var(--line-2);color:var(--ink)}
.modechip{color:var(--faint)}
.changedbar{display:none;max-width:740px;margin:0 auto 8px;border:1px solid var(--line);border-radius:10px;
 padding:8px 12px;align-items:center;gap:10px;font-size:13px;background:var(--panel);animation:inb .35s var(--ease) both}
.changedbar.show{display:flex}
.changedbar .cbacts{margin-left:auto;display:flex;gap:6px;flex:none}
.changedbar button{border:1px solid var(--line-2);border-radius:7px;padding:3px 12px;font-size:12.5px;font-weight:500}
.changedbar button:hover{border-color:var(--faint)}
.homewarn{display:none;max-width:740px;margin:0 auto 8px;border:1px solid var(--line-2);border-radius:10px;
 padding:9px 12px;align-items:center;gap:10px;font-size:13px;color:var(--ink);background:var(--warn-bg)}
.homewarn.show{display:flex}
.homewarn button{margin-left:auto;flex:none;border:1px solid var(--line-2);border-radius:7px;padding:3px 12px;
 font-size:12.5px;font-weight:500;background:var(--card)}
/* ---------- drop overlay ---------- */
.dropov{position:fixed;inset:0;z-index:70;display:none;place-items:center;padding:24px;
 background:color-mix(in srgb,var(--bg) 82%,transparent);backdrop-filter:blur(6px)}
.dropov.show{display:grid}
.dropov .dropbox{border:1.5px dashed var(--line-2);border-radius:16px;padding:34px 48px;text-align:center;background:var(--card)}
.dropov b{font-size:16px;font-weight:600;display:block}
.dropov span{color:var(--muted);font-size:13px;display:block;margin-top:5px}
/* model picker: compact popover anchored to the chat (Copilot style),
   not a giant modal. Search + provider groups + clean names. */
.modelpop{position:fixed;z-index:65;width:min(348px,calc(100vw - 24px));max-height:min(480px,72dvh);
 display:none;flex-direction:column;border:1px solid var(--line-2);border-radius:14px;box-shadow:var(--shadow-lg);
 background:color-mix(in srgb,var(--card) 96%,transparent);backdrop-filter:blur(22px) saturate(1.35);
 animation:popin2 .18s var(--ease) both;overflow:hidden}
.modelpop.show{display:flex}
@keyframes popin2{from{opacity:0;transform:translateY(4px) scale(.99)}to{opacity:1;transform:none}}
.modelpop .mphead{padding:12px 12px 8px;border-bottom:1px solid var(--line)}
.modelpop .mphead b{font-size:13px;font-weight:600;display:block;margin:0 2px 8px}
.modelpop .mpsearch{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:8px;
 padding:6px 10px;color:var(--muted);background:var(--bg)}
.modelpop .mpsearch:focus-within{border-color:var(--line-2)}
.modelpop .mpsearch input{border:0;background:none;outline:none;width:100%;font-size:13px}
.modelpop .mpsearch input::placeholder{color:var(--faint)}
.modelpop .mplist{overflow-y:auto;padding:6px;scrollbar-width:thin;scrollbar-color:var(--line-2) transparent}
.modelpop .mpgroup{font-size:11px;font-weight:600;letter-spacing:.07em;text-transform:uppercase;
 color:var(--faint);padding:10px 9px 4px}
.modelpop .mpitem{display:flex;align-items:center;gap:9px;width:100%;text-align:left;padding:7px 9px;
 border-radius:8px;font-size:13px;transition:background-color .13s var(--ease)}
.modelpop .mpitem:hover,.modelpop .mpitem:focus-visible{background:color-mix(in srgb,var(--ink) 6%,transparent)}
.modelpop .mpitem .mpname{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:500}
.modelpop .mpitem .mpcheck{flex:none;color:var(--accent);font-weight:700;width:16px;text-align:center}
.modelpop .mpitem.on{background:var(--accent-bg)}
.modelpop .mpempty{padding:14px 10px;color:var(--muted);font-size:13px;line-height:1.55}
.modelpop .mpfoot{border-top:1px solid var(--line);padding:8px 12px;display:flex;align-items:center;gap:10px}
.modelpop .mpfoot span{color:var(--faint);font-size:12px;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.modelpop .mpfoot button{color:var(--accent);font-weight:600;font-size:12.5px;flex:none}
.modelchip{max-width:190px}
.modelchip .mcname{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* signup link: the whole point of the connect screen, impossible to miss */
.signuplink{display:flex;align-items:center;gap:10px;margin-top:14px;border:1px solid color-mix(in srgb,var(--accent) 45%,var(--line));
 background:var(--accent-bg);border-radius:10px;padding:11px 14px;color:var(--ink);text-decoration:none;
 transition:border-color .15s var(--ease)}
.signuplink:hover{border-color:var(--accent)}
.signuplink b{font-size:13.5px;font-weight:600}
.signuplink span{display:block;color:var(--muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.signuplink .ext{margin-left:auto;color:var(--accent);font-weight:700;flex:none}
.prow{display:flex;align-items:stretch;gap:2px}
.prow .pitem{flex:1;min-width:0}
.prow .getkey{display:flex;align-items:center;padding:0 10px;border-radius:10px;color:var(--accent);
 font-size:12.5px;font-weight:600;white-space:nowrap;text-decoration:none}
.prow .getkey:hover{background:var(--accent-bg)}
/* ---------- modal / toast / lightbox ---------- */
.overlay{position:fixed;inset:0;background:rgba(10,10,12,.38);backdrop-filter:blur(10px) saturate(1.3);
 display:grid;place-items:center;z-index:50;padding:18px;opacity:0;visibility:hidden;
 transition:opacity .22s var(--ease),visibility .22s}
.overlay.show{opacity:1;visibility:visible}
.modal{border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow-lg);
 width:min(560px,100%);max-height:86dvh;overflow:auto;padding:24px;transform-origin:50% 42%;
 transform:translateY(8px) scale(.99);transition:transform .28s var(--ease);
 background:color-mix(in srgb,var(--card) 92%,transparent);backdrop-filter:blur(24px) saturate(1.4)}
.overlay.show .modal{transform:none}
.modal h2{font-size:18px;font-weight:600;letter-spacing:-.01em}
.modal .sub{color:var(--muted);font-size:13px;margin:5px 0 16px}
.plist{display:flex;flex-direction:column;gap:2px;max-height:52dvh;overflow-y:auto;scrollbar-width:thin;
 scrollbar-color:var(--line-2) transparent;padding-right:4px}
.pitem{display:flex;align-items:center;gap:11px;text-align:left;padding:10px 12px;border-radius:10px;width:100%;
 transition:background-color .13s var(--ease)}
.pitem:hover{background:color-mix(in srgb,var(--ink) 5%,transparent)}
.pitem b{font-size:14px;display:block}.pitem span{font-size:12px;color:var(--muted);display:block}
.pitem small{margin-left:auto;color:var(--faint);font-size:12px;flex:none}
.field{margin-top:14px}
.field label{font-size:13px;font-weight:600;display:block;margin-bottom:6px}
.field input{width:100%;border:1px solid var(--line-2);background:var(--bg);border-radius:10px;
 padding:10px 13px;outline:none;transition:border-color .15s var(--ease)}
.field input:focus{border-color:var(--faint)}
.warnbox{background:var(--warn-bg);color:var(--warn);border-radius:10px;padding:10px 14px;font-size:13px;margin-top:14px}
.modal .acts{display:flex;gap:8px;justify-content:flex-end;margin-top:20px}
.codebig{font:700 30px var(--mono);letter-spacing:.18em;text-align:center;padding:16px;background:var(--panel);
 border-radius:12px;margin:12px 0}
.toast{position:fixed;bottom:24px;left:50%;transform:translate(-50%,16px);color:var(--pill-ink);
 border-radius:8px;padding:9px 18px;font-size:13px;font-weight:500;opacity:0;pointer-events:none;z-index:80;
 box-shadow:var(--shadow-lg);max-width:90vw;
 background:color-mix(in srgb,var(--pill) 92%,transparent);backdrop-filter:blur(18px) saturate(1.3);
 transition:opacity .3s var(--ease),transform .3s var(--ease)}
.toast.show{opacity:1;transform:translate(-50%,0)}
.lightbox{position:fixed;inset:0;background:rgba(8,8,10,.88);display:none;align-items:center;justify-content:center;z-index:90;padding:28px}
.lightbox.show{display:flex}
.lightbox img{max-width:94vw;max-height:90vh;border-radius:12px;box-shadow:0 24px 80px rgba(0,0,0,.5)}
.lightbox .lbclose{position:absolute;top:16px;right:20px;color:#fff;font-size:28px;line-height:1;cursor:pointer}
.lightbox .lbname{position:absolute;bottom:16px;left:0;right:0;text-align:center;color:#ddd;font-size:13px}
.backdrop{position:fixed;inset:0;background:rgba(10,10,12,.35);opacity:0;visibility:hidden;
 transition:opacity .25s var(--ease),visibility .25s;z-index:55}
.backdrop.show{opacity:1;visibility:visible}
/* theme wave via View Transitions, expanding from the toggle click */
::view-transition-old(root){animation:none}
::view-transition-new(root){animation:vt-onda .7s cubic-bezier(.65,0,.35,1) both}
@keyframes vt-onda{from{clip-path:circle(0 at var(--vx,50%) var(--vy,0))}to{clip-path:circle(150vmax at var(--vx,50%) var(--vy,0))}}
@media (max-width:1024px){
 .app,.app.sidehidden{grid-template-columns:minmax(0,1fr)}
 .app.sidehidden .side{display:flex}
 .side{position:fixed;inset:0 auto 0 0;width:min(280px,85vw);z-index:60;transform:translateX(-105%);box-shadow:var(--shadow-lg)}
 .side.open{transform:none}
 .burger{display:grid}
 .thread{padding:20px 16px 28px}.composerwrap{padding:8px 14px 12px}
 .userwrap{max-width:88%}
}
@media (prefers-reduced-motion:reduce){
 *,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}
 .shimmer{background-image:none;color:var(--muted);-webkit-text-fill-color:currentColor}
 .orbs i{opacity:.7;transform:none}
 .workdot{opacity:1}
 .assistant.streaming>p:last-child::after,.assistant.streaming:empty::after{opacity:.7}
}
</style>
</head>
<body>
<div class="app">
 <aside class="side" id="side">
  <div class="brand"><div class="logo bot" aria-hidden="true"><i></i><i></i></div><b>RUNE</b></div>
  <button class="newbtn" id="newbtn">＋ Nova sessão</button>
  <label class="search">⌕<input id="search" placeholder="Buscar sessões" autocomplete="off"></label>
  <h3>SESSÕES RECENTES</h3>
  <div class="scroll" style="flex:1 1 auto;min-height:110px"><div class="sessions" id="sessions"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div></div>
  <h3>PROVEDORES</h3>
  <div class="providers" id="providers"><div class="skel"></div><div class="skel" style="width:78%"></div></div>
  <div class="sidefoot">
   <div class="themeseg" id="themeseg" role="group" aria-label="Tema">
    <button data-pref="system">Sistema</button><button data-pref="light">Claro</button><button data-pref="dark">Preto</button>
   </div>
   <div class="footrow"><span id="version">v— · local</span></div>
  </div>
 </aside>
 <main class="main">
  <div class="banner" id="banner"><span id="bannertext"></span><button id="bannerbtn">Atualizar</button></div>
  <div class="top">
   <button class="iconbtn burger" id="burger" aria-label="Abrir menu">☰</button>
   <button class="modelbtn" id="modelbtn"><b id="modelname">Nenhum modelo</b><span id="modelvia"></span><span>▾</span></button>
   <div class="sp"></div>
   <button class="connectbtn" id="panelbtn" aria-expanded="false" title="Arquivos, tarefas e memória desta conversa">Painel</button>
   <button class="connectbtn" id="connectbtn">Conectar</button>
  </div>
  <div class="chat" id="chat"><div class="thread" id="thread"></div></div>
  <div class="composerwrap">
   <div class="homewarn" id="homewarn"><span>Tu tá na tua pasta de usuário — troca pra pasta do projeto pra ele não mexer no resto.</span><button type="button" id="homewarnbtn">Trocar pasta</button></div>
   <div class="changedbar" id="changedbar"><span id="changedtext"></span><span class="cbacts"><button type="button" id="changedundo">Desfazer</button><button type="button" id="changedclose" aria-label="Fechar aviso">×</button></span></div>
   <div id="queuebox"></div><div id="suggestbox"></div>
   <div class="composer">
    <div class="attachrow" id="attachrow"></div>
    <textarea id="input" rows="1" placeholder="Peça qualquer coisa ao RUNE…"></textarea>
    <div class="comprow">
     <button class="chip seg segl" id="modebuild">Construir</button>
     <button class="chip seg segr" id="modeplan">Planejar</button>
     <button class="chip" id="thinkchip">DeepThink</button>
     <button class="chip" id="attachbtn" title="Anexar imagem (se o modelo não enxergar, o RUNE descreve pelo BeaverNet grátis)">+ Imagem</button>
     <button class="chip modelchip" id="modelchip" title="Trocar de modelo" aria-haspopup="listbox" aria-expanded="false"><span class="mcname" id="modelchipname">modelo</span><span aria-hidden="true">▾</span></button>
     <button class="chip autochip" id="autochip" aria-pressed="false" title="Autoaprovar: o RUNE aprova tudo sem perguntar. Só comando bloqueado de vez não roda."><span class="switch" aria-hidden="true"><i></i></span>Autoaprovar</button>
     <input type="file" id="attachfile" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden>
     <button class="send" id="send" aria-label="Enviar">↑</button>
    </div>
   </div>
   <div class="compchips"><button type="button" class="cwdchip" id="cwdchip" title="">pasta…</button><span class="modechip" id="modechip"></span></div>
   <div class="fine">Enter envia · Shift+Enter quebra linha<span id="usage"></span></div>
  </div>
 </main>
 <aside class="panel" id="panel" aria-label="Painel da conversa">
  <div class="panelhead">
   <div class="paneltabs" role="tablist">
    <button data-tab="arquivos" role="tab">Arquivos</button><button data-tab="tarefas" role="tab">Tarefas</button><button data-tab="memoria" role="tab">Memória</button>
   </div>
   <button class="panelclose" id="panelclose" aria-label="Fechar painel">×</button>
  </div>
  <div class="panelbody" id="panelbody"></div>
 </aside>
</div>
<div class="dropov" id="dropov"><div class="dropbox"><b>Solta pra anexar</b><span>Imagem vira anexo · texto ou código entra na mensagem</span></div></div>
<div class="modelpop" id="modelpop" role="listbox" aria-label="Trocar de modelo"></div>
<div class="backdrop" id="backdrop"></div>
<div class="overlay" id="overlay"><div class="modal" id="modal" role="dialog" aria-modal="true"></div></div>
<div class="toast" id="toast"></div>
<div class="lightbox" id="lightbox" role="dialog" aria-label="Imagem ampliada"><button class="lbclose" id="lbclose" aria-label="Fechar imagem">×</button><img id="lbimg" alt=""><div class="lbname" id="lbname"></div></div>
<script>
'use strict';
var params=new URLSearchParams(location.search);
var token=params.get('token')||sessionStorage.getItem('rune-token')||'';
if(params.get('token')){sessionStorage.setItem('rune-token',token);params.delete('token');history.replaceState(null,'',location.pathname+(params.toString()?'?'+params:''));}
var $=function(id){return document.getElementById(id)};
var state=null,sessionId=null,showThink=true,updateInfo=null,lastUserText='',usageTotal=0,promptHist=[],histIdx=-1,attachments=[];
/* per-session isolation: each chat owns its thread DOM, busy flag, queue and aborter */
var threadCache={},busySessions={},queues={},aborters={};
function isBusy(id){return Boolean(busySessions[id||sessionId||'new'])}
function busyNow(){return isBusy(sessionId)}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function toast(t){var el=$('toast');el.textContent=t;el.classList.add('show');clearTimeout(el._t);el._t=setTimeout(function(){el.classList.remove('show')},3200)}
function api(path,opts){opts=opts||{};opts.headers=Object.assign({'content-type':'application/json','x-rune-token':token},opts.headers||{});
 var ctl=window.AbortController?new AbortController():null;
 if(ctl&&!opts.signal){opts.signal=ctl.signal;setTimeout(function(){ctl.abort()},15000)}
 return fetch(path,opts).then(function(r){return r.json().catch(function(){return{}}).then(function(d){if(!r.ok)throw new Error(d.error||('Erro '+r.status));return d})})
 .catch(function(e){if(e&&e.name==='AbortError')throw new Error('O servidor local demorou demais pra responder. Tenta de novo.');throw e})}
/* theme */
function applyTheme(pref,persist){
 document.documentElement.dataset.themePref=pref;
 var dark=pref==='dark'||(pref==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);
 document.documentElement.dataset.theme=dark?'dark':'light';
 document.querySelectorAll('#themeseg button').forEach(function(b){b.classList.toggle('on',b.dataset.pref===pref)});
$('themeseg').dataset.pref=pref;
 if(persist){try{localStorage.setItem('rune-web-theme',pref)}catch(e){}
  api('/api/config',{method:'POST',body:JSON.stringify({webTheme:pref})}).catch(function(){})}
}
/* Theme wave from the click point (forja view-transition pattern);
   instant swap when unsupported or reduced motion is on. */
function applyThemeWave(pref,ev){
 var run=function(){applyTheme(pref,true)};
 if(!document.startViewTransition||matchMedia('(prefers-reduced-motion: reduce)').matches){run();return}
 if(ev){document.documentElement.style.setProperty('--vx',ev.clientX+'px');
  document.documentElement.style.setProperty('--vy',ev.clientY+'px')}
 document.startViewTransition(run);
}
document.querySelectorAll('#themeseg button').forEach(function(b){b.onclick=function(ev){applyThemeWave(b.dataset.pref,ev)}});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',function(){
 if(document.documentElement.dataset.themePref==='system')applyTheme('system',false)});
/* markdown (small, escaped first) */
function md(text){
 var blocks=String(text||'').split(/\\n\\n+/);
 return blocks.map(function(block){
  if(/^\\x60\\x60\\x60/.test(block)){var code=block.replace(/^\\x60\\x60\\x60[^\\n]*\\n?/,'').replace(/\\x60\\x60\\x60\\s*$/,'');
   return '<pre><code>'+esc(code)+'</code></pre>'}
  var h=/^(#{1,3})\\s+(.*)$/.exec(block);
  var inline=function(s){return esc(s)
   .replace(/\\x60([^\\x60]+)\\x60/g,'<code>$1</code>')
   .replace(/\\*\\*([^*]+)\\*\\*/g,'<b>$1</b>')
   .replace(/\\[([^\\]]+)\\]\\((https?:[^)\\s]+)\\)/g,'<a href="$2" target="_blank" rel="noreferrer">$1</a>')};
  if(h)return '<h'+h[1].length+'>'+inline(h[2])+'</h'+h[1].length+'>';
  var lines=block.split('\\n');
  var cells=function(l){return l.trim().replace(/^\\||\\|$/g,'').split('|').map(function(c){return c.trim()})};
  if(lines.length>=2&&lines[0].indexOf('|')>=0&&/^\\s*\\|?[\\s:|-]+\\|?\\s*$/.test(lines[1])&&lines[1].indexOf('-')>=0){
   var head=cells(lines[0]);
   var rows=lines.slice(2).filter(function(l){return l.trim()}).map(cells);
   return '<div class="tblwrap"><table><thead><tr>'+head.map(function(c){return '<th>'+inline(c)+'</th>'}).join('')+'</tr></thead><tbody>'+
    rows.map(function(r){return '<tr>'+head.map(function(_,i){return '<td>'+inline(r[i]||'')+'</td>'}).join('')+'</tr>'}).join('')+'</tbody></table></div>';
  }
  if(lines.every(function(l){return /^\\s*[-*]\\s+/.test(l)}))
   return '<ul>'+lines.map(function(l){return '<li>'+inline(l.replace(/^\\s*[-*]\\s+/,''))+'</li>'}).join('')+'</ul>';
  return '<p>'+lines.map(inline).join('<br>')+'</p>';
 }).join('');
}
function nearBottom(){var c=$('chat');return c.scrollHeight-c.scrollTop-c.clientHeight<180}
function scrollDown(force){var c=$('chat');if(!force&&!nearBottom())return;
 requestAnimationFrame(function(){c.scrollTo({top:c.scrollHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})})}
function addEl(html,thread){var d=document.createElement('div');d.innerHTML=html;var el=d.firstElementChild;var t=thread||$('thread');
 /* Insert before the working indicator so it stays last and is never
    moved: reinserting a node restarts its CSS animations (the flicker). */
 if(t._workEl&&el!==t._workEl)t.insertBefore(el,t._workEl);else t.appendChild(el);
 if(t===$('thread'))scrollDown();return el}
function userMsg(text,imgs,thread){var h='<div class="msg userwrap"><div class="user">'+esc(text);
 if(imgs&&imgs.length)h+='<div class="imgs">'+imgs.map(function(i){return i.dataUri?'<img src="'+i.dataUri+'" alt="'+esc(i.name)+'">':'<span>imagem: '+esc(i.name)+'</span>'}).join('')+'</div>';
 var el=addEl(h+'</div></div>',thread);
 var acts=document.createElement('div');acts.className='msgacts useracts';
 acts.innerHTML='<button type="button" title="Copiar a mensagem inteira">Copiar</button>'+
  '<button type="button" title="Devolve o texto pro campo pra editar e reenviar — o histórico não é apagado">Editar</button>';
 acts.children[0].onclick=function(){var btn=acts.children[0];
  copyText(text).then(function(){btn.textContent='Copiado ✓';btn.classList.add('copied');
   setTimeout(function(){btn.textContent='Copiar';btn.classList.remove('copied')},2000);
  }).catch(function(){toast('Não consegui copiar — seleciona o texto e usa Ctrl+C.')})};
 acts.children[1].onclick=function(){$('input').value=text;autosize();$('input').focus();
  toast('Texto de volta no campo — edita e envia de novo. O histórico não foi apagado.')};
 el.appendChild(acts);
 return el}
function copyText(text){
 var fallback=function(){return new Promise(function(resolve,reject){
  var ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';
  document.body.appendChild(ta);ta.select();
  try{document.execCommand('copy')?resolve():reject(new Error('copy'))}catch(e){reject(e)}
  ta.remove();
 })};
 /* writeText can reject (focus/permissions) — fall back instead of failing. */
 if(navigator.clipboard&&navigator.clipboard.writeText)
  return navigator.clipboard.writeText(text).catch(fallback);
 return fallback();
}
function addActions(el,text){
 var prev=el.querySelector('.msgacts');if(prev)prev.remove();
 var acts=document.createElement('div');acts.className='msgacts';
 acts.innerHTML='<button type="button" title="Copiar a mensagem inteira">Copiar</button><button type="button">Pedir de novo</button>';
 acts.children[0].onclick=function(){
  var btn=acts.children[0];
  copyText(text).then(function(){
   btn.textContent='Copiado ✓';btn.classList.add('copied');toast('Resposta copiada.');
   setTimeout(function(){btn.textContent='Copiar';btn.classList.remove('copied')},2000);
  }).catch(function(){toast('Não consegui copiar — seleciona o texto e usa Ctrl+C.')});
 };
 acts.children[1].onclick=function(){var sid=el.closest('.thread')&&el.closest('.thread').dataset.session;if(lastUserText)sendText(lastUserText,null,sid||sessionId)};
 el.appendChild(acts);
}
function notice(text,kind,retry,thread,sid){
 var el=addEl('<div class="msg notice '+(kind||'')+'"><span>'+esc(text)+'</span>'+(retry?'<button type="button" class="retrybtn">Tentar de novo</button>':'')+'</div>',thread);
 if(retry)el.querySelector('.retrybtn').onclick=function(){el.remove();if(lastUserText)sendText(lastUserText,null,sid)};
}
function emptyState(thread){var t=thread||$('thread');
 if(t.querySelector('.empty'))return;
 t.classList.remove('noanim');
 t.innerHTML='<div class="empty"><div class="emptyhead"><div class="logo bot" aria-hidden="true"><i></i><i></i></div><div><h1>O que vamos construir?</h1>'+
 '<p>Conecte um provedor, escolha o modelo e peça. O RUNE lê, edita e roda no teu projeto — pedindo aprovação, ou aprovando tudo se tu ligar o Autoaprovar.</p></div></div>'+
 '<div class="connectcard"><div><b>Falta conectar um modelo</b><p>Sem provedor conectado o RUNE não responde. Tem opção grátis sem conta.</p></div><button type="button">Conectar</button></div>'+
 '<div class="cards">'+
 '<button class="card" data-prompt="Explica este projeto pra mim: o que ele faz, como está organizado e por onde eu começo."><b>Explicar o projeto</b><span>O que ele faz, como está organizado e por onde começar.</span></button>'+
 '<button class="card" data-prompt="Roda os testes do projeto e corrige o que falhar."><b>Rodar os testes</b><span>Roda a suíte e corrige o que falhar.</span></button>'+
 '<button class="card" data-prompt="Cria um AGENTS.md pra este repo com as regras e comandos do projeto."><b>Criar AGENTS.md</b><span>Regras e comandos do projeto num arquivo só.</span></button>'+
 '</div>'+
 '<div class="shortcuts"><b>Ctrl+K</b> comandos · arraste arquivos pra janela · cole um print com <b>Ctrl+V</b> · <b>Ctrl+B</b> recolhe a lateral</div></div>';
 t.querySelectorAll('.card').forEach(function(b){b.onclick=function(){$('input').value=b.dataset.prompt;send()}});
 var cc=t.querySelector('.connectcard button');if(cc)cc.onclick=function(){openConnect()};
 refreshEmptyCards();
}
function refreshEmptyCards(){
 /* Keyless providers always read as connected; the real gate is a chosen model. */
 var connected=Boolean(state&&state.config.provider&&state.config.model);
 document.querySelectorAll('.connectcard').forEach(function(el){el.classList.toggle('show',Boolean(state)&&!connected)});
}
/* Tool disclosure, VS Code style: one-line summary first, output on demand.
   Long output starts closed, short output open, errors open on the relevant
   excerpt. Toggling a long output remembers the choice for that tool. */
function toolLines(output){return String(output||'').split('\\n').filter(function(l){return l.trim()})}
function isLongToolOutput(output){return Boolean(output)&&(toolLines(output).length>3||String(output).length>240)}
function toolMeta(output){
 if(!output)return '';
 var n=toolLines(output).length;
 var bytes=new Blob([output]).size;
 var size=bytes<1024?bytes+' B':(bytes/1024).toFixed(1).replace('.',',')+' KB';
 return n+(n===1?' linha':' linhas')+' · '+size;
}
function toolErrorExcerpt(output){
 var lines=toolLines(output);
 var rel=lines.filter(function(l){return /erro|error|fail|falha|exception|traceback|denied|negado|não foi|nao foi|enoent|exit code|código de saída/i.test(l)});
 return (rel.length?rel:lines.slice(-5)).slice(0,5).join('\\n');
}
function toolPrefs(){try{return JSON.parse(localStorage.getItem('rune-tool-output-prefs')||'{}')}catch(e){return{}}}
function rememberToolPref(name,open){
 try{var prefs=toolPrefs();prefs[name]=open;localStorage.setItem('rune-tool-output-prefs',JSON.stringify(prefs))}catch(e){}
}
function renderToolOutput(el){
 var t=el._tool,out=el.querySelector('.out'),head=el.querySelector('.toolhead');
 var meta=el.querySelector('.meta'),hint=el.querySelector('.hint');
 var failed=t.status==='error'||t.status==='denied';
 meta.textContent=toolMeta(t.output);
 head.disabled=!t.output;
 head.setAttribute('aria-expanded',t.open?'true':'false');
 el.classList.toggle('open',Boolean(t.open||(failed&&t.output)));
 if(!t.output){out.hidden=true;hint.textContent='';return}
 if(failed&&!t.open){
  out.hidden=false;out.className='out err';
  var excerpt=toolErrorExcerpt(t.output);
  if(out.textContent!==excerpt)out.textContent=excerpt;
  hint.textContent=isLongToolOutput(t.output)?'ver saída inteira':'';
  return;
 }
 out.hidden=!t.open;out.className='out';
 if(out.textContent!==t.output)out.textContent=t.output;
 hint.textContent=t.open?'fechar':'ver saída';
}
function defaultToolOpen(name,status,output){
 /* Closed by default, even short output: the one-line summary is the
    resting state. Errors still show their excerpt via renderToolOutput,
    and a remembered per-tool choice wins. */
 if(!output)return false;
 var pref=toolPrefs()[name];
 return typeof pref==='boolean'?pref:false;
}
function changedPathFrom(name,summary){
 if(name!=='write_file'&&name!=='edit_file')return '';
 var first=String(summary||'').split('\\n')[0].replace(/^(gravar|editar) /,'').replace(/ \\(sobrescreve\\)$/,'').trim();
 return first&&first!==name?first:'';
}
function noteChanged(thread,name,summary,status){
 if(status!=='done'||!thread)return;
 var path=changedPathFrom(name,summary);if(!path)return;
 thread._changed=thread._changed||{};thread._changed[path]=true;
 if(thread._turnChanged)thread._turnChanged[path]=true;
}
function toolCard(name,summary,status,output,thread){
 var icon=name==='bash'?'>_':name==='read_file'?'≡':name==='search_files'?'⌕':name==='list_directory'?'▦':'&lt;/&gt;';
 var badge=status==='running'?'<span class="badge running"><span class="spin"></span> rodando</span>'
  :status==='done'?'<span class="badge done">✓ feito</span>'
  :status==='denied'?'<span class="badge denied">negado</span>':'<span class="badge error">erro</span>';
 var el=addEl('<div class="msg tool" data-status="'+esc(status)+'"><div class="ic">'+icon+'</div><div class="toolmain">'+
  '<button type="button" class="toolhead" aria-expanded="false" title="Mostrar ou fechar a saída da ferramenta">'+
  '<span class="chev" aria-hidden="true">▸</span><span class="tdot" aria-hidden="true"></span><b class="toolname">'+esc(name)+'</b>'+
  '<span class="sum" title="'+esc(summary)+'">'+esc(summary)+'</span><span class="meta"></span><span class="hint"></span></button>'+
  '<div class="out" hidden></div></div>'+badge+'</div>',thread);
 el._tool={name:name,summary:summary,status:status,output:output||'',open:defaultToolOpen(name,status,output),touched:false};
 el._thread=thread||$('thread');noteChanged(el._thread,name,summary,status);
 el.querySelector('.toolhead').onclick=function(){
  var t=el._tool;if(!t.output)return;
  t.touched=true;t.open=!t.open;
  if(isLongToolOutput(t.output)&&t.status!=='error'&&t.status!=='denied')rememberToolPref(t.name,t.open);
  renderToolOutput(el);
  if(t.open&&(t.status==='error'||t.status==='denied')){
   var lines=toolLines(t.output),idx=lines.findIndex(function(l){return /erro|error|fail|falha|exception|traceback|enoent/i.test(l)});
   if(idx>2)el.querySelector('.out').scrollTop=(idx-2)*19;
  }
  scrollDown();
 };
 renderToolOutput(el);
 return el;
}
function updateToolCard(el,ev){
 var badge=el.querySelector('.badge');
 var cls=ev.status==='done'?'done':ev.status==='denied'?'denied':ev.status==='running'?'running':'error';
 var label=ev.status==='done'?'✓ feito':ev.status==='denied'?'negado':ev.status==='running'?'rodando':'erro';
 if(badge&&badge.className!=='badge '+cls){badge.className='badge '+cls;
  badge.innerHTML=(ev.status==='running'?'<span class="spin"></span> ':'')+label}
 var t=el._tool;
 el.dataset.status=ev.status;
 noteChanged(el._thread||$('thread'),ev.name,t?t.summary:ev.summary,ev.status);
 if(t){
  t.status=ev.status;
  if(ev.output)t.output=ev.output;
  /* While running a short preview may show; once done, long output folds
     back to the one-line summary unless the user opened it themselves. */
  if(!t.touched)t.open=defaultToolOpen(t.name,t.status,t.output);
  renderToolOutput(el);
 }
 scrollDown();
}
function renderMessages(messages,thread){var t=thread||$('thread');
 t.classList.add('noanim');
 t.innerHTML='';
 if(!messages.length){emptyState(t);return}
 messages.forEach(function(m){
  if(m.role==='user')userMsg(m.content.split('\\n\\n<arquivo ')[0],m.images,t);
  else if(m.role==='assistant'){
   if(m.reasoning&&m.reasoning.trim())addEl('<details class="msg think" style="display:'+(showThink?'':'none')+'"><summary>Pensou</summary><div class="body">'+esc(m.reasoning)+'</div></details>',t);
   if(m.content&&m.content.trim()){var ae=addEl('<div class="msg assistant">'+md(m.content)+'</div>',t);addActions(ae,m.content)}
   (m.toolCalls||[]).forEach(function(c){toolCard(c.name,c.summary||c.name,'done',null,t)});
  }
 });
 scrollDown();
}
function renderState(){
 if(!state)return;
 $('version').textContent='v'+state.version+' · local';
 var prov=state.providers.filter(function(p){return p.id===state.config.provider})[0];
 $('modelname').textContent=state.config.model?cleanModelName(state.config.model).split('/').pop().replace(/-/g,' '):'Nenhum modelo';
 $('modelchipname').textContent=state.config.model?cleanModelName(state.config.model).split('/').pop():'modelo';
 $('modelchip').title=state.config.model?('Trocar de modelo — atual: '+cleanModelName(state.config.model)):'Trocar de modelo';
 $('modelbtn').title=state.config.model||'';
 $('modelvia').textContent=prov?('via '+prov.label.replace(/ \\(.*$/,'')):'conecte um provedor';
 $('modebuild').classList.toggle('on',state.config.mode==='build');
 var autoOn=Boolean(state.config.autoApprove);
 $('autochip').classList.toggle('on',autoOn);
 $('autochip').setAttribute('aria-pressed',autoOn?'true':'false');
 document.body.classList.toggle('autoapprove',autoOn);
 $('modeplan').classList.toggle('on',state.config.mode==='plan');
 var q=($('search').value||'').toLowerCase();
 var sessionsHtml=state.sessions.filter(function(s){return !q||s.title.toLowerCase().indexOf(q)>=0||(s.search||'').indexOf(q)>=0}).map(function(s){
  return '<button class="session'+(s.id===sessionId?' on':'')+'" data-id="'+esc(s.id)+'"><b>'+(busySessions[s.id]||(state.busySessions||[]).indexOf(s.id)>=0?'<span class="workdot" title="Trabalhando nesta conversa"></span>':'')+esc(s.title)+'</b><span>'+esc(s.cwd.split(/[\\/]/).pop()||s.cwd)+'</span><span class="del" data-del="'+esc(s.id)+'" title="Apagar conversa">×</span></button>';
 }).join('')||'<div style="padding:8px 11px;color:var(--muted);font-size:13px">Nenhuma conversa ainda.</div>';
 if(sessionsHtml!==renderState._sessions){renderState._sessions=sessionsHtml;$('sessions').innerHTML=sessionsHtml;
  document.querySelectorAll('.session').forEach(function(b){b.onclick=function(e){
   if(e.target.dataset.del){e.stopPropagation();delete threadCache[e.target.dataset.del];delete busySessions[e.target.dataset.del];api('/api/session/delete',{method:'POST',body:JSON.stringify({id:e.target.dataset.del})}).then(load).catch(function(err){toast(err.message)});return}
   openSession(b.dataset.id)};b.ondblclick=function(){var novo=prompt('Novo título da conversa:',b.querySelector('b').textContent);if(novo)api('/api/session/rename',{method:'POST',body:JSON.stringify({id:b.dataset.id,title:novo})}).then(load).catch(function(e){toast(e.message)})}});}
 var providersHtml=state.providers.filter(function(p){return p.connected}).slice(0,5).map(function(p){
  return '<button class="prov" data-id="'+esc(p.id)+'"><span class="dot'+(p.connected?' on':'')+'"></span>'+esc(p.label.replace(/ \\(.*$/,''))+
  (p.keyless?'<small>local</small>':'')+'</button>';
 }).join('')||'<div style="padding:6px 9px;color:var(--faint);font-size:12px">Nenhum conectado — usa o Conectar.</div>';
 if(providersHtml!==renderState._providers){renderState._providers=providersHtml;$('providers').innerHTML=providersHtml;
  document.querySelectorAll('.prov').forEach(function(b){b.onclick=function(){openConnect(b.dataset.id)}});}
 if(updateInfo){$('bannertext').textContent='Nova atualização disponível: v'+updateInfo.version+' (atual v'+state.version+')';
  $('banner').classList.add('show')}else $('banner').classList.remove('show');
 refreshEmptyCards();renderChips();
}
/* composer chips: current folder + mode; home warning shares the swap flow */
function currentFolder(){
 if(sessionId&&state){var found=state.sessions.filter(function(x){return x.id===sessionId})[0];
  if(found)return{cwd:found.cwd,isHome:Boolean(found.cwdIsHome),session:true}}
 return{cwd:state?state.cwd:'',isHome:Boolean(state&&state.cwdIsHome),session:false};
}
function renderChips(){
 var f=currentFolder(),chip=$('cwdchip');
 if(chip&&f.cwd){var short=f.cwd.split(/[\\/]/).filter(Boolean).pop()||f.cwd;
  chip.textContent=short;chip.title=f.cwd+' — clique pra trocar a pasta desta conversa';}
 var mc=$('modechip');
 if(mc&&state)mc.textContent='· '+(state.config.mode==='plan'?'Planejar':'Construir');
 var hw=$('homewarn');if(hw)hw.classList.toggle('show',Boolean(f.cwd&&f.isHome));
}
function trocarPasta(){
 var f=currentFolder();
 if(!sessionId){toast('Começa uma conversa primeiro pra trocar a pasta dela. Por enquanto vale a pasta onde o RUNE abriu: '+f.cwd);return}
 var novo=prompt('Pasta de trabalho desta conversa:',f.cwd);
 if(!novo||!novo.trim()||novo.trim()===f.cwd)return;
 api('/api/session/cwd',{method:'POST',body:JSON.stringify({id:sessionId,cwd:novo.trim()})})
  .then(function(d){notice('Pasta de trabalho trocada pra '+d.cwd+' — histórico mantido.');load()})
  .catch(function(e){toast(e.message)});
}
var updatePolls=0;
function load(){
 return api('/api/state').then(function(s){state=s;updateInfo=s.update||null;
  if(s.config.webTheme&&!params.get('theme'))applyTheme(s.config.webTheme,false);
  renderState();
  /* The update check runs in the background on the server; if it is still
     pending, ask again in a few seconds instead of blocking first paint. */
  if(s.updatePending&&updatePolls<3){updatePolls++;setTimeout(function(){load().catch(function(){})},4000)}
  return s});
}
function swapThread(thread){
 var chat=$('chat'),cur=$('thread');
 if(cur===thread)return;
 // Cache the outgoing thread under ITS session, never over the incoming one.
 if(cur.dataset.session&&cur.dataset.session!==thread.dataset.session)threadCache[cur.dataset.session]=cur;
 thread.id='thread';cur.removeAttribute('id');
 chat.innerHTML='';chat.appendChild(thread);
}
function refreshComposer(){
 var b=busyNow();
 document.body.classList.toggle('busy',b);
 $('send').textContent=b?'■':'↑';$('send').title=b?'Interromper (Esc)':'Enviar';$('send').disabled=false;
 $('input').placeholder=b?'Trabalhando nesta conversa… escreva a próxima mensagem (entra na fila dela)':'Peça qualquer coisa ao RUNE…  / comandos · @ arquivo';
 renderQueue();autosize();
}
function openSession(id){
 if(id===sessionId&&threadCache[id]){toggleSide(false);return Promise.resolve()}
 if(threadCache[id]&&id!==sessionId){
  swapThread(threadCache[id]);sessionId=id;renderState();refreshComposer();renderChangedBar();if(panelOpen())renderPanel();toggleSide(false);scrollDown(true);
  return Promise.resolve();
 }
 return api('/api/session?id='+encodeURIComponent(id)).then(function(s){
  var t=document.createElement('div');t.className='thread';t.dataset.session=s.id;
  renderMessages(s.messages,t);threadCache[s.id]=t;
  swapThread(t);sessionId=s.id;renderState();refreshComposer();renderChangedBar();if(panelOpen())renderPanel();toggleSide(false);scrollDown(true);
  /* Resumed chat whose folder died: clear warning + one-click swap to the
     folder RUNE was opened in, history untouched. Sending a message also
     recovers on its own; /pasta <caminho> picks any other folder. */
  if(s.cwdMissing){
   var el=addEl('<div class="msg notice error"><span>'+esc(s.cwdNotice||('A pasta desta conversa não existe mais: '+s.cwd))+'</span>'+
    (s.suggestedCwd?'<button type="button" class="retrybtn">Usar '+esc(s.suggestedCwd)+'</button>':'')+'</div>',t);
   var btn=el.querySelector('.retrybtn');
   if(btn)btn.onclick=function(){api('/api/session/cwd',{method:'POST',body:JSON.stringify({id:s.id,cwd:s.suggestedCwd})})
    .then(function(d){el.remove();notice('Pasta de trabalho trocada pra '+d.cwd+' — histórico mantido, terminal de volta.',null,null,t,s.id);load()})
    .catch(function(e){toast(e.message)})};
   scrollDown(true);
  }
 }).catch(function(e){toast(e.message)});
}
$('newbtn').onclick=function(){
 var t=document.createElement('div');t.className='thread';
 swapThread(t);sessionId=null;emptyState(t);renderState();refreshComposer();renderChangedBar();if(panelOpen())renderPanel();toggleSide(false);$('input').focus()};
$('search').oninput=renderState;
function toggleSide(open){$('side').classList.toggle('open',open);$('backdrop').classList.toggle('show',open)}
$('burger').onclick=function(){toggleSide(!$('side').classList.contains('open'))};
$('backdrop').onclick=function(){toggleSide(false)};
$('cwdchip').onclick=trocarPasta;
$('homewarnbtn').onclick=trocarPasta;
/* Ctrl+B collapses the sidebar on desktop only; mobile keeps the drawer */
function applySideHidden(hidden){
 document.querySelector('.app').classList.toggle('sidehidden',hidden);
 try{localStorage.setItem('rune-side-hidden',hidden?'1':'0')}catch(e){}
}
try{if(localStorage.getItem('rune-side-hidden')==='1')document.querySelector('.app').classList.add('sidehidden')}catch(e){}
/* right panel: Arquivos / Tarefas / Memória */
var panelTab='arquivos';
function panelOpen(){return document.querySelector('.app').classList.contains('panelopen')}
function setPanel(open){
 document.querySelector('.app').classList.toggle('panelopen',open);
 $('panelbtn').setAttribute('aria-expanded',open?'true':'false');
 if(open)renderPanel();
}
$('panelbtn').onclick=function(){setPanel(!panelOpen())};
$('panelclose').onclick=function(){setPanel(false)};
document.querySelectorAll('.paneltabs button').forEach(function(b){
 b.onclick=function(){panelTab=b.dataset.tab;renderPanel()}});
function undoLast(sid,thread){
 if(!sid){toast('Nada para desfazer.');return}
 api('/api/undo',{method:'POST',body:JSON.stringify({sessionId:sid})}).then(function(d){
  renderMessages(d.messages,thread);thread._changed={};thread._pendingChanged=0;renderChangedBar();
  $('input').value=d.prompt||'';autosize();
  toast(d.restored>0?('Desfeito. '+d.restored+' arquivo(s) restaurado(s).'):'Desfeito.');
  load();if(panelOpen())renderPanel();
 }).catch(function(e){toast(e.message)});
}
function renderPanel(){
 document.querySelectorAll('.paneltabs button').forEach(function(b){
  b.classList.toggle('on',b.dataset.tab===panelTab);
  b.setAttribute('aria-selected',b.dataset.tab===panelTab?'true':'false')});
 var body=$('panelbody');
 if(panelTab==='arquivos'){
  var thread=$('thread'),files=Object.keys(thread._changed||{});
  body.innerHTML=(files.length?files.map(function(f){return '<div class="pfile">'+esc(f)+'</div>'}).join('')
   :'<div class="pempty">Nenhum arquivo alterado nesta conversa ainda. Quando o RUNE gravar ou editar um arquivo, ele aparece aqui.</div>')+
   '<button type="button" class="btn pundo" id="panelundo">Desfazer última resposta</button>';
  $('panelundo').onclick=function(){undoLast(sessionId,$('thread'))};
  return;
 }
 if(panelTab==='tarefas'){
  if(!sessionId){body.innerHTML='<div class="pempty">Nenhuma conversa aberta. As tarefas que o agente listar aparecem aqui.</div>';return}
  body.innerHTML='<div class="pempty">Carregando tarefas…</div>';
  api('/api/todo?sessionId='+encodeURIComponent(sessionId)).then(function(d){
   if(panelTab!=='tarefas')return;
   var text=String(d.text||'').trim();
   body.innerHTML=(!text||text==='Nenhuma tarefa na lista.')
    ?'<div class="pempty">Nenhuma tarefa nesta conversa ainda. Quando o agente montar uma lista, ela aparece aqui.</div>'
    :'<div class="ptext">'+esc(text)+'</div>';
  }).catch(function(e){body.innerHTML='<div class="pempty">'+esc(e.message)+'</div>'});
  return;
 }
 body.innerHTML='<div class="pempty">Carregando memória…</div>';
 api('/api/memory').then(function(d){
  if(panelTab!=='memoria')return;
  var text=String(d.memory||'').trim();
  body.innerHTML=text?'<div class="ptext">'+esc(text)+'</div>'
   :'<div class="pempty">Ainda não guardei nada. Usa /remember &lt;texto&gt; pra guardar uma nota entre conversas.</div>';
 }).catch(function(e){body.innerHTML='<div class="pempty">'+esc(e.message)+'</div>'});
}
/* changed-files bar above the composer, real count only */
function renderChangedBar(){
 var thread=$('thread'),n=thread._pendingChanged||0,bar=$('changedbar');
 bar.classList.toggle('show',n>0);
 if(n>0)$('changedtext').textContent=n+(n===1?' arquivo alterado':' arquivos alterados')+' na última resposta';
}
$('changedclose').onclick=function(){$('thread')._pendingChanged=0;renderChangedBar()};
$('changedundo').onclick=function(){undoLast(sessionId,$('thread'))};
function setMode(mode){api('/api/config',{method:'POST',body:JSON.stringify({mode:mode})}).then(function(){state.config.mode=mode;renderState()}).catch(function(e){toast(e.message)})}
$('modebuild').onclick=function(){setMode('build')};
$('modeplan').onclick=function(){setMode('plan')};
function setAutoApprove(on){
 api('/api/config',{method:'POST',body:JSON.stringify({autoApprove:on})}).then(function(){
  if(state)state.config.autoApprove=on;renderState();
  toast(on?'Autoaprovar ligado: o RUNE aprova tudo sem perguntar. Só comando bloqueado de vez não roda.':'Autoaprovar desligado: volta a pedir aprovação.');
 }).catch(function(e){toast(e.message)});
}
$('autochip').onclick=function(){setAutoApprove(!(state&&state.config.autoApprove))};
$('thinkchip').onclick=function(){showThink=!showThink;$('thinkchip').style.opacity=showThink?'1':'.45';
 document.querySelectorAll('.think').forEach(function(t){t.style.display=showThink?'':'none'})};
/* modal helpers */
function modal(html){$('modal').innerHTML=html;$('overlay').classList.add('show')}
function closeModal(){$('overlay').classList.remove('show')}
$('overlay').addEventListener('click',function(e){if(e.target===$('overlay'))closeModal()});
document.addEventListener('keydown',function(e){
 if(e.key==='Escape'){
  if(modelPopAnchor)closeModelPop();
  else if($('overlay').classList.contains('show'))closeModal();
  else if(panelOpen())setPanel(false);
  else if($('side').classList.contains('open'))toggleSide(false);
  else if(busyNow())$('send').click();
 }
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('input').value='/';autosize();updateSuggest();$('input').focus()}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='b'&&window.innerWidth>1024){
  e.preventDefault();applySideHidden(!document.querySelector('.app').classList.contains('sidehidden'))}
});
/* connect */
function openConnect(preselect){
 if(!state){modal('<h2>Conectar provedor</h2><div class="sub">Carregando provedores…</div><div class="skel"></div><div class="skel" style="width:75%"></div>');
  load().then(function(){openConnect(preselect)}).catch(function(e){modal('<h2>Conectar provedor</h2><div class="sub">'+esc(e.message)+'</div><div class="acts"><button class="btn" onclick="closeModal()">Fechar</button><button class="btn primary" onclick="openConnect()">Tentar de novo</button></div>')});
  return}
 var ordered=state.providers.slice().sort(function(a,b){return (b.connected-a.connected)||((b.freeNote?1:0)-(a.freeNote?1:0))});
 var items=ordered.map(function(p){
  return '<div class="prow"><button class="pitem" data-id="'+esc(p.id)+'"><span class="dot'+(p.connected?' on':'')+'"></span><span><b>'+esc(p.label)+'</b><span>'+(p.defaultModel?esc(cleanModelName(p.defaultModel)):p.keyless?'sem chave':'chave de API')+'</span></span><small>'+(p.connected?'conectado':'')+'</small></button>'+
   (p.signupUrl?'<a class="getkey" href="'+esc(p.signupUrl)+'" target="_blank" rel="noreferrer" title="Criar conta e pegar a chave de API — abre no navegador">Pegar chave ↗</a>':'')+'</div>';
 }).join('');
 modal('<h2>Conectar provedor</h2><div class="sub">Escolhe um provedor e cola a chave. Ela fica só no teu computador, em ~/.rune.</div><div class="plist">'+items+'</div>'+
 '<div class="acts"><button class="btn" onclick="closeModal()">Fechar</button></div>');
 document.querySelectorAll('.pitem').forEach(function(b){b.onclick=function(){connectForm(b.dataset.id)}});
 if(preselect)connectForm(preselect);
}
window.closeModal=closeModal;
function connectForm(id){
 var p=state.providers.filter(function(x){return x.id===id})[0];if(!p)return;
 if(p.kind==='copilot'){
  modal('<h2>GitHub Copilot</h2><div class="sub">Abre o GitHub, digita o código e volta aqui — eu espero.</div><div id="copbody"><div class="skel"></div></div><div class="acts"><button class="btn" onclick="closeModal()">Cancelar</button></div>');
  api('/api/connect/copilot/start',{method:'POST',body:'{}'}).then(function(d){
   $('copbody').innerHTML='<div class="codebig">'+esc(d.userCode)+'</div><p style="text-align:center"><a href="'+esc(d.verificationUri)+'" target="_blank" rel="noreferrer">Abrir '+esc(d.verificationUri)+'</a></p><p class="sub" style="text-align:center;margin-top:12px"><span class="spin"></span> esperando tu autorizar…</p>';
   var poll=setInterval(function(){api('/api/connect/copilot/status').then(function(s){
    if(s.status==='done'){clearInterval(poll);closeModal();toast('GitHub Copilot conectado.');load()}
    else if(s.status==='error'){clearInterval(poll);toast(s.error||'Falha no login.');closeModal()}
   }).catch(function(){})},2500);
  }).catch(function(e){toast(e.message);closeModal()});
  return;
 }
 var custom=id==='custom';
 modal('<h2>'+esc(p.label)+'</h2><div class="sub">'+(p.optionalKey?'Funciona sem conta e sem chave: deixa o campo vazio e conecta. Uma chave opcional só aumenta o limite ou libera modelos pagos.':p.keyless?'Servidor local, sem chave. Só confirma o modelo.':'Cola a chave de API — ela nunca sai desta máquina.')+'</div>'+
 (custom?'<div class="field"><label>Nome</label><input id="cf-label" placeholder="Meu provedor"></div><div class="field"><label>URL base (OpenAI-compatível)</label><input id="cf-url" placeholder="https://api.exemplo.com/v1"></div>':'')+
 ((p.keyless&&!p.optionalKey)?'':'<div class="field"><label>'+(p.optionalKey?'Chave de API (opcional)':'Chave de API')+'</label><input id="cf-key" type="password" autocomplete="off" placeholder="'+(p.optionalKey?'vazio = sem conta':'cola aqui')+'"></div>')+
 '<div class="field"><label>Modelo</label><input id="cf-model" value="'+esc(p.defaultModel||'')+'" placeholder="id exato do modelo"></div>'+
 (p.signupUrl?'<a class="signuplink" href="'+esc(p.signupUrl)+'" target="_blank" rel="noreferrer"><span><b>Criar conta e pegar a chave de API</b><span>'+esc(p.signupUrl.replace('https://','').replace('http://',''))+'</span></span><span class="ext">↗</span></a>':'')+
 (p.freeNote?'<div class="warnbox">'+esc(p.freeNote)+'</div>':'')+
 '<div class="acts"><button class="btn" onclick="openConnect()">Voltar</button><button class="btn primary" id="cf-go">Conectar</button></div>');
 window.openConnect=openConnect;
 $('cf-go').onclick=function(){
  var body={id:id,model:$('cf-model').value.trim()};
  if(!p.keyless||p.optionalKey)body.key=$('cf-key').value;
  if(custom){body.label=$('cf-label').value.trim();body.baseUrl=$('cf-url').value.trim()}
  api('/api/connect',{method:'POST',body:JSON.stringify(body)}).then(function(r){
   closeModal();toast(r.warning||(p.label+' conectado.'));return load();
  }).catch(function(e){toast(e.message)});
 };
}
$('connectbtn').onclick=function(){openConnect()};
/* models: compact popover in the chat, Copilot style — search, provider
   groups, clean names (no models/ prefix), current checked, click swaps. */
function cleanModelName(id){var s=String(id||'');return s.indexOf('models/')===0?s.slice(7):s}
var modelPopAnchor=null,modelPopData=null;
function closeModelPop(){
 var pop=$('modelpop');pop.classList.remove('show');pop.innerHTML='';modelPopAnchor=null;modelPopData=null;
 $('modelbtn').setAttribute('aria-expanded','false');$('modelchip').setAttribute('aria-expanded','false');
}
function positionModelPop(){
 var pop=$('modelpop');if(!modelPopAnchor||!pop.classList.contains('show'))return;
 var r=modelPopAnchor.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight;
 var left=Math.max(12,Math.min(r.left,innerWidth-w-12));
 /* Below the anchor when there is room (top bar), above it otherwise (composer). */
 var top=r.bottom+8+h<=innerHeight-12?r.bottom+8:Math.max(12,r.top-h-8);
 pop.style.left=left+'px';pop.style.top=top+'px';
}
function renderModelPop(){
 var pop=$('modelpop'),d=modelPopData;if(!d)return;
 var q=(d.query||'').toLowerCase();
 var groups={},order=[];
 d.found.forEach(function(m){
  var name=cleanModelName(m.id);
  if(q&&name.toLowerCase().indexOf(q)<0&&m.providerLabel.toLowerCase().indexOf(q)<0)return;
  if(!groups[m.provider]){groups[m.provider]={label:m.providerLabel,items:[]};order.push(m.provider)}
  groups[m.provider].items.push(m);
 });
 var html='<div class="mphead"><b>Trocar de modelo</b>'+
  '<label class="mpsearch">⌕<input id="mpq" placeholder="Buscar modelo…" autocomplete="off" value="'+esc(d.query||'')+'"></label></div>'+
  '<div class="mplist">';
 if(!d.connected.length)html+='<div class="mpempty">Nenhum provedor conectado ainda.<br>Usa o botão Conectar — tem opção grátis sem conta.</div>';
 else if(!order.length)html+='<div class="mpempty">'+(d.pending?'Buscando nos provedores conectados…':'Nenhum modelo '+(q?'com esse nome.':'encontrado.'))+'</div>';
 order.forEach(function(pid){
  html+='<div class="mpgroup">'+esc(groups[pid].label.split(' (')[0])+'</div>';
  groups[pid].items.forEach(function(m){
   var on=state.config.provider===m.provider&&state.config.model===m.id;
   html+='<button type="button" class="mpitem'+(on?' on':'')+'" role="option" aria-selected="'+on+'" data-p="'+esc(m.provider)+'" data-m="'+esc(m.id)+'" title="'+esc(cleanModelName(m.id))+'">'+
    '<span class="mpcheck">'+(on?'✓':'')+'</span><span class="mpname">'+esc(cleanModelName(m.id))+'</span></button>';
  });
 });
 if(d.errors.length)html+='<div class="mpempty">'+d.errors.map(esc).join('<br>')+'</div>';
 html+='</div><div class="mpfoot"><span>'+(d.pending?'buscando em '+d.pending+' provedor(es)…':'atual: '+esc(cleanModelName(state.config.model||'nenhum')))+'</span>'+
  '<button type="button" id="mpconnect">Conectar provedor</button></div>';
 var list=pop.querySelector('.mplist'),scroll=list?list.scrollTop:0;
 var focused=document.activeElement&&document.activeElement.id==='mpq';
 pop.innerHTML=html;
 var input=$('mpq');
 input.oninput=function(){d.query=input.value;renderModelPop()};
 input.onkeydown=function(e){
  if(e.key==='Enter'){var first=pop.querySelector('.mpitem');if(first)first.click()}
  if(e.key==='ArrowDown'){e.preventDefault();var first=pop.querySelector('.mpitem');if(first)first.focus()}
 };
 if(focused){input.focus();input.setSelectionRange(input.value.length,input.value.length)}
 var newList=pop.querySelector('.mplist');if(newList)newList.scrollTop=scroll;
 pop.querySelectorAll('.mpitem').forEach(function(b){b.onclick=function(){
  api('/api/config',{method:'POST',body:JSON.stringify({provider:b.dataset.p,model:b.dataset.m})})
   .then(function(){state.config.provider=b.dataset.p;state.config.model=b.dataset.m;renderState();
    toast('Modelo trocado pra '+cleanModelName(b.dataset.m)+'.');closeModelPop();$('input').focus()})
   .catch(function(e){toast(e.message)})}});
 $('mpconnect').onclick=function(){closeModelPop();openConnect()};
 positionModelPop();
}
function openModelPop(anchor){
 if(modelPopAnchor===anchor){closeModelPop();return}
 if(!state){toast('Carregando… tenta de novo em um segundo.');return}
 modelPopAnchor=anchor;
 anchor.setAttribute('aria-expanded','true');
 var connected=state.providers.filter(function(p){return p.connected&&(!p.optionalKey||state.config.provider===p.id)});
 modelPopData={found:[],seen:{},pending:connected.length,errors:[],query:'',connected:connected};
 $('modelpop').classList.add('show');
 renderModelPop();
 var input=$('mpq');if(input)input.focus();
 connected.forEach(function(p){
  api('/api/models?provider='+encodeURIComponent(p.id)).then(function(d){
   if(!modelPopData)return;
   (d.models||[]).forEach(function(m){var k=m.provider+'::'+m.id;
    if(!modelPopData.seen[k]){modelPopData.seen[k]=1;modelPopData.found.push(m)}});
   (d.errors||[]).forEach(function(e){modelPopData.errors.push(e.providerLabel+': '+e.error)});
  }).catch(function(e){if(modelPopData)modelPopData.errors.push(p.label+': '+e.message)})
  .finally(function(){if(modelPopData){modelPopData.pending--;renderModelPop()}});
 });
}
$('modelbtn').onclick=function(){openModelPop($('modelbtn'))};
$('modelchip').onclick=function(){openModelPop($('modelchip'))};
document.addEventListener('pointerdown',function(e){
 if(!modelPopAnchor)return;
 if(e.target.closest('#modelpop')||e.target.closest('#modelbtn')||e.target.closest('#modelchip'))return;
 closeModelPop();
});
window.addEventListener('resize',positionModelPop);
/* update */
$('bannerbtn').onclick=function(){
 if(!updateInfo)return;
 modal('<h2>Atualizar o RUNE</h2><div class="sub">Da v'+esc(state.version)+' para a v'+esc(updateInfo.version)+'. Tua chaves, conversas e configurações em ~/.rune não são tocadas.</div>'+
 '<div class="cmd">'+esc((updateInfo.plan||[]).join('\\n'))+'</div><div id="upprog"></div>'+
 '<div class="acts"><button class="btn" onclick="closeModal()">Agora não</button><button class="btn primary" id="upgo">Atualizar agora</button></div>');
 $('upgo').onclick=function(){
  $('upgo').disabled=true;
  stream('/api/update',{},function(ev){
   if(ev.type==='progress')$('upprog').innerHTML='<p class="sub" style="margin-top:14px"><span class="spin"></span> '+esc(ev.line)+'</p>';
   if(ev.type==='done'){$('upprog').innerHTML='<p class="sub" style="margin-top:14px">Pronto. Fecha e abre o RUNE de novo pra usar a nova versão.</p>';updateInfo=null;renderState()}
   if(ev.type==='error')toast(ev.error);
  }).catch(function(e){toast(e.message)});
 };
};
/* streaming */
function stream(path,body,onEvent,sid){
 var controller=new AbortController();
 aborters[sid||'new']=controller;
 return fetch(path,{method:'POST',headers:{'content-type':'application/json','x-rune-token':token},
  body:JSON.stringify(body),signal:controller.signal}).then(function(res){
  if(!res.ok)return res.json().catch(function(){return{}}).then(function(d){throw new Error(d.error||('Erro '+res.status))});
  var reader=res.body.getReader(),dec=new TextDecoder(),buf='';
  function pump(){return reader.read().then(function(r){
   if(r.done)return;
   buf+=dec.decode(r.value,{stream:true});
   var parts=buf.split('\\n\\n');buf=parts.pop();
   parts.forEach(function(part){part.split('\\n').forEach(function(line){
    if(line.indexOf('data: ')===0){try{onEvent(JSON.parse(line.slice(6)))}catch(e){}}})});
   return pump();
  })}
  return pump();
 });
}
function approvalCard(ev,thread){
 var lines=String(ev.summary||'').split('\\n');
 var isDiff=lines.some(function(l){return /^[+-] /.test(l)});
 var body;
 if(isDiff){
  body='<div class="diff">'+lines.slice(1).map(function(l){
   var cls=l.indexOf('+ ')===0?'add':l.indexOf('- ')===0?'del':'ctx';
   return '<div class="'+cls+'">'+esc(l)+'</div>'}).join('')+'</div>';
 }else body='<div class="cmd">'+esc(ev.summary)+'</div>';
 var file=(lines[0]||'').replace(/^(gravar|editar|ler|listar) /,'');
 var el=addEl('<div class="msg approve"><div class="head"><div class="seal">!</div><div class="htext"><b>Aprovação necessária</b>'+
  '<div class="sub">O RUNE quer '+(ev.name==='bash'?'rodar um comando no terminal':'usar '+esc(ev.name))+'</div>'+
  (file&&ev.name!=='bash'?'<div class="file">'+esc(file)+'</div>':'')+'</div></div>'+body+
  (ev.perigo?'<div class="danger">⚠ '+esc(ev.perigo)+'</div>':'')+
  '<div class="acts"><button class="btn" data-d="deny">Negar</button>'+
  (ev.canAlways?'<button class="btn" data-d="always">Sempre permitir</button>':'')+
  '<button class="btn primary" data-d="allow">Permitir</button></div></div>',thread);
 if(!thread||thread===$('thread'))el.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'center'});
 el.querySelectorAll('button').forEach(function(b){b.onclick=function(){
  el.querySelectorAll('button').forEach(function(x){x.disabled=true});
  api('/api/approve',{method:'POST',body:JSON.stringify({id:ev.id,decision:b.dataset.d})})
   .then(function(){el.querySelector('.acts').innerHTML='<span style="color:var(--muted);font-size:13px">'+
    (b.dataset.d==='deny'?'Negado por ti.':'Aprovado por ti.')+'</span>'})
   .catch(function(e){toast(e.message)});
 }});
}

/* working indicator: visible from the click, calm orbs + shimmer + elapsed */
function setPhase(label,thread){var t=thread||$('thread');
 if(!t._workEl){
  t._workEl=addEl('<div class="working" aria-live="polite">'+
   '<span class="orbs" aria-hidden="true"><i></i><i></i><i></i></span><span class="wlabel shimmer"></span><span class="wtime"></span></div>',t);
  t._workStart=Date.now();t._workSecs=-1;
  var tick=function(){if(!t._workEl)return;var secs=Math.floor((Date.now()-t._workStart)/1000);
   if(secs!==t._workSecs){t._workSecs=secs;t._workEl.querySelector('.wtime').textContent=secs+'s'}};
  tick();t._workTimer=setInterval(tick,250);
 }
 /* Same element for the whole turn: only the label text changes. Moving or
    recreating it would restart the orbs/shimmer on every streamed chunk. */
 var lab=t._workEl.querySelector('.wlabel');
 if(lab.textContent!==label)lab.textContent=label;
 if(t===$('thread'))scrollDown();
}
function clearPhase(thread){var t=thread||$('thread');
 if(!t._workEl)return;clearInterval(t._workTimer);t._workTimer=null;
 var el=t._workEl;t._workEl=null;el.classList.add('gone');
 setTimeout(function(){el.remove()},320);
}
/* eyes follow the mouse, gently; still under reduced motion */
(function(){
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 var tx=0,ty=0,x=0,y=0,raf=null,lastMove=0;
 function tick(){
  x+=(tx-x)*.09;y+=(ty-y)*.09;
  document.documentElement.style.setProperty('--eye-x',x.toFixed(2)+'px');
  document.documentElement.style.setProperty('--eye-y',y.toFixed(2)+'px');
  if(Math.abs(tx-x)>.02||Math.abs(ty-y)>.02)raf=requestAnimationFrame(tick);else raf=null;
 }
 function go(){if(!raf)raf=requestAnimationFrame(tick)}
 document.addEventListener('pointermove',function(e){
  lastMove=Date.now();
  tx=Math.max(-2.4,Math.min(2.4,(e.clientX/innerWidth-.5)*5));
  ty=Math.max(-1.6,Math.min(1.8,(e.clientY/innerHeight-.5)*3.6));
  go();
 },{passive:true});
 document.addEventListener('pointerleave',function(){tx=0;ty=0;go()});
 setInterval(function(){if(busyNow()&&Date.now()-lastMove>2500){tx=0;ty=1.1;go()}},900);
})();
/* slash commands + @ file suggestions */
var SLASH=[['/new','conversa nova'],['/models','escolher modelo'],['/connect','conectar provedor'],
 ['/compact','resumir a conversa'],['/export','baixar a conversa em Markdown'],['/undo','desfazer a última resposta'],
 ['/rename','renomear: /rename <título>'],['/remember','guardar na memória: /remember <texto>'],
 ['/memory','ver a memória'],['/retry','pedir a última mensagem de novo'],
 ['/thinking','mostrar/ocultar raciocínio'],['/theme','alternar claro/preto'],['/auto','autoaprovar tudo sem perguntar (liga/desliga)'],['/mcp','servidores MCP: /mcp, /mcp on|off <nome>, /mcp reload'],['/todo','lista de tarefas do agente'],['/pasta','trocar a pasta desta conversa: /pasta <caminho>'],['/help','ajuda']];
var sugItems=[],sugIdx=0;
function showSuggest(items){
 sugItems=items;sugIdx=0;
 $('suggestbox').innerHTML=items.length?'<div class="suggest">'+items.map(function(it,i){
  return '<button type="button" class="'+(i===0?'on':'')+'" data-i="'+i+'"><b>'+esc(it[0])+'</b><small>'+esc(it[1]||'')+'</small></button>'}).join('')+'</div>':'';
 document.querySelectorAll('.suggest button').forEach(function(b){
  b.onclick=function(){pickSuggest(sugItems[Number(b.dataset.i)])}});
}
function pickSuggest(it){
 if(!it)return;showSuggest([]);
 if(it[0].charAt(0)==='/'){$('input').value=it[0]+(it[0]==='/rename'||it[0]==='/remember'||it[0]==='/pasta'?' ':'');autosize();$('input').focus();
  if(it[0]!=='/rename'&&it[0]!=='/remember'&&it[0]!=='/pasta')send();return}
 $('input').value=$('input').value.replace(/@[^\s@]*$/,'@'+it[0]+' ');autosize();$('input').focus();
}
function updateSuggest(){
 var v=$('input').value;
 if(/^\\/[a-z]*$/.test(v)){showSuggest(SLASH.filter(function(s){return s[0].indexOf(v)===0}));return}
 var m=/(?:^|\s)@([^\s@]*)$/.exec(v);
 if(m){api('/api/files?q='+encodeURIComponent(m[1])).then(function(d){
   showSuggest(d.files.map(function(f){return[f,'arquivo']}))}).catch(function(){showSuggest([])});return}
 showSuggest([]);
}
function runSlash(text){
 var parts=text.slice(1).split(/\s+/),name=(parts[0]||'').toLowerCase(),args=text.slice(1+name.length).trim();
 if(name==='new'){$('newbtn').click()}
 else if(name==='models'){$('modelbtn').click()}
 else if(name==='connect'){openConnect()}
 else if(name==='thinking'){$('thinkchip').click()}
 else if(name==='theme'){applyThemeWave(document.documentElement.dataset.theme==='dark'?'light':'dark',null)}
 else if(name==='auto'){setAutoApprove(!(state&&state.config.autoApprove))}
 else if(name==='retry'){if(lastUserText)sendText(lastUserText);else toast('Ainda não há mensagem pra repetir.')}
 else if(name==='rename'){
  if(!sessionId||!args){toast('Uso: /rename <título> numa conversa aberta.');return}
  api('/api/session/rename',{method:'POST',body:JSON.stringify({id:sessionId,title:args})})
   .then(function(){toast('Conversa renomeada.');load()}).catch(function(e){toast(e.message)});
 }
 else if(name==='remember'){
  api('/api/remember',{method:'POST',body:JSON.stringify({text:args})})
   .then(function(){toast('Guardado na memória.')}).catch(function(e){toast(e.message)});
 }
 else if(name==='memory'){
  api('/api/memory').then(function(d){notice(d.memory?('O que eu lembro:\\n'+d.memory):'Ainda não guardei nada. Usa /remember <texto>.')})
   .catch(function(e){toast(e.message)});
 }
 else if(name==='export'){
  if(!sessionId){toast('Nada para exportar.');return}
  api('/api/session/export',{method:'POST',body:JSON.stringify({id:sessionId})}).then(function(d){
   var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([d.markdown],{type:'text/markdown'}));
   a.download=d.filename;a.click();setTimeout(function(){URL.revokeObjectURL(a.href)},2000);
  }).catch(function(e){toast(e.message)});
 }
 else if(name==='compact'){
  if(!sessionId){toast('Ainda não há o que resumir.');return}
  var csid=sessionId,cthread=$('thread');
  setPhase('Resumindo a conversa…',cthread);
  api('/api/compact',{method:'POST',body:JSON.stringify({sessionId:csid})})
   .then(function(d){clearPhase(cthread);renderMessages(d.messages,cthread);toast('Conversa resumida.');load()})
   .catch(function(e){clearPhase(cthread);toast(e.message)});
 }
 else if(name==='undo'){undoLast(sessionId,$('thread'))}
 else if(name==='mcp'){
  var mp=args.split(/\s+/),act=(mp[0]||'list').toLowerCase();
  if(act==='list'||!args){api('/api/mcp').then(function(d){notice(d.text)}).catch(function(e){toast(e.message)})}
  else api('/api/mcp',{method:'POST',body:JSON.stringify({action:act,name:mp[1]||''})})
   .then(function(d){notice(d.text)}).catch(function(e){toast(e.message)});
 }
 else if(name==='todo'){
  if(!sessionId){toast('Nenhuma conversa aberta.');return}
  if(args.trim()==='clear')api('/api/todo',{method:'POST',body:JSON.stringify({sessionId:sessionId,action:'clear'})})
   .then(function(d){notice(d.text)}).catch(function(e){toast(e.message)});
  else api('/api/todo?sessionId='+encodeURIComponent(sessionId)).then(function(d){notice(d.text)}).catch(function(e){toast(e.message)});
 }
 else if(name==='pasta'){
  if(!sessionId||!args){toast('Uso: /pasta <caminho> numa conversa aberta.');return}
  api('/api/session/cwd',{method:'POST',body:JSON.stringify({id:sessionId,cwd:args})})
   .then(function(d){notice('Pasta de trabalho trocada pra '+d.cwd+' — histórico mantido.');load()})
   .catch(function(e){toast(e.message)});
 }
 else if(name==='help'){
  notice('Comandos: '+SLASH.map(function(s){return s[0]}).join(' ')+'\\n@arquivo anexa um arquivo do projeto. Esc interrompe. Ctrl+K abre os comandos. Ctrl+B recolhe a lateral. Arrasta arquivo pra janela pra anexar. ↑ volta nas mensagens anteriores.');
 }
 else toast('Comando desconhecido: /'+name+'. Digite /help.');
}
function renderQueue(){
 var q=queues[sessionId||'new']||[];
 $('queuebox').innerHTML=q.length?'<div class="queuechip">↳ na fila desta conversa: '+q.map(function(x){return esc(x.text.split(String.fromCharCode(10))[0])}).join(' · ')+'</div>':'';
}
function send(){
 var text=$('input').value.trim();
 if(!text&&!attachments.length)return;
 showSuggest([]);
 if(text.charAt(0)==='/'){$('input').value='';autosize();runSlash(text);return}
 var imgs=attachments;attachments=[];renderAttachments();
 if(busyNow()){
  var key=sessionId||'new';(queues[key]=queues[key]||[]).push({text:text,imgs:imgs});
  $('input').value='';autosize();renderQueue();toast('Na fila desta conversa — envio quando ela terminar.');return;
 }
 sendText(text,imgs,sessionId);
}
function sendText(text,imgs,sid){
 if(!state||!state.config.provider||!state.config.model){openConnect();toast('Conecta um provedor e escolhe um modelo primeiro.');return}
 sid=sid===undefined?sessionId:sid;
 var thread=(sid&&threadCache[sid])||$('thread');
 thread._pendingChanged=0;thread._turnChanged={};
 if(thread===$('thread'))renderChangedBar();
 if(thread.querySelector('.empty'))thread.innerHTML='';
 thread.classList.remove('noanim');
 lastUserText=text;promptHist.push(text);histIdx=-1;
 userMsg(text,imgs,thread);
 if(thread===$('thread')){$('input').value='';autosize();scrollDown(true)}
 var key=sid||'new';
 busySessions[key]=true;refreshComposer();renderState();
 setPhase('Pensando…',thread);
 var thinkEl=null,thinkText='',answerEl=null,answerText='',tools={},paintAt=0;
 var paintQueued=false;
 function paint(){
  if(paintQueued)return;paintQueued=true;
  requestAnimationFrame(function(){paintQueued=false;
   var now=performance.now();
   if(now-paintAt<70){setTimeout(paint,70-(now-paintAt));return}
   paintAt=now;
   /* Only paint while streaming: a queued frame firing after the final
      render would wipe the copy actions appended at the end. */
   if(answerEl&&answerEl.classList.contains('streaming')){answerEl.innerHTML=md(answerText);if(thread===$('thread'))scrollDown()}});
 }
 stream('/api/chat',{sessionId:sid,message:text,images:(imgs||[]).map(function(i){return{name:i.name,mime:i.mime,base64:i.base64}})},function(ev){
  if(ev.type==='session'){
   if(!sid){sid=ev.id;thread.dataset.session=sid;threadCache[sid]=thread;
    busySessions[sid]=true;delete busySessions['new'];
    if(queues['new']){queues[sid]=queues['new'];delete queues['new']}
    if(thread===$('thread'))sessionId=sid;
    renderState();refreshComposer();}
  }
  else if(ev.type==='thinking'){
   setPhase('Pensando…',thread);
   if(!thinkEl){thinkEl=addEl('<details class="msg think" style="display:'+(showThink?'':'none')+'"><summary>◇ Pensando… <span class="thinkhint">clique pra ver</span></summary><div class="body"></div></details>',thread)}
   thinkText+=ev.text;thinkEl.querySelector('.body').textContent=thinkText;if(thread===$('thread'))scrollDown();
  }
  else if(ev.type==='text'){
   if(thinkEl){thinkEl.querySelector('summary').textContent='Pensou';thinkEl.removeAttribute('open');thinkEl=null;thinkText=''}
   if(!answerEl)answerEl=addEl('<div class="msg assistant streaming"></div>',thread);
   answerText+=ev.text;setPhase('Gerando a resposta…',thread);paint();
  }
  else if(ev.type==='usage'){
   if(sid===sessionId){
    usageTotal+=ev.usage.input+ev.usage.output;
    var ctx=ev.usage.input+ev.usage.output,lim=state.config.contextLimit;
    $('usage').textContent=' · '+ctx.toLocaleString('pt-BR')+' tokens'+(lim?' ('+Math.round(ctx/lim*100)+'% do contexto)':'')+' · '+usageTotal.toLocaleString('pt-BR')+' na conversa'+(ev.cost?' · '+ev.cost:'');
   }
  }
  else if(ev.type==='waiting'){setPhase('Esperando o provedor… '+ev.seconds+'s sem resposta (pode ser fila)',thread)}
  else if(ev.type==='retry'){
   if(/tentando de novo em/.test(ev.reason)){setPhase(ev.reason,thread)}
   else{answerText='';if(answerEl)answerEl.innerHTML='';notice(ev.reason,null,null,thread,sid);setPhase('Tentando de novo…',thread)}
  }
  else if(ev.type==='tool'){
   if(thinkEl){thinkEl.querySelector('summary').textContent='Pensou';thinkEl.removeAttribute('open');thinkEl=null;thinkText=''}
   if(answerEl&&answerText){answerEl.innerHTML=md(answerText);addActions(answerEl,answerText);answerEl.classList.remove('streaming')}
   if(tools[ev.id])updateToolCard(tools[ev.id],ev);
   else tools[ev.id]=toolCard(ev.name,ev.summary,ev.status,ev.output,thread);
   answerEl=null;answerText='';
   setPhase(ev.status==='running'?('Trabalhando: '+ev.name+'…'):'Pensando…',thread);
  }
  else if(ev.type==='todo'){var tb=thread.querySelector('.todobox.live');if(!tb)tb=addEl('<div class="msg todobox live"></div>',thread);tb.textContent=ev.text;if(thread===$('thread'))scrollDown()}
  else if(ev.type==='notice'){notice(ev.text,null,null,thread,sid)}
  else if(ev.type==='approval'){setPhase('Esperando tua aprovação',thread);approvalCard(ev,thread)}
  else if(ev.type==='error'){notice(ev.error,'error',true,thread,sid)}
  else if(ev.type==='done'){load()}
 },sid).catch(function(e){if(e.name!=='AbortError')notice(e.message,'error',true,thread,sid)})
 .finally(function(){
  clearPhase(thread);
  var changedCount=Object.keys(thread._turnChanged||{}).length;
  thread._turnChanged=null;
  if(changedCount>0){thread._pendingChanged=changedCount;if(thread===$('thread'))renderChangedBar()}
  if(panelOpen()&&thread===$('thread'))renderPanel();
  if(answerEl){if(answerText){answerEl.innerHTML=md(answerText);addActions(answerEl,answerText)}answerEl.classList.remove('streaming')}
  delete busySessions[sid||'new'];
  refreshComposer();load();
  var q=queues[sid||'new']||[];
  if(q.length){var next=q.shift();renderQueue();sendText(next.text,next.imgs,sid)}
 });
}
$('send').onclick=function(){
 if(busyNow()){api('/api/abort',{method:'POST',body:JSON.stringify({sessionId:sessionId})}).catch(function(){})}
 else send();
};
function renderAttachments(){
 var row=$('attachrow');row.classList.toggle('show',attachments.length>0);
 row.innerHTML=attachments.map(function(a,i){return '<span class="attachchip"><img src="'+a.dataUri+'" alt="">'+esc(a.name)+'<button type="button" data-i="'+i+'" title="Remover">×</button></span>'}).join('');
 row.querySelectorAll('button').forEach(function(b){b.onclick=function(){attachments.splice(Number(b.dataset.i),1);renderAttachments();autosize()}});
}
function openLightbox(src,name){$('lbimg').src=src;$('lbimg').alt=name||'';$('lbname').textContent=name||'';$('lightbox').classList.add('show')}
function closeLightbox(){$('lightbox').classList.remove('show');$('lbimg').removeAttribute('src')}
$('lbclose').onclick=closeLightbox;
$('lightbox').addEventListener('click',function(e){if(e.target===$('lightbox'))closeLightbox()});
document.addEventListener('keydown',function(e){if(e.key==='Escape')closeLightbox()});
document.addEventListener('click',function(e){var t=e.target;if(t&&t.tagName==='IMG'&&(t.closest('.imgs')||t.closest('.attachchip')))openLightbox(t.src,t.alt)});
function addFiles(files){
 Array.prototype.forEach.call(files,function(f){
  if(!/^image\\/(png|jpeg|webp|gif)$/.test(f.type)){toast('Só imagem PNG, JPEG, WebP ou GIF.');return}
  if(f.size>5*1024*1024){toast(f.name+' passa de 5 MB.');return}
  if(attachments.length>=8){toast('No máximo 8 imagens por mensagem.');return}
  var reader=new FileReader();
  reader.onload=function(){var uri=String(reader.result);
   attachments.push({name:f.name,mime:f.type,dataUri:uri,base64:uri.split(',')[1]||''});
   renderAttachments();autosize();$('input').focus()};
  reader.readAsDataURL(f);
 });
}
$('attachbtn').onclick=function(){$('attachfile').click()};
$('attachfile').addEventListener('change',function(){addFiles(this.files);this.value=''});
$('input').addEventListener('paste',function(e){
 var files=[];Array.prototype.forEach.call((e.clipboardData||{}).items||[],function(it){
  if(it.type&&it.type.indexOf('image/')===0){var f=it.getAsFile();if(f)files.push(f)}});
 if(files.length){e.preventDefault();addFiles(files)}
});
/* drag & drop: image attaches, text/code enters the composer fenced,
   secret-named or binary files are refused out loud */
var SECRET_NAME=/(^\\.env($|\\.)|\\.pem$|\\.key$|^id_rsa|^id_ed25519|^id_ecdsa|credentials)/i;
var TEXT_EXT=/\\.(txt|md|markdown|json|jsonc|ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|java|c|h|cpp|hpp|cs|php|html|htm|css|scss|yml|yaml|toml|ini|cfg|conf|sh|bash|zsh|ps1|cmd|bat|sql|xml|csv|log|diff|patch|gitignore|dockerignore)$/i;
var TEXT_NAME=/^(readme|license|licence|makefile|dockerfile|\\.gitignore|\\.dockerignore)$/i;
function handleDropFiles(files){
 Array.prototype.forEach.call(files,function(f){
  if(SECRET_NAME.test(f.name)){
   toast('Não anexei '+f.name+': nome de arquivo de segredo. Cola só o trecho que tu quer mostrar, sem a chave.');return}
  if(/^image\\/(png|jpeg|webp|gif)$/.test(f.type)){addFiles([f]);return}
  var isText=TEXT_EXT.test(f.name)||TEXT_NAME.test(f.name)||/^text\\//.test(f.type)||f.type==='application/json';
  if(!isText){toast('Não anexei '+f.name+': só imagem ou arquivo de texto/código até 200 KB.');return}
  if(f.size>200*1024){toast('Não anexei '+f.name+': passa de 200 KB. Cola só o trecho que importa.');return}
  var reader=new FileReader();
  reader.onload=function(){
   var text=String(reader.result||'');
   if(text.indexOf(String.fromCharCode(0))>=0){toast('Não anexei '+f.name+': parece binário, não texto.');return}
   var fence='\\x60\\x60\\x60';
   var input=$('input');
   input.value=(input.value?input.value.replace(/\\s+$/,'')+'\\n\\n':'')+fence+f.name+'\\n'+text.replace(/\\s+$/,'')+'\\n'+fence+'\\n';
   autosize();input.focus();toast(f.name+' entrou na mensagem.');
  };
  reader.onerror=function(){toast('Não consegui ler '+f.name+'.')};
  reader.readAsText(f);
 });
}
var dragDepth=0;
window.addEventListener('dragenter',function(e){e.preventDefault();dragDepth++;$('dropov').classList.add('show')});
window.addEventListener('dragover',function(e){e.preventDefault()});
window.addEventListener('dragleave',function(e){dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)$('dropov').classList.remove('show')});
window.addEventListener('drop',function(e){
 e.preventDefault();dragDepth=0;$('dropov').classList.remove('show');
 var files=e.dataTransfer&&e.dataTransfer.files;
 if(files&&files.length)handleDropFiles(files);
});
function autosize(){var t=$('input');t.style.height='auto';t.style.height=Math.min(t.scrollHeight,180)+'px';
 $('send').disabled=!busyNow()&&!t.value.trim()&&!attachments.length}
$('input').addEventListener('input',function(){autosize();updateSuggest()});
$('input').addEventListener('keydown',function(e){
 if(sugItems.length&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
  e.preventDefault();sugIdx=(sugIdx+(e.key==='ArrowDown'?1:-1)+sugItems.length)%sugItems.length;
  document.querySelectorAll('.suggest button').forEach(function(b,i){b.classList.toggle('on',i===sugIdx)});return}
 if(sugItems.length&&e.key==='Tab'){e.preventDefault();pickSuggest(sugItems[sugIdx]);return}
 if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();
  if(sugItems.length&&/^\\/[a-z]*$/.test($('input').value)&&sugItems[sugIdx]&&sugItems[sugIdx][0]!==$('input').value){pickSuggest(sugItems[sugIdx]);return}
  send();return}
 if((e.key==='ArrowUp'||e.key==='ArrowDown')&&!$('input').value.includes('\\n')&&promptHist.length){
  e.preventDefault();
  histIdx=e.key==='ArrowUp'?Math.min(histIdx+1,promptHist.length-1):Math.max(histIdx-1,-1);
  $('input').value=histIdx>=0?promptHist[promptHist.length-1-histIdx]:'';autosize()}
});
applyTheme(document.documentElement.dataset.themePref||'system',false);
emptyState();
load().then(function(s){
 var latest=s.sessions.filter(function(x){return x.cwd===s.cwd})[0];
 var ready=latest?openSession(latest.id):Promise.resolve(emptyState());
 return ready.then(function(){if(params.get('connect')==='1')openConnect()});
}).catch(function(e){notice('Não consegui falar com o servidor local do RUNE: '+e.message+' — tentando de novo em 2s…','error');
 setTimeout(function(){load().then(function(s){var latest=s.sessions.filter(function(x){return x.cwd===s.cwd})[0];if(latest)openSession(latest.id)}).catch(function(){})},2000)});
autosize();
</script>
</body>
</html>
`;
