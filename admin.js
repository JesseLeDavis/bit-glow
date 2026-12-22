// BitGlow Admin Panel
const API_BASE = '/api/admin.php';
const TOKEN_KEY = 'bitglow_admin_token';

// ============================================================================
// Helpers
// ============================================================================

const $ = (id) => document.getElementById(id);

function esc(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
}

function formatTime12(time24) {
    if (!time24) return '';
    const [h, m] = time24.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

const asDate = (d) => new Date(d + 'T12:00:00');
const todayISO = () => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
};
const shortDate = (d) => d ? asDate(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const longDate = (d) => asDate(d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const stampDate = (s) => new Date(String(s).replace(' ', 'T')).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const money = (n) => '$' + Number(n).toLocaleString('en-US');
const fmtMins = (m) => {
    if (!m) return '0m';
    const h = Math.floor(m / 60), r = m % 60;
    return h ? `${h}h${r ? ` ${r}m` : ''}` : `${r}m`;
};
const clientLabel = (c) => c.business ? `${c.business} (${c.name})` : c.name;
const telHref = (p) => 'tel:' + String(p).replace(/[^0-9+]/g, '');
const mailto = (email, subject) => `mailto:${esc(email)}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`;

function dayLabel(date) {
    const t = todayISO();
    if (date === t) return 'Today';
    const tm = new Date(asDate(t).getTime() + 86400000).toISOString().slice(0, 10);
    if (date === tm) return 'Tomorrow';
    return asDate(date).toLocaleDateString('en-US', { weekday: 'short' });
}

function relDue(mins) {
    const abs = Math.abs(mins);
    const txt = abs < 60 ? `${abs}m` : abs < 1440 ? `${Math.round(abs / 60)}h` : `${Math.round(abs / 1440)}d`;
    return mins < 0 ? `Overdue by ${txt}` : `Due in ${txt}`;
}

const empty = (title, text = '') => `<div class="empty">${title ? `<b>${title}</b>` : ''}${text}</div>`;

let toastTimer;
function toast(msg, isError = false, onUndo = null) {
    const el = $('toast');
    el.textContent = msg;
    if (onUndo) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Undo';
        btn.addEventListener('click', () => { el.hidden = true; onUndo(); }, { once: true });
        el.appendChild(btn);
    }
    el.classList.toggle('error', isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, onUndo ? 8000 : 2600);
}

// ============================================================================
// Bits: the cube from the logo. A dark cube needs Jesse; a lit one is done or doing well.
// Each tab's header stacks them up from its own numbers.
// ============================================================================

const BITS_HIGH = 6;

function cube(x, y, lit) {
    const w = 24, h = 13.86, d = 27.7;   // half-width, half-depth and height of an isometric cube
    const face = (cls, pts) => `<polygon class="${cls}" points="${pts.map(([a, b]) => `${x + a},${y + b}`).join(' ')}"/>`;
    return `<g class="cube${lit ? ' lit' : ''}">
        ${face('c-left', [[-w, 0], [0, h], [0, h + d], [-w, d]])}
        ${face('c-right', [[w, 0], [0, h], [0, h + d], [w, d]])}
        ${face('c-top', [[0, -h], [w, 0], [0, h], [-w, 0]])}
    </g>`;
}

function stack(n, lit, high) {
    const height = 27.7 * high + 34;
    let art = `<polygon class="plinth" points="28,${height - 31} 52,${height - 17} 28,${height - 3} 4,${height - 17}"/>`;
    for (let i = 0; i < n; i++) art += cube(28, height - 17 - 27.7 * (i + 1), lit);
    return `<svg viewBox="0 0 56 ${height}" width="56" height="${height}" aria-hidden="true">${art}</svg>`;
}

/** stacks: [{label, n, lit, text?}]. One cube is one thing until a stack would be too tall. */
function drawBits(id, stacks, unitName = 'things') {
    const most = Math.max(1, ...stacks.map(s => s.n));
    const unit = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000].find(u => most / u <= BITS_HIGH) || Math.ceil(most / BITS_HIGH);
    const high = Math.ceil(most / unit);
    const key = JSON.stringify([stacks, unit]);
    const el = $(id);
    if (el.dataset.key === key) return;   // nothing changed, so nothing moves
    const before = JSON.parse(el.dataset.counts || '{}');
    el.dataset.key = key;
    el.dataset.counts = JSON.stringify(Object.fromEntries(stacks.map(s => [s.label, s.n])));
    el.innerHTML = stacks.map(s => `
        <div class="bit-col${s.label in before && s.n > before[s.label] ? ' grew' : ''}">
            ${stack(Math.ceil(s.n / unit), s.lit, high)}
            <b>${esc(s.text ?? s.n)}</b><span>${esc(s.label)}</span>
        </div>`).join('') + (unit > 1 ? `<p class="bit-key">One cube is up to ${unit} ${esc(unitName)}</p>` : '');
}

// The logo, built from 27 cubes with the front one still dark
const front = [0, 1, 2];
$('login-art').innerHTML = `<svg viewBox="0 0 156 184">${front.flatMap(k => front.flatMap(i => front.map(j =>
    cube(78 + (i - j) * 24, 72 + (i + j) * 13.86 - k * 27.7, i + j + k < 6)))).join('')}</svg>`;

// ============================================================================
// API
// ============================================================================

const getToken = () => localStorage.getItem(TOKEN_KEY);
const setToken = (t) => localStorage.setItem(TOKEN_KEY, t);
const clearToken = () => localStorage.removeItem(TOKEN_KEY);

