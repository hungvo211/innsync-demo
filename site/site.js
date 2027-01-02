// Offers disappear by themselves after their last day (Vietnam time)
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
