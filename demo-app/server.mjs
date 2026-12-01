/**
 * Acme Portal — a STANDALONE business app monitored by TraceGuard.
 *
 * This is a separate application (its own process/port), not part of the
 * TraceGuard platform. It enforces real access control and emits a canonical
 * behavioral event to TraceGuard's Event Ingestion REST API for every
 * security-relevant action. Zero dependencies (Node built-ins only).
 */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.PORT ?? 4500);
const INGESTION_URL = process.env.INGESTION_URL ?? 'http://localhost:4001';
const API_KEY = process.env.INGESTION_API_KEY ?? 'demo-key-crm';
const APP_ID = process.env.APP_ID ?? 'acme-portal';
const DASHBOARD = process.env.DASHBOARD_URL ?? 'http://localhost:3010';

const USERS = {
  alice: { password: 'acme', role: 'developer', permissions: ['repo'] },
  bob: { password: 'acme', role: 'analyst', permissions: ['data', 'finance'] },
  charlie: { password: 'acme', role: 'admin', permissions: ['data', 'finance', 'repo', 'admin'] },
  mallory: { password: 'acme', role: 'developer', permissions: ['repo'], compromised: true },
};

const RESOURCES = {
  customer_records: { label: 'Customer Records', type: 'data', perm: 'data' },
  financial_reports: { label: 'Financial Reports', type: 'finance', perm: 'finance' },
  source_code: { label: 'Source Code', type: 'repo', perm: 'repo' },
  admin_console: { label: 'Admin Console', type: 'config', perm: 'admin' },
};

// In-memory business data (synthetic).
let records = [
  { id: 'rec-1001', name: 'Northwind Traders', owner: 'bob', tier: 'enterprise' },
  { id: 'rec-1002', name: 'Globex Corp', owner: 'bob', tier: 'smb' },
  { id: 'rec-1003', name: 'Initech', owner: 'charlie', tier: 'enterprise' },
];
const FILES = [
  { id: 'f-q3', name: 'Q3_financials.xlsx', perm: 'finance', size: 820 },
  { id: 'f-src', name: 'service-core.zip', perm: 'repo', size: 1340 },
];

const sessions = new Map();
const failures = new Map();
const sid = (u) => `acme-${u}`;

function event(username, role, type, action, resource, resourceType, metadata = {}) {
  return {
    timestamp: new Date().toISOString(),
    applicationId: APP_ID,
    userId: `acme:${username}`,
    userRole: role,
    sessionId: sid(username),
    eventType: type,
    action,
    resource,
    resourceType,
    source: 'sdk',
    metadata,
  };
}

async function emit(events) {
  const list = Array.isArray(events) ? events : [events];
  try {
    const res = await fetch(`${INGESTION_URL}/api/v1/events/bulk`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': API_KEY },
      body: JSON.stringify({ events: list }),
    });
    if (!res.ok) console.error('emit failed', res.status, (await res.text()).slice(0, 120));
  } catch (err) {
    console.error('emit error (is TraceGuard ingestion up?)', String(err));
  }
}

function auth(token) {
  const s = sessions.get(token);
  return s ? { ...s, user: USERS[s.username] } : null;
}

