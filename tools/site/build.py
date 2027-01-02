#!/usr/bin/env python3
"""Builds site/ (innsync.vn, Vietnamese + English) from tools/site/design.dc.html.  python3 tools/site/build.py"""
import os,re,sys,html
H=os.path.dirname(os.path.abspath(__file__));sys.path.insert(0,H);from content import EN
R=os.path.join(H,'..','..','site')
src=open(os.path.join(H,'design.dc.html'),encoding='utf-8').read()
VN=re.compile('[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]',re.I)
PHONE,TEL,MAIL='0909 598 007','+84909598007','sales@innsync.vn'
body=re.search(r'</helmet>(.*)</x-dc>',src,re.S).group(1).strip()
# the feature list is data in the design; write it out as plain markup
feats=re.findall(r"\{ title: '([^']*)', text: '([^']*)', icon: '([^']*)' \}",src)
m=re.search(r'<sc-for[^>]*>(.*?)</sc-for>',body,re.S)
body=body[:m.start()]+''.join(m.group(1).replace('{{f.title}}',t).replace('{{f.text}}',x).replace('{{f.icon}}',i) for t,x,i in feats)+body[m.end():]
assert len(feats)==15 and '{{' not in body
miss=[]
def tr(s):
    def one(x):
        k=x.strip()
        if not k: return x
        if k in EN: return x.replace(k,EN[k])
        if VN.search(k): miss.append(k)
        return x
    parts=re.split(r'(<[^>]+>)',s)
    for i,p in enumerate(parts):
        parts[i]=re.sub(r'(alt|aria-label)="([^"]*)"',lambda m:f'{m[1]}="{one(m[2])}"',p) if p.startswith('<') else one(p)
    return ''.join(parts)
CSS="""@font-face{font-family:Inter;src:url(/fonts/inter-vietnamese-wght-normal.woff2) format('woff2');font-weight:100 900;font-display:swap;unicode-range:U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB}
@font-face{font-family:Inter;src:url(/fonts/inter-latin-ext-wght-normal.woff2) format('woff2');font-weight:100 900;font-display:swap;unicode-range:U+0100-0101,U+0104-010F,U+0112-0127,U+012A-0167,U+016A-019F,U+20A0-20AA,U+20AC-20C0}
@font-face{font-family:Inter;src:url(/fonts/inter-latin-wght-normal.woff2) format('woff2');font-weight:100 900;font-display:swap;unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2122,U+2212}
"""
CSS+=CSS.replace('font-family:Inter','font-family:"Plus Jakarta Sans"').replace('/fonts/inter-','/fonts/plus-jakarta-sans-')
FONTS=CSS
CSS+="""html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}body{margin:0;font-family:Inter,system-ui,sans-serif;color:#0B1F26;background:#fff}
a{color:#0F4C5C}a:hover{color:#1B9AA0}h1,h2,h3{font-family:"Plus Jakarta Sans",sans-serif;margin:0}a:focus-visible,button:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #F2A93B;outline-offset:2px}
img{background:#EAF3F3}.hp{position:absolute;left:-9999px}#lm{margin:0;font-size:15px;line-height:1.5;color:#fff}#lm.ok{background:#1a7f4b;padding:14px;border-radius:10px}#lm.er{background:#8c1d18;padding:14px;border-radius:10px}
.doc{max-width:760px;margin:0 auto;padding:24px 24px 80px;line-height:1.7}.doc h1{font-size:34px;color:#0F4C5C;margin:24px 0 8px}.doc h2{font-size:21px;color:#0F4C5C;margin:32px 0 8px}.doc li{margin:6px 0}
h1,h2{text-wrap:balance}
@media(min-width:1200px){.nav{position:sticky;top:0;z-index:15;background:#fff;max-width:none!important;padding:14px max(24px,calc(50vw - 580px))!important;box-shadow:0 1px 0 #D5E4E6}section{scroll-margin-top:76px}#up{display:none!important}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
"""
CSS+=re.search(r'/\*site\*/\n(.*?)/\*end\*/',src,re.S).group(1)
def page(lang,path,title,desc,inner):
    vi='/'+path;en='/en/'+path;u=en if lang=='en' else vi
    return f"""<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title><meta name="description" content="{desc}">
<link rel="canonical" href="https://innsync.vn{u}"><link rel="alternate" hreflang="vi" href="https://innsync.vn{vi}"><link rel="alternate" hreflang="en" href="https://innsync.vn{en}"><link rel="alternate" hreflang="x-default" href="https://innsync.vn{vi}">
<meta property="og:type" content="website"><meta property="og:title" content="{title}"><meta property="og:description" content="{desc}"><meta property="og:url" content="https://innsync.vn{u}"><meta property="og:image" content="https://innsync.vn/img/og-{lang}.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/icon-192.png"><meta name="theme-color" content="#0F4C5C">
<link rel="stylesheet" href="/site.css"><script src="/site.js" defer></script>
</head>
<body>
{inner}
</body>
</html>
"""
def publish(b,lang):
    v='?v=5'
    b=b.replace('src="img-dash"',f'src="/img/dash-{lang}.webp{v}" width="1440" height="900"').replace('srcset="ph-dash"',f'srcset="/img/ph-dash-{lang}.webp{v}" width="780" height="700"')
    for n in ('board','rates','pay'): b=b.replace(f'src="img-{n}"',f'src="/img/ph-{n}-{lang}.webp{v}" width="780" height="1160" loading="lazy"')
    b=b.replace('href="#demo-app"',f'href="/demo/?lang={lang}"')
    assert 'img-' not in b and 'srcset="ph-' not in b
    b=b.replace(' onsubmit="return false"','')
    return b.replace('href="#chinh-sach"','href="/en/privacy/"' if lang=='en' else 'href="/privacy/"').replace('href="#ngon-ngu"','href="/" hreflang="vi" lang="vi"' if lang=='en' else 'href="/en/" hreflang="en" lang="en"').replace('>English<','>Tiếng Việt<' if lang=='en' else '>English<')
