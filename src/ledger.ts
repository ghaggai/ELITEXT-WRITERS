export type LineIn={a:string;dr?:number;cr?:number;ccy:string;memo?:string};
export type Acct={id:number;code:string;ccy:string|null;active:number};
/** Validates lines and converts to KES base (integer cents). Entry currency amounts in minor units. */
export function prepare(lines:LineIn[],rate:number,accts:Acct[]){
 const ls=lines.map(l=>{const a=accts.find(z=>z.code===l.a);if(!a||!a.active)throw new Error(`Unknown or inactive account ${l.a}.`);
  if(a.ccy&&a.ccy!==l.ccy)throw new Error(`Account ${a.code} only accepts ${a.ccy}.`);
  const d=Math.round(l.dr||0),c=Math.round(l.cr||0);if(d<0||c<0||(d&&c)||(!d&&!c))throw new Error("Each line needs exactly one positive amount.");
  const b=(v:number)=>l.ccy==="KES"?v:Math.round(v*rate);return {account_id:a.id,od:d,oc:c,bd:b(d),bc:b(c),ccy:l.ccy,memo:l.memo||null}});
 if(ls.length<2)throw new Error("An entry needs at least two lines.");
 const diff=ls.reduce((s,l)=>s+l.bd-l.bc,0);if(Math.abs(diff)>ls.length)throw new Error("The entry does not balance.");
 if(diff){const t=(diff>0?ls.filter(l=>l.bc>0):ls.filter(l=>l.bd>0)).sort((a,b)=>b.bc+b.bd-a.bc-a.bd)[0];if(diff>0)t.bc+=diff;else t.bd-=diff}
 return ls}
