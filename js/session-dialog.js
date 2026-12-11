(() => {
  window.bcReportTime = value => {
    if (!value) return 'Time unavailable';
    const raw = String(value);
    const date = new Date(/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw) ? raw.replace(' ', 'T') + 'Z' : raw);
    if (!Number.isFinite(date.getTime())) return 'Time unavailable';
    return new Intl.DateTimeFormat('en-PH', {timeZone:'Asia/Manila',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true}).format(date) + ' (PHT)';
  };
  let pending;
  window.bcConfirmSignOut = () => {
    if (pending) return pending;
    const dialog = document.createElement('dialog');
    dialog.className = 'bc-signout-dialog';
    dialog.setAttribute('aria-labelledby','bcSignoutTitle');
    dialog.innerHTML = '<form method="dialog"><h2 id="bcSignoutTitle">Sign Out</h2><p>Are you sure you want to sign out?</p><div class="bc-signout-actions"><button class="btn btn-soft" value="no" autofocus>No</button><button class="btn btn-primary" value="yes">Yes</button></div></form>';
    document.body.append(dialog);
    pending = new Promise(resolve => {
      dialog.addEventListener('close', () => { const yes = dialog.returnValue === 'yes'; dialog.remove(); pending = null; resolve(yes); }, {once:true});
      dialog.showModal();
    });
    return pending;
  };
})();