D={'vi':'Innsync giúp khách sạn, resort và homestay quản lý đặt phòng, buồng phòng, giá bán, báo cáo và các kênh OTA trên cùng một hệ thống. Dùng thử miễn phí 30 ngày.','en':'Innsync helps hotels, resorts and homestays run bookings, housekeeping, rates, reports and OTA channels in one system. Free 30-day trial.'}
T='Innsync – Phần mềm quản lý khách sạn và kênh bán phòng'
def w(p,s):
    p=os.path.join(R,p);os.makedirs(os.path.dirname(p),exist_ok=True);open(p,'w',encoding='utf-8').write(s)
w('index.html',page('vi','',T,D['vi'],publish(body,'vi')))
w('en/index.html',page('en','',EN[T],D['en'],publish(tr(body),'en')))
logo=re.search(r'<a href="#top".*?</a>',body,re.S).group(0)
for lang,pg in(('vi','privacy'),('en','privacy'),('vi','terms'),('en','terms')):
    home='/en/' if lang=='en' else '/';p=home[1:]+pg+'/index.html';txt=open(os.path.join(H,f'{pg}.{lang}.html'),encoding='utf-8').read().replace('{MAIL}',f'<a href="mailto:{MAIL}">{MAIL}</a>').replace('{PHONE}',f'<a href="tel:{TEL}">{PHONE}</a>')
    sw=f'<a href="/{pg}/" lang="vi">Tiếng Việt</a>' if lang=='en' else f'<a href="/en/{pg}/" lang="en">English</a>'
    t={'privacy':('Chính sách bảo mật – Innsync','Privacy policy – Innsync'),'terms':('Điều khoản dùng thử – Innsync','Trial terms – Innsync')}[pg][lang=='en']
    w(p,page(lang,pg+'/',t,t,f'<header class="doc" style="display:flex;justify-content:space-between;align-items:center;padding-bottom:0">{logo.replace('href="#top"',f'href="{home}"')}{sw}</header>\n<main class="doc">{txt}</main>'))
