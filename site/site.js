// Offers disappear by themselves after their last day (Vietnam time)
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
