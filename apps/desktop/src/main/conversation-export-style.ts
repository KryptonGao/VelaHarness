/** Embedded verbatim in the archive: system fonts only, no client assets or JavaScript. */
export const exportStyle = `
:root {
  color-scheme:light dark; --paper:#fff; --canvas:#f5f6f4; --ink:#202924; --muted:#53615a;
  --rule:#d8dfda; --soft:#f4f6f4; --tint:#edf5f0; --accent:#28664c;
  --keyword:#6945a1; --literal:#86500c; --name:#21598a; --add:#ddf1e1; --del:#fbe7e5; --remove:#9b3835;
  --mono:ui-monospace,SFMono-Regular,Consolas,monospace;
}
@media screen and (prefers-color-scheme:dark) {
  :root {--paper:#1d2421; --canvas:#171c19; --ink:#edf2ee; --muted:#b0bdb5; --rule:#3b4840;
    --soft:#262e29; --tint:#24372d; --accent:#92d7ac; --keyword:#d1b3ff; --literal:#f0be79;
    --name:#9acbff; --add:#263e2d; --del:#442e2b; --remove:#ffaaa1}
}
* {box-sizing:border-box}
body {margin:0; background:var(--canvas); color:var(--ink); font:16px/1.65 system-ui,sans-serif; overflow-wrap:anywhere}
main {max-width:56rem; margin:2rem auto; padding:clamp(1.25rem,5vw,3.75rem); background:var(--paper); border:1px solid var(--rule); border-radius:1rem}
.imprint {color:var(--accent); font-weight:750; letter-spacing:.08em; display:flex; align-items:center; gap:.65rem}
.imprint::before {content:""; width:1.6rem; height:3px; background:currentColor}
.imprint a {margin-left:auto; color:var(--muted); font-size:.84rem; font-weight:500; letter-spacing:normal; text-underline-offset:.2em}
h1,h2,h3,h4 {line-height:1.3; text-wrap:pretty}
main>h1 {font-size:clamp(1.75rem,3.6vw,2.5rem); letter-spacing:-.035em; margin:.65rem 0 1.35rem}
main>h2 {margin:2.3rem 0 1rem; padding-top:1rem; border-top:1px solid var(--rule); font-size:1.4rem}
main>h3 {margin:1.5rem 0 .7rem; color:var(--muted); font-size:.96rem}
dl {display:grid; margin:0; gap:.8rem 1.4rem; font-variant-numeric:tabular-nums}
dt {font-size:.78rem; color:var(--muted)} dd {margin:.15rem 0 0}
.metadata {grid-template-columns:repeat(3,minmax(0,1fr)); font-size:.85rem}
.overview {grid-template-columns:repeat(auto-fit,minmax(7rem,1fr)); padding:1rem; border-radius:.6rem; background:var(--soft)}
.overview dd {font-size:1.2rem; font-weight:650; line-height:1.35}
.message {margin:.7rem 0; padding:1rem 1.2rem; border:1px solid var(--rule); border-radius:.65rem}
.message[data-role=user] {background:var(--tint); border-left:3px solid var(--accent)}
.message>header {display:flex; align-items:baseline; flex-wrap:wrap; gap:.25rem .8rem; font-size:.84rem; margin-bottom:.55rem}
.message[data-role=user]>header strong {color:var(--accent)}
time,.model {color:var(--muted); font: .78rem/1.5 var(--mono)} time {margin-left:auto}
.prose>:first-child {margin-top:0} .prose>:last-child {margin-bottom:0}
p,ul,ol,blockquote {margin:.65em 0} ul,ol {padding-left:1.6em}
blockquote {border-left:3px solid var(--rule); padding-left:1em; color:var(--muted)}
.prose :is(h1,h2,h3,h4,h5,h6) {font-size:1.1em; margin:1.15em 0 .4em} .prose h1 {font-size:1.3em}
.md-link-destination,.md-image {color:var(--muted)}
.table,.prose table {max-width:100%; overflow-x:auto; margin:.75rem 0} .prose table {display:block}
table {border-collapse:collapse; font-size:.88rem; font-variant-numeric:tabular-nums} .table table {width:100%}
th,td {padding:.45rem .65rem; text-align:start; vertical-align:top; border-bottom:1px solid var(--rule); overflow-wrap:normal}
th {color:var(--muted); background:var(--soft)}
pre,code {font-family:var(--mono)} code {border-radius:.25rem; background:var(--soft); padding:.1em .3em; font-size:.86em}
pre {max-width:100%; margin:.75em 0; padding:.9em 1.1em; overflow:auto; border:1px solid var(--rule); border-radius:.5rem; background:var(--soft); font-size:.86rem; line-height:1.6; tab-size:4}
pre code {background:none; padding:0; font-size:inherit}
.syntax-keyword {color:var(--keyword)} .syntax-string,.syntax-add,.diff .add {color:var(--accent)} .syntax-del {color:var(--remove)}
.syntax-number {color:var(--literal)} .syntax-comment {color:var(--muted); font-style:italic}
.syntax-function,.syntax-type,.syntax-attr {color:var(--name)} .diff .add {background:var(--add)} .diff .del {color:var(--remove); background:var(--del)}
details {margin:.6em 0; border:1px solid var(--rule); border-radius:.45rem; padding:0 .75rem}
summary {padding:.55rem 0; cursor:pointer; font-size:.86rem; font-weight:550} summary::marker {color:var(--muted)}
summary:focus-visible {outline:2px solid var(--accent); outline-offset:2px} details[open] {padding-bottom:.5rem}
footer {border-top:1px solid var(--rule); margin-top:2.5rem; padding-top:.9rem; color:var(--muted); font-size:.8rem}
@media(max-width:44rem) {main {margin:0; border:0; border-radius:0} .metadata {grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:28rem) {time {margin-left:0} .message {padding:.8rem} .metadata {column-gap:.8rem}}
@media print {
  :root {color-scheme:light} .imprint a {display:none} body,main {background:white} main {max-width:none; margin:0; border:0; padding:0}
  main>h2,main>h3,.message>header {break-after:avoid} pre {white-space:pre-wrap} pre,.table,.prose table {overflow:visible}
  .table table,.prose table {display:table; width:100%; table-layout:fixed} td,th {overflow-wrap:anywhere; padding:.25em}
  details::details-content {display:contents; content-visibility:visible} details {padding-bottom:.4em}
}
`;
