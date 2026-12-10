/* Resident-only, in-memory quick assistance. No network or storage. */
(() => {
  const questions = [
    ['How do I book an appointment?', 'Go to the Appointments page, complete the required information, select your preferred date, and submit your appointment request. Please wait for confirmation from the barangay healthcare team.', 'Go to Appointments', 'appointments.html'],
    ['How do I report an emergency?', 'Go to the Emergencies page, complete the incident report form, and submit your report. If immediate assistance is needed, contact emergency services directly. Do not wait for an online response.', 'Go to Emergencies', 'emergencies.html'],
    ['How do I check my appointment status?', 'Open the Appointments page and check your appointment history to view the current status of your request.', 'View Appointments', 'appointments.html'],
    ['How do I check my emergency report status?', 'Open the Emergencies page and check your submitted incident reports for available status updates.', 'View Emergency Reports', 'emergencies.html'],
    ['How do I update my profile?', 'Go to your Resident Profile, update the available personal information, and save your changes.', 'Go to My Profile', 'profile.html'],
    ['How do I view my notifications?', 'Click the notification icon in the dashboard header to view your latest notifications and system updates.', 'View Notifications', 'notifications'],
    ['How do I contact the barangay healthcare team?', 'A verified healthcare team contact directory is not currently available in BarangayCare. Please consult the official barangay health center directly for contact information. For immediate assistance, contact emergency services directly.'],
    ['What is BarangayCare?', 'BarangayCare is a digital healthcare platform designed to help residents access barangay healthcare services, request appointments, report emergencies, and receive important updates conveniently.'],
    ['How do I log out?', 'Open your profile menu and select the Sign Out option to securely sign out of your account.']
  ];
  const welcome = "Hello! Welcome to BarangayCare Assistant. I'm here to help you navigate the system. How can I assist you today? Please select a question below.";
  const farewell = 'Thank you for using BarangayCare Assistant! We hope we were able to help. Stay safe and healthy!';
  const stateKey = 'barangayCareQuickAssistanceState:' + (getSession()?.username || 'resident');
  function mount() {
    const bell = document.getElementById('bcBell');
    if (!bell || !document.body.classList.contains('resident-workspace') || document.getElementById('bcAssistToggle')) return;
    const session = getSession();
    if (session?.role !== 'resident') return;
    const heading = document.querySelector('#sharedSidebar .side-label');
    if (heading && !document.getElementById('bcResidentShortcut')) {
      const shortcut = document.createElement('a');
      shortcut.id = 'bcResidentShortcut'; shortcut.className = 'bc-resident-shortcut'; shortcut.href = 'profile.html';
      shortcut.title = 'My Profile';
      const avatar = document.createElement('span'); avatar.className = 'user-avatar'; avatar.setAttribute('data-initial',''); avatar.setAttribute('aria-hidden','true');
      const name = document.createElement('span'); name.className = 'bc-shortcut-name'; name.setAttribute('data-user-name','');
      name.textContent = session.fullName || session.username; avatar.textContent = name.textContent.charAt(0).toUpperCase();
      shortcut.setAttribute('aria-label', 'My Profile: ' + name.textContent);
      shortcut.append(avatar,name); heading.before(shortcut);
    }
    const trigger = document.createElement('button');
    trigger.type='button'; trigger.id='bcAssistToggle'; trigger.className='bc-icon-btn bc-assist-toggle'; trigger.title='Quick Assistance'; trigger.setAttribute('aria-label','Quick Assistance'); trigger.setAttribute('aria-expanded','false'); trigger.setAttribute('aria-controls','bcAssist');
    trigger.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-3.4-.7L4 21l1.3-4.5a8.5 8.5 0 1 1 15.2-5Z"/><path d="M8 11.5h8M8 14.5h5"/></svg>';
    bell.closest('.bc-notify-wrap').after(trigger);
    const panel=document.createElement('section'); panel.id='bcAssist'; panel.className='bc-assist'; panel.hidden=true; panel.setAttribute('role','dialog'); panel.setAttribute('aria-labelledby','bcAssistTitle');
    panel.innerHTML='<header class="bc-assist-head"><span class="bc-assist-logo" aria-hidden="true">✚</span><div class="bc-assist-heading"><h2 id="bcAssistTitle">BarangayCare Assistant</h2><p>Your Quick Assistance Guide</p></div><button type="button" data-assist-minimize aria-label="Minimize assistance">−</button><button type="button" data-assist-hide aria-label="Close assistance">×</button></header><div class="bc-assist-scroll" tabindex="0" aria-label="Conversation"><div class="bc-assist-log" role="log" aria-live="polite"></div><div class="bc-assist-choices"></div></div><footer class="bc-assist-footer">Not an emergency response service or a substitute for professional medical advice.</footer>';
    const mini=document.createElement('button'); mini.type='button'; mini.className='bc-assist-mini'; mini.hidden=true;
    mini.title='Restore Quick Assistance'; mini.setAttribute('aria-label','Restore Quick Assistance'); mini.setAttribute('aria-controls','bcAssist'); mini.innerHTML=trigger.innerHTML;
    document.body.append(panel,mini);
    const log=panel.querySelector('.bc-assist-log'), choices=panel.querySelector('.bc-assist-choices'), scroll=panel.querySelector('.bc-assist-scroll');
    let timer=null, closeTimer=null, initialized=false;
    let savedState=null;
    try { savedState=JSON.parse(sessionStorage.getItem(stateKey)||'null'); } catch {}
    if(savedState && typeof savedState.log==='string' && typeof savedState.choices==='string'){
      log.innerHTML=savedState.log;
      choices.innerHTML=savedState.choices;
      initialized=!!savedState.initialized;
      mini.hidden=savedState.minimized!==true;
    }
    function persist(){
      try {
        sessionStorage.setItem(stateKey,JSON.stringify({
          log:log.innerHTML, choices:choices.innerHTML,
          initialized, minimized:!mini.hidden
        }));
      } catch {}
    }
    const historyObserver=new MutationObserver(persist);
    historyObserver.observe(log,{childList:true,subtree:true,characterData:true});
    historyObserver.observe(choices,{childList:true,subtree:true,characterData:true});
    function bottom(){scroll.scrollTop=scroll.scrollHeight;}
    function bubble(text, resident=false){const el=document.createElement('div');el.className='bc-assist-bubble'+(resident?' bc-assist-resident':'');el.textContent=text;log.append(el);bottom();return el;}
    function button(text, action, parent=choices){const b=document.createElement('button');b.type='button';b.textContent=text;b.addEventListener('click',action);parent.append(b);return b;}
    function menu(){choices.replaceChildren();questions.forEach((q,i)=>button(q[0],()=>answer(i)));button('End Conversation',end);bottom();}
    function reset(){clearTimeout(timer);timer=null;log.replaceChildren();bubble(welcome);menu();initialized=true;}
    function end(){clearTimeout(timer);timer=null;choices.replaceChildren();bubble(farewell);button('Restart Conversation',reset);bottom();}
    function hide(minimize=false){clearTimeout(closeTimer);panel.classList.remove('bc-assist-open');trigger.setAttribute('aria-expanded','false');panel.inert=true;mini.hidden=!minimize;persist();(minimize?mini:trigger).focus();closeTimer=setTimeout(()=>{panel.hidden=true;},180);}
    function open(){clearTimeout(closeTimer);mini.hidden=true;panel.hidden=false;panel.inert=false;panel.classList.add('bc-assist-open');trigger.setAttribute('aria-expanded','true');if(!initialized)reset();persist();bottom();panel.querySelector('button').focus();}
    function answer(i){if(timer!==null)return;const q=questions[i];choices.replaceChildren();bubble(q[0],true);const typing=bubble('Assistant is typing…');typing.classList.add('bc-assist-typing');timer=setTimeout(()=>{timer=null;typing.remove();const response=bubble(q[1]);if(q[2])button(q[2],()=>{if(q[3]==='notifications'){hide();if(document.getElementById('bcNotifications').classList.contains('hidden'))bell.click();bell.focus();}else location.href=q[3];},response);const related={0:2,2:0,1:3,3:1}[i];if(related!==undefined)button(questions[related][0],()=>answer(related));button('Ask Another Question',menu);button('Back to Main Menu',menu);button('End Conversation',end);bottom();},650);}
    function rebindRestoredButtons(){
      if(!savedState)return;
      panel.querySelectorAll('button').forEach(b=>{
        const label=b.textContent.trim();
        const questionIndex=questions.findIndex(q=>q[0]===label);
        if(questionIndex>=0)b.addEventListener('click',()=>answer(questionIndex));
        else if(label==='End Conversation')b.addEventListener('click',end);
        else if(label==='Restart Conversation')b.addEventListener('click',reset);
        else if(label==='Ask Another Question'||label==='Back to Main Menu')b.addEventListener('click',menu);
        else {
          const actionIndex=questions.findIndex(q=>q[2]===label);
          if(actionIndex>=0)b.addEventListener('click',()=>{
            const q=questions[actionIndex];
            if(q[3]==='notifications'){hide();if(document.getElementById('bcNotifications').classList.contains('hidden'))bell.click();bell.focus();}
            else location.href=q[3];
          });
        }
      });
    }

    rebindRestoredButtons();
    trigger.addEventListener('click',()=>trigger.getAttribute('aria-expanded')==='true'?hide():open());
    panel.querySelector('[data-assist-hide]').addEventListener('click',()=>hide());
    panel.querySelector('[data-assist-minimize]').addEventListener('click',()=>hide(true));
    mini.addEventListener('click',open);
    panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();hide();}});
    // A full navigation (including successful logout) discards this in-memory conversation.
    window.addEventListener('pagehide',()=>{clearTimeout(timer);clearTimeout(closeTimer);});
  }
  // app.js creates the authenticated header asynchronously after loading the session.
  const observer=new MutationObserver(()=>{mount();if(document.getElementById('bcAssistToggle'))observer.disconnect();});
  observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class']});mount();
})();