import glob
dvn=re.search(r"DPA_V = '([^']+)'",open(os.path.join(H,'..','..','server','src','dpa.mjs'),encoding='utf-8').read()).group(1);dv=os.path.join(H,'..','..','server','src','legal',f'dpa-{dvn}.vi.html')
dtx=re.sub(r'\{\{[A-Z_]+\}\}','…',open(dv,encoding='utf-8').read().replace('{{V}}',dvn))
w('dpa/index.html',page('vi','dpa/','Thỏa thuận xử lý dữ liệu cá nhân – Innsync','Thỏa thuận xử lý dữ liệu cá nhân – Innsync',f'<header class="doc" style="display:flex;justify-content:space-between;align-items:center;padding-bottom:0">{logo.replace('href="#top"','href="/"')}</header>\n<main class="doc"><p><em>Bản mẫu để tham khảo. Thông tin các bên được điền khi khách sạn ký trong phần mềm.</em></p>{dtx}</main>'))
w('site.css',CSS);w('fonts/fonts.css',FONTS)
w('site.js',r"""// Offers disappear by themselves after their last day (Vietnam time)
document.querySelectorAll('[data-until],[data-from]').forEach(function(e){var u=e.getAttribute('data-until'),f=e.getAttribute('data-from');if((u&&Date.now()>=Date.parse(u+'T23:59:59+07:00'))||(f&&Date.now()<Date.parse(f+'T00:00:00+07:00')))e.remove()});
// Back-to-top button
(function(){var u=document.getElementById('up');if(!u)return;var last=0;function f(){var y=scrollY;if(Math.abs(y-last)<6)return;u.style.visibility=y>700&&y<last?'visible':'hidden';last=y}addEventListener('scroll',f,{passive:true});f()})();
// Phone: four features first, the rest on request
(function(){var m=document.getElementById('mf'),g=document.querySelector('.ft');if(!m)return;g.classList.add('sm');m.hidden=false;m.addEventListener('click',function(){g.classList.remove('sm');m.remove()})})();
// Phone: plan details start closed; the menu closes after a choice
if(matchMedia('(max-width:700px)').matches)document.querySelectorAll('.pl details').forEach(function(d){d.open=false});
document.querySelectorAll('.mn a').forEach(function(a){a.addEventListener('click',function(){a.closest('details').open=false})});
(function(){var en=document.documentElement.lang=='en',f=document.getElementById('lead');if(!f)return;
var NM=en?{free:'Free',basic:'Standard',connect:'Connect',pro:'Professional',resort:'Group'}:{free:'Miễn phí',basic:'Tiêu chuẩn',connect:'Kết nối',pro:'Chuyên nghiệp',resort:'Chuỗi'};
function pick(p,n){f.elements.plan.value=p;if(n)f.elements.rooms.value=n}
document.querySelectorAll('a[data-plan]').forEach(function(a){a.addEventListener('click',function(){pick(a.getAttribute('data-plan'))})});
// Prices: listed per month when paid yearly (same formula as the price list). Paying 1 or 2 years ahead gives bonus months,
// one more when signing from 1 Jan to 31 Mar or from 1 Oct to 31 Dec (Vietnam time). Quarterly payment (the shortest term since 02/01/2027): +20%, no bonus months.
// The live price list comes from the app (/api/offer: plans, payment terms and offers that apply by themselves, as the SaaS admin set them);
// the numbers written in the page are the fallback when it cannot be reached. Same rules as quote() in server/src/plans.mjs.
var CFG=null,TK={q3:'Qu\u00fd',y1:'N\u0103m',y2:'2 n\u0103m'};
function vnDay(){return new Date(Date.now()+7*36e5).toISOString().slice(0,10)}
function price(p,n){var P=CFG&&CFG.plans&&CFG.plans[p];if(P){var i=P.inc||0,r2=P.r2==null?P.r:P.r2;return P.p+P.r*Math.max(0,Math.min(n,100)-i)+r2*Math.max(0,n-Math.max(100,i))}
 if(p=='basic')return 249000+Math.max(0,n-20)*12000;if(p=='connect')return 450000+Math.max(0,n-10)*25000;if(p=='pro')return 1390000+Math.max(0,n-30)*35000;return 2990000+Math.max(0,Math.min(n,100)-30)*35000+Math.max(0,n-100)*25000}
function fits(p,n,k){return p=='basic'?n<=50&&!k:p=='connect'?n<=80:p=='pro'?n<=150:true}
function season(){var t=Date.now(),z=function(d){return Date.parse(d+'+07:00')};return (t>=z('2027-01-01T00:00:00')&&t<=z('2027-03-31T23:59:59'))||(t>=z('2027-10-01T00:00:00')&&t<=z('2027-12-31T23:59:59'))}
// a term for a plan: months paid, bonus months, surcharge, and the offers of today (best one per group)
function term(t,p){if(!CFG||!CFG.terms){var x=season()?1:0;return t=='y1'?{pay:12,use:14+x,gift:2+x,sur:0,pct:[]}:t=='y2'?{pay:24,use:30+x,gift:6+x,sur:0,pct:[]}:{pay:3,use:3,gift:0,sur:20,pct:[]}}
 var k=TK[t],T=CFG.terms.filter(function(x){return x.k==k})[0]||{pay:1,sur:0,gift:0},d=vnDay(),best={};
 if(T.pr)(CFG.promos||[]).forEach(function(o){if((o.from&&d<o.from)||(o.to&&d>o.to)||(o.cy||[]).indexOf(k)<0||((o.pl||[]).length&&p&&o.pl.indexOf(p)<0))return;var g=o.g||o.id,b=best[g],w=function(x){return x.v*(x.k=='p'?.24:1)};if(!b||w(o)>w(b))best[g]=o});
 var L=Object.keys(best).map(function(g){return best[g]}),gift=(T.gift||0)+L.filter(function(o){return o.k!='p'}).reduce(function(a,o){return a+o.v},0);gift=Math.min(gift,Math.floor(T.pay*(CFG.pcap==null?50:CFG.pcap)/100));
 return {pay:T.pay,use:T.pay+gift,gift:gift,sur:T.sur||0,pct:L.filter(function(o){return o.k=='p'})}}
// what is paid for the months of a term: the listed price, less any % offer for its months, plus the surcharge
function paid(l,q){var a=0;for(var i=0;i<q.pay;i++){var c=q.pct.reduce(function(m,o){return !o.m||i<o.m?Math.max(m,o.v):m},0);a+=Math.round(l*(1-c/100))}return Math.round(a*(1+q.sur/100))}
function vnd(v){return Math.round(v).toLocaleString(en?'en-US':'vi-VN')+'₫'}
function el(t,c,s){var e=document.createElement(t);if(c)e.className=c;if(s)e.textContent=s;return e}
// Payment term switch on the plan cards
var tm=document.getElementById('tm');if(tm){tm.hidden=false;var show=function(t){tm.querySelectorAll('button').forEach(function(b){b.setAttribute('aria-pressed',b.getAttribute('data-t')==t)});
 document.querySelectorAll('.pl .px').forEach(function(x){var pk=x.getAttribute('data-k'),P=CFG&&CFG.plans&&CFG.plans[pk],l=P?P.p:Number(x.getAttribute('data-p')),k=term(t,pk),a=paid(l,k),b=x.querySelector('.pr b'),pt=x.querySelector('.pt'),gi=x.querySelector('.gi');
  if(!k.gift&&k.sur){b.textContent=vnd(a/k.pay);pt.textContent=en?'About this per month: pay '+vnd(a)+' every '+k.pay+' months (listed price + '+k.sur+'%)':'Khoảng mỗi tháng: trả '+vnd(a)+' mỗi '+k.pay+' tháng (giá niêm yết cộng '+k.sur+'%)';gi.textContent=en?'No bonus months when paying quarterly':'Trả theo quý không có tháng tặng';return}
  b.textContent=vnd(a/k.use);pt.textContent=(en?'Average per month: pay ':'Bình quân mỗi tháng: trả ')+vnd(a)+(en?' once, use '+k.use+' months':' một lần, dùng '+k.use+' tháng');
  gi.textContent=(en?k.gift+' months free':'Tặng '+k.gift+' tháng')+(t=='y2'?(en?', price locked for the whole term':', giữ giá suốt thời hạn'):'')}),
 cy&&(cy.value=t),calc&&calc()};tm.querySelectorAll('button').forEach(function(b){b.addEventListener('click',function(){show(b.getAttribute('data-t'))})});}
// Price calculator: the cheapest plan that fits
var r=document.getElementById('cr'),o=document.getElementById('co'),y=document.getElementById('cy'),x=document.getElementById('cx'),cy=y,calc=null;
function row(a,b){var e=el('div','cxr');e.append(el('span','',a),el('b','',b));x.append(e)}
calc=function(){var n=Math.floor(Number(r.value)),k=Number(o.value),t=y.value;x.textContent='';if(!(n>0)){x.append(el('p','',en?'Enter your number of rooms.':'Nhập số phòng của bạn.'));return}
var p=['basic','connect','pro','resort'].filter(function(p){return fits(p,n,k)}).sort(function(a,b){return price(a,n)-price(b,n)})[0],inc={basic:20,connect:10,pro:30,resort:30}[p],b0=price(p,1),l=price(p,n),q=term(t,p),A=paid(l,q);
x.append(el('div','cx1',(en?'Suggested plan: ':'Gói phù hợp: ')+NM[p]));var qq=!q.gift&&q.sur,tt=el('div','cx2');tt.append(el('b','',vnd(A/q.use)),el('span','',qq?(en?'/month, paid quarterly':'/tháng khi trả theo quý'):(en?'/month on average':'/tháng bình quân')));x.append(tt);
row(en?'Plan fee, '+inc+' rooms included':'Phí gói, đã gồm '+inc+' phòng',vnd(b0));if(n>inc)row(en?(n-inc)+' extra room'+(n-inc>1?'s':''):(n-inc)+' phòng thêm',vnd(l-b0));
if(qq){row(en?'Quarterly payment, +'+q.sur+'%':'Trả theo quý, cộng '+q.sur+'%',vnd((A-l*q.pay)/q.pay));row(en?'Paid every '+q.pay+' months':'Trả mỗi '+q.pay+' tháng',vnd(A))}else{if(A<l*q.pay)row(en?'Offer':'Ưu đãi','−'+vnd(l*q.pay-A));row(en?'Paid once':'Trả một lần',vnd(A));row(en?'Months of use':'Thời gian dùng',q.use+(en?' months ('+q.gift+' free)':' tháng (tặng '+q.gift+')'))}
x.append(el('p','',qq?(en?'Paying 1 year ahead: '+vnd(paid(l,term('y1',p)))+' for '+term('y1',p).use+' months.':'Nếu trả 1 năm: '+vnd(paid(l,term('y1',p)))+' cho '+term('y1',p).use+' tháng dùng.'):(en?'Listed price '+vnd(l)+' per month, paid for '+q.pay+' months.':'Giá niêm yết '+vnd(l)+' mỗi tháng, trả '+q.pay+' tháng.')));
if(n<=10&&!k)x.append(el('p','',en?'Up to 10 rooms you can also use the Free plan with the basic features.':'Đến 10 phòng, bạn cũng có thể dùng gói Miễn phí với các tính năng cơ bản.'));
var a=el('a','bt y',en?'Try this plan free':'Dùng thử gói này');a.href='#lead';a.addEventListener('click',function(){pick(p,n)});x.append(a)};
[r,o,y].forEach(function(e){e.addEventListener('input',calc)});y.addEventListener('change',function(){if(tm){var b=tm.querySelector('[data-t="'+y.value+'"]');b&&b.click()}});var go=function(){if(tm)tm.querySelector('[aria-pressed="true"]').click();else calc()};go();
fetch('/api/offer').then(function(r){return r.ok?r.json():null}).then(function(j){if(j&&j.plans&&j.terms){CFG=j;go()}}).catch(function(){});
// Trial request form
var m=document.getElementById('lm'),b=f.querySelector('button');
var T=en?{ok:'Thank you. We have received your request and will contact you soon.',wait:'Sending...',rate:'Too many requests. Please call or message us.',bad:'Please check the hotel name, phone number and number of rooms.',err:'Could not send. Please try again, or call or message us.'}:{ok:'Cảm ơn bạn. Chúng tôi đã nhận được thông tin và sẽ sớm liên hệ.',wait:'Đang gửi...',rate:'Bạn đã gửi nhiều lần. Vui lòng gọi điện hoặc nhắn Zalo cho chúng tôi.',bad:'Vui lòng kiểm tra lại tên khách sạn, số điện thoại và số phòng.',err:'Chưa gửi được. Vui lòng thử lại, hoặc gọi điện, nhắn Zalo cho chúng tôi.'};
function say(t,c){m.textContent=t;m.className='f '+c}
f.addEventListener('submit',function(e){e.preventDefault();var d={lang:en?'en':'vi'};['name','email','phone','rooms','plan','website'].forEach(function(k){d[k]=f.elements[k].value});d.zalo=f.elements.zalo.checked;d.consent=f.elements.consent.checked;b.disabled=true;say(T.wait,'');
fetch('/api/lead',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(function(r){if(r.ok){f.reset();say(T.ok,'ok')}else say(r.status==429?T.rate:r.status==400?T.bad:T.err,'er')}).catch(function(){say(T.err,'er')}).then(function(){b.disabled=false})})})();
""")
w('robots.txt','User-agent: *\nAllow: /\nSitemap: https://innsync.vn/sitemap.xml\n')
w('sitemap.xml','<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+''.join(f'<url><loc>https://innsync.vn/{p}</loc></url>' for p in('','en/','privacy/','en/privacy/','terms/','en/terms/','dpa/'))+'</urlset>\n')
# versioned asset links: a phone that cached an older site.css or site.js still gets the copy that matches the page
import hashlib
V={n:hashlib.sha256(open(os.path.join(R,n),'rb').read()).hexdigest()[:10] for n in ('site.css','site.js')}
for d,_,fs in os.walk(R):
    for f in fs:
        if f.endswith('.html'):
            q=os.path.join(d,f);t=open(q,encoding='utf-8').read();t2=t.replace('href="/site.css"',f'href="/site.css?v={V["site.css"]}"').replace('src="/site.js"',f'src="/site.js?v={V["site.js"]}"')
            if t2!=t: open(q,'w',encoding='utf-8').write(t2)
left=[x for x in re.sub(r'<[^>]+>','\n',tr(body)).split('\n') if VN.search(x)]
if miss: sys.exit('no English for:\n'+'\n'.join(dict.fromkeys(miss)))
print('ok',len(feats),'features; Vietnamese left in English page:',left)
