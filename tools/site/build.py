#!/usr/bin/env python3
"""Builds site/ (innsync.vn, Vietnamese + English) from tools/site/design.dc.html.  python3 tools/site/build.py"""
import os,re,sys,html
H=os.path.dirname(os.path.abspath(__file__));sys.path.insert(0,H);from content import EN
R=os.path.join(H,'..','..','site')
src=open(os.path.join(H,'design.dc.html'),encoding='utf-8').read()
VN=re.compile('[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]',re.I)
PHONE,TEL,MAIL='0707 470 731','+84707470731','sales@innsync.vn'
body=re.search(r'</helmet>(.*)</x-dc>',src,re.S).group(1).strip()
# the feature list is data in the design; write it out as plain markup
feats=re.findall(r"\{ title: '([^']*)', text: '([^']*)', icon: '([^']*)' \}",src)
m=re.search(r'<sc-for[^>]*>(.*?)</sc-for>',body,re.S)
body=body[:m.start()]+''.join(m.group(1).replace('{{f.title}}',t).replace('{{f.text}}',x).replace('{{f.icon}}',i) for t,x,i in feats)+body[m.end():]
assert len(feats)==9 and '{{' not in body
def tr(s):
    def one(x):
        k=x.strip()
        if not k: return x
        if k in EN: return x.replace(k,EN[k])
        if VN.search(k): sys.exit('no English for: '+k)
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
CSS+="""html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}body{margin:0;font-family:Inter,system-ui,sans-serif;color:#0B1F26;background:#fff}
a{color:#0F4C5C}a:hover{color:#1B9AA0}h1,h2,h3{font-family:"Plus Jakarta Sans",sans-serif;margin:0}a:focus-visible,button:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #F2A93B;outline-offset:2px}
img{background:#EAF3F3}.hp{position:absolute;left:-9999px}#lm{margin:0;font-size:15px;line-height:1.5;color:#fff}#lm.ok{background:#1a7f4b;padding:14px;border-radius:10px}#lm.er{background:#8c1d18;padding:14px;border-radius:10px}
.doc{max-width:760px;margin:0 auto;padding:24px 24px 80px;line-height:1.7}.doc h1{font-size:34px;color:#0F4C5C;margin:24px 0 8px}.doc h2{font-size:21px;color:#0F4C5C;margin:32px 0 8px}.doc li{margin:6px 0}
@media(max-width:700px){h2{font-size:28px!important}header nav{gap:14px!important;font-size:14px!important}header nav a.x{display:none}section{scroll-margin-top:8px}#dang-ky>div{padding:28px 22px!important}section>div{padding-top:48px!important;padding-bottom:48px!important}#tinh-nang>div,#goi-cuoc>div,#demo>div,#uu-dai>div{padding:0!important}#goi-cuoc p{min-height:0!important}}
h1,h2{text-wrap:balance}
@media(min-width:1200px){.nav{position:sticky;top:0;z-index:15;background:#fff;max-width:none!important;padding:14px max(24px,calc(50vw - 580px))!important;box-shadow:0 1px 0 #D5E4E6}section{scroll-margin-top:76px}#up{display:none!important}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
"""
def page(lang,path,title,desc,inner):
    vi='/'+path;en='/en/'+path;u=en if lang=='en' else vi
    return f"""<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title><meta name="description" content="{desc}">
<link rel="canonical" href="https://innsync.vn{u}"><link rel="alternate" hreflang="vi" href="https://innsync.vn{vi}"><link rel="alternate" hreflang="en" href="https://innsync.vn{en}"><link rel="alternate" hreflang="x-default" href="https://innsync.vn{vi}">
<meta property="og:type" content="website"><meta property="og:title" content="{title}"><meta property="og:description" content="{desc}"><meta property="og:url" content="https://innsync.vn{u}"><meta property="og:image" content="https://innsync.vn/icon-512.png">
<link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/icon-192.png"><meta name="theme-color" content="#0F4C5C">
<link rel="stylesheet" href="/site.css"><script src="/site.js" defer></script>
</head>
<body>
{inner}
</body>
</html>
"""
def publish(b,lang):
    b=b.replace('src="img-dash"',f'src="/img/dash-{lang}.webp?v=2" width="1440" height="900"').replace('src="img-board"',f'src="/img/board-{lang}.webp?v=3" width="1440" height="900" loading="lazy"').replace('src="img-rates"',f'src="/img/rates-{lang}.webp?v=2" width="1440" height="900" loading="lazy"')
    b=b.replace(' onsubmit="return false"','')
    return b.replace('href="#chinh-sach"','href="/en/privacy/"' if lang=='en' else 'href="/privacy/"').replace('href="#ngon-ngu"','href="/" hreflang="vi" lang="vi"' if lang=='en' else 'href="/en/" hreflang="en" lang="en"').replace('>English<','>Tiếng Việt<' if lang=='en' else '>English<')
