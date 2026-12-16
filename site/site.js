// Offers disappear by themselves after their last day (Vietnam time)
document.querySelectorAll('[data-until]').forEach(function(e){if(Date.now()>=Date.parse(e.getAttribute('data-until')+'T23:59:59+07:00'))e.remove()});
document.querySelectorAll('[data-after]').forEach(function(e){if(!document.querySelector('s')){e.textContent=document.documentElement.lang=='en'?e.getAttribute('data-after').replace(/\./g,','):e.getAttribute('data-after');e.style.color='#0B1F26'}});
// Back-to-top button
(function(){var u=document.getElementById('up');if(!u)return;function f(){u.style.visibility=scrollY>700?'visible':'hidden'}addEventListener('scroll',f,{passive:true});f()})();
// Trial request form
(function(){var f=document.getElementById('lead');if(!f)return;var en=document.documentElement.lang=='en',m=document.getElementById('lm'),b=f.querySelector('button');
var T=en?{ok:'Thank you. We have received your request and will contact you soon.',wait:'Sending...',rate:'Too many requests. Please call or email us.',bad:'Please check the hotel name, email and phone number.',err:'Could not send. Please try again, or call or email us.'}:{ok:'Cảm ơn bạn. Chúng tôi đã nhận được thông tin và sẽ sớm liên hệ.',wait:'Đang gửi...',rate:'Bạn đã gửi nhiều lần. Vui lòng gọi điện hoặc gửi email cho chúng tôi.',bad:'Vui lòng kiểm tra lại tên khách sạn, email và số điện thoại.',err:'Chưa gửi được. Vui lòng thử lại, hoặc gọi điện, gửi email cho chúng tôi.'};
function say(t,c){m.textContent=t;m.className=c}
f.addEventListener('submit',function(e){e.preventDefault();var d={lang:en?'en':'vi'};['name','email','phone','website'].forEach(function(k){d[k]=f.elements[k].value});d.consent=f.elements.consent.checked;b.disabled=true;say(T.wait,'');
fetch('/api/lead',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(function(r){if(r.ok){f.reset();say(T.ok,'ok')}else say(r.status==429?T.rate:r.status==400?T.bad:T.err,'er')}).catch(function(){say(T.err,'er')}).then(function(){b.disabled=false})})})();
