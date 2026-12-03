// Admin: unlock with the server's ADMIN_TOKEN, flip home/away, edit the JSON config.
const $ = (id) => document.getElementById(id);
const KEY = 'homesentinel-admin-token';

let token = '';
let config = null;

function readToken() {
  try {
    return sessionStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

function storeToken(value) {
  try {
    if (value) sessionStorage.setItem(KEY, value);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage blocked: token lives only in memory */
  }
}

function say(text, kind = '') {
  const msg = $('msg');
  msg.textContent = text;
  msg.dataset.kind = kind;
}

async function api(method, body) {
  const res = await fetch('/api/admin/config', {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const details = Array.isArray(data.details) ? `\n• ${data.details.join('\n• ')}` : '';
    throw Object.assign(new Error(`${data.error ?? `Error ${res.status}`}${details}`), { status: res.status });
  }
  return data.config;
}

function fill(next) {
  config = next;
  document.querySelector(`input[name="where"][value="${next.owner.atHome ? 'home' : 'away'}"]`).checked = true;
  $('owner-note').value = next.owner.note ?? '';
  $('json').value = JSON.stringify(next, null, 2);
  document.body.dataset.tone = next.owner.atHome ? 'ok' : 'warn';
}

async function unlock(value) {
  token = value;
  try {
    fill(await api('GET'));
    storeToken(value);
    $('login').hidden = true;
    $('editor').hidden = false;
    say('');
  } catch (err) {
    storeToken('');
    token = '';
    say(err.message, 'error');
  }
}

/** Quick controls win over whatever is in the JSON box for those two fields. */
function collect() {
  let parsed;
  try {
    parsed = JSON.parse($('json').value);
  } catch (err) {
    throw new Error(`The config isn't valid JSON: ${err.message}`);
  }
  const atHome = document.querySelector('input[name="where"]:checked')?.value !== 'away';
  return { ...parsed, owner: { ...parsed.owner, atHome, note: $('owner-note').value.trim() || null } };
}

async function save() {
  const button = $('save');
  button.disabled = true;
  try {
    fill(await api('PUT', collect()));
    say('Saved. Status pages pick it up on their next check.', 'ok');
  } catch (err) {
    if (err.status === 401) {
      $('login').hidden = false;
      $('editor').hidden = true;
    }
    say(err.message, 'error');
  } finally {
    button.disabled = false;
  }
}

$('login').addEventListener('submit', (event) => {
  event.preventDefault();
  unlock($('token').value.trim());
});
$('save').addEventListener('click', save);
document.querySelectorAll('input[name="where"]').forEach((input) =>
  input.addEventListener('change', () => {
    document.body.dataset.tone = input.value === 'home' ? 'ok' : 'warn';
  }),
);

const saved = readToken();
if (saved) unlock(saved);
