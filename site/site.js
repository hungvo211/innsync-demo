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
// one more when signing from 1 Jan to 31 Mar or from 1 Oct to 31 Dec (Vietnam time). Monthly payment: +20%.
function price(p,n){if(p=='basic')return 249000+Math.max(0,n-20)*12000;if(p=='connect')return 450000+Math.max(0,n-10)*25000;if(p=='pro')return 1390000+Math.max(0,n-30)*35000;return 2990000+Math.max(0,Math.min(n,100)-30)*35000+Math.max(0,n-100)*25000}
function fits(p,n,k){return p=='basic'?n<=50&&!k:p=='connect'?n<=80:p=='pro'?n<=150:true}
function season(){var t=Date.now(),z=function(d){return Date.parse(d+'+07:00')};return (t>=z('2027-01-01T00:00:00')&&t<=z('2027-03-31T23:59:59'))||(t>=z('2027-10-01T00:00:00')&&t<=z('2027-12-31T23:59:59'))}
function term(t){var x=season()?1:0;return t=='y1'?{pay:12,use:14+x,gift:2+x}:t=='y2'?{pay:24,use:30+x,gift:6+x}:{pay:1,use:1,gift:0}}
function vnd(v){return Math.round(v).toLocaleString(en?'en-US':'vi-VN')+'₫'}
function el(t,c,s){var e=document.createElement(t);if(c)e.className=c;if(s)e.textContent=s;return e}
// Payment term switch on the plan cards
var tm=document.getElementById('tm');if(tm){tm.hidden=false;var show=function(t){tm.querySelectorAll('button').forEach(function(b){b.setAttribute('aria-pressed',b.getAttribute('data-t')==t)});var k=term(t);
 document.querySelectorAll('.pl .px').forEach(function(x){var l=Number(x.getAttribute('data-p')),b=x.querySelector('.pr b'),pt=x.querySelector('.pt'),gi=x.querySelector('.gi');
  if(t=='m1'){b.textContent=vnd(l*1.2);pt.textContent=en?'Paid month by month (listed price + 20%)':'Trả từng tháng (giá niêm yết cộng 20%)';gi.textContent=en?'No bonus months when paying monthly':'Trả tháng không có tháng tặng';return}
  b.textContent=vnd(l*k.pay/k.use);pt.textContent=(en?'Average per month: pay ':'Bình quân mỗi tháng: trả ')+vnd(l*k.pay)+(en?' once, use '+k.use+' months':' một lần, dùng '+k.use+' tháng');
  gi.textContent=(en?k.gift+' months free':'Tặng '+k.gift+' tháng')+(t=='y2'?(en?', price locked for the whole term':', giữ giá suốt thời hạn'):'')}),
 cy&&(cy.value=t),calc&&calc()};tm.querySelectorAll('button').forEach(function(b){b.addEventListener('click',function(){show(b.getAttribute('data-t'))})});}
// Price calculator: the cheapest plan that fits
var r=document.getElementById('cr'),o=document.getElementById('co'),y=document.getElementById('cy'),x=document.getElementById('cx'),cy=y,calc=null;
function row(a,b){var e=el('div','cxr');e.append(el('span','',a),el('b','',b));x.append(e)}
calc=function(){var n=Math.floor(Number(r.value)),k=Number(o.value),t=y.value,q=term(t);x.textContent='';if(!(n>0)){x.append(el('p','',en?'Enter your number of rooms.':'Nhập số phòng của bạn.'));return}
var p=['basic','connect','pro','resort'].filter(function(p){return fits(p,n,k)}).sort(function(a,b){return price(a,n)-price(b,n)})[0],inc={basic:20,connect:10,pro:30,resort:30}[p],b0=price(p,1),l=price(p,n);
x.append(el('div','cx1',(en?'Suggested plan: ':'Gói phù hợp: ')+NM[p]));var tt=el('div','cx2');tt.append(el('b','',vnd(t=='m1'?l*1.2:l*q.pay/q.use)),el('span','',t=='m1'?(en?'/month':'/tháng'):(en?'/month on average':'/tháng bình quân')));x.append(tt);
row(en?'Plan fee, '+inc+' rooms included':'Phí gói, đã gồm '+inc+' phòng',vnd(b0));if(n>inc)row(en?(n-inc)+' extra room'+(n-inc>1?'s':''):(n-inc)+' phòng thêm',vnd(l-b0));
if(t=='m1')row(en?'Monthly payment, +20%':'Trả theo tháng, cộng 20%',vnd(l*.2));else{row(en?'Paid once':'Trả một lần',vnd(l*q.pay));row(en?'Months of use':'Thời gian dùng',q.use+(en?' months ('+q.gift+' free)':' tháng (tặng '+q.gift+')'))}
x.append(el('p','',t=='m1'?(en?'Paying 1 year ahead: '+vnd(l*12)+' for '+term('y1').use+' months.':'Nếu trả 1 năm: '+vnd(l*12)+' cho '+term('y1').use+' tháng dùng.'):(en?'Listed price '+vnd(l)+' per month, paid for '+q.pay+' months.':'Giá niêm yết '+vnd(l)+' mỗi tháng, trả '+q.pay+' tháng.')));
if(n<=10&&!k)x.append(el('p','',en?'Up to 10 rooms you can also use the Free plan with the basic features.':'Đến 10 phòng, bạn cũng có thể dùng gói Miễn phí với các tính năng cơ bản.'));
var a=el('a','bt y',en?'Try this plan free':'Dùng thử gói này');a.href='#lead';a.addEventListener('click',function(){pick(p,n)});x.append(a)};
[r,o,y].forEach(function(e){e.addEventListener('input',calc)});y.addEventListener('change',function(){if(tm){var b=tm.querySelector('[data-t="'+y.value+'"]');b&&b.click()}});if(tm)tm.querySelector('[data-t="y1"]').click();else calc();
// Trial request form
var m=document.getElementById('lm'),b=f.querySelector('button');
var T=en?{ok:'Thank you. We have received your request and will contact you soon.',wait:'Sending...',rate:'Too many requests. Please call or message us.',bad:'Please check the hotel name, phone number and number of rooms.',err:'Could not send. Please try again, or call or message us.'}:{ok:'Cảm ơn bạn. Chúng tôi đã nhận được thông tin và sẽ sớm liên hệ.',wait:'Đang gửi...',rate:'Bạn đã gửi nhiều lần. Vui lòng gọi điện hoặc nhắn Zalo cho chúng tôi.',bad:'Vui lòng kiểm tra lại tên khách sạn, số điện thoại và số phòng.',err:'Chưa gửi được. Vui lòng thử lại, hoặc gọi điện, nhắn Zalo cho chúng tôi.'};
function say(t,c){m.textContent=t;m.className='f '+c}
f.addEventListener('submit',function(e){e.preventDefault();var d={lang:en?'en':'vi'};['name','email','phone','rooms','plan','website'].forEach(function(k){d[k]=f.elements[k].value});d.zalo=f.elements.zalo.checked;d.consent=f.elements.consent.checked;b.disabled=true;say(T.wait,'');
fetch('/api/lead',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(function(r){if(r.ok){f.reset();say(T.ok,'ok')}else say(r.status==429?T.rate:r.status==400?T.bad:T.err,'er')}).catch(function(){say(T.err,'er')}).then(function(){b.disabled=false})})})();
