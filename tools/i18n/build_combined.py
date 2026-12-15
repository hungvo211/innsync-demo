import re,sys
vi=open(sys.argv[1],encoding='utf-8').read();en=open(sys.argv[2],encoding='utf-8').read()
sc=lambda s:re.search(r'<script>(.*)</script>',s,re.S).group(1)
a,b=sc(vi),sc(en)
for x in (a,b): assert '</script' not in x.lower() and '<!--' not in x
BOOT="<script>(function(){var L='vi';try{L=localStorage.getItem('hd.lang')||'vi'}catch(e){}if(L!='en')L='vi';window.__L=L;document.documentElement.lang=L;if(L=='en')document.title='Innsync – Hotel CMS and OTA channel manager';var s=document.createElement('script');s.text=document.getElementById('src-'+L).textContent;document.body.appendChild(s)})();</script>"
X=open(sys.argv[4],encoding='utf-8').read()
mid='<script>window.__X='+X+';</script>\n<script type="text/plain" id="src-vi">'+a+'</script>\n<script type="text/plain" id="src-en">'+b+'</script>\n'+BOOT
i=vi.index('<script>');j=vi.rindex('</script>')+len('</script>')
open(sys.argv[3],'w',encoding='utf-8').write(vi[:i]+mid+vi[j:])