D={'vi':'Innsync giúp khách sạn, resort và homestay quản lý đặt phòng, buồng phòng, giá bán, báo cáo và các kênh OTA trên cùng một hệ thống. Dùng thử miễn phí 30 ngày.','en':'Innsync helps hotels, resorts and homestays run bookings, housekeeping, rates, reports and OTA channels in one system. Free 30-day trial.'}
T='Innsync – Phần mềm quản lý khách sạn và kênh bán phòng'
def w(p,s):
    p=os.path.join(R,p);os.makedirs(os.path.dirname(p),exist_ok=True);open(p,'w',encoding='utf-8').write(s)
w('index.html',page('vi','',T,D['vi'],publish(body,'vi')))
w('en/index.html',page('en','',EN[T],D['en'],publish(tr(body),'en')))
logo=re.search(r'<a href="#top".*?</a>',body,re.S).group(0)
for lang,p in(('vi','privacy/index.html'),('en','en/privacy/index.html')):
    home='/en/' if lang=='en' else '/';txt=open(os.path.join(H,f'privacy.{lang}.html'),encoding='utf-8').read().replace('{MAIL}',f'<a href="mailto:{MAIL}">{MAIL}</a>').replace('{PHONE}',f'<a href="tel:{TEL}">{PHONE}</a>')
    sw='<a href="/privacy/" lang="vi">Tiếng Việt</a>' if lang=='en' else '<a href="/en/privacy/" lang="en">English</a>'
    t='Privacy policy – Innsync' if lang=='en' else 'Chính sách bảo mật – Innsync'
    w(p,page(lang,'privacy/',t,t,f'<header class="doc" style="display:flex;justify-content:space-between;align-items:center;padding-bottom:0">{logo.replace('href="#top"',f'href="{home}"')}{sw}</header>\n<main class="doc">{txt}</main>'))
w('site.css',CSS)
w('site.js',"""// Offers disappear by themselves after their last day (Vietnam time)
document.querySelectorAll('[data-until]').forEach(function(e){if(Date.now()>=Date.parse(e.getAttribute('data-until')+'T23:59:59+07:00'))e.remove()});
document.querySelectorAll('[data-after]').forEach(function(e){if(!document.querySelector('s')){e.textContent=document.documentElement.lang=='en'?e.getAttribute('data-after').replace(/\\./g,','):e.getAttribute('data-after');e.style.color='#0B1F26'}});
// Back-to-top button
(function(){var u=document.getElementById('up');if(!u)return;function f(){u.style.visibility=scrollY>700?'visible':'hidden'}addEventListener('scroll',f,{passive:true});f()})();
// Trial request form
(function(){var f=document.getElementById('lead');if(!f)return;var en=document.documentElement.lang=='en',m=document.getElementById('lm'),b=f.querySelector('button');
var T=en?{ok:'Thank you. We have received your request and will contact you soon.',wait:'Sending...',rate:'Too many requests. Please call or email us.',bad:'Please check the hotel name, email and phone number.',err:'Could not send. Please try again, or call or email us.'}:{ok:'Cảm ơn bạn. Chúng tôi đã nhận được thông tin và sẽ sớm liên hệ.',wait:'Đang gửi...',rate:'Bạn đã gửi nhiều lần. Vui lòng gọi điện hoặc gửi email cho chúng tôi.',bad:'Vui lòng kiểm tra lại tên khách sạn, email và số điện thoại.',err:'Chưa gửi được. Vui lòng thử lại, hoặc gọi điện, gửi email cho chúng tôi.'};
function say(t,c){m.textContent=t;m.className=c}
f.addEventListener('submit',function(e){e.preventDefault();var d={lang:en?'en':'vi'};['name','email','phone','website'].forEach(function(k){d[k]=f.elements[k].value});d.consent=f.elements.consent.checked;b.disabled=true;say(T.wait,'');
fetch('/api/lead',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(function(r){if(r.ok){f.reset();say(T.ok,'ok')}else say(r.status==429?T.rate:r.status==400?T.bad:T.err,'er')}).catch(function(){say(T.err,'er')}).then(function(){b.disabled=false})})})();
""")
w('robots.txt','User-agent: *\nAllow: /\nSitemap: https://innsync.vn/sitemap.xml\n')
w('sitemap.xml','<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+''.join(f'<url><loc>https://innsync.vn/{p}</loc></url>' for p in('','en/','privacy/','en/privacy/'))+'</urlset>\n')
left=[x for x in re.sub(r'<[^>]+>','\n',tr(body)).split('\n') if VN.search(x)]
print('ok',len(feats),'features; Vietnamese left in English page:',left)