async function apiFetch(action, opts = {}) {
    // The browser sets its own Content-Type (with the boundary) for a file upload
    const headers = { ...(opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(opts.headers || {}) };
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const resp = await fetch(`${API_BASE}?action=${action}`, { ...opts, headers });
    if (resp.status === 401) {
        clearToken();
        showLogin();
        throw new Error('Your session ended. Sign in again.');
    }
    return resp.json();
}

const post = (action, body) => apiFetch(action, { method: 'POST', body: JSON.stringify(body) });

// Run an action, then refresh the current view and the sidebar counts
async function act(fn, okMsg) {
    try {
        const res = await fn();
        if (res && res.success === false) throw new Error(res.error || 'That didn\'t save. Try again.');
        if (okMsg) toast(okMsg);
    } catch (err) {
        toast(err.message || 'That didn\'t save. Try again.', true);
    }
    refreshCounts();
    loadView(currentView);
}

// ============================================================================
// Login and views
// ============================================================================

function showLogin() {
    document.body.dataset.view = 'login';
    $('dashboard-view').hidden = true;
    $('login-view').hidden = false;
    $('login-password').focus();
}

function showDashboard() {
    $('login-view').hidden = true;
    $('dashboard-view').hidden = false;
    route();
    refreshCounts();
}

$('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('login-btn');
    const errEl = document.querySelector('.login-error');
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    errEl.hidden = true;
    try {
        const resp = await fetch(`${API_BASE}?action=login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: $('login-password').value })
        });
        const data = await resp.json();
        if (data.success && data.token) {
            setToken(data.token);
            $('login-password').value = '';
            showDashboard();
        } else {
            errEl.textContent = data.error || 'That password isn\'t right.';
            errEl.hidden = false;
        }
    } catch {
        errEl.textContent = 'Couldn\'t reach the server. Check your connection and try again.';
        errEl.hidden = false;
    } finally {
        btn.disabled = false;
        btn.textContent = 'Sign in';
    }
});

$('logout-btn').addEventListener('click', () => {
    clearToken();
    showLogin();
});

const VIEWS = ['today', 'bookings', 'messages', 'leads', 'clients', 'availability', 'bitparty', 'waitlist'];
let currentView = 'today';

function route() {
    const v = location.hash.slice(1);
    currentView = VIEWS.includes(v) ? v : 'today';
    document.body.dataset.view = currentView;
    VIEWS.forEach(name => { $(`view-${name}`).hidden = name !== currentView; });
    document.querySelectorAll('.side-nav a').forEach(a => {
        const on = a.dataset.view === currentView;
        a.classList.toggle('active', on);
        if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
        if (on && a.scrollIntoView && window.innerWidth < 820) a.scrollIntoView({ block: 'nearest', inline: 'center' });
    });
    document.title = `${document.querySelector(`.side-nav a[data-view="${currentView}"]`).firstChild.textContent.trim()} · BitGlow Admin`;
    loadView(currentView);
}

window.addEventListener('hashchange', () => { if (!$('dashboard-view').hidden) { route(); window.scrollTo(0, 0); } });

function loadView(v) {
    ({ today: loadToday, bookings: loadBookings, messages: loadMessages, leads: () => loadLeads(), clients: loadClientsTab,
       availability: loadAvailability, bitparty: loadReleases, waitlist: loadWaitlist })[v]();
}

function setCount(id, n, cls = '') {
    const el = $(id);
    el.hidden = !n;
    el.textContent = n || '';
    el.className = 'count' + (cls ? ' ' + cls : '');
}

async function refreshCounts() {
    try {
        const [stats, clients, wl, leads] = await Promise.all([
            apiFetch('stats'),
            apiFetch('clients&status=active'),
            apiFetch('waitlist&limit=1'),
            apiFetch('leads&status=today')
        ]);
        const s = clients.summary;
        setCount('count-bookings', stats.pendingBookings, 'hot');
        setCount('count-messages', stats.unreadContacts, 'hot');
        setCount('count-clients', s.overdue || s.open_requests, s.overdue ? 'alert' : '');
        setCount('count-waitlist', wl.counts.all);
        const leadWork = leads.summary.today + leads.summary.drafts;
        setCount('count-leads', leadWork, 'hot');
        const needs = stats.pendingBookings + stats.unreadContacts + s.open_requests + leadWork;
        setCount('count-today', needs, s.overdue ? 'alert' : 'hot');
    } catch { /* counts are a nice-to-have */ }
}

// ============================================================================
// Today
// ============================================================================

async function loadToday() {
    const h = new Date().getHours();
    $('today-hello').textContent = h < 12 ? 'Good morning, Jesse' : h < 18 ? 'Good afternoon, Jesse' : 'Good evening, Jesse';

    const needsEl = $('needs-list');
    const upEl = $('upcoming-list');
    try {
        const [stats, clients, requests, pending, approved, messages, wl, leads] = await Promise.all([
            apiFetch('stats'),
            apiFetch('clients&status=active'),
            apiFetch('requests&status=open'),
            apiFetch('bookings&status=pending&limit=50'),
            apiFetch('bookings&status=approved&limit=50'),
            apiFetch('contacts&status=new&limit=20'),
            apiFetch('waitlist&limit=1'),
            apiFetch('leads&status=today')
        ]);

        // Ledger
        $('led-next').textContent = stats.nextBooking
            ? `${dayLabel(stats.nextBooking.date)} ${asDate(stats.nextBooking.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${formatTime12(stats.nextBooking.start_time)}`
            : 'None booked';
        $('led-mrr').textContent = money(clients.summary.mrr);

        // Needs you: overdue requests, then call requests, then open requests, then today's leads, then messages
        const today = todayISO();
        const items = [];
        requests.requests.filter(r => r.state !== 'replied').forEach(r => {
            const overdue = r.state === 'overdue';
            items.push({ rank: overdue ? 0 : 2, sort: r.minutes_left, html: `
                <div class="row ${overdue ? 'k-overdue' : 'k-request'}">
                    <div class="row-main">
                        <div class="kind">${overdue ? 'Overdue client request' : 'Client request'}${r.urgent ? ' · <span class="tag-urgent">Urgent</span>' : ''}</div>
                        <div class="row-title">${esc(r.summary)}</div>
                        <div class="row-sub"><span>${esc(r.client_business || r.client_name)}</span><span class="plan plan-${esc(r.client_plan)}">${esc(r.plan_name)}</span><span>${relDue(r.minutes_left)}</span></div>
                    </div>
                    <div class="row-actions">
                        ${r.client_email ? `<a class="act" href="${mailto(r.client_email, 'Re: ' + r.summary)}">Email</a>` : ''}
                        <button class="act go" data-act="request-replied" data-id="${r.id}">Mark replied</button>
                    </div>
                </div>` });
        });
        pending.bookings.filter(b => b.date >= today).forEach(b => {
            items.push({ rank: 1, sort: b.date + b.start_time, html: `
                <div class="row k-call">
                    <div class="row-main">
                        <div class="kind">Call request</div>
                        <div class="row-title">${esc(b.name)}</div>
                        <div class="row-sub"><span>${dayLabel(b.date)}, ${asDate(b.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at <time>${formatTime12(b.start_time)}</time></span><a href="${mailto(b.email)}">${esc(b.email)}</a>${b.phone ? `<a href="${telHref(b.phone)}">${esc(b.phone)}</a>` : ''}</div>
                    </div>
                    <div class="row-actions">
                        <button class="act" data-act="booking-status" data-status="declined" data-id="${b.id}">Decline</button>
                        <button class="act go" data-act="booking-status" data-status="approved" data-id="${b.id}">Approve</button>
                    </div>
                </div>` });
        });
        const { today: contacts, drafts } = leads.summary;
        if (contacts || drafts) {
            const parts = [contacts && `${contacts} business${contacts > 1 ? 'es' : ''} to contact`, drafts && `${drafts} email${drafts > 1 ? 's' : ''} to check`].filter(Boolean);
            items.push({ rank: 3, sort: '', html: `
                <div class="row k-lead">
                    <div class="row-main">
                        <div class="kind">Finding clients</div>
                        <div class="row-title">${parts.join(' and ')}</div>
                    </div>
                    <div class="row-actions"><a class="act go" href="#leads">Open leads</a></div>
                </div>` });
        }
        messages.contacts.forEach(c => {
            items.push({ rank: 4, sort: -new Date(String(c.created_at).replace(' ', 'T')).getTime(), html: `
                <div class="row k-message">
                    <div class="row-main">
                        <div class="kind">New message · ${stampDate(c.created_at)}</div>
                        <div class="row-title">${esc(c.name)}${c.subject ? ` <span class="opt">· ${esc(c.subject)}</span>` : ''}</div>
                        <div class="row-sub"><span>${esc(String(c.message).slice(0, 140))}${String(c.message).length > 140 ? '…' : ''}</span></div>
                    </div>
                    <div class="row-actions">
                        <button class="act" data-act="contact-status" data-status="read" data-id="${c.id}">Mark read</button>
                        <a class="act go" href="${mailto(c.email, 'Re: ' + (c.subject || 'Your message to BitGlow'))}" data-act="contact-reply" data-id="${c.id}">Reply</a>
                    </div>
                </div>` });
        });
        const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
        const waiting = [
            { label: 'To contact', n: contacts, say: plural(contacts, 'business to contact', 'businesses to contact') },
            { label: 'Emails to check', n: drafts, say: plural(drafts, 'email to check', 'emails to check') },
            { label: 'Calls to approve', n: pending.bookings.filter(b => b.date >= today).length, say: null },
            { label: 'Client requests', n: requests.requests.filter(r => r.state !== 'replied').length, say: null },
            { label: 'Messages', n: stats.unreadContacts, say: plural(stats.unreadContacts, 'new message', 'new messages') },
        ].filter(w => w.n);
        waiting.forEach(w => { w.say = w.say || (w.label === 'Calls to approve' ? plural(w.n, 'call to approve', 'calls to approve') : plural(w.n, 'client request', 'client requests')); });
        const said = waiting.map(w => w.say);
        $('today-plan').textContent = `${longDate(today)}. ${said.length ? `${said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said.at(-1)}` : said[0]}.` : 'Nothing is waiting on you.'}`;
        drawBits('bits-today', [...waiting, { label: 'Done today', n: stats.doneToday, lit: true }]);

        items.sort((a, b) => a.rank - b.rank || (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0));
        needsEl.innerHTML = items.length ? items.map(i => i.html).join('')
            : empty('All lit. You\'re caught up.', 'New call requests, client requests, leads to contact and messages show up here.');

        // Coming up: approved calls from today on
        const upcoming = approved.bookings.filter(b => b.date >= today)
            .sort((a, b) => (a.date + a.start_time).localeCompare(b.date + b.start_time)).slice(0, 6);
        upEl.innerHTML = upcoming.length ? upcoming.map(b => callRow(b)).join('')
            : empty('', 'No approved calls coming up.');
    } catch (err) {
        needsEl.innerHTML = empty('Couldn\'t load today.', 'Refresh the page to try again.');
        upEl.innerHTML = '';
    }
}

// ============================================================================
// Calls (bookings)
// ============================================================================

let bookingFilter = '';
let bookingPage = 1;

function callRow(b, withNotes = false) {
    const past = b.date < todayISO();
    return `
    <div class="row call${past ? ' is-past' : ''}" data-id="${b.id}">
        <div class="when">
            <b>${dayLabel(b.date)}</b>
            <span>${asDate(b.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
            <time>${formatTime12(b.start_time)} PT</time>
        </div>
        <div class="row-main">
            <div class="row-title">${esc(b.name)}</div>
            <div class="row-sub">
                <a href="${mailto(b.email)}">${esc(b.email)}</a>
                ${b.phone ? `<a href="${telHref(b.phone)}">${esc(b.phone)}</a>` : ''}
            </div>
        </div>
        <div class="row-side">
            <span class="pill pill-${esc(b.status)}">${{ pending: 'To approve', approved: 'Approved', completed: 'Done', declined: 'Declined' }[b.status] || esc(b.status)}</span>
            ${withNotes ? `<div class="row-actions">
                ${b.status === 'pending' ? `
                    <button class="act" data-act="booking-status" data-status="declined" data-id="${b.id}">Decline</button>
                    <button class="act go" data-act="booking-status" data-status="approved" data-id="${b.id}">Approve</button>` : ''}
                ${b.status === 'approved' ? `<button class="act" data-act="booking-status" data-status="completed" data-id="${b.id}">Mark done</button>` : ''}
                <button class="act quiet" data-act="booking-delete" data-id="${b.id}">Delete</button>
            </div>` : ''}
        </div>
        ${withNotes ? `<div class="notes">
            <textarea rows="1" placeholder="Add notes about this call" aria-label="Notes for the call with ${esc(b.name)}" data-notes="${b.id}">${esc(b.notes || '')}</textarea>
        </div>` : ''}
    </div>`;
}

function bindSeg(id, key, onChange) {
    $(id).addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        $(id).querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
        onChange(btn.dataset[key]);
    });
}

bindSeg('booking-filters', 'status', (v) => { bookingFilter = v; bookingPage = 1; loadBookings(); });

async function loadBookings() {
    const list = $('bookings-list');
    const pagEl = $('bookings-pagination');
    try {
        const params = new URLSearchParams({ page: bookingPage, limit: 15 });
        if (bookingFilter) params.set('status', bookingFilter);
        const data = await apiFetch(`bookings&${params}`);
        drawBits('bits-bookings', [
            { label: 'To approve', n: data.counts.pending },
            { label: 'Approved', n: data.counts.approved, lit: true },
            { label: 'Done', n: data.counts.completed, lit: true },
        ], 'calls');
        if (!data.bookings.length) {
            list.innerHTML = empty(bookingFilter ? 'No calls here.' : 'No calls yet.', bookingFilter ? '' : 'When someone books a call from the web design pages, it shows up here.');
            pagEl.innerHTML = '';
            return;
        }
        list.innerHTML = data.bookings.map(b => callRow(b, true)).join('');
        renderPagination(pagEl, data.total, data.page, data.limit, (p) => { bookingPage = p; loadBookings(); });
    } catch {
        list.innerHTML = empty('Couldn\'t load calls.', 'Refresh the page to try again.');
    }
}

// Notes save when you leave the box
document.addEventListener('focusout', async (e) => {
    const ta = e.target.closest('textarea[data-notes]');
    if (!ta || ta.value === ta.defaultValue) return;
    try {
        const res = await post('update-booking', { id: Number(ta.dataset.notes), notes: ta.value });
        if (res && res.success === false) throw new Error();
        ta.defaultValue = ta.value;
        const tag = document.createElement('span');
        tag.className = 'saved';
        tag.textContent = 'Saved';
        ta.parentElement.appendChild(tag);
        setTimeout(() => tag.remove(), 1800);
    } catch {
        toast('Notes didn\'t save. Try again.', true);
    }
});

// ============================================================================
// Messages
// ============================================================================

let messageFilter = '';
let messagePage = 1;

bindSeg('message-filters', 'status', (v) => { messageFilter = v; messagePage = 1; loadMessages(); });

async function loadMessages() {
    const list = $('messages-list');
    const pagEl = $('messages-pagination');
    try {
        const params = new URLSearchParams({ page: messagePage, limit: 15 });
        if (messageFilter) params.set('status', messageFilter);
        const data = await apiFetch(`contacts&${params}`);
        drawBits('bits-messages', [
            { label: 'New', n: data.counts.new },
            { label: 'Read', n: data.counts.read, lit: true },
            { label: 'Archived', n: data.counts.archived, lit: true },
        ], 'messages');
        if (!data.contacts.length) {
            list.innerHTML = empty(messageFilter ? 'No messages here.' : 'No messages yet.');
            pagEl.innerHTML = '';
            return;
        }
        list.innerHTML = data.contacts.map(c => `
            <div class="row${c.status === 'new' ? ' is-new' : ''}">
                <div class="row-main">
                    <div class="row-title">${esc(c.name)}</div>
                    <div class="row-sub">
                        <a href="${mailto(c.email)}">${esc(c.email)}</a>
                        <span>${stampDate(c.created_at)}</span>
                        ${c.subject ? `<span>${esc(c.subject)}</span>` : ''}
                    </div>
                </div>
                <div class="row-side">
                    <span class="pill pill-${esc(c.status)}">${{ new: 'New', read: 'Read', archived: 'Archived' }[c.status] || esc(c.status)}</span>
                </div>
                <div class="row-body">${esc(c.message)}</div>
                <div class="row-actions row-full">
                    <button class="act quiet" data-act="contact-delete" data-id="${c.id}">Delete</button>
                    ${c.status === 'new' ? `<button class="act" data-act="contact-status" data-status="read" data-id="${c.id}">Mark read</button>` : ''}
                    ${c.status !== 'archived' ? `<button class="act" data-act="contact-status" data-status="archived" data-id="${c.id}">Archive</button>` : ''}
                    <a class="act go" href="${mailto(c.email, 'Re: ' + (c.subject || 'Your message to BitGlow'))}" data-act="contact-reply" data-id="${c.id}" data-was="${esc(c.status)}">Reply</a>
                </div>
            </div>`).join('');
        renderPagination(pagEl, data.total, data.page, data.limit, (p) => { messagePage = p; loadMessages(); });
    } catch {
        list.innerHTML = empty('Couldn\'t load messages.', 'Refresh the page to try again.');
    }
}

// ============================================================================
// Leads
// ============================================================================

const LEAD_STATUS_LABELS = { new: 'Not contacted', contacted: 'Contacted', talking: 'Talking', won: 'Client', passed: 'Not a fit', blocked: 'Do not contact' };
const LEAD_METHOD_LABELS = { call: 'Call', email: 'Email', in_person: 'In person', other: 'Other' };
const LEAD_OUTCOME_LABELS = { no_answer: 'No answer', message_left: 'Left a message', sent: 'Sent', interested: 'Interested', not_interested: 'Not interested', do_not_contact: 'Asked not to be contacted' };
const FINDING_STALE_DAYS = 30;   // older than this, look again before mentioning it to anyone
let leadFilter = 'open';
let leadsCache = [];

bindSeg('lead-filters', 'status', (v) => { leadFilter = v; leadSearch = ''; $('lead-search').value = ''; loadLeads(false); });

const isHttp = (u) => /^https?:\/\//i.test(u || '');
const shortUrl = (u) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
const isStale = (date) => !date || (asDate(todayISO()) - asDate(date)) / 86400000 > FINDING_STALE_DAYS;

function findingLine(f, canEdit) {
    const when = f.checked_at ? `Checked ${shortDate(f.checked_at)}` : 'No check date';
    return `<li>
        <span>${esc(f.finding)}</span>
        <span class="seen${isStale(f.checked_at) ? ' stale' : ''}">${when}${isStale(f.checked_at) ? ', check again' : ''}</span>
        ${isHttp(f.url) ? `<a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">Open page</a>` : ''}
        ${canEdit ? `<button class="act quiet" data-act="finding-delete" data-id="${f.id}" aria-label="Remove this problem">Remove</button>` : ''}
    </li>`;
}

const openLeads = new Set();   // expanded rows, kept open when the list reloads
const leadById = (id) => leadsCache.find(x => x.id == id) || todayCache.find(x => x.id == id);

function lastContactLine(l) {
    if (!l.last_contact) return '';
    const c = l.last_contact;
    return `${l.contact_count > 1 ? `Contacted ${l.contact_count} times. ` : ''}${shortDate(c.date)}: ${LEAD_OUTCOME_LABELS[c.outcome] || c.outcome}${c.note ? `, "${c.note}"` : ''}`;
}

const siteLink = (l) => isHttp(l.website) ? `<a href="${esc(l.website)}" target="_blank" rel="noopener noreferrer">${esc(shortUrl(l.website))}</a>` : '';

// One line per lead. The rest opens under it.
function leadRow(l) {
    const blocked = l.status === 'blocked';
    const open = ['new', 'contacted', 'talking'].includes(l.status);
    const due = open && l.follow_up && l.follow_up <= todayISO();
    const expanded = openLeads.has(Number(l.id));
    const more = l.findings.length - 1;
    return `
    <div class="row lead${expanded ? ' is-open' : ''}" data-id="${l.id}">
        <button type="button" class="lead-head" data-act="lead-toggle" data-id="${l.id}" aria-expanded="${expanded}" aria-controls="lead-more-${l.id}">
            <span class="row-title">${esc(l.business)}${l.contact_name ? ` <span class="opt">· ${esc(l.contact_name)}</span>` : ''}</span>
            <span class="lead-line">${blocked ? '' : l.findings.length ? `${esc(l.findings[0].finding)}${more > 0 ? ` <span class="opt">+${more} more</span>` : ''}` : `<span class="opt">${esc([l.industry, l.city].filter(Boolean).join(' · '))}</span>`}</span>
        </button>
        <div class="row-side">
            <span class="pill pill-lead-${esc(l.status)}">${LEAD_STATUS_LABELS[l.status] || esc(l.status)}</span>
            ${open && l.follow_up ? `<span class="lead-when${due ? ' warn' : ''}">Follow up ${l.follow_up === todayISO() ? 'today' : shortDate(l.follow_up)}</span>`
                : open ? `<span class="lead-when prio-${esc(l.priority)}">${esc(l.priority[0].toUpperCase() + l.priority.slice(1))} priority</span>` : ''}
        </div>
        <div class="lead-more" id="lead-more-${l.id}"${expanded ? '' : ' hidden'}>
            ${blocked ? '' : `
            <div class="row-sub">
                ${l.phone ? `<a href="${telHref(l.phone)}">${esc(l.phone)}</a>` : ''}
                ${l.email ? `<a href="${mailto(l.email)}">${esc(l.email)}</a>` : ''}
                ${siteLink(l)}
                ${l.industry ? `<span>${esc(l.industry)}</span>` : ''}
                ${l.city ? `<span>${esc(l.city)}</span>` : ''}
                ${isHttp(l.source) ? `<a href="${esc(l.source)}" target="_blank" rel="noopener noreferrer">Where it was found</a>` : ''}
            </div>
            ${l.offer ? `<div class="facts"><span>Offer: ${esc(l.offer)}</span></div>` : ''}
            ${l.findings.length ? `<ul class="findings">${l.findings.map(f => findingLine(f, true)).join('')}</ul>` : ''}
            ${l.notes ? `<div class="row-body">${esc(l.notes)}</div>` : ''}`}
            <div class="row-actions row-full">
                ${blocked ? '' : `
                <button class="act quiet" data-act="lead-delete" data-id="${l.id}">Delete</button>
                ${l.status !== 'won' ? `<button class="act quiet" data-act="lead-block" data-id="${l.id}">Do not contact</button>` : ''}
                <button class="act" data-act="lead-edit" data-id="${l.id}">Edit</button>`}
                <button class="act" data-act="lead-history" data-id="${l.id}" aria-expanded="false">History</button>
                ${blocked ? '' : `
                <button class="act" data-act="lead-finding" data-id="${l.id}">Add problem</button>
                ${l.client_id ? '' : `<button class="act" data-act="lead-convert" data-id="${l.id}">Make client</button>`}
                ${l.status !== 'won' ? `<button class="act go" data-act="lead-contact" data-id="${l.id}">Log contact</button>` : ''}`}
            </div>
            <div class="history" id="lead-history-${l.id}" hidden></div>
        </div>
    </div>`;
}

let todayCache = [];
let draftsCache = [];
let draftFooter = null;
const fullEmail = (d) => draftFooter ? `${d.body}\n\n${draftFooter}` : d.body;

function todayRow(l) {
    const last = lastContactLine(l);
    return `
    <div class="row today-lead">
        <div class="row-main">
            <div class="row-title">${esc(l.business)}${l.contact_name ? ` <span class="opt">· ${esc(l.contact_name)}</span>` : ''}</div>
            <div class="row-sub">${siteLink(l)}${l.offer ? `<span>Offer: ${esc(l.offer)}</span>` : ''}</div>
        </div>
        <div class="row-side">
            ${l.phone ? `<div class="phone"><a href="${telHref(l.phone)}">${esc(l.phone)}</a><button class="act" data-act="copy" data-copy="${esc(l.phone)}" aria-label="Copy ${esc(l.business)}'s phone number">Copy</button></div>`
                : l.email ? `<a class="act" href="${mailto(l.email)}">Email</a>` : ''}
        </div>
        ${last ? `<div class="last-contact">${esc(last)}</div>` : ''}
        ${l.opener ? `<div class="row-body">${esc(l.opener)}</div>` : ''}
        ${l.findings.length ? `<ul class="findings">${l.findings.map(f => findingLine(f, false)).join('')}</ul>` : ''}
        <div class="row-actions row-full">
            ${l.phone ? `
            <button class="act" data-act="lead-quick" data-outcome="no_answer" data-id="${l.id}">No answer</button>
            <button class="act" data-act="lead-quick" data-outcome="message_left" data-id="${l.id}">Left a message</button>
            <button class="act" data-act="lead-quick" data-outcome="not_interested" data-id="${l.id}">Not interested</button>` : ''}
            <button class="act go" data-act="lead-contact" data-outcome="interested" data-id="${l.id}">${l.phone ? 'We talked' : 'Log contact'}</button>
        </div>
    </div>`;
}

function draftRow(d) {
    const full = fullEmail(d);
    return `
    <div class="row">
        <div class="row-main">
            <div class="kind">${d.kind === 'follow_up' ? 'Follow-up' : 'First email'} to ${esc(d.business)}</div>
            <div class="row-title">${esc(d.subject)}</div>
            <div class="row-sub"><span>${esc(d.email)}</span>${siteLink(d)}</div>
        </div>
        <div class="row-body">${esc(full)}</div>
        <div class="row-actions row-full">
            <button class="act quiet" data-act="draft-skip" data-id="${d.id}">Skip</button>
            <button class="act" data-act="draft-edit" data-id="${d.id}">Edit</button>
            ${draftFooter ? `<button class="act" data-act="draft-copy" data-id="${d.id}">Copy message</button>
            <a class="act" href="mailto:${esc(d.email)}?subject=${encodeURIComponent(d.subject)}&amp;body=${encodeURIComponent(full.replace(/\n/g, '\r\n'))}">Open in email</a>
            <button class="act go" data-act="draft-sent" data-id="${d.id}">I sent it</button>` : ''}
        </div>
    </div>`;
}

// The day's work: who to contact, and emails to check
async function loadLeadPlan() {
    try {
        const [day, mail] = await Promise.all([apiFetch('leads&status=today'), apiFetch('lead-drafts')]);
        const logged = day.summary.logged_today;
        todayCache = day.leads;
        draftsCache = mail.drafts;
        draftFooter = mail.footer;
        $('calls-list').innerHTML = day.leads.length ? day.leads.map(todayRow).join('')
            : empty('That\'s everyone for today.', mail.drafts.length ? 'There are still emails to check below.' : '');
        $('calls-panel').hidden = !day.leads.length && !logged;
        $('logged-today').textContent = logged ? `${logged} logged today` : '';
        $('drafts-list').innerHTML = mail.drafts.map(draftRow).join('');
        $('drafts-panel').hidden = !mail.drafts.length;
        $('drafts-note').hidden = !!mail.footer;
        $('agent-run').hidden = !day.last_run;
        $('agent-run').textContent = day.last_run ? `Agent last ran ${stampTime(day.last_run.finished_at)}. ${day.last_run.summary}` : '';
    } catch {
        toast('Couldn\'t load today\'s calls and emails. Refresh to try again.', true);
    }
}

// Log a contact, say when the follow-up is, and offer Undo
async function logContact(send, label) {
    try {
        const res = await send();
        if (!res.success) throw new Error(res.error);
        toast(`${label}. ${res.follow_up ? `Follow up ${longDate(res.follow_up)}.` : 'No follow-up set.'}`, false,
            () => act(() => post('undo-contact', { id: res.activity_id }), 'Undone'));
    } catch (err) {
        toast(err.message || 'That didn\'t save. Try again.', true);
    }
    refreshCounts();
    loadLeads();
}

async function copyText(text, okMsg) {
    try {
        await navigator.clipboard.writeText(text);
        toast(okMsg);
    } catch {
        toast('Couldn\'t copy that. Select the text and copy it instead.', true);
    }
}

let leadSearch = '';
let searchTimer;
let leadsRun = 0;   // so a slow answer to an earlier search can't replace a newer one
$('lead-search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { leadSearch = e.target.value.trim().toLowerCase(); loadLeads(false); }, 200);
});

function matchesSearch(l) {
    const digits = leadSearch.replace(/\D/g, '');
    const text = [l.business, l.contact_name, l.email, l.website, l.industry, l.city, l.notes, ...l.findings.map(f => f.finding)].join(' ').toLowerCase();
    return text.includes(leadSearch) || (digits.length >= 3 && !/[a-z]/.test(leadSearch) && String(l.phone || '').replace(/\D/g, '').includes(digits));
}

async function loadLeads(withPlan = true) {
    const list = $('leads-list');
    const run = ++leadsRun;
    if (withPlan) loadLeadPlan();
    try {
        const data = await apiFetch(`leads&status=${leadSearch ? 'all' : leadFilter}`);
        if (run !== leadsRun) return;
        leadsCache = data.leads;
        const s = data.summary;
        drawBits('bits-leads', [
            { label: 'Not contacted', n: s.to_contact },
            { label: 'Follow-ups due', n: s.due },
            { label: 'Talking', n: s.talking, lit: true },
            { label: 'Became clients', n: s.won, lit: true },
        ], 'leads');
        const shown = leadSearch ? data.leads.filter(matchesSearch) : data.leads;
        list.innerHTML = shown.length ? shown.map(leadRow).join('')
            : leadSearch ? empty('No leads match that.')
            : leadFilter === 'open' ? empty('No open leads.', 'Add one, or import your tracker as a CSV.')
            : leadFilter === 'due' ? empty('No follow-ups due.')
            : empty('No leads here.');
    } catch {
        if (run === leadsRun) list.innerHTML = empty('Couldn\'t load leads.', 'Refresh the page to try again.');
    }
}

async function showLeadHistory(id, btn) {
    const box = $(`lead-history-${id}`);
    const show = box.hidden;
    box.hidden = !show;
    btn.textContent = show ? 'Hide history' : 'History';
    btn.setAttribute('aria-expanded', String(show));
    if (!show) return;
    box.innerHTML = '<p class="h-empty">Loading…</p>';
    try {
        const { activity } = await apiFetch(`lead-history&id=${id}`);
        box.innerHTML = activity.length ? activity.map(a => `
            <div class="h-row lead-h">
                <span>${shortDate(a.date)}</span>
                <span>${LEAD_METHOD_LABELS[a.method] || esc(a.method)}: ${LEAD_OUTCOME_LABELS[a.outcome] || esc(a.outcome)}</span>
                <span>${esc(a.note || '')}</span>
            </div>`).join('') : '<p class="h-empty">No contact yet.</p>';
    } catch {
        box.innerHTML = '<p class="h-empty">Couldn\'t load history. Try again.</p>';
    }
}

$('import-leads-btn').addEventListener('click', () => $('leads-csv').click());
$('leads-csv').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const result = $('import-result');
    result.hidden = true;
    try {
        const res = await post('import-leads', { csv: await file.text() });
        if (!res.success) throw new Error(res.error);
        toast(`${res.added} lead${res.added === 1 ? '' : 's'} added`);
        result.textContent = res.skipped.length ? `Skipped ${res.skipped.length}. ${res.skipped.join('. ')}.` : '';
        result.hidden = !res.skipped.length;
    } catch (err) {
        toast(err.message || 'That file didn\'t import. Try again.', true);
    }
    e.target.value = '';
    refreshCounts();
    loadLeads();
});

// ============================================================================
// Bit Party waitlist
// ============================================================================

const WAITLIST_LABELS = { kit: 'Kit', ready: 'Ready to play', either: 'Not sure' };
let waitlistFilter = '';
let waitlistPage = 1;

bindSeg('waitlist-filters', 'interest', (v) => { waitlistFilter = v; waitlistPage = 1; loadWaitlist(); });

async function loadWaitlist() {
    const list = $('waitlist-list');
    const pagEl = $('waitlist-pagination');
    try {
        const params = new URLSearchParams({ page: waitlistPage, limit: 50 });
        if (waitlistFilter) params.set('interest', waitlistFilter);
        const data = await apiFetch(`waitlist&${params}`);

        $('waitlist-filters').querySelectorAll('button').forEach(b => {
            const key = b.dataset.interest || 'all';
            b.innerHTML = `${key === 'all' ? 'All' : WAITLIST_LABELS[key]}<span class="n">${data.counts[key] || 0}</span>`;
        });

        drawBits('bits-waitlist', ['kit', 'ready', 'either'].map(k => ({ label: WAITLIST_LABELS[k], n: data.counts[k] || 0, lit: true })), 'people');

        if (!data.entries.length) {
            list.innerHTML = data.counts.all ? empty('No signups in this group.')
                : empty('No signups yet.', 'They show up here when someone joins from bitglow.tech/bit-party.');
            pagEl.innerHTML = '';
            return;
        }
        list.innerHTML = data.entries.map(w => `
            <div class="row">
                <div class="row-main">
                    <div class="row-title"><a href="${mailto(w.email)}">${esc(w.email)}</a></div>
                    <div class="row-sub"><span>Joined ${stampDate(w.created_at)}</span></div>
                </div>
                <div class="row-side inline">
                    <span class="pill pill-${esc(w.interest)}">${esc(WAITLIST_LABELS[w.interest] || w.interest)}</span>
                    <button class="act quiet" data-act="waitlist-delete" data-id="${w.id}">Remove</button>
                </div>
            </div>`).join('');
        renderPagination(pagEl, data.total, data.page, data.limit, (p) => { waitlistPage = p; loadWaitlist(); });
    } catch {
        list.innerHTML = empty('Couldn\'t load the waitlist.', 'Refresh the page to try again.');
    }
}

$('waitlist-csv-btn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
        const resp = await fetch(`${API_BASE}?action=waitlist-csv`, { headers: { 'Authorization': `Bearer ${getToken()}` } });
        if (resp.status === 401) { clearToken(); showLogin(); return; }
        if (!resp.ok) throw new Error();
        const url = URL.createObjectURL(await resp.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = `bit-party-waitlist-${todayISO()}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
        toast('The CSV didn\'t download. Try again in a minute.', true);
    } finally {
        btn.disabled = false;
    }
});

// ============================================================================
// Bit Party releases
// ============================================================================

const fmtBytes = (n) => n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`;
const stampTime = (s) => new Date(String(s).replace(' ', 'T')).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

const releaseZip = $('release-zip');
const releaseForm = $('release-preview');
let releasePreview = null;   // what the server said about the chosen zip, plus the file itself
let previewRun = 0;          // so a slow answer about an earlier file can't replace a newer one

function releaseMsg(text, isError = false) {
    $('release-msg').textContent = text;
    $('release-msg').hidden = !text;
    $('release-msg').classList.toggle('error', isError);
}

function resetRelease() {
    previewRun++;
    releasePreview = null;
    releaseZip.value = '';
    releaseForm.hidden = true;
    releaseMsg('');
}

async function sendRelease(action, fields) {
    const body = new FormData();
    Object.entries(fields).forEach(([k, v]) => body.append(k, v));
    let res;
    try {
        res = await apiFetch(action, { method: 'POST', body });
    } catch (err) {
        // Not JSON, or no answer: the host turned it away before PHP, or the zip changed on disk since it was picked
        if (err instanceof SyntaxError || err instanceof TypeError) throw new Error('The upload didn\'t go through. Choose the zip again and retry.');
        throw err;
    }
    if (!res.success) throw new Error(res.error || 'That didn\'t work. Try again.');
    return res;
}

releaseZip.addEventListener('change', async () => {
    const file = releaseZip.files[0];
    const run = ++previewRun;
    releasePreview = null;
    releaseForm.hidden = true;
    if (!file) { releaseMsg(''); return; }
    if (file.size > 8 * 1024 * 1024) { releaseMsg('The zip is too big. The limit is 8 MB.', true); return; }
    releaseMsg('Checking the zip…');
    try {
        const p = await sendRelease('bp-preview', { zip: file });
        if (run !== previewRun) return;
        releasePreview = { ...p, file };
        $('rp-version').textContent = p.version;
        $('rp-released').textContent = shortDate(p.released);
        $('rp-live').textContent = p.live_version || 'Nothing yet';
        $('rp-files').innerHTML = Object.entries(p.files).map(([name, size]) => `<li><b>${esc(name)}</b> ${fmtBytes(size)}</li>`).join('');
        $('rp-notes').value = p.notes.join('\n');
        const warnings = [];
        if (p.already_published) warnings.push(`${p.version} is already published with this exact firmware. Publishing again updates its notes and makes it live.`);
        if (p.older_than_live) warnings.push(`This is older than ${p.live_version}, which is live now.`);
        $('rp-warning').textContent = warnings.join(' ');
        $('rp-warning').hidden = !warnings.length;
        $('rp-publish').textContent = `Publish ${p.version}`;
        releaseMsg('');
        releaseForm.hidden = false;
    } catch (err) {
        if (run !== previewRun) return;
        releaseZip.value = '';   // so picking the same file again, once fixed, counts as a change
        releaseMsg(err.message, true);
    }
});

$('rp-cancel').addEventListener('click', resetRelease);

releaseForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const p = releasePreview;
    if (!p || !confirm(`Publish Bit Party ${p.version}?\n\nThis goes live to every hub that checks for updates.`)) return;
    const controls = [$('rp-publish'), $('rp-cancel'), releaseZip];
    controls.forEach(c => { c.disabled = true; });
    releaseMsg('Publishing…');
    try {
        await sendRelease('bp-publish', { zip: p.file, sha256: p.sha256, notes: $('rp-notes').value });
        resetRelease();
        toast(`Bit Party ${p.version} is live`);
    } catch (err) {
        releaseMsg(err.message, true);
    } finally {
        controls.forEach(c => { c.disabled = false; });
    }
    loadReleases();
});

async function loadReleases() {
    const list = $('releases-list');
    const warn = $('releases-warning');
    try {
        const data = await apiFetch('bp-releases');
        if (!data.success) throw new Error();
        const live = data.releases.find(r => r.is_live);
        drawBits('bits-bitparty', data.releases.length
            ? data.releases.slice(0, 5).map(r => ({ label: r.is_live ? 'Live now' : 'Published', n: 1, text: r.version, lit: r.is_live }))
            : [{ label: 'Releases', n: 0 }]);
        // The database and the files should always agree. If something outside the panel changed the files, say so.
        const mismatch = (live ? live.version : null) !== data.manifest_version;
        warn.hidden = !mismatch;
        warn.textContent = !mismatch ? '' : `${data.manifest_version ? `Hubs are being told the latest version is ${data.manifest_version}` : 'manifest.json is missing, so hubs can\'t see any release'}${live ? `, but ${live.version} should be live. Use Restore on ${live.version} to put it back.` : '.'}`;
        if (!data.releases.length) {
            list.innerHTML = empty('No releases yet.', 'Choose a zip above to publish the first one.');
            return;
        }
        list.innerHTML = data.releases.map(r => `
            <div class="row">
                <div class="row-main">
                    <div class="row-title">${esc(r.version)}</div>
                    <div class="row-sub"><span>Published ${stampTime(r.published_at)}</span><span>Released ${shortDate(r.released)}</span>${r.size ? `<span>${fmtBytes(r.size)}</span>` : ''}</div>
                    ${r.notes.length ? `<ul class="release-lines">${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
                </div>
                <div class="row-side inline">
                    ${r.files_ok ? '' : '<span class="pill pill-overdue">Files missing, upload the zip again</span>'}
                    ${r.is_live ? '<span class="pill pill-live">Live</span>' : `<button class="act quiet" data-act="release-delete" data-version="${esc(r.version)}">Delete</button>`}
                    ${r.files_ok && (!r.is_live || mismatch) ? `<button class="act" data-act="release-live" data-version="${esc(r.version)}">${r.is_live ? 'Restore' : 'Make live'}</button>` : ''}
                </div>
            </div>`).join('');
    } catch {
        warn.hidden = true;
        list.innerHTML = empty('Couldn\'t load releases.', 'Refresh the page to try again.');
    }
}

