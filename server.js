// BarangayCare server: serves the website and the API, and stores data in database/barangaycare.db (SQLite).
// Needs Node.js 22.5 or newer. No npm install needed.  Run:  node server.js
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DB_FILE = path.join(ROOT, 'database', 'barangaycare.db');
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = DELETE;');
db.exec(fs.readFileSync(path.join(ROOT, 'database', 'schema.sql'), 'utf8'));
// Upgrade existing databases safely.
for (const column of ['contact_name','relationship','phone']) if (!db.prepare('PRAGMA table_info(emergencies)').all().some(c=>c.name===column)) db.exec(`ALTER TABLE emergencies ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
for (const column of ['solved_at','solved_by','admin_recorded_at','admin_recorded_by']) if (!db.prepare('PRAGMA table_info(emergencies)').all().some(c=>c.name===column)) db.exec(`ALTER TABLE emergencies ADD COLUMN ${column} TEXT`);
if (!db.prepare("PRAGMA table_info(appointments)").all().some(c=>c.name==="archived")) db.exec("ALTER TABLE appointments ADD COLUMN archived INTEGER NOT NULL DEFAULT 0");
for (const column of ['birthdate','gender']) if (!db.prepare('PRAGMA table_info(residents)').all().some(c=>c.name===column)) db.exec(`ALTER TABLE residents ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
function residentAge(birthdate){const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const d=new Date(birthdate+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(birthdate)||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==birthdate||birthdate>today)throw new HttpError('Please enter a valid birthdate.');const age=Number(today.slice(0,4))-Number(birthdate.slice(0,4))-(today.slice(5)<birthdate.slice(5)?1:0);if(age>120)throw new HttpError('Please enter a valid birthdate.');return age;}

try { db.exec('ALTER TABLE appointments ADD COLUMN called INTEGER NOT NULL DEFAULT 0'); } catch { }
try { db.exec('ALTER TABLE appointments ADD COLUMN called_at TEXT'); } catch { }
db.exec(`CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, title TEXT NOT NULL, message TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'info', read_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(username, id)');

if (!db.prepare('PRAGMA table_info(notifications)').all().some(c => c.name === 'popup_at')) { db.exec('BEGIN'); try { db.exec('ALTER TABLE notifications ADD COLUMN popup_at TEXT'); db.exec('UPDATE notifications SET popup_at=created_at'); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } }
db.exec('CREATE TABLE IF NOT EXISTS announcement_images (id TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL)');
const notify = (username, title, message, kind) => db.prepare('INSERT INTO notifications(username,title,message,kind) VALUES(?,?,?,?)').run(username, title, message, kind);
const notifyAdmins = (title, message, kind) => { for (const a of db.prepare("SELECT username FROM users WHERE role='admin'").all()) notify(a.username, title, message, kind); };
db.exec('CREATE TABLE IF NOT EXISTS quick_accounts (username TEXT PRIMARY KEY REFERENCES users(username), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
db.exec(`CREATE TABLE IF NOT EXISTS announcements (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL, schedule TEXT NOT NULL DEFAULT '', service TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'Community update', image_url TEXT NOT NULL DEFAULT '', published_at TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS announcement_reads (username TEXT NOT NULL, announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE, revision INTEGER NOT NULL, PRIMARY KEY(username,announcement_id));`);
db.exec(`CREATE TABLE IF NOT EXISTS bhw_accounts(username TEXT PRIMARY KEY COLLATE NOCASE, full_name TEXT NOT NULL, password_hash TEXT NOT NULL, services TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS bhw_audit(id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS bhw_emergencies(username TEXT REFERENCES bhw_accounts(username), emergency_id INTEGER REFERENCES emergencies(id) ON DELETE CASCADE, PRIMARY KEY(username,emergency_id));`);
db.exec("CREATE TABLE IF NOT EXISTS emergency_actions (id INTEGER PRIMARY KEY, emergency_id INTEGER NOT NULL REFERENCES emergencies(id) ON DELETE CASCADE, actor TEXT NOT NULL, verification TEXT NOT NULL, status TEXT NOT NULL, workers TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)");
const bhwServices = ['General consultation', 'Immunization', 'Health monitoring', 'Maternal and child health', 'Health information'];
const quickLimits = new Map();
const passwordLimits = new Map();
// ---------- passwords ----------
const hashPw = pw => { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex'); };
const checkPw = (pw, stored) => {
  const [salt, h] = String(stored).split(':'); if (!salt || !h) return false;
  const a = crypto.scryptSync(pw, salt, 32), b = Buffer.from(h, 'hex'); return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// No demo accounts or sample records are created automatically.
// Create the first administrator with: node create-admin.js

// ---------- helpers ----------
const sessions = new Map();               // token -> { username, fullName, role }
// Session-scoped optional reminders; no independent background timers.
const reminderStates = new WeakMap();
const reminderMessages = [
  ["You've Got This!", "Small steps today lead to a healthier tomorrow."],
  ["Hydration Check", "Your water bottle misses you!"],
  ["Smile Check", "Smiling is free. No appointment needed!"],
  ["Stay Positive", "Today is another chance to do something great."],
  ["Friendly Reminder", "Drink some water. You're not a cactus!"],
  ["Take a Break", "Even your phone needs to recharge. So do you!"],
  ["Small Wins", "Every little healthy habit counts."],
  ["Fresh Air", "A little fresh air can brighten your day."],
  ["Kindness Counts", "A kind word can make someone's day."],
  ["Screen Break", "Give your eyes a moment away from the screen."],
  ["Rest Matters", "Rest is part of taking care of yourself."],
  ["Community Care", "Looking out for each other makes a difference."]
];
// Distinct messages for long sessions; never recycle a message in the same login.
for (const [title, message] of [
  ['Little Steps', 'Progress does not have to be perfect.'], ['Water Break', 'A sip of water is a tiny act of self-care.'], ['Be Kind', 'Remember to be kind to yourself, too.'], ['Good Company', 'A friendly conversation can brighten an ordinary day.'], ['Slow Down', 'There is no need to rush every moment.'], ['Fresh Start', 'Each day offers a new beginning.'], ['Desk Break', 'Change your sitting position if you have been still for a while.'], ['Wellness Win', 'Making time for rest is an achievement.'], ['Hello Sunshine', 'Enjoy a little daylight when you can.'], ['Teamwork', 'Healthy communities grow through cooperation.'], ['A Friendly Nudge', 'Your to-do list can wait for a short break.'], ['Keep Going', 'Give yourself credit for showing up today.'], ['Community Cheer', 'Helping a neighbor can make a meaningful difference.'], ['Screen Time', 'Look away from the screen for a moment.'], ['Daily Bright Spot', 'Notice one good thing about today.'], ['Wellness Moment', 'Make room for an activity you enjoy.'], ['Take Your Time', 'Small improvements are worth celebrating.'], ['A Little Encouragement', 'You can learn something new at your own pace.']
]) reminderMessages.push([title, message]);
function reminderTick(user, active, important, now = Date.now(), random = Math.random) {
  if (user.role !== 'resident') return null;
  let state = reminderStates.get(user);
  if (!state) { state = { remaining: 60000, last: null, used: new Set() }; reminderStates.set(user, state); }
  if (!active) { state.last = null; return null; }
  if (state.last !== null) { const elapsed = now - state.last; if (elapsed >= 0 && elapsed <= 6500) state.remaining -= elapsed; }
  state.last = now;
  if (important || state.remaining > 0) return null;
  const available = reminderMessages.map((_, i) => i).filter(i => !state.used.has(i));
  if (!available.length) return null;
  const index = available[Math.floor(random() * available.length)]; state.used.add(index);
  state.remaining = state.used.size === 1 ? 180000 : 900000 + Math.floor(random() * 900001);
  const [title, message] = reminderMessages[index]; return { title, message, kind: 'motivation' };
}
const KEYS = ['residents', 'appointments', 'emergencies'];
const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const oneOf = (v, list, d) => (list.includes(v) ? v : d);
const newId = () => Date.now() + Math.floor(Math.random() * 1000);
class HttpError extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }

const toClient = {
  residents: r => ({ id: r.id, username: r.username, name: r.name, age: r.birthdate ? String(residentAge(r.birthdate)) : r.age == null ? '' : String(r.age), birthdate:r.birthdate, gender:r.gender, contact: r.contact, address: r.address }),
  appointments: r => ({ id: r.id, queue: r.queue_no, username: r.username, resident: r.resident, service: r.service, date: r.appt_date, status: r.status, notes: r.notes, called: !!r.called, archived: !!r.archived }),
  emergencies: r => ({ id: r.id, username: r.username, reporter: r.reporter, type: r.type, location: r.location, priority: r.priority, details: r.details, contactName:r.contact_name, relationship:r.relationship, phone:r.phone, verification: db.prepare("SELECT verification FROM emergency_actions WHERE emergency_id=? ORDER BY id DESC LIMIT 1").get(r.id)?.verification || "Unverified", status: r.status, solvedAt:r.solved_at, solvedBy:r.solved_by, adminRecordedAt:r.admin_recorded_at, adminRecordedBy:r.admin_recorded_by, date: r.reported_at }),
};
const visible = (key, admin, me) => admin ? db.prepare(`SELECT * FROM ${key} ORDER BY id`).all() : db.prepare(`SELECT * FROM ${key} WHERE username = ? ORDER BY id`).all(me);

function saveRows(key, rows, user) {
  const admin = user.role === 'admin', me = user.username;
  const existing = new Map(visible(key, admin, me).map(r => [r.id, r]));
  const seen = new Set();
  const APPT = ['Pending', 'Approved', 'Completed', 'Rejected', 'Cancelled'];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const row of rows) {
      const id = Number(row.id); if (!Number.isSafeInteger(id) || id <= 0) continue;
      seen.add(id); const old = existing.get(id);
      if (key === 'residents') {
        const name = clip(row.name, 120); if (!name) continue;
        let age = row.age === '' || row.age == null ? null : Math.max(0, Math.min(120, parseInt(row.age, 10) || 0));
        const birthdate=clip(row.birthdate ?? old?.birthdate,10), gender=clip(row.gender ?? old?.gender,30);
        if(admin && (row.contact!==old?.contact) && row.contact && !/^[0-9]{11}$/.test(String(row.contact))) throw new HttpError('Please enter exactly 11 digits for the contact number.');
        if(admin && gender && !['Female','Male','Other','Prefer not to say'].includes(gender)) throw new HttpError('Please select a valid gender.');
        if(admin && !birthdate) age=old?.birthdate?null:(old?.age??null);
        if(birthdate)age=residentAge(birthdate);
        if(!admin && row.birthdate!==undefined){if(!birthdate)throw new HttpError('Please enter your birthdate.');if(!['Female','Male','Other','Prefer not to say'].includes(gender))throw new HttpError('Please select your gender.');if(!/^[0-9]{11}$/.test(String(row.contact||'')))throw new HttpError('Please enter exactly 11 digits for your contact number.');if(!clip(row.address,160))throw new HttpError('Please enter your address.');}
        if (old) {
          db.prepare('UPDATE residents SET name=?, age=?, contact=?, address=?, birthdate=?, gender=? WHERE id=?').run(name, age, clip(row.contact, 40), clip(row.address, 160), birthdate, gender, id);
          if (old.username) {
            db.prepare('UPDATE users SET full_name=? WHERE username=?').run(name, old.username);
            db.prepare('UPDATE appointments SET resident=? WHERE username=?').run(name, old.username);
            if (old.username === me) user.fullName = name;
          }
        } else if (admin || existing.size === 0) {
          db.prepare('INSERT INTO residents (id,username,name,age,contact,address,birthdate,gender) VALUES (?,?,?,?,?,?,?,?)').run(id, admin ? null : me, name, age, clip(row.contact, 40), clip(row.address, 160), birthdate, gender);
        }
      } else if (key === 'appointments') {
        const date = admin ? (/^\d{4}-\d{2}-\d{2}$/.test(row.date || '') ? row.date : null) : (old ? old.appt_date : new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
        if (old) {
          if(old.archived) continue;
          if (admin) {
            const nextStatus = oneOf(row.status, APPT, old.status);
            if (old.status === 'Cancelled' && nextStatus !== 'Cancelled') throw new HttpError('Cancelled tickets cannot be reactivated.',409);
            let queueNo = old.queue_no;
            if (queueNo > 0 && ((date && date !== old.appt_date) || (row.service != null && row.service !== old.service))) throw new HttpError("An assigned ticket cannot change its date or service.", 409);
            if (nextStatus === 'Approved' && old.status !== 'Approved' && !queueNo) queueNo = db.prepare('SELECT MAX(n)+1 q FROM (SELECT COALESCE(MAX(queue_no),0) n FROM appointments WHERE appt_date=? AND service=? UNION ALL SELECT COALESCE(MAX(number),0) n FROM queue_tickets WHERE date=? AND service=?)').get(date || old.appt_date, clip(row.service ?? old.service,80), date || old.appt_date, clip(row.service ?? old.service,80)).q;
            db.prepare('UPDATE appointments SET resident=?, service=?, appt_date=?, status=?, notes=?, queue_no=? WHERE id=?')
              .run(clip(row.resident ?? old.resident, 120), clip(row.service ?? old.service, 80), date || old.appt_date, nextStatus, clip(row.notes, 255), queueNo, id);
            if (nextStatus !== old.status) db.prepare('INSERT INTO notifications(username,title,message,kind) VALUES(?,?,?,?)').run(old.username, nextStatus === 'Approved' ? 'Appointment approved' : 'Appointment updated', nextStatus === 'Approved' ? `Your ${old.service} appointment is approved. Your queue ticket is ${queueNo}.` : `Your ${old.service} appointment status is now ${nextStatus}.`, 'appointment');
          }
          else if (old.status === 'Pending') db.prepare('UPDATE appointments SET service=?, appt_date=?, notes=?, status=? WHERE id=?')
            .run(old.queue_no > 0 ? old.service : clip(row.service ?? old.service, 80), date || old.appt_date, clip(row.notes, 255), row.status === 'Cancelled' ? 'Cancelled' : 'Pending', id);
          else if (old.status === 'Approved' && row.status === 'Cancelled') db.prepare("UPDATE appointments SET status='Cancelled' WHERE id=?").run(id);
        } else if (date && clip(row.service, 80)) {
          const initialStatus = admin ? oneOf(row.status, APPT, 'Pending') : 'Pending';
          if (!admin && db.prepare("SELECT 1 FROM appointments WHERE username=? AND status='Pending' AND archived=0").get(me)) throw new HttpError("You have a pending appointment. Cancel it to appoint again.",409);
          const queue = db.prepare('SELECT MAX(n)+1 q FROM (SELECT COALESCE(MAX(queue_no),0) n FROM appointments WHERE appt_date=? AND service=? UNION ALL SELECT COALESCE(MAX(number),0) n FROM queue_tickets WHERE date=? AND service=?)').get(date, clip(row.service, 80), date, clip(row.service, 80)).q;
          db.prepare('INSERT INTO appointments (id,queue_no,username,resident,service,appt_date,status,notes) VALUES (?,?,?,?,?,?,?,?)')
            .run(id, queue, admin ? clip(row.username || me, 50) : me, clip(row.resident || user.fullName, 120), clip(row.service, 80), date, initialStatus, clip(row.notes, 255));
          if (!admin) { notifyAdmins('New appointment request', 'A resident has requested an appointment. Review it in Appointments and Queue.', 'appointment'); notify(me, 'Appointment Successfully Submitted!', 'Your appointment request has been successfully submitted. Please wait for confirmation from the barangay healthcare team. Thank you for choosing BarangayCare!', 'appointment-success'); }
        }
      } else {
        if (old) { /* Existing incident status is managed through dedicated actions only. */ }
        else if (clip(row.reporter, 120)) {
          if (!clip(row.type,60)||!clip(row.location,160)||!clip(row.details,2000)||!clip(row.contactName,120)||!clip(row.relationship,80)||!/^\d{11}$/.test(String(row.phone||''))) throw new HttpError('Please complete the incident and contact information with a valid 11-digit phone number.');
          db.prepare('INSERT INTO emergencies (id,username,reporter,type,location,priority,details,status,reported_at,contact_name,relationship,phone) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(id, me, clip(row.reporter, 120), clip(row.type, 60), clip(row.location, 160), oneOf(row.priority, ['Normal', 'High', 'Urgent'], 'Normal'), clip(row.details, 2000), 'Recorded', new Date().toISOString(),clip(row.contactName,120),clip(row.relationship,80),String(row.phone));
          if (!admin) { notifyAdmins('New emergency report', 'A resident has submitted an emergency report. Review it in Emergency Response.', 'emergency'); notify(me, 'Emergency Report Successfully Submitted!', 'Thank you for reporting this incident. Your report has been successfully received and will be forwarded to the barangay response team for urgent review. If immediate assistance is needed, please contact emergency services directly.', 'emergency-success'); }
        }
      }
    }
    if (admin && key !== 'appointments' && key !== 'emergencies') for (const id of existing.keys()) if (!seen.has(id)) db.prepare(`DELETE FROM ${key} WHERE id=?`).run(id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const queueApi = require('./queue-server')(db, notify, HttpError);
db.exec('BEGIN IMMEDIATE');
try { for (const a of db.prepare("SELECT * FROM appointments WHERE status='Pending' AND queue_no<=0 ORDER BY id").all()) { const q=db.prepare('SELECT MAX(n)+1 q FROM (SELECT COALESCE(MAX(queue_no),0) n FROM appointments WHERE appt_date=? AND service=? UNION ALL SELECT COALESCE(MAX(number),0) n FROM queue_tickets WHERE date=? AND service=?)').get(a.appt_date,a.service,a.appt_date,a.service).q; db.prepare('UPDATE appointments SET queue_no=? WHERE id=?').run(q,a.id); } db.exec('COMMIT'); } catch(e) { db.exec('ROLLBACK'); throw e; }
function handleApi(action, body, user, setUser) {
  if (action === 'quick-signup') {
    const full = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    if (!full || full.length > 120 || /[\x00-\x1f\x7f]/.test(full)) throw new HttpError('Enter a valid full name.');
    const username = 'quick_' + crypto.randomBytes(16).toString('hex');
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO users (username,password_hash,full_name,role) VALUES (?,?,?,?)').run(username, hashPw(crypto.randomBytes(32).toString('hex')), full, 'resident');
      db.prepare('INSERT INTO residents (id,username,name) VALUES (?,?,?)').run(newId(), username, full);
      db.prepare('INSERT INTO quick_accounts(username) VALUES (?)').run(username);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { user: setUser({ username, fullName: full, role: 'resident', quick: true }) };
  }
  if (action === 'login') {
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(clip(body.username, 50));
    if (!u) { const w = db.prepare('SELECT * FROM bhw_accounts WHERE username=?').get(clip(body.username, 50)); if (w?.active && checkPw(String(body.password || ''), w.password_hash)) return { user: setUser({ username: w.username, fullName: w.full_name, role: 'bhw', version: w.version }) }; }
    if (!u || !checkPw(String(body.password || ''), u.password_hash)) throw new HttpError('Incorrect username or password. Please try again.', 401);
    return { user: setUser({ username: u.username, fullName: u.full_name, role: u.role }) };
  }
  if (action === 'register') {
    const username = clip(body.username, 50), full = clip(body.fullName, 120), pass = String(body.password || '');
    if (username.length < 3) throw new HttpError('Username must be at least 3 characters.');
    if (pass.length < 6) throw new HttpError('Password must be at least 6 characters.');
    if (!full) throw new HttpError('Please enter your full name.');
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username) || db.prepare('SELECT 1 FROM bhw_accounts WHERE username=?').get(username)) throw new HttpError('That username is already taken.');
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO users (username,password_hash,full_name,role) VALUES (?,?,?,?)').run(username, hashPw(pass), full, 'resident');
      db.prepare('INSERT INTO residents (id,username,name) VALUES (?,?,?)').run(newId(), username, full);
      notify(username, 'Welcome to BarangayCare!', "Thank you for joining BarangayCare! Your account has been successfully created. You can now access barangay healthcare services, schedule appointments, and stay updated with important announcements. Together, let's build a healthier and more connected community!", 'welcome');
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { user: setUser({ username, fullName: full, role: 'resident' }) };
  }
  if (action === 'logout') { setUser(null); return { ok: true }; }
  if (!user) throw new HttpError('Not signed in.', 401);
  if (action === 'admin-analytics') { if (user.role !== 'admin') throw new HttpError('Forbidden', 403); return require('./admin-analytics')(db, body.period); }
  if (user.role === 'bhw') {
    const w = db.prepare('SELECT * FROM bhw_accounts WHERE username=?').get(user.username);
    if (!w?.active || w.version !== user.version) throw new HttpError('Account access changed. Sign in again.', 401);
    const services = JSON.parse(w.services);
    if (action === 'me') return { user: { username: w.username, fullName: w.full_name, role: 'bhw' } };
    if (['queue-state', 'queue-action'].includes(action)) return queueApi(action, body, { ...user, services });
    if (action === 'announcements') return { rows: db.prepare('SELECT * FROM announcements WHERE published_at IS NOT NULL ORDER BY published_at DESC').all() };
    if (action === 'bhw-work') return { name: w.full_name, services, activity: db.prepare('SELECT action,target,created_at FROM bhw_audit WHERE actor=? ORDER BY id DESC LIMIT 30').all(w.username), queueActivity: db.prepare('SELECT action,ticket,created_at FROM queue_history WHERE actor=? ORDER BY id DESC LIMIT 30').all(w.username), appointments: db.prepare('SELECT id,resident,service,appt_date,status,queue_no FROM appointments WHERE archived=0 ORDER BY appt_date DESC').all().filter(a => services.includes(a.service)), emergencies: db.prepare('SELECT e.id,e.reporter,e.type,e.location,e.priority,e.details,e.status,e.reported_at,e.solved_at,e.solved_by FROM emergencies e JOIN bhw_emergencies b ON b.emergency_id=e.id WHERE b.username=?').all(w.username) };
    if (action === 'bhw-approve' || action === 'bhw-reject' || action === 'bhw-emergency-status') {
      db.exec('BEGIN IMMEDIATE'); try {
        if (action === 'bhw-approve' || action === 'bhw-reject') {
          const a = db.prepare('SELECT * FROM appointments WHERE id=?').get(Number(body.id)); if (!a || a.archived || !services.includes(a.service) || a.status !== 'Pending') throw new HttpError('Appointment unavailable or unauthorized.', 403);
          if (action === 'bhw-reject') { const reason = clip(body.reason, 500); if (!reason) throw new HttpError('Reason required.'); db.prepare("UPDATE appointments SET status='Rejected' WHERE id=?").run(a.id); notify(a.username, 'Appointment rejected', reason, 'appointment'); } else {
            const q = a.queue_no > 0 ? a.queue_no : db.prepare('SELECT MAX(n)+1 q FROM (SELECT COALESCE(MAX(queue_no),0) n FROM appointments WHERE appt_date=? AND service=? UNION ALL SELECT COALESCE(MAX(number),0) n FROM queue_tickets WHERE date=? AND service=?)').get(a.appt_date, a.service, a.appt_date, a.service).q;
            db.prepare("UPDATE appointments SET status='Approved',queue_no=? WHERE id=?").run(q, a.id); notify(a.username, 'Appointment approved', `Your ${a.service} appointment is approved. Your queue ticket is ${q}.`, 'appointment');
          }
        } else { if (!db.prepare('SELECT 1 FROM bhw_emergencies WHERE username=? AND emergency_id=?').get(w.username, Number(body.id))) throw new HttpError('Forbidden', 403); if (!['In progress', 'Resolved'].includes(body.status) || body.status === 'Resolved' && body.confirmed !== true) throw new HttpError('Confirm resolution.'); const e = db.prepare('SELECT * FROM emergencies WHERE id=?').get(Number(body.id)); if (!e || e.status === 'Resolved' || e.status === body.status) throw new HttpError('Report status already changed.', 409); db.prepare('UPDATE emergencies SET status=?,solved_at=?,solved_by=? WHERE id=?').run(body.status,body.status==='Resolved'?new Date().toISOString():null,body.status==='Resolved'?w.username:null,e.id); notify(e.username, 'Emergency response update', body.status === 'Resolved' ? 'Your report has been marked solved by the authorized healthcare team.' : 'Your report is being coordinated by the barangay healthcare team.', 'emergency'); }
        db.prepare('INSERT INTO bhw_audit(actor,action,target) VALUES(?,?,?)').run(w.username, action, String(body.id)); db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; } if (action === 'bhw-approve') queueApi('queue-sync', {}, user); return { ok: true };
    }
    if (action === 'bhw-password') { if (!checkPw(String(body.current || ''), w.password_hash) || typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 128) throw new HttpError('Check current password and use 8–128 characters.'); db.prepare('UPDATE bhw_accounts SET password_hash=?,version=version+1 WHERE username=?').run(hashPw(body.password), w.username); setUser(null); return { ok: true }; }
    throw new HttpError('Forbidden', 403);
  }
  if (action === 'emergency-record') {
    if(user.role!=='admin') throw new HttpError('Forbidden',403);
    const result=db.prepare("UPDATE emergencies SET admin_recorded_at=?,admin_recorded_by=? WHERE id=? AND status='Resolved' AND admin_recorded_at IS NULL").run(new Date().toISOString(),user.username,Number(body.id));
    if(!result.changes) throw new HttpError('Incident is not solved or already recorded.',409);
    return {ok:true};
  }
  if (action === 'emergency-action') {
    if (user.role !== 'admin') throw new HttpError('Forbidden',403);
    const id=Number(body.id), workers=body.workers, status=body.status, verification=body.verification;
    if (!Array.isArray(workers) || new Set(workers).size!==workers.length || !['Recorded','In progress'].includes(status) || !['Unverified','Verified','Not verified'].includes(verification)) throw new HttpError('Invalid action.');
    db.exec('BEGIN IMMEDIATE'); try {
      const incident=db.prepare('SELECT * FROM emergencies WHERE id=?').get(id); if(!incident) throw new HttpError('Report not found.',404); if(incident.status==='Resolved') throw new HttpError('Solved incident is read-only.',409);
      for(const worker of workers) if(!db.prepare('SELECT 1 FROM bhw_accounts WHERE username=? AND active=1').get(worker)) throw new HttpError('Select active workers only.');
      if(status==='In progress' && !workers.length) throw new HttpError('Select at least one health worker.');
      db.prepare('DELETE FROM bhw_emergencies WHERE emergency_id=?').run(id);
      for(const worker of workers) db.prepare('INSERT INTO bhw_emergencies(username,emergency_id) VALUES(?,?)').run(worker,id);
      db.prepare('UPDATE emergencies SET status=? WHERE id=?').run(status,id);
      db.prepare('INSERT INTO emergency_actions(emergency_id,actor,verification,status,workers) VALUES(?,?,?,?,?)').run(id,user.username,verification,status,JSON.stringify(workers));
      if(status!==incident.status) notify(incident.username,'Emergency response update','Your incident status is now '+status+'.','emergency');
      db.exec('COMMIT');
    } catch(e){db.exec('ROLLBACK');throw e;}
    return {ok:true};
  }
  if (action.startsWith('bhw-')) {
    if (user.role !== 'admin') throw new HttpError('Forbidden', 403);
    if (action === 'bhw-list') return { services: bhwServices, workers: db.prepare('SELECT username,full_name,services,active,(SELECT MIN(created_at) FROM bhw_audit WHERE action=\'create-worker\' AND target=bhw_accounts.username) AS date_added FROM bhw_accounts ORDER BY date_added DESC,full_name').all().map(w => ({ ...w, services: JSON.parse(w.services) })), emergencies: db.prepare('SELECT id,type,status FROM emergencies ORDER BY id DESC').all(), assignments: db.prepare('SELECT * FROM bhw_emergencies').all() };
    if (action === 'bhw-save') {
      const username = clip(body.username, 50), name = clip(body.fullName, 120), services = body.services, password = body.password; const old = db.prepare('SELECT * FROM bhw_accounts WHERE username=?').get(username);
      if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(username) || /^quick_/i.test(username) || !name || !Array.isArray(services) || !services.length || services.some(x => !bhwServices.includes(x)) || typeof body.active !== 'boolean') throw new HttpError('Invalid account information.');
      if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) throw new HttpError('Username already used.', 409);
      if (Boolean(old) !== Boolean(body.edit)) throw new HttpError('Account already exists or was not found.', 409);
      if ((!old || password) && (typeof password !== 'string' || password.length < 8 || password.length > 128)) throw new HttpError('Password must contain 8–128 characters.');
      db.exec('BEGIN IMMEDIATE'); try { if (old) db.prepare('UPDATE bhw_accounts SET full_name=?,services=?,active=?,password_hash=?,version=version+1 WHERE username=?').run(name, JSON.stringify([...new Set(services)]), +body.active, password ? hashPw(password) : old.password_hash, username); else db.prepare('INSERT INTO bhw_accounts(username,full_name,services,active,password_hash) VALUES(?,?,?,?,?)').run(username, name, JSON.stringify([...new Set(services)]), +body.active, hashPw(password)); db.prepare('INSERT INTO bhw_audit(actor,action,target) VALUES(?,?,?)').run(user.username, old ? 'update-worker' : 'create-worker', username); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } return { ok: true };
    }
    if (action === 'bhw-assign-emergency') { db.exec('BEGIN IMMEDIATE'); try { if(db.prepare('SELECT status FROM emergencies WHERE id=?').get(Number(body.id))?.status==='Resolved') throw new HttpError('Solved incident is read-only.',409); if (body.assigned === true) db.prepare('INSERT OR IGNORE INTO bhw_emergencies VALUES(?,?)').run(body.username, Number(body.id)); else db.prepare('DELETE FROM bhw_emergencies WHERE username=? AND emergency_id=?').run(body.username, Number(body.id)); db.prepare('INSERT INTO bhw_audit(actor,action,target) VALUES(?,?,?)').run(user.username, 'emergency-assignment', String(body.username) + ':' + String(body.id)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } return { ok: true }; }
    throw new HttpError('Unknown action', 404);
  }
  if (action === 'announcements') {
    const rows = db.prepare(user.role === 'admin' ? 'SELECT * FROM announcements ORDER BY COALESCE(published_at,updated_at) DESC,id DESC' : 'SELECT * FROM announcements WHERE published_at IS NOT NULL ORDER BY published_at DESC,id DESC').all();
    return { rows, unread: user.role === 'resident' ? db.prepare('SELECT COUNT(*) AS n FROM announcements a LEFT JOIN announcement_reads r ON r.announcement_id=a.id AND r.username=? WHERE a.published_at IS NOT NULL AND (r.revision IS NULL OR r.revision<a.revision)').get(user.username).n : 0 };
  }
  if (action === 'announcement-read') {
    if (user.role !== 'resident') throw new HttpError('Forbidden', 403);
    if (!Array.isArray(body.items) || body.items.length > 10000) throw new HttpError('Invalid items');
    const read = db.prepare('INSERT INTO announcement_reads(username,announcement_id,revision) SELECT ?,id,revision FROM announcements WHERE id=? AND revision=? AND published_at IS NOT NULL ON CONFLICT(username,announcement_id) DO UPDATE SET revision=excluded.revision');
    db.exec('BEGIN'); try { for (const item of body.items) read.run(user.username, Number(item.id), Number(item.revision)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } return { ok: true };
  }
  if (action === 'announcement-save' || action === 'announcement-unpublish') {
    if (user.role !== 'admin') throw new HttpError('Forbidden', 403);
    const id = Number(body.id || 0); if (!Number.isSafeInteger(id) || id < 0) throw new HttpError('Invalid announcement');
    if (action === 'announcement-unpublish') { if (!db.prepare('UPDATE announcements SET published_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(id).changes) throw new HttpError('Not found', 404); return { ok: true }; }
    const field = (key, max) => { const v = body[key] ?? ''; if (typeof v !== 'string' || v.length > max) throw new HttpError('Invalid ' + key); return v.trim(); };
    const title = field('title', 160), description = field('description', 10000), schedule = field('schedule', 200), service = field('service', 120), category = field('category', 80) || 'Community update', imageInput = field('image_url', 500); let image = imageInput;
    if (body.image_data) { const m = typeof body.image_data === 'string' && body.image_data.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/); if (!m) throw new HttpError('Please select a JPG, PNG, or WEBP image.'); const bytes = Buffer.from(m[2], 'base64'); if (bytes.length > 5 * 1024 * 1024) throw new HttpError('Image exceeds 5 MB.'); const type = m[1]; const valid = type === 'png' ? bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) && bytes.toString('ascii', 12, 16) === 'IHDR' : type === 'jpeg' ? bytes.length > 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[bytes.length - 2] === 255 && bytes[bytes.length - 1] === 217 : bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.readUInt32LE(4) + 8 === bytes.length; if (!valid) throw new HttpError('Invalid image content.'); const key = crypto.randomBytes(24).toString('hex'); db.prepare('INSERT INTO announcement_images VALUES(?,?,?)').run(key, 'image/' + type, bytes); image = '/announcement-image/' + key; }
    if (!title || !description) throw new HttpError('Title and description are required.');
    if (image && !/^https:\/\/[^\s]+$/i.test(image) && !(/^\/announcement-image\/[a-f0-9]{48}$/.test(image) && db.prepare('SELECT 1 FROM announcement_images WHERE id=?').get(image.split('/').pop()))) throw new HttpError('Image must use an HTTPS URL.');
    if (!['draft', 'publish'].includes(body.status)) throw new HttpError('Invalid status');
    const published = body.status === 'publish' ? new Date().toISOString() : null;
    if (id) { if (!db.prepare('UPDATE announcements SET title=?,description=?,schedule=?,service=?,category=?,image_url=?,published_at=?,updated_at=CURRENT_TIMESTAMP,revision=revision+1 WHERE id=?').run(title, description, schedule, service, category, image, published, id).changes) throw new HttpError('Not found', 404); }
    else db.prepare('INSERT INTO announcements(title,description,schedule,service,category,image_url,published_at) VALUES(?,?,?,?,?,?,?)').run(title, description, schedule, service, category, image, published);
    return { ok: true };
  }
  if (action === 'resident-password') {
    if (user.role !== 'resident' || db.prepare('SELECT 1 FROM quick_accounts WHERE username=?').get(user.username)) throw new HttpError('Complete your resident account first.', 403);
    const now = Date.now(); for (const [k, v] of passwordLimits) if (now - v.start >= 900000) passwordLimits.delete(k);
    const limit = passwordLimits.get(user.username) || { start: now, count: 0 }; if (limit.count >= 5) throw new HttpError('Too many attempts. Try again in 15 minutes.', 429); limit.count++; passwordLimits.set(user.username, limit);
    const { current, password, confirmPassword } = body;
    if (typeof current !== 'string' || !current || current.length > 1024 || typeof password !== 'string' || password.length < 6 || password.length > 128) throw new HttpError('Enter your current password and a new password of 6–128 characters.');
    if (password !== confirmPassword) throw new HttpError('Your new passwords do not match.');
    const account = db.prepare("SELECT password_hash FROM users WHERE username=? AND role='resident'").get(user.username);
    if (!account || !checkPw(current, account.password_hash)) throw new HttpError('Your current password is incorrect.', 403);
    if (current === password) throw new HttpError('Your new password must be different from your current password.');
    db.prepare("UPDATE users SET password_hash=? WHERE username=? AND role='resident'").run(hashPw(password), user.username);
    for (const [key, session] of sessions) if (session.username === user.username && session.role === 'resident') sessions.delete(key);
    passwordLimits.delete(user.username); return { user: setUser(user) };
  }
  if (action === 'complete-account') {
    if (user.role !== 'resident' || !db.prepare('SELECT 1 FROM quick_accounts WHERE username=?').get(user.username)) throw new HttpError('Only incomplete resident accounts can use this action.', 403);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = body.password;
    if (!/^[a-zA-Z0-9_.-]{3,50}$/.test(username) || /^quick_/i.test(username)) throw new HttpError('Choose a username of 3–50 letters, numbers, dots, underscores or hyphens.');
    if (typeof password !== 'string' || password.length < 8 || password.length > 128 || password !== body.confirmPassword) throw new HttpError('Use 8–128 characters and make sure passwords match.');
    const old = user.username;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username) || db.prepare('SELECT 1 FROM bhw_accounts WHERE username=?').get(username)) throw new HttpError('That username is already taken.', 409);
      db.prepare('DELETE FROM quick_accounts WHERE username=?').run(old);
      db.prepare('UPDATE users SET username=?,password_hash=? WHERE username=?').run(username, hashPw(password), old);
      for (const table of ['appointments', 'emergencies', 'notifications', 'queue_tickets']) db.prepare(`UPDATE ${table} SET username=? WHERE username=?`).run(username, old);
      db.prepare('UPDATE queue_history SET actor=? WHERE actor=?').run(username, old);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    for (const [token, session] of sessions) if (session.username === old) sessions.delete(token);
    return { user: setUser({ username, fullName: user.fullName, role: 'resident' }) };
  }
  if (['queue-state', 'queue-action', 'queue-ack'].includes(action)) return queueApi(action, body, user);
  if (action === 'me') return { user };
  const admin = user.role === 'admin';
  if (action === 'load') return { data: Object.fromEntries(KEYS.map(k => [k, visible(k, admin, user.username).map(toClient[k])])) };
  if (action === 'notifications') {
    const rows = db.prepare('SELECT * FROM notifications WHERE username=? ORDER BY id DESC').all(user.username);
    return { notifications: rows.map(n => ({ id: n.id, title: n.title, message: n.message, kind: n.kind, read: !!n.read_at, createdAt: n.created_at })) };
  }
  if (action === 'claim-notification-popups') {
    const dashboard = body.dashboard === true && user.role === 'resident';
    db.exec('BEGIN IMMEDIATE');
    try {
      const rows = db.prepare("SELECT * FROM notifications WHERE username=? AND popup_at IS NULL AND kind!='queue-turn' AND (kind!='welcome' OR ?=1) ORDER BY id LIMIT 3").all(user.username, dashboard ? 1 : 0);
      for (const n of rows) db.prepare('UPDATE notifications SET popup_at=CURRENT_TIMESTAMP WHERE id=? AND username=?').run(n.id, user.username);
      db.exec('COMMIT');
      return { notifications: rows.map(n => ({ id: n.id, title: n.title, message: n.message, kind: n.kind, createdAt: n.created_at })) };
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  if (action === 'random-notification') {
    const pending = db.prepare("SELECT 1 FROM notifications WHERE username=? AND popup_at IS NULL AND kind!='queue-turn' LIMIT 1").get(user.username);
    return { notification: reminderTick(user, body.active === true, !!pending || body.important === true) };
  }
  if (action === 'read-notifications') { db.prepare('UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE username=? AND read_at IS NULL').run(user.username); return { ok: true }; }
  if (action === 'move-appointment') {
    if(user.role !== 'admin') throw new HttpError('Forbidden',403);
    const result=db.prepare('UPDATE appointments SET archived=1 WHERE id=?').run(Number(body.id));
    if(!result.changes) throw new HttpError('Appointment not found.',404);
    queueApi('queue-sync',{},user); return {ok:true};
  }
  if (action === 'save') {
    if (!KEYS.includes(body.key) || !Array.isArray(body.rows)) throw new HttpError('Bad request.');
    try { saveRows(body.key, body.rows, user); if (body.key === 'appointments') queueApi('queue-sync', {}, user); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError('Could not save: ' + e.message, 500); }
    return { rows: visible(body.key, admin, user.username).map(toClient[body.key]) };
  }
  throw new HttpError('Unknown action.', 404);
}

// ---------- web server ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain' };
const BLOCKED = ['/database', '/server.js', '/queue-server.js', '/start.bat', '/node_modules'];

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const cookies = Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p[0]));
  const token = cookies.bc_session;
  if (/^\/announcement-image\/[a-f0-9]{48}$/.test(url.pathname)) { const key = url.pathname.split('/').pop(); const u = sessions.get(token); const allowed = db.prepare('SELECT 1 FROM announcements WHERE image_url=? AND published_at IS NOT NULL').get(url.pathname) || u?.role === 'admin'; const img = allowed && db.prepare('SELECT mime,bytes FROM announcement_images WHERE id=?').get(key); if (!img) { res.writeHead(404); return res.end('Not found'); } res.writeHead(200, { 'Content-Type': img.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }); return res.end(img.bytes); }
  if (url.pathname === '/api') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > (url.searchParams.get('action') === 'announcement-save' ? 7500000 : 2000000)) { res.writeHead(413, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Request too large.' })); req.destroy(); } });
    req.on('end', () => {
      const send = (code, obj, extra = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...extra }); res.end(JSON.stringify(obj)); };
      let cookieHeader;
      const setUser = u => {
        if (token) sessions.delete(token);
        if (!u) { cookieHeader = 'bc_session=; Path=/; Max-Age=0'; return null; }
        const t = crypto.randomBytes(24).toString('hex'); sessions.set(t, u);
        cookieHeader = `bc_session=${t}; Path=/; HttpOnly; SameSite=Lax`; return u;
      };
      try {
        const body = raw ? JSON.parse(raw) : {};
        const action = url.searchParams.get('action');
        if ((action === 'resident-password' || action === 'complete-account' || action?.startsWith('announcement') || action?.startsWith('bhw-')) && (req.method !== 'POST' || !String(req.headers['content-type'] || '').startsWith('application/json'))) throw new HttpError('JSON POST required.', 405);
        if (action === 'quick-signup') {
          if (req.method !== 'POST') throw new HttpError('POST required.', 405);
          const now = Date.now(), ip = req.socket.remoteAddress;
          for (const [key, value] of quickLimits) if (now - value.start >= 3600000) quickLimits.delete(key);
          const limit = quickLimits.get(ip) || { start: now, count: 0 };
          if (limit.count >= 5) throw new HttpError('Too many Quick Sign-Up attempts. Try again later.', 429);
          limit.count++; quickLimits.set(ip, limit);
          if (sessions.has(token)) throw new HttpError('Sign out before creating another account.', 409);
        }
        const out = handleApi(action, body, sessions.get(token), setUser);
        send(200, out, cookieHeader ? { 'Set-Cookie': cookieHeader } : {});
      } catch (e) { send(e.code || 400, { error: e.code ? e.message : 'Bad request.' }); }
    });
    return;
  }
  let p = decodeURIComponent(url.pathname); if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT) || BLOCKED.some(b => p.toLowerCase().startsWith(b))) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' }); res.end(data);
  });
}).listen(PORT, '0.0.0.0', () => console.log(`BarangayCare is running on port ${PORT}\nDatabase file: ${DB_FILE}\n(press Ctrl+C to stop)`));