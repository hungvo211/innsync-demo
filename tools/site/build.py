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
assert len(feats)==12 and '{{' not in body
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
document.querySelectorAll('[data-until]').forEach(function(e){if(Date.now()>=Date.parse(e.getAttribute('data-until')+'T23:59:59+07:00'))e.remove()});
document.querySelectorAll('[data-after]').forEach(function(e){if(!document.querySelector('s')){e.textContent=document.documentElement.lang=='en'?e.getAttribute('data-after').replace(/\./g,','):e.getAttribute('data-after');e.style.color='#0B1F26'}});
// Back-to-top button
(function(){var u=document.getElementById('up');if(!u)return;var last=0;function f(){var y=scrollY;if(Math.abs(y-last)<6)return;u.style.visibility=y>700&&y<last?'visible':'hidden';last=y}addEventListener('scroll',f,{passive:true});f()})();
// Phone: four features first, the rest on request
(function(){var m=document.getElementById('mf'),g=document.querySelector('.ft');if(!m)return;g.classList.add('sm');m.hidden=false;m.addEventListener('click',function(){g.classList.remove('sm');m.remove()})})();
// Phone: plan details start closed; the menu closes after a choice
if(matchMedia('(max-width:700px)').matches)document.querySelectorAll('.pl details').forEach(function(d){d.open=false});
document.querySelectorAll('.mn a').forEach(function(a){a.addEventListener('click',function(){a.closest('details').open=false})});
(function(){var en=document.documentElement.lang=='en',f=document.getElementById('lead');if(!f)return;
var NM=en?{basic:'Basic',connect:'Connect',pro:'Professional',resort:'Resort & Group'}:{basic:'Cơ bản',connect:'Kết nối',pro:'Chuyên nghiệp',resort:'Resort & Chuỗi'};
function pick(p,n){f.elements.plan.value=p;if(n)f.elements.rooms.value=n}
document.querySelectorAll('a[data-plan]').forEach(function(a){a.addEventListener('click',function(){pick(a.getAttribute('data-plan'))})});
// Price calculator: the cheapest plan that fits
var r=document.getElementById('cr'),o=document.getElementById('co'),y=document.getElementById('cy'),x=document.getElementById('cx');
function price(p,n){if(p=='basic')return 199000+Math.max(0,n-10)*15000;if(p=='connect')return 690000+Math.max(0,n-10)*35000;if(p=='pro')return 1290000+Math.max(0,n-20)*40000;return 2990000+Math.max(0,Math.min(n,100)-30)*45000+Math.max(0,n-100)*25000}
function fits(p,n,k){return p=='basic'?n<=30&&!k:p=='connect'?n<=40&&k<=3:p=='pro'?n<=100:true}
function vnd(v){return Math.round(v).toLocaleString(en?'en-US':'vi-VN')+'₫'}
function el(t,c,s){var e=document.createElement(t);if(c)e.className=c;if(s)e.textContent=s;return e}
function row(a,b){var e=el('div','cxr');e.append(el('span','',a),el('b','',b));x.append(e)}
function calc(){var n=Math.floor(Number(r.value)),k=Number(o.value);x.textContent='';if(!(n>0)){x.append(el('p','',en?'Enter your number of rooms.':'Nhập số phòng của bạn.'));return}
var p=['basic','connect','pro','resort'].filter(function(p){return fits(p,n,k)}).sort(function(a,b){return price(a,n)-price(b,n)})[0],inc={basic:10,connect:10,pro:20,resort:30}[p],b0=price(p,1),l=price(p,n),yr=y.value=='y',off=yr&&Date.now()<Date.parse('2027-03-31T23:59:59+07:00');
x.append(el('div','cx1',(en?'Suggested plan: ':'Gói phù hợp: ')+NM[p]));var t=el('div','cx2');t.append(el('b','',vnd(yr?off?l*.7:l:l*1.2)),el('span','',en?'/month':'/tháng'));x.append(t);
row(en?'Plan fee, '+inc+' rooms included':'Phí gói, đã gồm '+inc+' phòng',vnd(b0));if(n>inc)row(en?(n-inc)+' extra room'+(n-inc>1?'s':''):(n-inc)+' phòng thêm',vnd(l-b0));
if(off)row(en?'30% off in the first year':'Giảm 30% năm đầu','−'+vnd(l*.3));if(!yr)row(en?'Monthly payment, +20%':'Trả theo tháng, cộng 20%',vnd(l*.2));
x.append(el('p','',off?(en?'From month 13: '+vnd(l)+' per month. The discount is for our first 100 customers.':'Từ tháng 13: '+vnd(l)+' mỗi tháng. Mức giảm dành cho 100 khách hàng đầu tiên.'):yr?(en?'Paid once a year: '+vnd(l*12)+'.':'Trả một lần mỗi năm: '+vnd(l*12)+'.'):(en?'Paying yearly: from '+vnd(l)+' per month.':'Nếu trả theo năm: '+vnd(l)+' mỗi tháng.')));
var a=el('a','bt y',en?'Try this plan free':'Dùng thử gói này');a.href='#lead';a.addEventListener('click',function(){pick(p,n)});x.append(a)}
[r,o,y].forEach(function(e){e.addEventListener('input',calc)});calc();
// Trial request form
var m=document.getElementById('lm'),b=f.querySelector('button');
var T=en?{ok:'Thank you. We have received your request and will contact you soon.',wait:'Sending...',rate:'Too many requests. Please call or message us.',bad:'Please check the hotel name, phone number and number of rooms.',err:'Could not send. Please try again, or call or message us.'}:{ok:'Cảm ơn bạn. Chúng tôi đã nhận được thông tin và sẽ sớm liên hệ.',wait:'Đang gửi...',rate:'Bạn đã gửi nhiều lần. Vui lòng gọi điện hoặc nhắn Zalo cho chúng tôi.',bad:'Vui lòng kiểm tra lại tên khách sạn, số điện thoại và số phòng.',err:'Chưa gửi được. Vui lòng thử lại, hoặc gọi điện, nhắn Zalo cho chúng tôi.'};
function say(t,c){m.textContent=t;m.className='f '+c}
f.addEventListener('submit',function(e){e.preventDefault();var d={lang:en?'en':'vi'};['name','email','phone','rooms','plan','website'].forEach(function(k){d[k]=f.elements[k].value});d.zalo=f.elements.zalo.checked;d.consent=f.elements.consent.checked;b.disabled=true;say(T.wait,'');
fetch('/api/lead',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(function(r){if(r.ok){f.reset();say(T.ok,'ok')}else say(r.status==429?T.rate:r.status==400?T.bad:T.err,'er')}).catch(function(){say(T.err,'er')}).then(function(){b.disabled=false})})})();
""")
w('robots.txt','User-agent: *\nAllow: /\nSitemap: https://innsync.vn/sitemap.xml\n')
w('sitemap.xml','<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+''.join(f'<url><loc>https://innsync.vn/{p}</loc></url>' for p in('','en/','privacy/','en/privacy/','terms/','en/terms/','dpa/'))+'</urlset>\n')
left=[x for x in re.sub(r'<[^>]+>','\n',tr(body)).split('\n') if VN.search(x)]
if miss: sys.exit('no English for:\n'+'\n'.join(dict.fromkeys(miss)))
print('ok',len(feats),'features; Vietnamese left in English page:',left)