// ============================================================================
// Availability
// ============================================================================

const overrideForm = $('override-form');

overrideForm.addEventListener('change', (e) => {
    if (e.target.name === 'type') $('override-times').hidden = e.target.value !== 'time-range';
});

overrideForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const partDay = overrideForm.elements.type.value === 'time-range';
    const body = { date: $('override-date').value, is_blocked: 1, reason: $('override-reason').value || null };
    if (partDay) {
        body.start_time = $('override-start').value;
        body.end_time = $('override-end').value;
        if (body.start_time >= body.end_time) { toast('The end time needs to be after the start time.', true); return; }
    }
    await act(() => post('add-override', body), 'Time blocked');
    overrideForm.reset();
    $('override-times').hidden = true;
});

async function loadAvailability() {
    const list = $('overrides-list');
    try {
        const data = await apiFetch('availability');
        const today = todayISO();
        const rows = data.overrides.filter(o => !o.date || o.date >= today);
        // The next five weekdays: lit when there's time to book
        const week = [];
        for (const d = asDate(today); week.length < 5; d.setDate(d.getDate() + 1)) {
            if (d.getDay() === 0 || d.getDay() === 6) continue;
            const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            const off = rows.some(o => !o.start_time && Number(o.is_blocked) && (o.date ? o.date === iso : Number(o.day_of_week) === d.getDay()));
            week.push({ label: off ? 'Blocked' : 'Open', n: 1, text: d.toLocaleDateString('en-US', { weekday: 'short' }), lit: !off });
        }
        drawBits('bits-availability', week);
        if (!rows.length) {
            list.innerHTML = empty('Nothing blocked.', 'All weekday slots from 9 to 5 are open for booking.');
            return;
        }
        list.innerHTML = rows.map(o => {
            const day = o.date ? longDate(o.date) : `Every ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][o.day_of_week]}`;
            const time = o.start_time && o.end_time ? `<time>${formatTime12(o.start_time)}–${formatTime12(o.end_time)}</time>` : 'Whole day';
            return `
                <div class="row">
                    <div class="row-main">
                        <div class="row-title">${day}</div>
                        <div class="row-sub"><span>${time}</span>${o.reason ? `<span>${esc(o.reason)}</span>` : ''}</div>
                    </div>
                    <div class="row-side inline"><button class="act" data-act="override-delete" data-id="${o.id}">Unblock</button></div>
                </div>`;
        }).join('');
    } catch {
        list.innerHTML = empty('Couldn\'t load blocked times.', 'Refresh the page to try again.');
    }
}

