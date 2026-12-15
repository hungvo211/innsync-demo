import re,json,sys,os
D=os.path.dirname(os.path.abspath(__file__))
ROOT=os.path.abspath(os.path.join(D,'..','..'))
src=open(os.path.join(ROOT,'src','app.html'),encoding='utf-8').read()
b=json.load(open(os.path.join(D,'vn_text.json')))
# recompute fragments from current source in case source changed since extraction
V='àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđĐÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴ'
m={}
for f in ('t1.txt','t2.txt','t3.txt'):
    try:
        for l in open(os.path.join(D,f),encoding='utf-8'):
            l=l.rstrip('\n')
            if not l:continue
            i,t=l.split('|',1)
            if f!='t3.txt': m[b[int(i)]]=t
            else: m[i]=t   # t3: key literal "vn|en" via name
    except FileNotFoundError: pass
try: extra=json.load(open(os.path.join(D,'extra.json'),encoding='utf-8'))
except FileNotFoundError: extra={}
m.update(extra)
m={k:v.replace("'",'’') for k,v in m.items()}
parts=re.split(r"([<>'\"`{}]|\$\{)",src)
miss={}
for k in range(0,len(parts),2):
    g=parts[k]
    st=g.strip()
    if not any(c in V for c in g) and st not in extra: continue
    if st in m:
        lead=g[:len(g)-len(g.lstrip())];trail=g[len(g.rstrip()):]
        parts[k]=lead+m[st]+trail
    else: miss[st]=1
out=''.join(parts)
# locale & misc
R=[("toLocaleString('vi-VN')","toLocaleString('en-US')"),("toLocaleString('vi-VN',{hour","toLocaleString('en-GB',{hour"),
("['CN','T2','T3','T4','T5','T6','T7']","['Sun','Mon','Tue','Wed','Thu','Fri','Sat']"),('<html lang="vi">','<html lang="en">')]
for a,c in R:
    out=out.replace(a,c)
for a,c in json.load(open(os.path.join(D,'misc.json'),encoding='utf-8')).items() if os.path.exists(os.path.join(D,'misc.json')) else []:
    n=out.count(a)
    if n==0: print('MISC-NOHIT',a)
    out=out.replace(a,c)
open(os.path.join(ROOT,'.build-en.html'),'w',encoding='utf-8').write(out)
json.dump([[k,v] for k,v in m.items() if len(k)>=3 and k!=v and k!='Nguyễn Văn A'],open(os.path.join(ROOT,'.build-x.json'),'w',encoding='utf-8'),ensure_ascii=False)
print('missing diacritic segments:',len(miss))
for x in miss: print(repr(x[:140]))
