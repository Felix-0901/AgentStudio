export const css = `
.dark{--bg:var(--orca-background,#16181d);--sf:var(--orca-muted,#1e2128);--sf2:var(--orca-accent,#2c313b);--ln:var(--orca-border,#272b34);--tx:var(--orca-foreground,#dcdfe6);--mu:var(--orca-muted-foreground,#8d92a2);--dim:#5f6474;--subtle:var(--dim);--wait-text:var(--wait);--done-text:var(--done);
  --work:#6585bb;--wait:#d6a04a;--done:#55b282;--fail:#c96464;
  --t-work:#1f2735;--t-wait:#2c2619;--t-done:#1b2b23;--t-fail:#2e1e1f;--hatch1:#1d2027;--hatch2:#252830;--track:#2a2e37}
.light{--bg:var(--orca-background,#ffffff);--sf:var(--orca-muted,#f3f4f6);--sf2:var(--orca-card,#fff);--ln:var(--orca-border,#e4e6ea);--tx:var(--orca-foreground,#1e2128);--mu:var(--orca-muted-foreground,#6b7080);--dim:#a0a5b1;--subtle:var(--mu);--wait-text:#9a6a14;--done-text:#2f7a52;
  --work:#4d6fa8;--wait:#b98322;--done:#3b9466;--fail:#b8504f;
  --t-work:#e8eef7;--t-wait:#f7efdf;--t-done:#e3f2ea;--t-fail:#f6e4e4;--hatch1:#f0f1f3;--hatch2:#e6e8ec;--track:#e8eaee}
.light .seg button.on{box-shadow:0 1px 2px rgba(0,0,0,.08)}
.m{background:var(--bg);color:var(--tx);padding:14px;font-size:12px;line-height:1.4}
.m svg{flex:none;width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;display:block}
.m svg.s12{width:12px;height:12px}

/* header */
.top{display:flex;align-items:center;justify-content:space-between;height:26px;margin-bottom:10px}
.top b{font-size:14px;font-weight:600}
.ib{width:26px;height:26px;border-radius:7px;display:flex;align-items:center;justify-content:center;color:var(--mu)}
.chips{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px}
.chip{display:flex;align-items:center;justify-content:center;gap:6px;height:30px;background:var(--sf);border-radius:8px;font-size:13px;font-weight:600}
.chip.z{color:var(--subtle)}
/* segmented */
.seg{display:flex;background:var(--sf);border-radius:8px;padding:2px;gap:2px}
.seg button{flex:1;display:flex;align-items:center;justify-content:center;gap:5px;height:26px;border-radius:6px;color:var(--mu);white-space:nowrap}
.seg button.on{background:var(--sf2);color:var(--tx);font-weight:500}
.tabs{margin-bottom:12px}
.tabs button.on{flex:2.2 1 0;min-width:62px}
.seg.sm{display:inline-flex}
.bar2{display:flex;align-items:center;gap:5px;height:26px;margin-bottom:6px}.bar2 .meta{margin-left:auto}.bar2 .ib{width:24px;height:24px;margin-right:0}.bar2 .ib svg{width:13px;height:13px}
.meta{color:var(--mu);font-size:11px}

/* sections & rows: shared 3 column grid  [icon 16][text][value] */
.sh{display:grid;grid-template-columns:16px 1fr auto;gap:8px;align-items:center;height:24px;padding:0 6px;margin-top:8px;color:var(--mu);font-size:11px;font-weight:500}
.sh.plain{grid-template-columns:1fr auto}
.sh .dot{width:6px;height:6px;border-radius:50%;justify-self:center}
.row{display:grid;grid-template-columns:16px 1fr auto;column-gap:8px;row-gap:5px;align-items:center;padding:7px 6px;border-radius:7px}
.row:hover{background:var(--sf)}
.t em{font-style:normal;color:var(--mu)}
.row .v{color:var(--mu);font-size:11px;text-align:right}
.row .d{grid-column:2/4;color:var(--mu);font-size:11px;margin-top:-2px}
.row .strip{grid-column:2/4;margin-top:1px}
.strip{height:3px;border-radius:2px;position:relative;overflow:hidden;background:repeating-linear-gradient(-45deg,var(--hatch1) 0 3px,var(--hatch2) 3px 6px)}
.strip i,.track i{position:absolute;top:0;bottom:0}
.gap{background:var(--track)}.wk{background:var(--work)}.wt{background:var(--wait)}.dn{background:var(--done)}
.c-work{color:var(--work)}.c-wait{color:var(--wait-text)}.c-done{color:var(--done-text)}.c-fail{color:var(--fail)}.c-mu{color:var(--mu)}.c-dim{color:var(--dim)}
.dot.c-wait,svg.c-wait,.chip.c-wait:not(.z) svg{color:var(--wait)}
.dot.c-done,svg.c-done,.chip.c-done:not(.z) svg{color:var(--done)}
.sr{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
.fold{display:grid;grid-template-columns:16px 1fr auto;gap:8px;align-items:center;height:32px;padding:0 6px;border-top:1px solid var(--ln);color:var(--tx)}
.fold svg{justify-self:center;color:var(--mu)}
.fold .v{color:var(--mu);font-size:11px}
.first{margin-top:8px}
/* metric rows: [icon][name][value 48][bar 44] */
.mrow{display:grid;grid-template-columns:16px 1fr 48px 44px;column-gap:8px;align-items:center;height:30px;padding:0 6px;border-radius:7px}
.mrow:hover{background:var(--sf)}
.mrow .v{text-align:right;color:var(--mu);font-size:11px}
.mb{height:4px;border-radius:2px;background:var(--track);position:relative;overflow:hidden}
.mb i{position:absolute;left:0;top:0;bottom:0;border-radius:2px;background:var(--work)}
/* cards */
.card{background:var(--sf);border-radius:9px;padding:10px 12px;margin-bottom:8px}
.ch{display:flex;align-items:center;justify-content:space-between;height:20px;margin-bottom:4px;gap:6px}
.ch b{font-weight:600}
.meter{display:grid;grid-template-columns:40px 1fr 43px;gap:8px;align-items:center;height:20px}
.meter .k{color:var(--mu);font-size:11px}
.meter .v{text-align:right;font-size:11px}
.bar{height:5px;border-radius:3px;background:var(--track);position:relative;overflow:hidden}
.bar i{position:absolute;left:0;top:0;bottom:0;border-radius:3px}
.spark{display:flex;align-items:flex-end;gap:2px;height:22px;margin-top:8px}
.spark i{flex:1;background:var(--work);opacity:.45;border-radius:1px}
.spark-l{display:flex;justify-content:space-between;color:var(--subtle);font-size:10px;margin-top:3px}
/* tags */
.tags{grid-column:2/4;display:flex;gap:4px;flex-wrap:wrap}
.tag{display:block;max-width:100%;line-height:18px;height:18px;padding:0 6px;border-radius:5px;font-size:11px;background:var(--sf);color:var(--mu)}
/* journal */
.cnt{display:flex;gap:12px;color:var(--mu);font-size:11px}
.cnt span{display:flex;align-items:center;gap:4px}
.two{display:grid;grid-template-columns:1fr 1fr;column-gap:12px;padding:0 6px 6px 30px}
.two .h{display:flex;align-items:center;gap:4px;color:var(--subtle);font-size:11px;height:22px}
.two .it{display:flex;justify-content:space-between;gap:6px;height:22px;align-items:center}
.two .it span:last-child{color:var(--mu);font-size:11px}
.two .more{padding:0;color:var(--subtle);font-size:11px;height:22px;display:flex;align-items:center}
/* timeline tab */
.axis{display:flex;justify-content:space-between;color:var(--subtle);font-size:10px;padding:0 6px 0 30px;margin:4px 0 2px}
.lane{padding:4px 6px}
.lane .hd{display:grid;grid-template-columns:16px 1fr auto;gap:8px;align-items:center;height:22px}
.lane .hd .v{color:var(--mu);font-size:11px}
.lane.child .hd{padding-left:12px}
.track{margin:3px 0 4px 24px;height:8px;border-radius:3px;position:relative;overflow:hidden;background:repeating-linear-gradient(-45deg,var(--hatch1) 0 3px,var(--hatch2) 3px 6px)}
.pt{position:absolute;top:0;width:8px;height:100%;border-radius:50%;margin-left:-4px}
.legend{display:flex;justify-content:center;gap:8px;flex-wrap:wrap;color:var(--mu);font-size:10px;margin-top:10px;padding-top:10px;border-top:1px solid var(--ln)}
.legend span{display:flex;align-items:center;gap:4px}
.sw{width:10px;height:6px;border-radius:2px;display:inline-block}

*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);font-family:var(--orca-font-sans,-apple-system,BlinkMacSystemFont,"PingFang TC",system-ui);font-variant-numeric:tabular-nums}
button,select{font:inherit;color:inherit;background:none;text-align:left;border:0;padding:0;cursor:pointer}
button:disabled{cursor:default;opacity:.55}
button:hover:not(:disabled){background:var(--orca-accent,var(--sf))}
button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--orca-ring,var(--work));outline-offset:1px}
button.on{box-shadow:inset 0 0 0 1px var(--ln)}
.chip[aria-pressed=true]{box-shadow:inset 0 0 0 1px currentColor}
.row,.mrow,.fold,.it{width:100%}
.t,.meta,.v,.fold>span,.tag,.ch b{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.d,.message,.note{overflow-wrap:anywhere}
.row svg,.sh svg,.hd svg,.mrow svg{justify-self:center}
.seg.sm button{padding:0 7px}
.seg.sm.categories button{padding:0 6px}
.seg.sm,.bar2 .ib,.cnt,.it .num{flex:none}
.note,.message,.more{font-size:11px;color:var(--mu);padding:5px 6px}
.message{text-align:center;min-height:78px;padding:26px 0}
.fail,.wait,.work,.done{border-radius:5px}
.fail{color:var(--fail);background:var(--t-fail)}
.wait{color:var(--wait-text);background:var(--t-wait)}
.work{color:var(--work);background:var(--t-work)}
.done{color:var(--done-text);background:var(--t-done)}
.row .v.c-fail,.lane .hd .v.c-fail,.note.c-fail{color:var(--fail)}
.note.c-wait{color:var(--wait-text)}
.strip.blank{visibility:hidden}
.legend .dn,.legend .bad{width:6px;border-radius:50%}
.bad{background:var(--fail)}
.hatch{background:repeating-linear-gradient(-45deg,var(--hatch1) 0 2px,var(--hatch2) 2px 4px)}
.indent{padding-left:14px}
.row .v.c-wait,.lane .hd .v.c-wait{color:var(--wait-text)}
.card.warning{box-shadow:inset 0 0 0 1px var(--wait)}
.card.critical{box-shadow:inset 0 0 0 1px var(--fail)}
.memory{grid-template-columns:16px 1fr 65px 44px}
.filters{margin:6px 0}
.filters select{border:1px solid var(--ln);border-radius:6px;max-width:52%;padding:4px;background:var(--sf)}
.filters label{display:flex;align-items:center;gap:2px;font-size:11px}
.types button{font-size:10px;gap:2px}
.types{margin:6px 0}
.journal .cnt>span{min-width:32px;justify-content:flex-end}
.journal>button:first-child{height:22px;width:22px;margin-left:-3px;display:grid;place-items:center}
@media(max-width:315px){.m{padding:12px}.seg.sm button{padding:0 6px}.seg.sm.categories button{padding:0 5px}.legend{gap:6px}}
`