// ============================================================================
// Clients and care plans
// ============================================================================

let clientFilter = 'active';
let clientsCache = [];
let plansCache = {};

bindSeg('client-filters', 'status', (v) => { clientFilter = v; loadClients(); });

function loadClientsTab() {
    loadClients();
    loadQueue();
}

async function loadClients() {
    const list = $('clients-list');
    try {
        const data = await apiFetch(`clients&status=${clientFilter}`);
        clientsCache = data.clients;
        plansCache = data.plans;
        const s = data.summary;

        $('cs-mrr').textContent = money(s.mrr);
        drawBits('bits-clients', [
            { label: 'Active clients', n: data.clients.filter(c => c.status === 'active').length, lit: true },
            { label: 'Awaiting reply', n: s.open_requests - s.overdue },
            { label: 'Overdue', n: s.overdue },
        ]);
        $('cs-ontime').textContent = s.on_time_pct === null ? '—' : `${s.on_time_pct}%`;

        if (!data.clients.length) {
            list.innerHTML = empty('No clients yet.', 'Add your first care plan client to track their requests and time.');
            return;
        }

        const now = todayISO();
        list.innerHTML = data.clients.map(c => {
            const allowed = c.minutes_allowed;
            const pct = allowed ? Math.min(100, Math.round(100 * c.minutes_used / allowed)) : 0;
            const over = allowed && c.minutes_used > allowed ? c.minutes_used - allowed : 0;
            const usageClass = over ? 'over' : pct >= 80 ? 'near' : '';
            return `
            <div class="row client" data-id="${c.id}">
                <div class="row-main">
                    <div class="row-title">${esc(c.business || c.name)}${c.business ? ` <span class="opt">· ${esc(c.name)}</span>` : ''}</div>
                    <div class="row-sub">
                        ${c.email ? `<a href="${mailto(c.email)}">${esc(c.email)}</a>` : ''}
                        ${c.phone ? `<a href="${telHref(c.phone)}">${esc(c.phone)}</a>` : ''}
                        ${/^https?:\/\//i.test(c.website || '') ? `<a href="${esc(c.website)}" target="_blank" rel="noopener noreferrer">${esc(c.website.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''))}</a>` : ''}
                    </div>
                </div>
                <div class="row-side">
                    <span class="plan plan-${esc(c.plan)}">${esc(c.plan_name)}</span>
                    ${c.status !== 'active' ? `<span class="pill pill-${esc(c.status)}">${esc(c.status[0].toUpperCase() + c.status.slice(1))}</span>` : ''}
                </div>
                <div class="facts">
                    ${c.plan_price ? `<span class="money">${money(c.plan_price)}/mo${c.billing === 'annual' ? ', billed yearly' : ''}</span>` : ''}
                    ${c.next_billing ? `<span>Next bill ${shortDate(c.next_billing)}</span>` : ''}
                    ${c.min_term_end && c.min_term_end > now ? `<span>Minimum term ends ${shortDate(c.min_term_end)}</span>` : ''}
                    <span>Replies: ${esc(c.response_label)}</span>
                    ${c.open_requests ? `<span class="warn">${c.open_requests} open request${c.open_requests > 1 ? 's' : ''}</span>` : ''}
                </div>
                ${allowed ? `
                <div class="usage">
                    <div class="usage-bar" role="img" aria-label="${pct}% of this month's time used"><div class="usage-fill ${usageClass}" style="width:${pct}%"></div></div>
                    <span class="usage-text ${usageClass}">${fmtMins(c.minutes_used)} of ${fmtMins(allowed)} this month${over ? `, ${fmtMins(over)} over (bill hourly)` : ''}</span>
                </div>` : ''}
                ${c.notes ? `<div class="row-body">${esc(c.notes)}</div>` : ''}
                <div class="row-actions row-full">
                    <button class="act quiet" data-act="client-delete" data-id="${c.id}">Delete</button>
                    <button class="act" data-act="client-edit" data-id="${c.id}">Edit</button>
                    <button class="act" data-act="client-history" data-id="${c.id}" aria-expanded="false">History</button>
                    <button class="act" data-act="client-request" data-id="${c.id}">Log request</button>
                    <button class="act go" data-act="client-time" data-id="${c.id}">Log time</button>
                </div>
                <div class="history" id="history-${c.id}" hidden></div>
            </div>`;
        }).join('');
    } catch {
        list.innerHTML = empty('Couldn\'t load clients.', 'Refresh the page to try again.');
    }
}

