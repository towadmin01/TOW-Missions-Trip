/**
 * TOW Missions Trip – Google Apps Script backend
 * ------------------------------------------------
 * SETUP (one time, about 10 minutes)
 * 1. Open the Google Sheet that receives the Missions Trip Registration Form responses.
 * 2. Extensions > Apps Script. Delete any sample code, paste this whole file, click Save.
 * 3. Change CONFIG below: REG_SHEET must match your form responses tab name exactly,
 *    and set your own ADMIN_PASSWORD (8+ characters).
 * 4. Choose "setup" in the function menu at the top and click Run. Approve the permissions.
 *    This adds the app's tabs and your first admin account. It changes no existing answers;
 *    it only adds 5 columns at the right of the responses tab (Record ID, Trip Code,
 *    Status, Ministry Role, Group).
 * 5. Deploy > New deployment > type "Web app".
 *      Execute as: Me      Who has access: Anyone
 *    Copy the Web app URL into BACKEND_URL near the top of tow-missions.html.
 *    ("Anyone" only lets the page reach this script. Every request still needs a valid sign-in,
 *    and the Sheet itself stays private.)
 * 6. After any later change to this code: Deploy > Manage deployments > Edit > Version: New version.
 *
 * Access: Admin = everything (users, deleting participants). Accounts = every trip.
 * PIC = only the trips ticked for them in Admin > Users > Access ("Can edit" or "View only").
 * The Users tab keeps this in the Trips and Access columns; the rules are checked here, not just in the app.
 *
 * Reminders: setup also adds a daily 8am trigger that emails PICs (who have an Email in the Users tab) about steps due soon or overdue.
 * Reading text from itinerary photos/PDFs: in Apps Script click Services (+) > Drive API > Add. Uploaded files go to
 * a "TOW Missions Files" folder in this Google account's Drive, one sub-folder per trip.
 * Grammar: works free (LanguageTool). Optional: for better rewriting, grammar correction can use Claude. Add a Script Property named ANTHROPIC_API_KEY
 * (Project Settings > Script properties). Translation works without it, using Google Translate.
 */
const CONFIG = {
  REG_SHEET: 'Form Responses 1',
  ADMIN_ID: 'admin',
  ADMIN_NAME: 'Church Admin',
  ADMIN_PASSWORD: 'ChangeMe-2026',
  SESSION_HOURS: 6,
  MAX_FAILED_LOGINS: 5,
  RESPONSE_FONT: 'Calibri', RESPONSE_SIZE: 11,   // format of new rows in the form responses tab
  DEST_QUESTION: '',   // optional: the exact heading of your form's destination question, if it isn't "Destination"
  EMAIL_PICS: false,   // true = also email PICs their reminders (reminders are now sent by WhatsApp from the app)
  ADMIN_DIGEST: true,   // true = one short email to Admins on days when there are WhatsApp reminders to send
  BACKUP_FOLDER: 'TOW Missions Backups',   // Drive folder for the weekly backups (made automatically)
  BACKUP_KEEP_DAYS: 60                     // backups older than this are moved to the Drive bin (about 2 months = 8-9 files)
};

const TABS = {
  trips: { sheet: 'Trips', key: 'id', cols: [['id','Trip Code'],['dest','Destination'],['country','Country'],['overseas','Overseas'],['start','Start Date'],['end','End Date'],['fee','Trip Fee (RM)'],['deposit','Deposit (RM)'],['pic','PIC'],['apic','Assistant PIC'],['mealMode','Meal Mode'],['mealB','Breakfast Allowance (RM)'],['mealL','Lunch Allowance (RM)'],['mealD','Dinner Allowance (RM)'],['media','Media Folder Link'],['status','Status'],['cancelReason','Cancel Reason'],['depositDue','Deposit Due'],['closeDate','Registration Closes'],['fullDue','Full Payment Due'],['contacts','Activity Contacts (app data)'],['budget','Budget Lines (app data)'],['budgetPax','Budget Participants'],['surplusAmt','Surplus Amount (RM)'],['surplusPax','Surplus Shared By'],['mediaFinal','Final Media Folder'],['tKey','Treasurer Link Key'],['tLinks','Treasurer Links (app data)'],['closed','Closed'],['closedAt','Closed On'],['plan','Planning (app data)'],['formCode','Google Form Choice']] },
  ledger: { sheet: 'Finance', key: 'id', cols: [['id','Entry ID'],['trip','Trip Code'],['date','Date'],['dir','In / Out'],['cat','Category'],['desc','Description'],['amount','Amount (RM)'],['pid','Participant Record ID'],['paidBy','Paid By'],['status','Status'],['ref','Reference'],['receipt','Receipt Link'],['source','Source'],['enteredBy','Entered By'],['split','Shared By'],['added','Added On'],['changedBy','Last Changed By'],['changed','Last Changed On']] },
  withdrawals: { sheet: 'Withdrawals', key: 'id', cols: [['id','Withdrawal ID'],['trip','Trip Code'],['pid','Participant Record ID'],['date','Date Notified'],['scenario','Scenario'],['comp','Compassionate'],['reason','Reason'],['paid','Amount Paid (RM)'],['nonrec','Non-recoverable (RM)'],['fee','Planning Fee (RM)'],['choice','Choice'],['status','Status'],['posted','Added to Finance'],['adj','Adjustments']] },
  archive: { sheet: 'Past Years', key: 'y', cols: [['y','Year'],['trips','Trips'],['pax','People Sent'],['dest','Destinations'],['funds','Funds (RM)']] },
  reports: { sheet: 'Reports', key: 'trip', cols: [['trip','Trip Code'],['summary','Trip Summary'],['activities','Ministry Activities'],['impact','Impact / Outcomes'],['resources','Resources Used'],['followup','Follow-up Needed'],['challenges','Challenges'],['lessons','Key Lessons'],['suggestions','Suggestions'],['reflections','Reflections'],['mediaPic','Media PIC'],['mediaMethod','Submission Method'],['prepared','Prepared By'],['role','Role / Position'],['submitted','Date Submitted']] },
  workflow: { sheet: 'Workflow', key: 'trip', cols: [['trip','Trip Code'],['check','Checklist (app data)'],['due','Due Dates (app data)'],['prog','Progress (app data)']] },
  teams: { sheet: 'Teams', key: 'trip', cols: [['trip','Trip Code'],['teams','Groups (app data)']] },
  settings: { sheet: 'Settings', key: 'key', cols: [['key','Key'],['value','Value']] }
};

// Registration fields: app key -> column title (used when a column has to be added)
const REG_COLS = [['id','Record ID'],['trip','Trip Code'],['status','Status'],['role','Ministry Role'],['group','Group'],
  ['regDate','Timestamp'],['service','Church Service'],['gender','Gender'],['name','Full Name (as per IC)'],['ic','IC Number'],['dob','Date of Birth'],
  ['mobile','Mobile Number'],['email','Email Address'],['passport','Passport Number'],['passportExp','Passport Expiry'],['visa','Visa Information'],
  ['ecName','Emergency Contact Name'],['ecRel','Relationship'],['ecPhone','Contact Number'],['medical','Any Medical Conditions / Allergies'],
  ['medDetail','Please specify'],['meds','Medications'],['doctor',"Doctor's Name"],['doctorPhone',"Doctor's Phone"],['immun','Immunizations'],
  ['insurer','Insurance Provider'],['policy','Policy Number'],['skills','Relevant Skills'],['diet','Dietary Restrictions']];
// Other header wordings the form may use (lowercase, letters/digits only)
const REG_ALIAS = { recordid:'id', tripcode:'trip', status:'status', ministryrole:'role', group:'group', timestamp:'regDate', registrationdate:'regDate',
  churchservice:'service', gender:'gender', fullnameasperic:'name', fullname:'name', icnumber:'ic', nricnumber:'ic', dateofbirth:'dob',
  mobilenumber:'mobile', emailaddress:'email', email:'email', passportnumber:'passport', passportexpiry:'passportExp', passportexpirydate:'passportExp',
  visainformation:'visa', visainformationifapplicable:'visa', emergencycontactname:'ecName', name:'ecName', relationship:'ecRel', emergencyrelationship:'ecRel',
  contactnumber:'ecPhone', emergencycontactnumber:'ecPhone', anymedicalconditionsallergies:'medical', medicalconditionsallergies:'medical',
  pleasespecify:'medDetail', medications:'meds', doctorsname:'doctor', doctorsphone:'doctorPhone', immunizations:'immun',
  insuranceprovider:'insurer', policynumber:'policy', travelhealthinsuranceprovider:'insurer', travelhealthinsurancepolicynumber:'policy', travelinsuranceprovider:'insurer', travelinsurancepolicynumber:'policy', relevantskills:'skills', dietaryrestrictions:'diet' };
