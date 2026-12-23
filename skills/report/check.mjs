import path from "node:path";
import { headless } from "../../lib/chrome.mjs";
import { Stop, runMain } from "../../lib/cli.mjs";
import { readHtml, unescapeHtml } from "../../lib/html.mjs";

const JS = String.raw`<script>addEventListener('load',()=>{const mm=v=>Math.round(v/96*25.4);const out=[];
document.querySelectorAll('.page').forEach((pg,i)=>{const r=pg.getBoundingClientRect();const pb=parseFloat(getComputedStyle(pg).paddingBottom);
let last=0;[...pg.children].forEach(c=>{if(c.classList.contains('no'))return;const b=c.getBoundingClientRect().bottom;if(b>last)last=b});
out.push('쪽'+(i+1)+' 남은 여백 '+mm(r.bottom-pb-last)+'mm');
pg.querySelectorAll('p,td,li,.lead').forEach(el=>{const rs=[];const tw=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let n;while(n=tw.nextNode()){if(!n.textContent.trim())continue;const rg=document.createRange();rg.selectNodeContents(n);rs.push(...[...rg.getClientRects()].filter(x=>x.width>2))}if(rs.length<2)return;
const lines={};rs.forEach(x=>{const k=Math.round((x.top+x.bottom)/2/8);lines[k]=lines[k]||{l:1e9,r:0};lines[k].l=Math.min(lines[k].l,x.left);lines[k].r=Math.max(lines[k].r,x.right)});
const ks=Object.keys(lines).map(Number).sort((a,b)=>a-b);if(ks.length<2)return;const cs=getComputedStyle(el);const er=el.getBoundingClientRect();
const w=er.width-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight);const L=lines[ks[ks.length-1]];const ratio=(L.r-L.l)/w;
if(ratio<0.4)out.push('  짧은 줄 '+Math.round(ratio*100)+'%: '+el.textContent.trim().slice(0,40))});
pg.querySelectorAll('p,td,.lead').forEach(el=>{const tw=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let n;while(n=tw.nextNode()){const re=/\([^()]*\)/g;let m;while(m=re.exec(n.textContent)){const rg=document.createRange();rg.setStart(n,m.index);rg.setEnd(n,m.index+m[0].length);const ts=new Set([...rg.getClientRects()].filter(x=>x.width>1).map(x=>Math.round(x.top/8)));if(ts.size>1)out.push('  괄호 개행: '+m[0].slice(0,40))}}})});
document.body.setAttribute('data-check',out.join('\n'))})</script>`;

runMain(() => {
  const src = process.argv[2];
  if (!src) throw new Stop("사용: node check.mjs <보고서.html>");
  const page = readHtml(src).replaceAll("</body>", () => JS + "</body>");
  const dom = headless(page, path.dirname(src), "--virtual-time-budget=3000", "--window-size=1200,1600", "--dump-dom");
  const m = /data-check="([^"]*)"/.exec(dom);
  if (!m) throw new Stop("측정 실패");
  console.log(unescapeHtml(m[1]));
});