async function loadQueue() {
    const list = $('queue-list');
    try {
        const data = await apiFetch('requests&status=open');
        if (!data.requests.length) {
            list.innerHTML = empty('Nothing waiting on you.', 'Log a request when a client emails or calls, and its reply deadline is tracked here.');
            return;
        }
        list.innerHTML = data.requests.map(r => {
            const label = r.state === 'replied' ? `Replied${r.replied_late ? ' late' : ''}, not resolved` : relDue(r.minutes_left);
            return `
            <div class="row">
                <div class="row-main">
                    <div class="row-title">${esc(r.summary)}${r.urgent ? ' <span class="tag-urgent">Urgent</span>' : ''}</div>
                    <div class="row-sub">
                        <span>${esc(r.client_business || r.client_name)}</span>
                        <span class="plan plan-${esc(r.client_plan)}">${esc(r.plan_name)}</span>
                        <span>Received ${esc(r.received_label)}</span>
                        ${r.state !== 'replied' ? `<span>Reply by ${esc(r.due_label)}</span>` : ''}
                    </div>
                </div>
                <div class="row-side">
                    <span class="pill pill-${esc(r.state)}">${label}</span>
                    <div class="row-actions">
                        <button class="act quiet" data-act="request-delete" data-id="${r.id}">Delete</button>
                        ${r.client_email ? `<a class="act" href="${mailto(r.client_email, 'Re: ' + r.summary)}">Email</a>` : ''}
                        ${r.state !== 'replied' ? `<button class="act" data-act="request-replied" data-id="${r.id}">Mark replied</button>` : ''}
                        <button class="act go" data-act="request-resolved" data-id="${r.id}">Resolve</button>
                    </div>
                </div>
            </div>`;
        }).join('');
    } catch {
        list.innerHTML = empty('Couldn\'t load requests.', 'Refresh the page to try again.');
    }
}