const DATE_KEYS = ['start','end','date','submitted','regDate','dob','passportExp'];
// Keep these as text so Sheets does not drop leading zeros (phone numbers, IC, policy numbers)
const TEXT_KEYS = ['ic','mobile','ecPhone','doctorPhone','passport','policy','ref','id','pid','trip','group','added','changed'];
function cellVal_(k, v) {
  if (v !== null && typeof v === 'object') return JSON.stringify(v);
  if (typeof v === 'string' && TEXT_KEYS.indexOf(k) >= 0 && /^[0-9+]/.test(v)) return "'" + v;
  return v;
}

/* ---------------- names in proper case ---------------- */
const LOWER_ = ['bin','binti','bte','bt','a/l','a/p','s/o','d/o','al','van','de','der','da','dos'];
const NAME_KEYS = ['name','ecName','doctor'];
function properName_(v) {
  v = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (!v) return v;
  return v.split(' ').map((w, i) => {
    const l = w.toLowerCase();
    if (i > 0 && LOWER_.indexOf(l) >= 0) return l;
    return l.replace(/(^|[-'’(@.])([a-z\u00c0-\u024f])/g, (m, a, b) => a + b.toUpperCase());
  }).join(' ');
}
// Runs on every new form submission (installed by setup) and fixes name capitalisation in the sheet
// Calibri 11, left aligned, vertically centred, on the given rows of the responses tab
function formatRegRows_(sh, firstRow, numRows) {
  if (numRows < 1 || firstRow < 2) return;
  sh.getRange(firstRow, 1, numRows, Math.max(1, sh.getLastColumn()))
    .setFontFamily(CONFIG.RESPONSE_FONT).setFontSize(CONFIG.RESPONSE_SIZE)
    .setHorizontalAlignment('left').setVerticalAlignment('middle');
}
// Run once from the editor to apply the same format to every existing response
function formatAllResponses() {
  const { sh } = regSheet_();
  formatRegRows_(sh, 2, sh.getLastRow() - 1);
}
function onFormSubmitFix(e) {
  try {
    const { sh, map } = regSheet_();
    const row = e && e.range ? e.range.getRow() : sh.getLastRow();
    try { formatRegRows_(sh, row, 1); } catch (f) {}
    NAME_KEYS.forEach(k => {
      const c = sh.getRange(row, map[k] + 1), v = c.getValue(), nv = properName_(v);
      if (v && nv !== v) c.setValue(nv);
    });
  } catch (err) {}
}

/* ---------------- web entry points ---------------- */
function doGet() { return ContentService.createTextOutput('TOW Missions Trip API is running.'); }

function doPost(e) {
  let out;
  try {
    const req = JSON.parse(e.postData.contents);
    out = handle_(req);
  } catch (err) {
    out = { error: String(err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(req) {
  const a = req.action;
  if (a === 'login') return login_(req);
  if (a === 'tInfo') return tInfo_(req);
  if (a === 'tEntry') return tEntry_(req);
  if (a === 'tEdit') return tEdit_(req);
  if (a === 'rInfo') return rInfo_(req);
  if (a === 'rSave') return rSave_(req);
  const u = auth_(req.token);
  const isAdmin = u.role === 'Admin';
  switch (a) {
    case 'load': return loadAll_(u);
    case 'batch': if (!canEdit_(u)) throw new Error('Your access is view-only.'); return batch_(req.ops || [], u);
    case 'reveal': return reveal_(u, req);
    case 'log': addLog_(u.id, req.entry, req.target, req.ip, req.dev); return { ok: true };
    case 'ai': return ai_(req.task, req.text);
    case 'admin': if (!isAdmin) throw new Error('Admins only.'); return { users: users_().map(pub_), logs: logs_(500), backup: backupInfo_() };
    case 'backupNow': if (!isAdmin) throw new Error('Admins only.'); ensureBackupTrigger_(); weeklyBackup(); addLog_(u.id, 'Backed up now', ''); return { ok: true, backup: backupInfo_() };
    case 'archiveReports': if (!canEdit_(u)) throw new Error('Your access is view-only.'); if (!inScope_(u, req.trip)) throw new Error('You can only change trips assigned to you.'); return archiveReports_(u, req);
    case 'archiveFile': if (!inScope_(u, req.trip)) throw new Error('You can only open trips assigned to you.'); return archiveFile_(req);
    case 'upload': if (!canEdit_(u)) throw new Error('Your access is view-only.'); if (!inScope_(u, req.trip)) throw new Error('You can only change trips assigned to you.'); return upload_(u, req);
    case 'setaccess': if (!isAdmin) throw new Error('Admins only.'); return setAccess_(u, req);
    case 'adduser': if (!isAdmin) throw new Error('Admins only.'); return addUser_(u, req);
    case 'setpw': if (!isAdmin && req.id !== u.id) throw new Error('Admins only.'); return setPw_(u, req);
    case 'rmuser': if (!isAdmin) throw new Error('Admins only.'); return rmUser_(u, req);
  }
  throw new Error('Unknown action');
}

/* ---------------- users & sessions ---------------- */
function hash_(salt, pw) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pw, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}
const USER_HEAD = ['User ID','Name','Role','Salt','Password Hash','Created','Trips','Access','Email'];
function usersSheet_() {
  const sh = ensureSheet_('Users', USER_HEAD);
  if (sh.getLastColumn() < USER_HEAD.length) sh.getRange(1, 7, 1, 3).setValues([['Trips','Access','Email']]).setFontWeight('bold');
  return sh;
}
function users_() {
  return usersSheet_().getDataRange().getValues().slice(1).filter(r => r[0])
    .map(r => {
      let role = String(r[2] || '');
      // older 'Viewer' accounts become view-only PICs
      const access = role === 'Viewer' ? 'View' : (String(r[7] || '') === 'View' ? 'View' : 'Edit');
      if (['Admin','Accounts','PIC'].indexOf(role) < 0) role = 'PIC';
      const trips = String(r[6] || '').split(',').map(x => x.trim()).filter(String);
      return { id: String(r[0]), name: r[1], role, salt: r[3], hash: r[4], trips, access, email: String(r[8] || '').trim() };
    });
}
// Admin and Accounts see every trip; a PIC sees only the trips assigned to them
function fullAccess_(u) { return u.role === 'Admin' || u.role === 'Accounts'; }
function canEdit_(u) { return fullAccess_(u) || u.access === 'Edit'; }
function inScope_(u, trip) { return fullAccess_(u) || u.trips.indexOf(String(trip)) >= 0; }
function pub_(u) { return { id: u.id, name: u.name, role: u.role, trips: fullAccess_(u) ? [] : u.trips, access: fullAccess_(u) ? 'Edit' : u.access, email: u.email || '' }; }
const okEmail_ = e => { e = String(e || '').trim(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ''; };
function setAccess_(admin, req) {
  const role = ['Admin','Accounts','PIC'].indexOf(req.role) >= 0 ? req.role : 'PIC';
  const trips = (req.trips || []).map(String).filter(String);
  const access = req.access === 'View' ? 'View' : 'Edit';
  if (req.id === admin.id && role !== 'Admin') throw new Error('You cannot remove your own Admin role.');
  const sh = usersSheet_(), v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (String(v[i][0]) === req.id) {
    sh.getRange(i + 1, 3).setValue(role);
    sh.getRange(i + 1, 7, 1, 3).setValues([[role === 'PIC' ? trips.join(', ') : '', role === 'PIC' ? access : '', okEmail_(req.email)]]);
    addLog_(admin.id, 'Changed access', req.id + ': ' + role + (role === 'PIC' ? ' (' + access + ') ' + (trips.join(', ') || 'no trips') : ''));
    return { ok: true };
  }
  throw new Error('User not found.');
}
function login_(req) {
  const cache = CacheService.getScriptCache(), id = String(req.id || '').trim().toLowerCase(), fk = 'fail_' + id;
  const fails = +(cache.get(fk) || 0);
  if (fails >= CONFIG.MAX_FAILED_LOGINS) throw new Error('Too many wrong attempts. Try again in 15 minutes.');
  const u = users_().find(x => x.id.toLowerCase() === id);
  if (!u || hash_(u.salt, req.pw) !== u.hash) {
    cache.put(fk, String(fails + 1), 900);
    addLog_(req.id || '?', 'Failed sign-in', '', req.ip, req.dev);
    throw new Error('User ID or password is incorrect.');
  }
  cache.remove(fk);
  const token = Utilities.getUuid();
  cache.put('t_' + token, u.id, CONFIG.SESSION_HOURS * 3600);
  addLog_(u.id, 'Signed in', '', req.ip, req.dev);
  return { token, user: pub_(u), data: loadAll_(u) };
}
function auth_(token) {
  const id = token && CacheService.getScriptCache().get('t_' + token);
  if (!id) throw new Error('expired');
  const u = users_().find(x => x.id === id);
  if (!u) throw new Error('expired');
  return u;
}
function addUser_(admin, req) {
  if (!/^[a-zA-Z0-9._-]+$/.test(req.id || '')) throw new Error('User ID can use letters, numbers, dot, dash and underscore.');
  if (String(req.pw || '').length < 8) throw new Error('Password needs 8+ characters.');
  if (users_().some(x => x.id.toLowerCase() === req.id.toLowerCase())) throw new Error('That user ID already exists.');
  const salt = Utilities.getUuid();
  const role = ['Admin','Accounts','PIC'].indexOf(req.role) >= 0 ? req.role : 'PIC';
  const trips = role === 'PIC' ? (req.trips || []).map(String).filter(String).join(', ') : '';
  const access = role === 'PIC' ? (req.access === 'View' ? 'View' : 'Edit') : '';
  usersSheet_().appendRow([req.id, req.name, role, salt, hash_(salt, req.pw), new Date(), trips, access, okEmail_(req.email)]);
  addLog_(admin.id, 'Added user', req.id + ' (' + role + (trips ? ': ' + trips : '') + ')');
  return { ok: true };
}
function setPw_(admin, req) {
  if (String(req.pw || '').length < 8) throw new Error('Password needs 8+ characters.');
  const sh = usersSheet_(), v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (String(v[i][0]) === req.id) {
    const salt = Utilities.getUuid();
    sh.getRange(i + 1, 4, 1, 2).setValues([[salt, hash_(salt, req.pw)]]);
    addLog_(admin.id, 'Reset password', req.id);
    return { ok: true };
  }
  throw new Error('User not found.');
}
function rmUser_(admin, req) {
  if (req.id === admin.id) throw new Error('You cannot remove yourself.');
  const sh = usersSheet_(), v = sh.getDataRange().getValues();
  for (let i = v.length - 1; i >= 1; i--) if (String(v[i][0]) === req.id) { sh.deleteRow(i + 1); addLog_(admin.id, 'Removed user', req.id); return { ok: true }; }
  throw new Error('User not found.');
}

/* ---------------- access log ---------------- */
function logSheet_() { return ensureSheet_('Access Log', ['Time','User','Action','Record','IP Address','Device']); }
function addLog_(user, action, target, ip, dev) {
  logSheet_().appendRow([new Date(), user || '', action || '', target || '', ip || 'unavailable', dev || '']);
}
function logs_(n) {
  const sh = logSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  const start = Math.max(2, last - n + 1);
  return sh.getRange(start, 1, last - start + 1, 6).getValues().reverse()
    .map(r => ({ t: r[0] instanceof Date ? r[0].toISOString() : String(r[0]), user: r[1], action: r[2], target: r[3], ip: r[4], dev: r[5] }));
}

/* ---------------- sheet helpers ---------------- */
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function norm_(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
function tz_() { return ss_().getSpreadsheetTimeZone() || Session.getScriptTimeZone(); }
function out_(v, key) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  if (typeof v === 'boolean' || typeof v === 'number') return v;
  return v === null || v === undefined ? '' : String(v);
}
function same_(cell, val, key) {
  if (val !== null && typeof val === 'object') val = JSON.stringify(val);
  return String(out_(cell, key)) === String(val === null || val === undefined ? '' : val);
}
function ensureSheet_(name, headers) {
  let sh = ss_().getSheetByName(name);
  if (!sh) { sh = ss_().insertSheet(name); sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}
function tabSheet_(coll) {
  const t = TABS[coll];
  const sh = ensureSheet_(t.sheet, t.cols.map(c => c[1]));
  const head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(norm_);
  const map = {};
  t.cols.forEach(([k, label]) => {
    let i = head.indexOf(norm_(label));
    if (i < 0) { i = head.length; head.push(norm_(label)); sh.getRange(1, i + 1).setValue(label).setFontWeight('bold'); }
    map[k] = i;
  });
  return { sh, map, width: head.length };
}
// app settings saved from Admin (Settings tab, key "forms"): destq = form question holding the destination, advanceOnly = link only registrations sent before the trip starts
let APPSET_ = null, APPSET_T = 0;
function appSettings_() {
  if (APPSET_ && Date.now() - APPSET_T < 5000) return APPSET_;
  APPSET_ = {}; APPSET_T = Date.now();
  const sh = ss_().getSheetByName(TABS.settings.sheet);
  if (sh) sh.getDataRange().getValues().forEach(r => { if (String(r[0]) === 'forms') { try { APPSET_ = JSON.parse(r[1] || '{}') || {}; } catch (e) {} } });
  return APPSET_;
}
function regSheet_() {
  const sh = ss_().getSheetByName(CONFIG.REG_SHEET);
  if (!sh) throw new Error('Registration tab "' + CONFIG.REG_SHEET + '" not found. Check CONFIG.REG_SHEET.');
  const head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
  const map = {};
  let destCol = -1;
  // the form question that holds the trip choice: CONFIG.DEST_QUESTION if set, else "Destination", else a heading mentioning destination / missions trip
  const formHeads = head.filter(String).map(String);
  const want = norm_(appSettings_().destq || CONFIG.DEST_QUESTION || '');
  head.forEach((h, i) => { const n = norm_(h); if (destCol < 0 && want && n === want) destCol = i; });
  head.forEach((h, i) => { const n = norm_(h); if (destCol < 0 && n === 'destination') destCol = i; });
  head.forEach((h, i) => { const n = norm_(h); if (destCol < 0 && (n.indexOf('destination') >= 0 || /whichtrip|missiontrip|tripjoining|whichmission/.test(n)) && !/code|date|status|fee/.test(n)) destCol = i; });
  head.forEach((h, i) => {
    const n = norm_(h);
    const k = REG_ALIAS[n];
    if (k && map[k] === undefined) map[k] = i;
  });
  REG_COLS.forEach(([k, label]) => {
    if (map[k] === undefined) { const i = head.length; head.push(label); sh.getRange(1, i + 1).setValue(label).setFontWeight('bold'); map[k] = i; }
  });
  return { sh, map, destCol, width: head.length, formHeads, destQ: destCol >= 0 ? String(head[destCol]) : '' };
}
function rowsOf_(sh, width) {
  const last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, width).getValues();
}
function maskIC_(v) { v = String(v || ''); if (!v) return ''; return '******-**-' + v.replace(/\D/g, '').slice(-4); }
function maskPP_(v) { v = String(v || ''); if (!v) return ''; return v.slice(0, 1) + '•'.repeat(Math.max(3, v.length - 3)) + v.slice(-2); }

/* ---------------- load everything ---------------- */
function loadAll_(u) {
  // one read per tab: much faster than reading headers and rows separately
  const byName = {}; ss_().getSheets().forEach(sh => byName[sh.getName()] = sh);
  const res = {};
  Object.keys(TABS).forEach(c => {
    const t = TABS[c], sh = byName[t.sheet];
    const v = sh ? sh.getDataRange().getValues() : [];
    if (v.length < 2) { res[c] = []; return; }
    const head = v[0].map(norm_), idx = {};
    t.cols.forEach(([k, label]) => idx[k] = head.indexOf(norm_(label)));
    const ki = idx[t.key];
    res[c] = ki < 0 ? [] : v.slice(1).filter(r => r[ki] !== '').map(r => { const o = {}; t.cols.forEach(([k]) => o[k] = idx[k] >= 0 ? out_(r[idx[k]], k) : ''); return o; });
  });
  res.regs = loadRegs_(res.trips);
  if (!u || fullAccess_(u)) { const rs = regSheet_(); res.formHeads = rs.formHeads.filter(h => ['Record ID','Trip Code','Status','Ministry Role','Group'].indexOf(h) < 0); res.destQ = rs.destQ; }
  if (u && !fullAccess_(u)) {
    // PIC: only their assigned trips and everything that belongs to them
    res.trips = res.trips.filter(t => inScope_(u, t.id));
    ['regs','ledger','withdrawals','reports','workflow','teams'].forEach(c => res[c] = res[c].filter(x => inScope_(u, x.trip)));
    res.archive = [];
    res.settings = res.settings.filter(x => x.key === 'forms'); // the media archive link stays with Admin/Accounts
  }
  if (u) res.me = pub_(u);
  if (u && fullAccess_(u)) res.sheetUrl = ss_().getUrl();
  return res;
}
function loadRegs_(trips) {
  const { sh, map, destCol, width } = regSheet_();
  const rows = rowsOf_(sh, width), out = [], dirty = {};
  rows.forEach((r, i) => {
    if (!r[map.name] && !r[map.ic]) return;
    // give new form responses an ID, link them to a trip and fix name capitals (written back in bulk below)
    if (!r[map.id]) { r[map.id] = Utilities.getUuid().slice(0, 8); dirty.id = 1; }
    if (!r[map.trip] && destCol >= 0 && r[destCol]) {
      const t = matchTrip_(trips, r[destCol], r[map.regDate]);
      if (t) { r[map.trip] = t.id; dirty.trip = 1; }
    }
    NAME_KEYS.forEach(k => { const v = r[map[k]], nv = properName_(v); if (v && nv !== v) { r[map[k]] = nv; dirty[k] = 1; } });
    const o = {};
    REG_COLS.forEach(([k]) => o[k] = out_(r[map[k]], k));
    if (!o.status) o.status = 'Confirmed';
    o.id = String(o.id); o.ic = maskIC_(o.ic); o.passport = maskPP_(o.passport);
    if (!o.trip) o.trip = 'UNMATCHED';
    o.destAnswer = destCol >= 0 ? String(r[destCol] || '') : '';
    out.push(o);
  });
  // one write per changed column instead of one per cell
  Object.keys(dirty).forEach(k => {
    if (rows.length) sh.getRange(2, map[k] + 1, rows.length, 1).setValues(rows.map(r => [cellVal_(k, r[map[k]])]));
  });
  return out;
}
function matchTrip_(trips, dest, stamp) {
  // only open trips; with "advance only" on, only trips that start after the registration was sent
  const day = stamp instanceof Date ? Utilities.formatDate(stamp, tz_(), 'yyyy-MM-dd') : String(stamp || '').slice(0, 10);
  const adv = appSettings_().advanceOnly !== false;
  trips = trips.filter(t => String(t.status) !== 'Cancelled' && String(t.closed) !== 'Yes' && (!adv || !day || String(t.start) > day));
  if (!trips.length) return null;
  // 1) the trip's "Google Form choice" set in Admin (exact wording first, then contained)
  const n = x => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim(), dd = n(dest);
  const codes = t => String(t.formCode || '').split(';').map(n).filter(String);
  const ex = trips.find(t => codes(t).indexOf(dd) >= 0) || trips.find(t => codes(t).some(c => dd.indexOf(c) >= 0));
  if (ex) return ex;
  const d = String(dest).toLowerCase();
  const byCode = trips.find(t => t.id && d.indexOf(String(t.id).toLowerCase()) >= 0);
  if (byCode) return byCode;
  const c = trips.filter(t => t.dest && d.indexOf(String(t.dest).toLowerCase()) >= 0);
  if (c.length <= 1) return c[0];
  const y = (String(dest).match(/20\d\d/) || [])[0] || (stamp instanceof Date ? String(stamp.getFullYear()) : '');
  return c.find(t => String(t.start).slice(0, 4) === y) || c.sort((a, b) => a.start < b.start ? 1 : -1)[0];
}

/* ---------------- save changes ---------------- */
function batch_(ops, u) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (u.role !== 'Admin' && ops.some(o => o.coll === 'regs' && o.op === 'delete')) throw new Error('Only admins can delete participants.');
    if (!fullAccess_(u)) checkScope_(ops, u);
    const by = {};
    ops.forEach(o => (by[o.coll] = by[o.coll] || []).push(o));
    Object.keys(by).forEach(c => c === 'regs' ? saveRegs_(by[c], u) : saveTab_(c, by[c]));
    return { ok: true, n: ops.length };
  } finally { lock.releaseLock(); }
}
function checkScope_(ops, u) {
  // a PIC may only change records of the trips assigned to them
  const deny = () => { throw new Error('You can only change trips assigned to you.'); };
  const owner = {};
  const ownerOf = c => {
    if (!owner[c]) {
      owner[c] = {};
      const s = c === 'regs' ? regSheet_() : tabSheet_(c), k = c === 'regs' ? 'id' : TABS[c].key;
      rowsOf_(s.sh, s.width).forEach(r => owner[c][String(out_(r[s.map[k]]))] = String(out_(r[s.map.trip])));
    }
    return owner[c];
  };
  ops.forEach(o => {
    const c = o.coll;
    if (c === 'trips') { if (o.op !== 'upsert' || !inScope_(u, o.rec.id)) deny(); return; }
    if (['reports','workflow','teams'].indexOf(c) >= 0) { if (!inScope_(u, o.op === 'delete' ? o.key : o.rec.trip)) deny(); return; }
    if (['ledger','withdrawals','regs'].indexOf(c) >= 0) {
      const key = String(o.op === 'delete' ? o.key : o.rec.id), was = ownerOf(c)[key];
      if (was !== undefined && was !== '' && !inScope_(u, was)) deny();
      if (o.op === 'upsert' && !inScope_(u, o.rec.trip)) deny();
      return;
    }
    deny(); // past years, settings and anything else
  });
}
function applyRec_(row, rec, map, skip) {
  // update the row in memory; return the column indexes that changed
  const cols = [];
  Object.keys(map).forEach(k => {
    if (!(k in rec) || (skip && skip(k, rec[k]))) return;
    if (!same_(row[map[k]], rec[k], k)) { row[map[k]] = cellVal_(k, rec[k]); cols.push(map[k]); }
  });
  return cols.sort((a, b) => a - b);
}
function writeCells_(sh, rowIndex, row, cols) {
  // write only the changed cells, grouping neighbours into one call
  for (let i = 0; i < cols.length;) {
    let j = i; while (j + 1 < cols.length && cols[j + 1] === cols[j] + 1) j++;
    sh.getRange(rowIndex, cols[i] + 1, 1, j - i + 1).setValues([row.slice(cols[i], cols[j] + 1)]);
    i = j + 1;
  }
}
function appendRows_(sh, add, width) {
  if (add.length) sh.getRange(Math.max(sh.getLastRow(), 1) + 1, 1, add.length, width).setValues(add);
}
function deleteKeys_(sh, width, keyCol, keys) {
  if (!keys.length) return;
  const cur = rowsOf_(sh, width), hit = [];
  cur.forEach((r, i) => { if (keys.indexOf(String(out_(r[keyCol]))) >= 0) hit.push(i + 2); });
  // delete from the bottom, in blocks of neighbouring rows
  for (let i = hit.length - 1; i >= 0;) {
    let j = i; while (j - 1 >= 0 && hit[j - 1] === hit[j] - 1) j--;
    sh.deleteRows(hit[j], i - j + 1); i = j - 1;
  }
}
function saveTab_(coll, ops) {
  const { sh, map, width } = tabSheet_(coll), key = TABS[coll].key;
  const rows = rowsOf_(sh, width), index = {}, add = [];
  rows.forEach((r, i) => index[String(out_(r[map[key]]))] = i);
  ops.filter(o => o.op === 'upsert').forEach(o => {
    const rec = o.rec, k = String(rec[key]), i = index[k];
    if (i !== undefined && i < rows.length) writeCells_(sh, i + 2, rows[i], applyRec_(rows[i], rec, map));
    else if (i === undefined) {
      const row = new Array(width).fill('');
      Object.keys(map).forEach(f => { if (f in rec) row[map[f]] = cellVal_(f, rec[f]); });
      index[k] = rows.length + add.length; add.push(row);
    } else { const row = add[i - rows.length]; Object.keys(map).forEach(f => { if (f in rec) row[map[f]] = cellVal_(f, rec[f]); }); }
  });
  appendRows_(sh, add, width);
  deleteKeys_(sh, width, map[key], ops.filter(o => o.op === 'delete').map(o => String(o.key)));
}
function saveRegs_(ops, u) {
  const { sh, map, width } = regSheet_();
  const rows = rowsOf_(sh, width), index = {}, add = [];
  rows.forEach((r, i) => index[String(r[map.id])] = i);
  const masked = (k, v) => (k === 'ic' || k === 'passport') && /[*•]/.test(String(v));
  const skip = (k, v) => masked(k, v) || k === 'regDate' || (k === 'trip' && v === 'UNMATCHED');
  ops.filter(o => o.op === 'upsert').forEach(o => {
    const rec = o.rec;
    NAME_KEYS.forEach(k => { if (rec[k]) rec[k] = properName_(rec[k]); });
    const i = index[String(rec.id)];
    if (i !== undefined && i < rows.length) writeCells_(sh, i + 2, rows[i], applyRec_(rows[i], rec, map, skip));
    else if (i === undefined) {
      const row = new Array(width).fill('');
      Object.keys(map).forEach(f => { if (f in rec && !skip(f, rec[f])) row[map[f]] = cellVal_(f, rec[f]); });
      row[map.regDate] = rec.regDate ? rec.regDate : new Date();
      index[String(rec.id)] = rows.length + add.length; add.push(row);
    }
  });
  const firstNew = Math.max(sh.getLastRow(), 1) + 1;
  appendRows_(sh, add, width);
  if (add.length) { try { formatRegRows_(sh, firstNew, add.length); } catch (f) {} }
  // deletes only come from the duplicate clean-up or an admin deleting a participant
  deleteKeys_(sh, width, map.id, ops.filter(o => o.op === 'delete').map(o => String(o.key)));
}

/* ---------------- treasurer link (no login, per-trip key) ---------------- */
function tripByKey_(trip, key) {
  const { sh, map, width } = tabSheet_('trips');
  const r = rowsOf_(sh, width).find(x => String(x[map.id]) === String(trip));
  let link = null;
  if (r && key) {
    let L = []; try { L = JSON.parse(r[map.tLinks] || '[]'); } catch (e) {}
    link = L.find(l => l.active && String(l.key) === String(key)) || (String(r[map.tKey]) === String(key) ? { name: '' } : null);
  }
  if (!link) throw new Error('This treasurer link is not valid or has been turned off. Ask the PIC for a new link.');
  if (String(r[map.status]) === 'Cancelled') throw new Error('This trip was cancelled, so the treasurer link is turned off.');
  if (String(r[map.closed]) === 'Yes') throw new Error('This trip has been closed, so no more entries can be added.');
  let plan = {}; try { plan = JSON.parse(r[map.plan] || '{}') || {}; } catch (e) {}
  return { id: String(r[map.id]), dest: r[map.dest], start: out_(r[map.start]), end: out_(r[map.end]), name: link.name || '', split: !!plan.split };
}
/* ---------------- missions trip report link (no login) ---------------- */
// The PIC gets a private link to fill in the missions trip report. It works until the trip is closed or the link is turned off.
function reportTrip_(trip, key) {
  const { sh, map, width } = tabSheet_('trips');
  const pl = x => { try { return JSON.parse(x[map.plan] || '{}') || {}; } catch (e) { return {}; } };
  const rows = rowsOf_(sh, width);
  const r = trip ? rows.find(x => String(x[map.id]) === String(trip)) : rows.find(x => key && (pl(x).reportKey || {}).key === String(key));
  const plan = r ? pl(r) : {}, rk = plan.reportKey || {};
  if (!r || !key || !rk.key || !rk.active || String(rk.key) !== String(key)) throw new Error('This report link is not valid or has been turned off. Please ask the church office for a new link.');
  if (String(r[map.status]) === 'Cancelled') throw new Error('This trip was cancelled, so the report link is turned off.');
  return { id: String(r[map.id]), dest: r[map.dest], start: out_(r[map.start]), end: out_(r[map.end]), pic: String(r[map.pic] || ''), name: rk.name || String(r[map.pic] || ''),
    media: String(r[map.media] || ''), closed: String(r[map.closed]) === 'Yes' };
}
function reportRow_(tripId) {
  const { sh, map, width } = tabSheet_('reports'), rep = {};
  const r = rowsOf_(sh, width).find(x => String(out_(x[map.trip])) === tripId);
  if (r) Object.keys(map).forEach(k => { const v = out_(r[map[k]], k); rep[k] = v instanceof Date ? Utilities.formatDate(v, tz_(), 'yyyy-MM-dd') : String(v == null ? '' : v); });
  return rep;
}
function rInfo_(req) {
  const t = reportTrip_(req.trip, req.key);
  return { trip: { title: t.dest + ' ' + String(t.start).slice(0, 4), start: t.start, end: t.end, pic: t.pic, name: t.name, media: t.media, closed: t.closed }, report: reportRow_(t.id) };
}
function rSave_(req) {
  const t = reportTrip_(req.trip, req.key);
  if (t.closed) throw new Error('This trip has been closed, so the report can no longer be changed. Please contact the church office.');
  const keys = TABS.reports.cols.map(c => c[0]).filter(k => k !== 'trip' && k !== 'submitted');
  const rec = { trip: t.id }, inp = req.report || {};
  keys.forEach(k => { if (k in inp) rec[k] = String(inp[k] == null ? '' : inp[k]).slice(0, 10000); });
  if (req.submit) rec.submitted = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { saveTab_('reports', [{ op: 'upsert', rec }]); } finally { lock.releaseLock(); }
  addLog_('report link: ' + String(req.name || t.name || 'PIC').slice(0, 60), req.submit ? 'Submitted missions trip report' : 'Saved missions trip report draft', t.id + ' · ' + t.dest, '', 'Report link');
  return { ok: true, report: reportRow_(t.id) };
}

// people going on a trip (names only), for "who is this for?" on entry links
function tripPeople_(tripId) {
  const { sh, map, width } = regSheet_();
  return rowsOf_(sh, width).filter(r => String(out_(r[map.trip])) === String(tripId) && (r[map.name]) && String(r[map.status] || 'Confirmed') === 'Confirmed')
    .map(r => ({ id: String(out_(r[map.id])), name: properName_(r[map.name]) })).filter(x => x.id);
}
function tInfo_(req) {
  const t = tripByKey_(req.trip, req.key);
  const out = { title: t.dest + ' ' + String(t.start).slice(0, 4) + ' (' + t.start + ' to ' + t.end + ')', name: t.name, split: t.split };
  if (t.split) { out.people = tripPeople_(t.id); const me = out.people.find(p => p.name.toLowerCase() === String(t.name || '').trim().toLowerCase()); out.me = me ? me.id : ''; }
  // entries already recorded through this link, so they show on any phone that opens it
  const { sh, map, width } = tabSheet_('ledger');
  out.entries = rowsOf_(sh, width).filter(r => String(out_(r[map.trip])) === t.id && String(r[map.source]) === 'Treasurer link' && ownsEntry_(t, r, map))
    .map(r => { let sp = ''; try { sp = r[map.split] ? JSON.parse(r[map.split]) : ''; } catch (e) {}
      return { id: String(r[map.id]), date: String(out_(r[map.date])).slice(0, 10), dir: String(r[map.dir]) === 'in' ? 'in' : 'out', cat: String(r[map.cat] || ''), desc: String(r[map.desc] || ''),
        amount: +r[map.amount] || 0, paidBy: String(r[map.paidBy] || ''), split: Array.isArray(sp) ? sp : '', status: String(r[map.status] || ''), by: String(r[map.enteredBy] || '') }; });
  return out;
}
function tEntry_(req) {
  const t = tripByKey_(req.trip, req.key);
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const { sh, map, width } = tabSheet_('ledger');
    const have = {}; rowsOf_(sh, width).forEach(r => have[String(r[map.id])] = 1);
    const saved = [], add = [], valid = t.split ? tripPeople_(t.id).map(p => p.id) : [];
    (req.entries || []).slice(0, 200).forEach(e => {
      const id = String(e.id || '');
      if (!/^t[a-z0-9]+$/.test(id)) return;
      if (!have[id]) {
        const rec = { id, trip: t.id, date: String(e.date || '').slice(0, 10), dir: e.dir === 'in' ? 'in' : 'out', cat: String(e.cat || 'Others').slice(0, 60),
          desc: String(e.desc || '').slice(0, 300), amount: Math.max(0, +e.amount || 0), pid: '', paidBy: e.dir === 'in' ? '' : (e.paidBy === 'Personal (claim)' ? 'Personal (claim)' : 'Team treasurer'),
          status: e.paidBy === 'Personal (claim)' ? 'Claim pending' : 'Paid', ref: '', receipt: '', source: 'Treasurer link', enteredBy: String(t.name || req.name || '').slice(0, 60), added: Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm'),
          split: e.dir === 'out' && t.split && Array.isArray(e.split) ? e.split.map(String).filter(x => valid.indexOf(x) >= 0) : '' };
        if (Array.isArray(rec.split) && !rec.split.length) rec.split = '';
        const row = new Array(width).fill('');
        Object.keys(map).forEach(f => { if (f in rec) row[map[f]] = cellVal_(f, rec[f]); });
        add.push(row); have[id] = 1;
      }
      saved.push(id);
    });
    appendRows_(sh, add, width);
    if (saved.length) addLog_('treasurer: ' + String(t.name || req.name || '?'), 'Treasurer link entries', t.id + ' (' + saved.length + ')', '', 'Treasurer link');
    return { ok: true, saved };
  } finally { lock.releaseLock(); }
}

// Fix or remove an entry that was recorded through a treasurer/entry link.
// Only entries made through a link can be changed this way, and only while the church hasn't processed them yet.
// A named link (one per person) sees only that person's entries; the general treasurer link sees all link entries for the trip.
function ownsEntry_(t, r, map) {
  return !t.name || String(r[map.enteredBy] || '').trim().toLowerCase() === String(t.name).trim().toLowerCase();
}
function tEdit_(req) {
  const t = tripByKey_(req.trip, req.key);
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const { sh, map, width } = tabSheet_('ledger');
    let rows = rowsOf_(sh, width); const done = [], skipped = [];
    const valid = t.split ? tripPeople_(t.id).map(p => p.id) : [];
    (req.edits || []).slice(0, 100).forEach(e => {
      const id = String(e.id || ''), i = rows.findIndex(r => String(r[map.id]) === id);
      if (i < 0) { done.push(id); return; }                       // already gone: nothing to do
      const r = rows[i];
      if (String(out_(r[map.trip])) !== t.id || String(r[map.source]) !== 'Treasurer link' || !ownsEntry_(t, r, map)) { skipped.push({ id, why: 'not a link entry' }); return; }
      const st = String(r[map.status] || '');
      if (st !== 'Paid' && st !== 'Claim pending') { skipped.push({ id, why: 'The church has already processed this entry (' + st + '). Ask the PIC to change it.' }); return; }
      const who = String(t.name || req.name || '?').slice(0, 60), before = r[map.desc] + ' ' + r[map.amount];
      if (e.del) {
        deleteKeys_(sh, width, map.id, [id]); rows = rowsOf_(sh, width);
        addLog_('treasurer: ' + who, 'Deleted link entry', t.id + ': ' + before, '', 'Treasurer link');
      } else {
        const x = e.entry || {}, dirn = x.dir === 'in' ? 'in' : 'out';
        const rec = { date: String(x.date || '').slice(0, 10), dir: dirn, cat: String(x.cat || 'Others').slice(0, 60), desc: String(x.desc || '').slice(0, 300),
          amount: Math.max(0, +x.amount || 0), paidBy: dirn === 'in' ? '' : (x.paidBy === 'Personal (claim)' ? 'Personal (claim)' : 'Team treasurer'),
          status: dirn === 'out' && x.paidBy === 'Personal (claim)' ? 'Claim pending' : 'Paid',
          split: dirn === 'out' && t.split && Array.isArray(x.split) ? x.split.map(String).filter(v => valid.indexOf(v) >= 0) : '' };
        if (Array.isArray(rec.split) && !rec.split.length) rec.split = '';
        rec.changed = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm'); rec.changedBy = who + ' (link)';
        Object.keys(rec).forEach(f => { if (f in map) sh.getRange(i + 2, map[f] + 1).setValue(cellVal_(f, rec[f])); });
        addLog_('treasurer: ' + who, 'Edited link entry', t.id + ': ' + before + ' → ' + rec.desc + ' ' + rec.amount, '', 'Treasurer link');
      }
      done.push(id);
    });
    return { ok: true, done, skipped };
  } finally { lock.releaseLock(); }
}

/* ---------------- full IC (logged) ---------------- */
function reveal_(u, req) {
  if (!canEdit_(u)) throw new Error('View-only access cannot show full IC numbers.');
  if (hash_(u.salt, req.pw) !== u.hash) { addLog_(u.id, 'Failed IC unlock', String(req.id), req.ip, req.dev); throw new Error('Wrong password.'); }
  const { sh, map, width } = regSheet_();
  const r = rowsOf_(sh, width).find(x => String(x[map.id]) === String(req.id));
  if (!r) throw new Error('Record not found.');
  if (!inScope_(u, out_(r[map.trip]))) throw new Error('This person is not on a trip assigned to you.');
  addLog_(u.id, 'Viewed full IC', r[map.name] + ' (' + r[map.trip] + ')', req.ip, req.dev);
  return { ic: String(r[map.ic] || ''), passport: String(r[map.passport] || '') };
}

/* ---------------- AI helpers ---------------- */
function ai_(task, text) {
  if (!text) throw new Error('Nothing to process.');
  if (task === 'zh') return { text: LanguageApp.translate(text, '', 'zh-CN') };
  if (task === 'en') return { text: LanguageApp.translate(text, '', 'en') };
  const key = PropertiesService.getScriptProperties().getProperty('ANTHROPIC_API_KEY');
  if (!key) return { text: languageTool_(text) };
  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 2000,
      messages: [{ role: 'user', content: 'Correct the grammar, spelling and punctuation of the text below. Keep the meaning, tone and language. Return only the corrected text.\n\n<text>\n' + text + '\n</text>' }] })
  });
  const j = JSON.parse(res.getContentText());
  if (j.error) throw new Error('AI error: ' + j.error.message);
  return { text: j.content.map(c => c.text || '').join('').trim() };
}

