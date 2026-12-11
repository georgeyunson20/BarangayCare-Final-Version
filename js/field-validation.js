/* Scoped inline validation; existing submit handlers and server checks remain intact. */
(()=>{
 const messages={appointmentForm:{resident:'Please enter the resident name.',service:'Please select a service to proceed.',date:'Please select your preferred day.'},emergencyForm:{reporter:'Please enter the reporter name.',type:'Please select an incident type.',location:'Please enter the incident location.',priority:'Please select an incident priority.',details:'Please describe the situation.',contactName:'Please enter the contact person’s name.',relationship:'Please enter the relationship.',phone:'Please enter the phone number.'},workerForm:{fullName:"Please enter the worker's full name.",username:'Please enter a username.',password:'Please enter a password.'},announcementForm:{title:'Please enter an announcement title.',description:'Please enter the announcement details.'},residentForm:{name:"Please enter the resident's full name.",address:"Please enter the resident's address."},password:{current:'Please enter your current password.',password:'Please enter your new password.'}};
 for(const [id,labels] of Object.entries(messages)){
  const form=document.getElementById(id);if(!form)continue;
  const fields=[...form.querySelectorAll('input,select,textarea')].filter(f=>!['hidden','checkbox','radio','button','submit','reset'].includes(f.type));
  const errors=new Map();
  function attach(field,anchor,key){const e=document.createElement('span');e.className='bc-inline-validation';e.id=id+'-'+key+'-error';e.hidden=true;e.setAttribute('aria-live','polite');anchor.after(e);field.setAttribute('aria-describedby',[field.getAttribute('aria-describedby'),e.id].filter(Boolean).join(' '));errors.set(field,e);}
  for(const f of fields)attach(f,f,f.name||f.id);
  const services=id==='workerForm'?document.getElementById('workerServices'):null;
  if(services)attach(services,services,'services');
  function show(f,message){const e=errors.get(f);e.textContent=message;e.hidden=!message;if(message)f.setAttribute('aria-invalid','true');else f.removeAttribute('aria-invalid');return !message;}
  function validate(f){if(f===services)return show(f,f.querySelector('input:checked')?'':'Please assign the BHW to healthcare services.');if(f.disabled||!f.willValidate)return show(f,'');const required=f.required||(id==='workerForm'&&f.name==='password'&&!form.elements.username.readOnly);if(required&&(!f.value||(f.type!=='password'&&!f.value.trim())))return show(f,labels[f.name]||'Please complete this field.');if(f.value&&f.minLength>0&&f.value.length<f.minLength)return show(f,`Please enter at least ${f.minLength} characters.`);if(id==='emergencyForm'&&f.name==='phone'&&f.value&&!/^[0-9]{11}$/.test(f.value))return show(f,'Please enter exactly 11 digits.');return show(f,f.validity.valid?'':f.validationMessage);}
  form.addEventListener('submit',e=>{const bad=[...errors.keys()].filter(f=>!validate(f));if(bad.length){e.preventDefault();e.stopImmediatePropagation();(bad[0]===services?services.querySelector('input'):bad[0])?.focus();}},true);
  for(const event of ['input','change'])form.addEventListener(event,e=>{const f=services?.contains(e.target)?services:e.target;if(errors.has(f)&&!errors.get(f).hidden)validate(f);});
  form.addEventListener('reset',()=>{for(const f of errors.keys())show(f,'');});
  form.noValidate=true;
 }
})();