const handlers = {
  async login({ username, password }) {
    const u = USERS[username];
    if (!u || u.password !== password) {
      const n = (failures.get(username) ?? 0) + 1;
      failures.set(username, n);
      if (u) await emit(event(username, u.role, 'LOGIN_FAILURE', 'login', 'auth', 'session', { attempt: n }));
      return { ok: false, error: 'Invalid credentials', failures: n };
    }
    const prior = failures.get(username) ?? 0;
    failures.set(username, 0);
    await emit(event(username, u.role, 'LOGIN', 'login', 'auth', 'session', { priorFailures: prior, compromised: !!u.compromised }));
    const token = randomUUID();
    sessions.set(token, { username, role: u.role });
    return { ok: true, token, username, role: u.role, permissions: u.permissions, compromised: !!u.compromised };
  },

  async logout({ token }) {
    const s = auth(token);
    if (s) await emit(event(s.username, s.role, 'LOGOUT', 'logout', 'auth', 'session'));
    sessions.delete(token);
    return { ok: true };
  },

  async records({ token }) {
    const s = auth(token);
    if (!s) return { ok: false, error: 'unauthorized' };
    const can = s.user.permissions.includes('data');
    await emit(event(s.username, s.role, 'RESOURCE_ACCESS', can ? 'read' : 'denied', 'customer_records', 'data', can ? { authorized: true, recordCount: records.length } : { authorized: false, requiredPermission: 'data' }));
    return { ok: true, granted: can, records: can ? records : [] };
  },

  async createRecord({ token, name }) {
    const s = auth(token);
    if (!s) return { ok: false, error: 'unauthorized' };
    if (!s.user.permissions.includes('data')) {
      await emit(event(s.username, s.role, 'RESOURCE_ACCESS', 'denied', 'customer_records', 'data', { authorized: false, requiredPermission: 'data' }));
      return { ok: true, granted: false };
    }
    const rec = { id: `rec-${Math.floor(1000 + Math.random() * 9000)}`, name: name || 'New Record', owner: s.username, tier: 'smb' };
    records = [rec, ...records];
    await emit(event(s.username, s.role, 'RESOURCE_MODIFICATION', 'create', rec.id, 'data', { authorized: true, name: rec.name }));
    return { ok: true, granted: true, record: rec };
  },

  async modifyRecord({ token, id }) {
    const s = auth(token);
    if (!s) return { ok: false, error: 'unauthorized' };
    const can = s.user.permissions.includes('data');
    await emit(event(s.username, s.role, 'RESOURCE_MODIFICATION', can ? 'update' : 'denied', id, 'data', can ? { authorized: true } : { authorized: false, requiredPermission: 'data' }));
    return { ok: true, granted: can };
  },

  async exportRecords({ token }) {
    const s = auth(token);
    if (!s) return { ok: false, error: 'unauthorized' };
    const can = s.user.permissions.includes('data');
    await emit(event(s.username, s.role, 'DATA_EXPORT', can ? 'export_records' : 'denied', 'customer_records', 'data', can ? { authorized: true, recordCount: 5000 } : { authorized: false, requiredPermission: 'data', recordCount: 5000 }));
    return { ok: true, granted: can };
  },

  async download({ token, fileId }) {
    const s = auth(token);
    if (!s) return { ok: false, error: 'unauthorized' };
    const f = FILES.find((x) => x.id === fileId);
    if (!f) return { ok: false, error: 'not found' };
    const can = s.user.permissions.includes(f.perm);
    await emit(event(s.username, s.role, 'FILE_DOWNLOAD', can ? 'download' : 'denied', f.name, 'file', can ? { authorized: true, recordCount: f.size } : { authorized: false, requiredPermission: f.perm }));
    return { ok: true, granted: can, file: f.name };
  },

  async admin({ token }) {
    const s = auth(token);
    if (!s) return { ok: false, error: 'unauthorized' };
    const can = s.user.permissions.includes('admin');
    await emit(event(s.username, s.role, 'ADMIN_ACCESS', can ? 'read' : 'denied', 'admin_console', 'config', can ? { authorized: true } : { authorized: false, requiredPermission: 'admin' }));
    return { ok: true, granted: can };
  },

  async force({ token, resourceId }) {
    const s = auth(token);
    if (!s) return { ok: false, error: 'unauthorized' };
    const r = RESOURCES[resourceId];
    if (!r) return { ok: false, error: 'not found' };
    for (let i = 0; i < 5; i++) {
      await emit(event(s.username, s.role, 'RESOURCE_ACCESS', 'forced', resourceId, r.type, { authorized: false, requiredPermission: r.perm, attempt: i + 1 }));
      await new Promise((res) => setTimeout(res, 120));
    }
    return { ok: true, note: `5 forced attempts on ${r.label} sent — expect a HIGH/CRITICAL alert in TraceGuard.` };
  },
};

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(HTML);
    return;
  }
  const name = (req.url ?? '').replace(/^\/api\//, '');
  if (req.method === 'POST' && handlers[name]) {
    let raw = '';
    for await (const c of req) raw += c;
    try {
      const out = await handlers[name](raw ? JSON.parse(raw) : {});
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: String(err.message ?? err) }));
    }
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not Found' }));
});