// Free grammar and spelling check (LanguageTool), used when no AI key is set
function languageTool_(text) {
  const res = UrlFetchApp.fetch('https://api.languagetool.org/v2/check', {
    method: 'post', muteHttpExceptions: true,
    payload: { text: String(text).slice(0, 18000), language: 'auto', preferredVariants: 'en-GB' }
  });
  if (res.getResponseCode() !== 200) throw new Error('Grammar check is busy. Please try again in a minute.');
  const matches = (JSON.parse(res.getContentText()).matches || [])
    .filter(m => m.replacements && m.replacements.length)
    .sort((a, b) => b.offset - a.offset); // fix from the end so earlier positions stay correct
  let out = String(text), lastStart = Infinity;
  matches.forEach(m => {
    if (m.offset + m.length > lastStart) return; // skip overlapping suggestions
    out = out.slice(0, m.offset) + m.replacements[0].value + out.slice(m.offset + m.length);
    lastStart = m.offset;
  });
  return out;
}

/* ---------------- files: itinerary, meeting minutes ---------------- */
function tripFolder_(trip) {
  const name = 'TOW Missions Files', it = DriveApp.getFoldersByName(name);
  const root = it.hasNext() ? it.next() : DriveApp.createFolder(name);
  const sub = root.getFoldersByName(String(trip));
  return sub.hasNext() ? sub.next() : root.createFolder(String(trip));
}
function upload_(u, req) {
  const data = String(req.data || '');
  if (!data) throw new Error('No file received.');
  if (data.length > 21000000) throw new Error('File too large (max 15 MB).');
  const kinds = { itinFile: 'Itinerary', min1: 'Meeting 1 minutes', min2: 'Meeting 2 minutes' };
  const label = kinds[req.kind] || 'File';
  const blob = Utilities.newBlob(Utilities.base64Decode(data), req.mime || 'application/octet-stream', label + ' - ' + String(req.name || 'file').slice(0, 80));
  const file = tripFolder_(req.trip).createFile(blob);
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  const out = { url: file.getUrl(), name: file.getName(), ocr: 'none', text: '' };
  if (req.ocr) Object.assign(out, ocr_(blob));
  addLog_(u.id, 'Uploaded ' + label, String(req.trip));
  return out;
}
/* ---------------- final reports (saved when a trip is closed) ---------------- */
// Turns each report page into a PDF and saves them in "TOW Missions Files/<trip>/Final reports", plus one full-set PDF.
// If the trip's media link is a Google Drive folder, the full set is copied there too.
function archiveReports_(u, req) {
  const trip = String(req.trip || ''), files = req.files || [], full = req.full;
  if (!trip || !full || !full.html) throw new Error('Nothing to save.');
  const folder = reportsFolder_(req, true);
  // replace the previous set only (any other files you put in the folder are left alone)
  const old = folder.getFiles(); while (old.hasNext()) { const x = old.next(); if (/^(\d+\. |Full set of final reports)/.test(x.getName())) x.setTrashed(true); }
  const pdf = (name, html) => Utilities.newBlob(String(html), 'text/html', 'r.html').getAs('application/pdf').setName(String(name).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120) + '.pdf');
  files.slice(0, 12).forEach(f => folder.createFile(pdf(f.name, f.html)));
  const fullBlob = pdf(full.name, full.html), fullFile = folder.createFile(fullBlob);
  let mediaSaved = false, mediaNote = '';
  const m = String(req.media || '').match(/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|open\?id=)([\w-]{10,})/);
  if (m) { try { DriveApp.getFolderById(m[1]).createFile(fullBlob.copyBlob().setName(fullBlob.getName())); mediaSaved = true; } catch (e) { mediaNote = 'could not copy to the media folder (no access)'; } }
  else if (req.media) mediaNote = 'media folder is not on Google Drive, so it was not copied there';
  addLog_(u.id, 'Saved final reports to Drive', trip + (mediaSaved ? ' (also in media folder)' : ''));
  return { ok: true, folder: folder.getUrl(), fileId: fullFile.getId(), mediaSaved, mediaNote };
}
// Final reports live in <root>/<year>/<destination>. Root = the folder set in the app (Admin › Form & Links), or "TOW Missions Trip - Final Reports" in My Drive.
function reportsFolder_(req, create) {
  const sub = (parent, name) => { const it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : (create ? parent.createFolder(name) : null); };
  let root = null;
  const m = String(req.root || '').match(/folders\/([\w-]{10,})|[?&]id=([\w-]{10,})/);
  if (m) { try { root = DriveApp.getFolderById(m[1] || m[2]); } catch (e) { throw new Error('Cannot open the final reports folder. Check the link in Admin › Form & Links, and that this Google account can edit it.'); } }
  if (!root) { const it = DriveApp.getFoldersByName('TOW Missions Trip - Final Reports'); root = it.hasNext() ? it.next() : (create ? DriveApp.createFolder('TOW Missions Trip - Final Reports') : null); }
  if (!root) return null;
  const y = sub(root, String(req.year || String(req.trip).slice(0, 4)));
  if (!y) return null;
  return sub(y, String(req.dest || req.trip).replace(/[\\/:*?"<>|]+/g, '-').trim());
}
function archiveFile_(req) {
  const folder = reportsFolder_(req, false);
  let f = null;
  if (req.fileId) { try { f = DriveApp.getFileById(String(req.fileId)); } catch (e) {} }
  if (!f && folder) { const fs = folder.getFiles(); while (fs.hasNext()) { const x = fs.next(); if (/^Full set/.test(x.getName())) { f = x; break; } } }
  if (!f) throw new Error('The final reports have not been saved yet.');
  return { name: f.getName(), data: Utilities.base64Encode(f.getBlob().getBytes()) };
}
// Reads text from a photo or PDF with Google Drive. Needs the Drive service: Apps Script > Services (+) > Drive API > Add.
function ocr_(blob) {
  if (typeof Drive === 'undefined') return { ocr: 'off', text: '' };
  try {
    let id;
    if (Drive.Files.create) id = Drive.Files.create({ name: 'ocr-temp', mimeType: 'application/vnd.google-apps.document' }, blob, { ocrLanguage: 'en' }).id;
    else id = Drive.Files.insert({ title: 'ocr-temp' }, blob, { ocr: true, ocrLanguage: 'en' }).id;
    const text = DocumentApp.openById(id).getBody().getText();
    DriveApp.getFileById(id).setTrashed(true);
    return { ocr: 'ok', text: text };
  } catch (e) { return { ocr: 'fail', text: '', err: String(e.message || e) }; }
}

/* ---------------- daily email reminders to PIC / A.PIC ---------------- */
// Runs every morning (trigger made by setup). Emails PIC users who have an email in the Users tab:
// 3 days before a step is due, 1 day before, on the due day, and every 3 days while it is overdue.
const STEP_NAMES = ['Appointment of mission leadership','Open registration','Planning: travel & transport','First team meeting','Bookings & arrangements','Second team meeting','Release of mission funds','During the mission','After the mission'];
function sendReminders() {
  const data = loadAll_(), tz = tz_();
  const today = new Date(Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'));
  let appUrl = '';
  data.settings.forEach(x => { if (x.key === 'forms') { try { appUrl = JSON.parse(x.value).appUrl || ''; } catch (e) {} } });
  const wf = {}; data.workflow.forEach(w => wf[w.trip] = w);
  const byUser = {};
  data.trips.forEach(t => {
    if (String(t.closed) === 'Yes' || String(t.status) === 'Cancelled') return;
    const w = wf[t.id] || {};
    let due = {}, prog = []; try { due = JSON.parse(w.due || '{}'); } catch (e) {} try { prog = JSON.parse(w.prog || '[]'); } catch (e) {}
    const lines = [], endD = t.end ? new Date(Utilities.formatDate(new Date(t.end), tz, 'yyyy-MM-dd')) : null;
    const ago = endD ? Math.round((today - endD) / 864e5) : -1;
    // Trip is over but not closed: nudge the PIC on day 3 and 7, then weekly. Admins are copied in from day 14.
    if (ago > 0) {
      if (ago === 3 || ago === 7 || (ago > 7 && ago % 7 === 0)) {
        const by = due[8] ? new Date(due[8]) : new Date(endD.getTime() + 14 * 864e5);
        const left = (prog[8] && prog[8].left) || ['Missions Trip report submitted', 'Media uploaded to the trip folder', 'Final financial statement prepared', 'Mission finances formally closed'];
        const media = String(t.media || '').trim();
        const body = t.dest + ' ' + String(t.start).slice(0, 4) + ': the trip ended on ' + Utilities.formatDate(endD, tz, 'd MMM yyyy') + ' (' + ago + ' days ago) and is not closed yet.\n' +
          (by < today ? 'It was due to be closed by ' : 'Please close it by ') + Utilities.formatDate(by, tz, 'd MMM yyyy') + '. Still to do:\n' +
          left.map(x => '   - ' + x + (/media|photo/i.test(x) && media ? ' (' + media + ')' : '')).join('\n');
        const admins = ago >= 14 ? users_().filter(x => x.role === 'Admin' && x.email).map(x => x.email) : [];
        users_().filter(x => x.role === 'PIC' && x.email && x.trips.indexOf(String(t.id)) >= 0).forEach(x => {
          const b = (byUser[x.email] = byUser[x.email] || { name: x.name, parts: [], cc: [] });
          b.parts.push(body); admins.forEach(a => { if (b.cc.indexOf(a) < 0 && a !== x.email) b.cc.push(a); }); b.close = true;
        });
      }
      return;   // the step-by-step reminders below are for trips still being prepared
    }
    for (let s = 0; s < 9; s++) {
      if (!due[s] || (prog[s] && prog[s].f)) continue;
      const d = Math.round((new Date(due[s]) - today) / 864e5);
      if (!(d === 3 || d === 1 || d === 0 || (d < 0 && (-d) % 3 === 0))) continue;
      const when = d > 0 ? 'due in ' + d + ' day' + (d > 1 ? 's' : '') : d === 0 ? 'due TODAY' : 'OVERDUE by ' + (-d) + ' days';
      const left = (prog[s] && prog[s].left || []).map(x => '   - ' + x).join('\n');
      lines.push('Step ' + (s + 1) + ': ' + STEP_NAMES[s] + ' (' + when + ', ' + Utilities.formatDate(new Date(due[s]), tz, 'd MMM yyyy') + ')' + (left ? '\n' + left : ''));
    }
    if (!lines.length) return;
    users_().filter(x => x.role === 'PIC' && x.email && x.trips.indexOf(String(t.id)) >= 0).forEach(x => {
      (byUser[x.email] = byUser[x.email] || { name: x.name, parts: [], cc: [] }).parts.push(t.dest + ' ' + String(t.start).slice(0, 4) + '\n' + lines.join('\n'));
    });
  });
  if (CONFIG.ADMIN_DIGEST) adminDigest_(data, today, tz, appUrl);
  if (!CONFIG.EMAIL_PICS) return;
  Object.keys(byUser).forEach(email => {
    const b = byUser[email];
    MailApp.sendEmail(email, b.close ? 'TOW Missions Trip: please close your trip' : 'TOW Missions Trip: steps due',
      'Hi ' + b.name + ',\n\n' + (b.close ? 'Thank you for leading the missions trip! A friendly reminder to wrap it up by submitting the missions trip report and uploading the photos and videos:' : 'A friendly reminder about your missions trip steps:') + '\n\n' + b.parts.join('\n\n') +
      '\n\nPlease tick them in the app when done' + (appUrl ? ': ' + appUrl : '.') + '\n\nTOW Missions Trip', b.cc.length ? { cc: b.cc.join(',') } : {});
    addLog_('system', 'Reminder email sent', email);
  });
}

// Same schedule as the app's "Reminders to send today" box. Emails Admins only on the day a reminder first comes up
// (unsent ones stay in the app's box, without more emails).
function adminDigest_(data, today, tz, appUrl) {
  const wf = {}; data.workflow.forEach(w => wf[w.trip] = w);
  const day = d => new Date(Utilities.formatDate(new Date(d), tz, 'yyyy-MM-dd'));
  const iso = d => Utilities.formatDate(d, tz, 'yyyy-MM-dd'), add = (d, n) => new Date(d.getTime() + n * 864e5);
  const lines = [];
  data.trips.forEach(t => {
    if (String(t.closed) === 'Yes' || String(t.status) === 'Cancelled' || !t.end) return;
    let plan = {}, due = {}, prog = [];
    try { plan = typeof t.plan === 'object' ? t.plan || {} : JSON.parse(t.plan || '{}'); } catch (e) {}
    try { due = JSON.parse((wf[t.id] || {}).due || '{}'); } catch (e) {} try { prog = JSON.parse((wf[t.id] || {}).prog || '[]'); } catch (e) {}
    const sent = plan.remind || {}, end = day(t.end), name = t.dest + ' ' + String(t.start).slice(0, 4);
    const ago = Math.round((today - end) / 864e5);
    if (ago > 0) {
      const tr = ago >= 7 ? add(end, Math.floor(ago / 7) * 7) : ago >= 3 ? add(end, 3) : null;
      if (tr && iso(tr) === iso(today) && String(sent.close || '') < iso(tr)) lines.push(' - ' + name + ': trip ended ' + ago + ' days ago, remind ' + (t.pic ? 'PIC ' + t.pic : 'the PIC') + ' to close it');
      return;
    }
    for (let s = 0; s < 9; s++) {
      if (!due[s] || (prog[s] && prog[s].f)) continue;
      const dd = day(due[s]), d = Math.round((dd - today) / 864e5);
      const tr = d > 3 ? null : d >= 2 ? add(dd, -3) : d === 1 ? add(dd, -1) : d === 0 ? dd : add(dd, 3 * Math.floor(-d / 3));
      if (tr && iso(tr) === iso(today) && String(sent['s' + s] || '') < iso(tr)) lines.push(' - ' + name + ': Step ' + (s + 1) + ' ' + STEP_NAMES[s] + (d < 0 ? ' (overdue)' : d === 0 ? ' (due today)' : ' (due in ' + d + ' day' + (d > 1 ? 's' : '') + ')'));
    }
  });
  if (!lines.length) return;
  const to = users_().filter(x => x.role === 'Admin' && x.email).map(x => x.email);
  if (!to.length) return;
  MailApp.sendEmail(to.join(','), 'TOW Missions: ' + lines.length + ' WhatsApp reminder' + (lines.length > 1 ? 's' : '') + ' to send today',
    'New reminders waiting in the app (Overview → Reminders to send today):\n\n' + lines.join('\n') + '\n\n' + (appUrl ? 'Open the app: ' + appUrl + '\n\n' : '') + 'TOW Missions Trip');
  addLog_('system', 'Reminder digest sent', to.join(', '));
}

/* ---------------- weekly backup ---------------- */
// Every Sunday about 2am: saves a copy of the whole Google Sheet as an Excel file in the "TOW Missions Backups" Drive folder,
// then moves backups older than BACKUP_KEEP_DAYS to the Drive bin (kept there 30 more days by Google before deleting).
function backupFolder_() {
  const it = DriveApp.getFoldersByName(CONFIG.BACKUP_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(CONFIG.BACKUP_FOLDER);
}
function weeklyBackup() {
  const ss = SpreadsheetApp.getActive(), tz = tz_(), stamp = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx';
  const res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Backup failed (' + res.getResponseCode() + ').');
  const folder = backupFolder_(), name = 'TOW Missions backup ' + stamp + '.xlsx';
  const same = folder.getFilesByName(name); while (same.hasNext()) same.next().setTrashed(true);   // one file per day
  folder.createFile(res.getBlob().setName(name));
  // tidy up: keep about 2 months
  const cutoff = Date.now() - CONFIG.BACKUP_KEEP_DAYS * 864e5, files = folder.getFiles();
  let removed = 0;
  while (files.hasNext()) { const f = files.next(); if (/^TOW Missions backup /.test(f.getName()) && f.getDateCreated().getTime() < cutoff) { f.setTrashed(true); removed++; } }
  PropertiesService.getScriptProperties().setProperty('lastBackup', new Date().toISOString());
  addLog_('system', 'Weekly backup saved', name + (removed ? ' · ' + removed + ' old backup(s) removed' : ''));
}
function ensureBackupTrigger_() {
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'weeklyBackup'))
    ScriptApp.newTrigger('weeklyBackup').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(2).create();
}
// Run this once from the editor (or tap "Back up now" in the app) to switch weekly backups on.
function installWeeklyBackup() { ensureBackupTrigger_(); weeklyBackup(); }
function backupInfo_() {
  let folder = '', files = 0;
  try { const it = DriveApp.getFoldersByName(CONFIG.BACKUP_FOLDER); if (it.hasNext()) { const f = it.next(); folder = f.getUrl(); const fs = f.getFiles(); while (fs.hasNext()) { if (/^TOW Missions backup /.test(fs.next().getName())) files++; } } } catch (e) {}
  return { last: PropertiesService.getScriptProperties().getProperty('lastBackup') || '', folder, files, on: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'weeklyBackup'), keepDays: CONFIG.BACKUP_KEEP_DAYS };
}

/* ---------------- one-time setup ---------------- */
function setup() {
  Object.keys(TABS).forEach(tabSheet_);
  regSheet_();
  usersSheet_(); logSheet_();
  if (CONFIG.ADMIN_PASSWORD.length < 8 || CONFIG.ADMIN_PASSWORD === 'ChangeMe-2026') throw new Error('Set your own ADMIN_PASSWORD (8+ characters) in CONFIG first.');
  if (!users_().some(u => u.id === CONFIG.ADMIN_ID)) {
    const salt = Utilities.getUuid();
    usersSheet_().appendRow([CONFIG.ADMIN_ID, CONFIG.ADMIN_NAME, 'Admin', salt, hash_(salt, CONFIG.ADMIN_PASSWORD), new Date(), '', '', '']);
  }
  // Fix name capitalisation automatically on every new form submission
  const ss = SpreadsheetApp.getActive();
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'onFormSubmitFix')) {
    ScriptApp.newTrigger('onFormSubmitFix').forSpreadsheet(ss).onFormSubmit().create();
  }
  // Daily reminder emails at about 8am
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'sendReminders')) {
    ScriptApp.newTrigger('sendReminders').timeBased().everyDays(1).atHour(8).create();
  }
  // Weekly backup every Sunday about 2am
  ensureBackupTrigger_();
  // Hide the password columns so they are not shown by accident
  usersSheet_().hideColumns(4, 2);
  SpreadsheetApp.getUi && SpreadsheetApp.getActive().toast('TOW Missions setup complete. Now deploy as a web app.');
}