async function showHistory(id, btn) {
    const box = $(`history-${id}`);
    if (!box.hidden) { box.hidden = true; btn.textContent = 'History'; btn.setAttribute('aria-expanded', 'false'); return; }
    box.hidden = false;
    btn.textContent = 'Hide history';
    btn.setAttribute('aria-expanded', 'true');
    box.innerHTML = '<p class="h-empty">Loading…</p>';
    try {
        const data = await apiFetch(`client-detail&id=${id}`);
        const time = data.time.length ? data.time.map(t => `
            <div class="h-row">
                <span>${shortDate(t.date)}</span><span class="mono">${fmtMins(t.minutes)}</span>
                <span>${esc(t.note || '')}</span>
                <button class="act quiet" data-act="time-delete" data-id="${t.id}" data-client="${id}" aria-label="Delete this time entry">Delete</button>
            </div>`).join('') : '<p class="h-empty">No time logged yet.</p>';
        const reqs = data.requests.length ? data.requests.map(r => `
            <div class="h-row req">
                <span>${esc(r.received_label)}</span>
                <span>${esc(r.summary)}</span>
                <span class="pill pill-${esc(r.state)}">${esc(r.state[0].toUpperCase() + r.state.slice(1))}${r.replied_late ? ' (late)' : ''}</span>
                ${r.state === 'resolved' ? `<button class="act" data-act="request-reopen" data-id="${r.id}">Reopen</button>` : '<span></span>'}
            </div>`).join('') : '<p class="h-empty">No requests yet.</p>';
        box.innerHTML = `<h3>Time logged (last 30 entries)</h3>${time}<h3>Requests</h3>${reqs}`;
    } catch {
        box.innerHTML = '<p class="h-empty">Couldn\'t load history. Try again.</p>';
    }
}

