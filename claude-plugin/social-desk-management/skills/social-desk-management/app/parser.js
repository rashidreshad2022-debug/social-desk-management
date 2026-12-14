// Copied from the web edition (generated from vendor/dashboards/billing.html) from dashboards/billing.html. Do not edit here.
(() => {
const latinDigits = (s) => s.replace(/[۰-۹]/g, (m) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(m)).replace(/[٠-٩]/g, (m) => '٠١٢٣٤٥٦٧٨٩'.indexOf(m));
const validEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
let view = 'chat';
const labels={'customer name':'person','نام مشتری':'person','seller name':'group','نام شرکت':'group','قیمت کل':'base','توضیحات':'notes',customer:'person',client:'person',buyer:'person','bill to':'person','مشتری':'person','خریدار':'person',seller:'group',issuer:'group',company:'group','شرکت':'group','فروشنده':'group',reference:'title','invoice number':'title','quote number':'title','number':'title','شماره':'title',subtotal:'base',amount:'base','مبلغ':'base','قیمت':'base',tax:'tax','مالیات':'tax',date:'issued','issue date':'issued','invoice date':'issued','quote date':'issued','customer email':'email',email:'email','ایمیل':'email','تاریخ صدور':'issued','تاریخ پرداخت':'due','مهلت':'due',due:'due','due date':'due',expiry:'due','تاریخ':'issued',details:'notes',item:'notes',items:'notes','شرح':'notes','جنس':'notes',type:'kind','نوع':'kind'};
function parseDate(s,now=new Date()){
 const v=s.trim(), rel=v.toLowerCase();
 if(['today','امروز'].includes(rel))return dayKey(now);
 if(['tomorrow','فردا'].includes(rel))return filterDay(-1,now);
 if(['yesterday','دیروز'].includes(rel))return filterDay(1,now);
 if(/^\d{4}-\d\d-\d\d$/.test(v))return Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v?v:'';
 if(/^(?:[a-z]{3,9} \d{1,2}(?:st|nd|rd|th)?,? \d{4}|\d{1,2} [a-z]{3,9} \d{4})$/i.test(v)){
  const n=Date.parse(v.replace(/(\d)(?:st|nd|rd|th)\b/ig,'$1')+' 12:00:00 UTC');
  if(Number.isFinite(n)){const d=new Date(n);if(d.getUTCDate()===Number(v.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/i)[1]))return d.toISOString().slice(0,10);}
 }
 return '';
}
function normalizeSpokenAmounts(text){
 const amounts={'one hundred':'100','a hundred':'100','two hundred':'200','three hundred':'300','four hundred':'400','five hundred':'500','one thousand':'1000','a thousand':'1000','یک صد':'100','یکصد':'100','صد':'100','دویست':'200','سیصد':'300','پانصد':'500','هزار':'1000','یک هزار':'1000'};
 return text.replace(/(^|[\s:])((?:one|two|three|four|five|a)\s+hundred|(?:one|a)\s+thousand|یک\s*صد|صد|دویست|سیصد|پانصد|(?:یک\s+)?هزار)(?=\s*(?:Canadian dollars?|dollars?|CAD\b|دالر|دلار)(?![\p{L}\p{N}]))/giu,(match,lead,amount,offset,whole)=>{
  const before=whole.slice(0,offset);
  if(!/(?:\b(?:for|amount(?: is)?|subtotal(?: is)?|tax(?: is)?)|به مبلغ|به قیمت|به ارزش|مبلغ|قیمت|مالیات)\s*:?\s*$/i.test(before))return match;
  return lead+amounts[amount.toLowerCase().replace(/\s+/g,' ')];
 }).replace(/\bCanadian dollars?\b/gi,'CAD');
}
function parseInstruction(raw){
 const clean=normalizeSpokenAmounts(latinDigits(raw.trim())), out={state:'Draft'};
 if(!clean)return out;
 if(clean.startsWith('{'))return fromChat(clean,view);
 if(/\b(?:quote|quotation|estimate)\b|کوتیشن|کوتِیشن|کویت|پیش[‌ -]?فاکتور|پیش[‌ -]?حساب/.test(clean.toLowerCase()))out.kind='Quote';
 else if(/\binvoice\b|فاکتور|فکتور|انوایس|اینوایس|انویس|انوائس/.test(clean.toLowerCase()))out.kind='Invoice';
 for(const line of clean.split(/\r?\n|[;؛]/)){
  const m=line.match(/^\s*([^:：]+)[:：]\s*(.+?)\s*$/);if(!m)continue;
  const k=labels[m[1].trim().toLowerCase()]; if(!k)continue;
  let v=m[2].trim();
  if(['base','tax'].includes(k))v=v.replace(/^(?:CAD\s*\$?|\$)\s*/i,'').replace(/\s*(?:CAD|دالر|دلار)$/i,'');
  if(k==='kind')v=/^(?:quote|پیش[‌ -]?فاکتور)$/i.test(v)?'Quote':/^(?:invoice|فاکتور|انوایس)$/i.test(v)?'Invoice':'';
  if(k==='issued'||k==='due')v=parseDate(v);
  if(k==='tax'&&v==='zero')v='0';
  if(v)out[k]=v;
 }
 const simple=clean.match(/^\s*(?:create\s+(?:an?\s+)?|draft\s+(?:an?\s+)?)?(invoice|quote) for ([^;\n]+?) from ([^;\n]+?) for (?:CAD\s*\$?|\$)\s*(\d{1,8}(?:\.\d{1,2})?)(?=\s|$|[;])/i);
 if(simple){out.person??=simple[2].trim();out.group??=simple[3].trim();out.base??=simple[4];}
 const dari=clean.match(/^\s*(?:یک\s+)?(پیش[‌ -]?فاکتور|فاکتور|انوایس)\s+برای\s+([^؛;\n]+?)\s+از\s+(?:شرکت\s+)?([^؛;\n]+?)\s+(?:به مبلغ|به قیمت|به ارزش)\s+(\d{1,8}(?:\.\d{1,2})?)\s*(?:دالر|دلار|CAD)/i);
 if(dari){out.person??=dari[2].trim();out.group??=dari[3].trim();out.base??=dari[4];}
 const spoken=clean.replace(/([.?!،؛])\s+/g,'; ').replace(/\n/g,'; ');
 const take=(re,k)=>{const m=spoken.match(re);if(m?.[1]&&!out[k])out[k]=m[1].trim().replace(/[.?!]+$/,'');};
 const named=spoken.match(/(?:invoice|quote|quotation|estimate)\s+(?:number\s+([\w-]+)\s+)?for\s+([^;]+?)(?=\s+from\s+|\s+(?:of|for)\s+(?:CAD|\$|\d)|;|$)/i);
 if(named){out.title??=named[1];out.person??=named[2].trim().replace(/[.?!]+$/,'');}
 take(/(?:فاکتور|انوایس|کوتیشن|کویت)\s+(?:برای|به نام)\s+([^;]+?)(?=\s+از\s+|\s+به\s+(?:مبلغ|قیمت|ارزش)|;|$)/,'person');
 take(/(?:\bfrom\s+|از\s+(?:شرکت\s+)?)([^;]+?)(?=\s+for\s+(?:CAD|\$|\d)|\s+به\s+(?:مبلغ|قیمت|ارزش)|;|$)/i,'group');
 take(/(?:\breference(?: number)?|\b(?:invoice|quote) number|شماره(?: فاکتور)?)\s*:?\s+([A-Za-z0-9_-]+)(?=\s|[.;]|$)/i,'title');
 take(/(?:\b(?:amount|subtotal)(?: is)?\s*:?\s+|(?:\bfor|به مبلغ|به قیمت|به ارزش)\s+)(?:CAD\s*\$?|\$)?\s*(\d{1,8}(?:\.\d{1,2})?)(?=\s*(?:CAD\b|dollars?\b|دالر|دلار|;|$))/i,'base');
 take(/(?:\btax(?: is)?|مالیات)\s*:?\s*(?:CAD\s*\$?|\$)?\s*(\d{1,8}(?:\.\d{1,2})?)(?!\d|[.,]\d|\s*(?:%|percent|فیصد|درصد))/i,'tax');
 if(!out.tax&&/(?:^|[;\s])(?:tax (?:is )?zero|مالیات صفر)(?=$|[\s.;])/i.test(spoken))out.tax='0';
 take(/(?:\bdetails|\bitems?|\bdescription|شرح|جزئیات)\s*:?\s+([^;]+)/i,'notes');
 take(/(?:\bemail|ایمیل)\s*:?\s+([^\s;]+)/i,'email');
 for(const [field,re] of [['issued',/(?:\bissued(?: on)?|\bissue date|\bdated|تاریخ صدور|تاریخ)\s*:?\s+([^;]+)/i],['due',/(?:\bdue(?: date| on)?|\bexpir(?:y|es(?: on)?)|مهلت|تاریخ پرداخت)\s*:?\s+([^;]+)/i]]){
  if(!out[field]){const m=spoken.match(re);if(m){const candidate=m[1].trim().replace(/[.?!]+$/,'').split(/\s+(?:due|expires|tax|details|description|مهلت|مالیات|شرح)\b/i)[0];const d=parseDate(candidate);if(d)out[field]=d;}}
 }
 const pieces=clean.replace(/([.?!،])\s+/g,'; ').split(/\r?\n|[;؛]/);
 const joined=pieces.join('; ');
 const stopLabel=String.raw`(?:\s+(?:from|for the amount|issued|dated|due|expires|subtotal|tax|details|item|description)\b|\s+(?:از\s+شرکت|به\s+مبلغ|به\s+قیمت|به\s+ارزش|تاریخ(?:\s+صدور)?|مهلت|شرح|توضیحات|مالیات)(?=\s|:|$)|[;]|$)`;
 const readSpan=(k,head,tail=stopLabel)=>{
  if(out[k])return;
  const m=joined.match(new RegExp(head+'\\s*:?\\s+([^;]+?)'+'(?='+tail+')','iu'));
  if(m&&m[1].trim())out[k]=m[1].trim().replace(/[.?!]+$/,'');
 };
 readSpan('person',String.raw`(?:\b(?:customer(?: name)?|bill(?:ed)? to|quote for|invoice for)|نام\s+مشتری|مشتری|به\s+نام|(?:فاکتور|فکتور|انوایس|اینوایس|انویس|انوائس|کوتیشن|کویت)\s+برای)`);
 readSpan('person',String.raw`(?:^|;)\s*برای`,String.raw`(?:\s+(?:از\s+(?:شرکت|طرف|طرفِ)|یک\s+(?:فاکتور|انوایس|اینوایس|کوتیشن)|به\s+مبلغ)|[;]|$)`);
 readSpan('group',String.raw`(?:\b(?:seller(?: name)?|issuer|from the company|company name)|نام\s+شرکت|از\s+شرکت|از\s+طرف(?:\s+شرکت)?|فروشنده)`,String.raw`(?:\s+(?:for|issued|dated|due|expires|tax|details)\b|\s+(?:یک\s+(?:فاکتور|فکتور|انوایس|اینوایس|کوتیشن)|به\s+مبلغ|به\s+قیمت|تاریخ|مالیات|شرح)(?=\s|:|$)|[;]|$)`);
 readSpan('notes',String.raw`(?:\b(?:details|description|item)\b|شرح|توضیحات|برای\s+فروش|بابت)`);
 if(!out.base){
  const m=joined.match(/(?:\b(?:for the amount of|subtotal(?: is)?|amount(?: is)?)|به\s+مبلغ|به\s+قیمت|مبلغ(?:ش)?|قیمت(?:ش)?)\s*:?\s*(?:CAD\s*\$?|\$)?\s*(\d{1,8}(?:\.\d{1,2})?)(?![\d.]|\s*%)/iu);
  if(m)out.base=m[1];
 }
 if(!out.issued){
  const m=joined.match(/(?:\b(?:issued on|dated|issue date)\s*:?\s*|تاریخ(?: صدور)?\s*:?\s*)(\d{4}-\d\d-\d\d|امروز|فردا|دیروز|today|tomorrow|yesterday)(?=$|[\s;.!])/iu);
  if(m)out.issued=parseDate(m[1]);
 }
 for(const k of ['person','group']){
  if(out[k])out[k]=out[k].replace(/\s+(?:یک\s+(?:فاکتور|فکتور|انوایس|اینوایس|کوتیشن)|به\s+مبلغ|تاریخ(?:\s+صدور)?|بابت)(?=\s|$).*$/iu,'').trim();
 }

 // Dictation often arrives as a single mixed English/Dari sentence.
 const speech=clean.normalize('NFKC').replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[‌\u200f\u200e]/g,' ').replace(/٫/g,'.');
 const doc=String.raw`(?:invoice|quote|فاکتور|فکتور|این[ ]?وایس|ان[ ]?وایس|انویس|انوائس|کوتیشن|کویت)`;
 const amountWords={'صد':'100','یک صد':'100','یکصد':'100','دویست':'200','سیصد':'300','چهارصد':'400','پانصد':'500','هزار':'1000','یک هزار':'1000','one hundred':'100','a hundred':'100','two hundred':'200'};
 if(!out.base){
   const m=speech.match(/(?:^|[\s،,:؛;])((?:\d{1,8}(?:\.\d{1,2})?)|(?:one|two|a)\s+hundred|یک\s*صد|صد|دویست|سیصد|چهارصد|پانصد|(?:یک\s+)?هزار)\s*(?:CAD\b|dollars?\b|دالر|دلار)(?![\p{L}\p{N}])/giu);
   const amounts=(m??[]).filter(token=>{
     const offset=speech.indexOf(token);
     // Do not use an explicit tax or payment as the subtotal, or pick an amount from a range.
     const context=speech.slice(Math.max(0,offset-50),offset).split(/[؛;،,]/).at(-1);
     return !/(?:tax(?:\s+is)?|مالیات|پرداخت(?:\s+شده)?|deposit|payment|تا|between|to)\s*[:\s]*$/iu.test(context) &&
       !/(?:[-–]|\d+\s+تا)\s*$/u.test(context);
   });
   if(amounts.length===1){
    const v=amounts[0].trim().replace(/^[،,:؛;]\s*/,'').replace(/\s*(?:CAD|dollars?|دالر|دلار)$/iu,'').trim().toLowerCase().replace(/\s+/g,' ');
    out.base=amountWords[v]??v;
   }
 }
 if(!out.title){
   const m=speech.match(new RegExp(doc+String.raw`\s*(?:نمبر|نامبر|شماره|number|no\.?)\s*(?:(?:اش|is)\s*)?[:：#]?\s*([\p{L}0-9_-]{1,40})`,'iu'))||
     speech.match(new RegExp(String.raw`(?:شماره|نمبر)\s*(?:\s+`+doc+String.raw`)?\s*[:：#]?\s*([\p{L}0-9_-]{1,40})`,'iu'));
   if(m&&/\d/.test(m[1]))out.title=m[1];
 }
 const mth={جنوری:1,ژانویه:1,فبروری:2,فوریه:2,مارچ:3,مارس:3,اپریل:4,آوریل:4,می:5,مه:5,جون:6,ژوئن:6,جولای:7,ژوئیه:7,اگست:8,اوت:8,سپتمبر:9,سپتامبر:9,اکتوبر:10,نوامبر:11,نومبر:11,دسامبر:12,دسمبر:12};
 const literal=String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[\p{L}]+\s+\d{4}|(?:[A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})|امروز|دیروز|فردا|today|yesterday|tomorrow)`;
 for(const [k,head] of [['issued',String.raw`(?:تاریخ\s+صدور|تاریخ(?!(?:\s+پرداخت|\s+سررسید))|issue date|issued(?: on)?|dated)`],['due',String.raw`(?:تاریخ\s+(?:پرداخت|سررسید)|مهلت|due(?: date| on)?|expires(?: on)?)`]]){
  if(out[k])continue;const match=speech.match(new RegExp(head+String.raw`\s*(?:(?:ش|is)\s*)?[:：]?\s*`+literal+String.raw`(?=$|[\s،,؛;.!?])`,'iu'));
  if(!match)continue;const d=match[1].match(/^(\d{1,2})\s+([\p{L}]+)\s+(\d{4})$/u);
  const month=d&&mth[d[2]];
  const value=month?d[3]+'-'+String(month).padStart(2,'0')+'-'+d[1].padStart(2,'0'):match[1];
  const parsed=parseDate(value);if(parsed)out[k]=parsed;
 }
 if(!out.person&&out.kind){
  const p=speech.match(new RegExp(String.raw`(?:^|\s)برای\s+([^؛;،,]+?)\s+(?:یک\s+)?`+doc+String.raw`(?=\s|$)`,'iu'));
  if(p)out.person=p[1].trim();
 }
 if(out.person)out.person=out.person.replace(/\s+for the amount of\b.*$/iu,'').trim();
 if(out.email&&!validEmail(out.email))delete out.email;
 return out;
}

window.SocialDeskParser = { parseInstruction };
})();