server.listen(PORT, () => {
  console.log(`\n  Acme Portal (standalone) → http://localhost:${PORT}`);
  console.log(`  Streaming events to TraceGuard at ${INGESTION_URL} as "${APP_ID}"`);
  console.log(`  Users: alice/acme (dev), bob/acme (analyst), charlie/acme (admin), mallory/acme (compromised)`);
  console.log(`  Dashboard: ${DASHBOARD}/alerts\n`);
});

const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/><title>Acme Portal</title>
<style>
 :root{color-scheme:light}*{box-sizing:border-box}
 body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;background:#f1f5f9;color:#0f172a}
 header{background:#0f172a;color:#fff;padding:14px 22px;display:flex;align-items:center;justify-content:space-between}
 header .b{font-weight:700;letter-spacing:-.01em}
 .wrap{max-width:1000px;margin:0 auto;padding:24px 20px}
 .card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:18px;margin-bottom:16px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
 .card h2{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#64748b;margin:0 0 12px}
 label{font-size:12px;color:#475569;display:block;margin-bottom:4px}
 input{border:1px solid #cbd5e1;border-radius:8px;padding:9px 11px;font-size:14px;width:200px}
 button{cursor:pointer;border:1px solid #cbd5e1;background:#fff;border-radius:8px;padding:8px 12px;font-size:13px;font-weight:500}
 button:hover{background:#f8fafc}
 button.primary{background:#0f172a;color:#fff;border-color:#0f172a}
 button.danger{color:#b91c1c;border-color:#fecaca;background:#fef2f2}
 button.sm{padding:5px 9px;font-size:12px}
 table{width:100%;border-collapse:collapse;font-size:14px}
 th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #f1f5f9}
 th{font-size:11px;text-transform:uppercase;color:#94a3b8}
 .row{display:flex;gap:14px;flex-wrap:wrap;align-items:flex-end}
 .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}
 .pill{font-size:11px;padding:2px 8px;border-radius:999px;background:#e2e8f0;color:#475569}
 .pill.red{background:#fee2e2;color:#b91c1c}
 #log{font-family:ui-monospace,monospace;font-size:12px;background:#0b1220;color:#cbd5e1;border-radius:8px;padding:12px;height:160px;overflow:auto;white-space:pre-wrap}
 .ok{color:#34d399}.err{color:#f87171}.muted{color:#64748b}.hide{display:none}
 a{color:#2563eb}
</style></head><body>
<header><span class="b">▦ Acme Portal</span><span id="hdr" class="muted" style="font-size:13px">not signed in</span></header>
<div class="wrap">
 <div id="loginCard" class="card">
  <h2>Sign in</h2>
  <div class="row">
   <div><label>Username</label><input id="u" value="bob" list="users"/>
     <datalist id="users"><option>alice</option><option>bob</option><option>charlie</option><option>mallory</option></datalist></div>
   <div><label>Password</label><input id="p" type="password" value="acme"/></div>
   <button class="primary" onclick="login()">Log in</button>
  </div>
  <p class="muted" style="font-size:12px;margin-top:10px">alice=dev, bob=analyst, charlie=admin, mallory=compromised. Wrong password a few times to trigger a brute-force signal.</p>
 </div>

 <div id="app" class="hide">
  <div class="card"><div class="row" style="justify-content:space-between">
    <div>Signed in as <b id="me"></b> <span id="meRole" class="pill"></span></div>
    <div><button class="sm" onclick="doAdmin()">Open Admin Console</button> <button class="sm" onclick="logout()">Log out</button></div>
  </div></div>

  <div class="card">
   <h2>Customer Records</h2>
   <div class="row" style="margin-bottom:10px">
     <div><label>New record name</label><input id="rn" placeholder="Acme Inc"/></div>
     <button onclick="createRec()">Create</button>
     <button onclick="exportRecs()">Export all (bulk)</button>
     <button class="danger" onclick="force('customer_records')">Force access ×5</button>
   </div>
   <div id="recsArea" class="muted">—</div>
  </div>

  <div class="card">
   <h2>Files</h2>
   <div id="files" class="grid"></div>
  </div>

  <div class="card"><h2>Activity</h2><div id="log"><span class="muted">actions appear here…</span></div></div>
 </div>
 <p class="muted" style="font-size:12px;text-align:center">Monitored by TraceGuard · see alerts at <a href="${DASHBOARD}/alerts" target="_blank">${DASHBOARD}/alerts</a></p>
</div>
<script>
 let token=null,me=null;
 const files=${JSON.stringify(FILES)};
 const log=document.getElementById('log');
 function line(c,m){const t=new Date().toLocaleTimeString();log.innerHTML='<div class="'+c+'">['+t+'] '+m+'</div>'+log.innerHTML}
 async function post(n,b){const r=await fetch('/api/'+n,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b||{})});return r.json()}
 async function login(){
   const r=await post('login',{username:u.value.trim(),password:p.value});
   if(!r.ok){line('err','login failed ('+(r.failures||0)+') — '+r.error);return}
   token=r.token;me=r;
   document.getElementById('loginCard').classList.add('hide');document.getElementById('app').classList.remove('hide');
   document.getElementById('me').textContent=r.username;
   document.getElementById('meRole').textContent=r.role+(r.compromised?' · compromised':'');
   document.getElementById('meRole').className='pill'+(r.compromised?' red':'');
   document.getElementById('hdr').textContent=r.username+' ('+r.role+')';
   line('ok','signed in as '+r.username);loadRecs();renderFiles();
 }
 async function logout(){await post('logout',{token});token=null;location.reload()}
 async function loadRecs(){
   const r=await post('records',{token});
   if(!r.granted){document.getElementById('recsArea').innerHTML='<span class="err">⛔ Access denied — your role cannot view customer records (unauthorized-access event sent).</span>';line('err','⛔ DENIED: view customer records');return}
   document.getElementById('recsArea').innerHTML='<table><thead><tr><th>ID</th><th>Name</th><th>Owner</th><th>Tier</th><th></th></tr></thead><tbody>'+
     r.records.map(x=>'<tr><td>'+x.id+'</td><td>'+x.name+'</td><td>'+x.owner+'</td><td>'+x.tier+'</td><td><button class="sm" onclick="modify(\\''+x.id+'\\')">Modify</button></td></tr>').join('')+'</tbody></table>';
   line('ok','viewed customer records ('+r.records.length+')');
 }
 async function createRec(){const r=await post('createRecord',{token,name:document.getElementById('rn').value});if(r.granted){line('ok','created record');loadRecs()}else line('err','⛔ DENIED: create record')}
 async function modify(id){const r=await post('modifyRecord',{token,id});line(r.granted?'ok':'err',(r.granted?'✓ modified ':'⛔ DENIED modify ')+id)}
 async function exportRecs(){const r=await post('exportRecords',{token});line(r.granted?'ok':'err',r.granted?'✓ exported 5000 records (bulk)':'⛔ DENIED export')}
 function renderFiles(){document.getElementById('files').innerHTML=files.map(f=>'<div class="card" style="margin:0"><div style="font-weight:600;font-size:13px">'+f.name+'</div><div class="muted" style="font-size:11px;margin:4px 0 8px">needs: '+f.perm+'</div><button class="sm" onclick="download(\\''+f.id+'\\')">Download</button></div>').join('')}
 async function download(id){const r=await post('download',{token,fileId:id});line(r.granted?'ok':'err',(r.granted?'✓ downloaded ':'⛔ DENIED download ')+(r.file||id))}
 async function doAdmin(){const r=await post('admin',{token});line(r.granted?'ok':'err',r.granted?'✓ opened Admin Console':'⛔ DENIED: admin console (unauthorized-access event sent)')}
 async function force(res){line('muted','forcing access to '+res+'…');const r=await post('force',{token,resourceId:res});line('err',r.note||r.error)}
</script>
</body></html>`;