// ── Dialogs ──

function localNow() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
}

function setupDialog(dialog, form, onSubmit, okMsg) {
    const errEl = form.querySelector('.dialog-error');
    form.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => dialog.close()));
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errEl.hidden = true;
        const submit = form.querySelector('[type="submit"]');
        submit.disabled = true;
        try {
            const res = await onSubmit(Object.fromEntries(new FormData(form)));
            if (res && res.success === false) throw new Error(res.error || 'That didn\'t save. Try again.');
            dialog.close();
            toast(okMsg);
            refreshCounts();
            loadView(currentView);
        } catch (err) {
            errEl.textContent = err.message;
            errEl.hidden = false;
        } finally {
            submit.disabled = false;
        }
    });
}

const clientDialog = $('client-dialog');
const clientForm = $('client-form');
const requestDialog = $('request-dialog');
const requestForm = $('request-form');
const timeDialog = $('time-dialog');
const timeForm = $('time-form');

setupDialog(clientDialog, clientForm, (d) =>
    post('save-client', { ...d, id: d.id ? Number(d.id) : undefined }), 'Client saved');
setupDialog(requestDialog, requestForm, (d) =>
    post('save-request', { ...d, client_id: Number(d.client_id), urgent: !!d.urgent }), 'Request logged');
setupDialog(timeDialog, timeForm, (d) =>
    post('log-time', { ...d, client_id: Number(d.client_id), minutes: Number(d.minutes) }), 'Time logged');

const leadDialog = $('lead-dialog');
const leadForm = $('lead-form');
const findingDialog = $('finding-dialog');
const findingForm = $('finding-form');
const contactDialog = $('contact-dialog');
const contactForm = $('contact-form');
const draftDialog = $('draft-dialog');
const draftForm = $('draft-form');

setupDialog(leadDialog, leadForm, (d) =>
    post('save-lead', { ...d, id: d.id ? Number(d.id) : undefined }), 'Lead saved');
setupDialog(findingDialog, findingForm, (d) =>
    post('save-finding', { ...d, lead_id: Number(d.lead_id) }), 'Problem saved');
setupDialog(contactDialog, contactForm, (d) =>
    post('log-contact', { ...d, lead_id: Number(d.lead_id) }), 'Contact logged');

setupDialog(draftDialog, draftForm, (d) =>
    post('save-draft', { ...d, id: Number(d.id) }), 'Email saved');

function openDraftDialog(id) {
    const d = draftsCache.find(x => x.id == id);
    if (!d) return;
    draftForm.querySelector('.dialog-error').hidden = true;
    $('draft-dialog-lead').textContent = `To ${d.business}. Your name, address and opt-out line are added below it.`;
    ['id', 'subject', 'body'].forEach(k => { draftForm.elements[k].value = d[k]; });
    draftDialog.showModal();
}

function syncContactForm() {
    const outcome = contactForm.elements.outcome.value;
    $('contact-block-note').hidden = outcome !== 'do_not_contact';
    $('kf-follow-field').hidden = outcome === 'do_not_contact' || outcome === 'not_interested';
}
contactForm.elements.outcome.addEventListener('change', syncContactForm);
contactForm.querySelectorAll('[data-follow]').forEach(b => b.addEventListener('click', () => {
    const d = asDate(todayISO());
    d.setDate(d.getDate() + Number(b.dataset.follow));
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);   // weekends move to Monday
    contactForm.elements.follow_up.value = d.toISOString().slice(0, 10);
}));

function openLeadDialog(id) {
    leadForm.reset();
    leadForm.querySelector('.dialog-error').hidden = true;
    const l = id ? leadById(id) : null;
    $('lead-dialog-title').textContent = l ? 'Edit lead' : 'Add lead';
    const f = leadForm.elements;
    f.id.value = l ? l.id : '';
    ['business', 'contact_name', 'email', 'phone', 'website', 'industry', 'city', 'offer', 'source', 'follow_up', 'notes'].forEach(k => { f[k].value = l ? (l[k] || '') : ''; });
    f.priority.value = l ? l.priority : 'medium';
    f.status.value = l ? l.status : 'new';
    leadDialog.showModal();
}

function openLeadSubDialog(dialog, form, titleId, id, outcome) {
    form.reset();
    form.querySelector('.dialog-error').hidden = true;
    form.elements.lead_id.value = id;
    const l = leadById(id);
    $(titleId).textContent = l ? l.business : '';
    if (form === findingForm) {
        form.elements.url.value = l ? (l.website || '') : '';
        form.elements.checked_at.value = todayISO();
    } else {
        if (outcome) form.elements.outcome.value = outcome;
        if (l && !l.phone && l.email) form.elements.method.value = 'email';
        syncContactForm();
    }
    dialog.showModal();
}

$('new-lead-btn').addEventListener('click', () => openLeadDialog(null));

timeForm.querySelectorAll('[data-mins]').forEach(b => b.addEventListener('click', () => {
    timeForm.elements.minutes.value = b.dataset.mins;
}));

