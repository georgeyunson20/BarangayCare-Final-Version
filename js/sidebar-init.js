// Restore layout before the sidebar and main content are parsed.
(() => {
  const body = document.body;
  if (!body.classList.contains('app-page')) return;
  let role = body.dataset.requiredRole;
  let collapsed = matchMedia('(max-width: 760px)').matches;
  try {
    if (location.pathname.endsWith('/bhw.html')) {
      collapsed ||= localStorage.getItem('bcBhwCollapsed') === 'true';
    } else {
      if (role === 'any' || !role) role = JSON.parse(localStorage.getItem('barangayCareSession') || 'null')?.role;
      collapsed ||= localStorage.getItem('barangayCareSidebar:' + (role === 'admin' ? 'admin' : 'resident')) === 'collapsed';
    }
  } catch {}
  body.classList.toggle('bc-sidebar-collapsed', collapsed);
})();