async function openClientDialog(id) {
    if (!Object.keys(plansCache).length) {
        const data = await apiFetch('clients&status=all');
        plansCache = data.plans;
        clientsCache = data.clients;
    }
    clientForm.reset();
    clientForm.querySelector('.dialog-error').hidden = true;
    $('client-plan-select').innerHTML = Object.entries(plansCache).map(([key, p]) =>
        `<option value="${esc(key)}">${esc(p.name)}${p.price ? `, $${p.price}/mo` : ''}</option>`).join('');

    const c = id ? clientsCache.find(x => x.id == id) : null;
    $('client-dialog-title').textContent = c ? 'Edit client' : 'Add client';
    const f = clientForm.elements;
    f.id.value = c ? c.id : '';
    ['name', 'business', 'email', 'phone', 'website', 'notes'].forEach(k => { f[k].value = c ? (c[k] || '') : ''; });
    f.plan.value = c ? c.plan : 'growth';
    f.billing.value = c ? c.billing : 'monthly';
    f.status.value = c ? c.status : 'active';
    f.plan_start.value = c ? (c.plan_start || '') : todayISO();
    clientDialog.showModal();
}

async function openRequestDialog(clientId) {
    requestForm.reset();
    requestForm.querySelector('.dialog-error').hidden = true;
    const data = await apiFetch('clients&status=active');
    if (!data.clients.length) { toast('Add a client first.', true); return; }
    requestForm.elements.client_id.innerHTML = data.clients.map(c =>
        `<option value="${c.id}">${esc(clientLabel(c))}, ${esc(c.plan_name)}</option>`).join('');
    if (clientId) requestForm.elements.client_id.value = clientId;
    requestForm.elements.received_at.value = localNow();
    requestDialog.showModal();
}

function openTimeDialog(clientId) {
    timeForm.reset();
    timeForm.querySelector('.dialog-error').hidden = true;
    const c = clientsCache.find(x => x.id == clientId);
    timeForm.elements.client_id.value = clientId;
    timeForm.elements.date.value = todayISO();
    $('time-dialog-client').textContent = c ? clientLabel(c) : '';
    timeDialog.showModal();
}

$('new-client-btn').addEventListener('click', () => openClientDialog(null));
$('new-request-btn').addEventListener('click', () => openRequestDialog(null));

// ============================================================================
// Row actions (one listener for every list)
// ============================================================================

document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const id = Number(el.dataset.id);
    const a = el.dataset.act;

    switch (a) {
        case 'booking-status': {
            const msg = { approved: 'Call approved', declined: 'Call declined', completed: 'Marked done' }[el.dataset.status];
            el.disabled = true;
            return act(() => post('update-booking', { id, status: el.dataset.status }), msg);
        }
        case 'booking-delete':
            if (!confirm('Delete this call? This can\'t be undone.')) return;
            return act(() => post('delete-booking', { id }), 'Call deleted');

        case 'contact-status':
            el.disabled = true;
            return act(() => post('update-contact', { id, status: el.dataset.status }),
                el.dataset.status === 'archived' ? 'Archived' : 'Marked read');
        case 'contact-reply':
            // The mailto link opens your email app; the message counts as read
            if (el.dataset.was !== 'read' && el.dataset.was !== 'archived') {
                post('update-contact', { id, status: 'read' }).then(() => { refreshCounts(); loadView(currentView); }).catch(() => {});
            }
            return;
        case 'contact-delete':
            if (!confirm('Delete this message? This can\'t be undone.')) return;
            return act(() => post('delete-contact', { id }), 'Message deleted');

        case 'waitlist-delete':
            if (!confirm('Remove this email from the waitlist?')) return;
            return act(() => post('delete-waitlist', { id }), 'Removed from the waitlist');

        case 'release-live': {
            const version = el.dataset.version;
            if (!confirm(`Make Bit Party ${version} live?\n\nThis goes live to every hub that checks for updates, and the update page will install ${version}. Hubs already on a newer version won't be offered it, but can be put back to it from the update page.`)) return;
            return act(() => post('bp-make-live', { version }), `Bit Party ${version} is live`);
        }
        case 'release-delete': {
            const version = el.dataset.version;
            if (!confirm(`Delete Bit Party ${version}? Its firmware files are removed from the server. This can't be undone.`)) return;
            return act(() => post('bp-delete-release', { version }), `Deleted ${version}`);
        }

        case 'override-delete':
            return act(() => post('delete-override', { id }), 'Unblocked');

        case 'request-replied':
            el.disabled = true;
            return act(() => post('update-request', { id, op: 'replied' }), 'Marked replied');
        case 'request-resolved':
            return act(() => post('update-request', { id, op: 'resolved' }), 'Resolved');
        case 'request-reopen':
            return act(() => post('update-request', { id, op: 'reopen' }), 'Reopened');
        case 'request-delete':
            if (!confirm('Delete this request?')) return;
            return act(() => post('delete-request', { id }), 'Request deleted');

        case 'draft-edit': return openDraftDialog(id);
        case 'draft-skip':
            if (!confirm('Skip this email? The agent won\'t draft it again.')) return;
            return act(() => post('skip-draft', { id }), 'Skipped');
        case 'draft-sent':
            el.disabled = true;
            return logContact(() => post('draft-sent', { id }), 'Logged as sent');

        case 'lead-edit': return openLeadDialog(id);
        case 'lead-contact': return openLeadSubDialog(contactDialog, contactForm, 'contact-dialog-lead', id, el.dataset.outcome);
        case 'lead-quick':
            el.disabled = true;
            return logContact(() => post('log-contact', { lead_id: id, method: 'call', outcome: el.dataset.outcome, follow_up: 'auto' }), LEAD_OUTCOME_LABELS[el.dataset.outcome]);
        case 'lead-toggle': {
            const show = !openLeads.has(id);
            if (show) openLeads.add(id); else openLeads.delete(id);
            el.setAttribute('aria-expanded', String(show));
            el.closest('.row').classList.toggle('is-open', show);
            $(`lead-more-${id}`).hidden = !show;
            return;
        }
        case 'copy': return copyText(el.dataset.copy, 'Copied');
        case 'draft-copy': return copyText(fullEmail(draftsCache.find(x => x.id == id)), 'Message copied');
        case 'lead-finding': return openLeadSubDialog(findingDialog, findingForm, 'finding-dialog-lead', id);
        case 'lead-history': return showLeadHistory(id, el);
        case 'finding-delete':
            if (!confirm('Remove this website problem?')) return;
            return act(() => post('delete-finding', { id }), 'Removed');
        case 'lead-convert':
            el.disabled = true;
            return act(() => post('lead-to-client', { id }), 'Added to your clients');
        case 'lead-block': {
            const l = leadById(id);
            if (!confirm(`Never contact ${l ? l.business : 'this business'} again?\n\nThis can't be undone. The name stays on file so it can't be added again.`)) return;
            return act(() => post('block-lead', { id }), 'Marked do not contact');
        }
        case 'lead-delete': {
            const l = leadById(id);
            if (!confirm(`Delete ${l ? l.business : 'this lead'} and its history?\n\nIf they asked not to be contacted, use Do not contact instead, so they can't be added again.`)) return;
            return act(() => post('delete-lead', { id }), 'Lead deleted');
        }

        case 'client-time': return openTimeDialog(id);
        case 'client-request': return openRequestDialog(id);
        case 'client-edit': return openClientDialog(id);
        case 'client-history': return showHistory(id, el);
        case 'client-delete': {
            const c = clientsCache.find(x => x.id == id);
            if (!confirm(`Delete ${c ? clientLabel(c) : 'this client'} along with all their requests and logged time?\n\nTo keep their history, edit the client and set the status to Cancelled instead.`)) return;
            return act(() => post('delete-client', { id }), 'Client deleted');
        }
        case 'time-delete': {
            if (!confirm('Delete this time entry?')) return;
            const clientId = el.dataset.client;
            try { await post('delete-time', { id }); toast('Time entry deleted'); } catch { toast('That didn\'t delete. Try again.', true); }
            await loadClients();
            const btn = document.querySelector(`.client[data-id="${clientId}"] [data-act="client-history"]`);
            if (btn) showHistory(clientId, btn);
            return;
        }
    }
});

// ============================================================================
// Pagination
// ============================================================================

function renderPagination(container, total, page, limit, onPage) {
    const pages = Math.ceil(total / limit);
    container.innerHTML = '';
    if (pages <= 1) return;
    for (let i = 1; i <= pages; i++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = i === page ? 'active' : '';
        if (i === page) btn.setAttribute('aria-current', 'page');
        btn.textContent = i;
        btn.addEventListener('click', () => { onPage(i); window.scrollTo(0, 0); });
        container.appendChild(btn);
    }
}

// ============================================================================
// Start: reuse a saved session if it's still valid
// ============================================================================

(async function init() {
    if (!getToken()) { showLogin(); return; }
    try {
        const resp = await fetch(`${API_BASE}?action=verify`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${getToken()}`, 'Content-Type': 'application/json' }
        });
        const data = await resp.json();
        if (data.valid) showDashboard();
        else { clearToken(); showLogin(); }
    } catch {
        showLogin();
    }
})();
