<?php
/**
 * BitGlow Leads — possible website clients, before they become clients
 *
 * Included by admin.php (behind requireAdmin), and by agent.php, which uses the shared functions. Admin endpoints:
 *
 * GET  ?action=leads           &status=open|due|won|closed|all
 * GET  ?action=lead-history    &id=
 * POST ?action=save-lead       {id?, business, contact_name?, email?, phone?, website?, industry?, city?, priority, status, offer?, source?, notes?, follow_up?}
 * POST ?action=delete-lead     {id}
 * POST ?action=save-finding    {lead_id, finding, url?, checked_at?}
 * POST ?action=delete-finding  {id}
 * POST ?action=log-contact     {lead_id, method, outcome, note?, follow_up?}
 * POST ?action=block-lead      {id}   (asked not to be contacted; permanent)
 * POST ?action=lead-to-client  {id}
 * POST ?action=import-leads    {csv}  (columns as in outreach-tracker.csv, plus "Last Checked" and "Source")
 *
 * GET  ?action=lead-drafts     (emails the agent drafted, waiting for Jesse)
 * POST ?action=save-draft      {id, subject, body}
 * POST ?action=skip-draft      {id}
 * POST ?action=draft-sent      {id}   (Jesse sent it from their own email; logs it on the lead)
 *
 * A blocked lead stays in the table so the same business can't be added again, and nothing
 * here can unblock, edit or delete it.
 */

const LEAD_STATUSES   = ['new', 'contacted', 'talking', 'won', 'passed', 'blocked'];
const LEAD_OPEN       = ['new', 'contacted', 'talking'];
const LEAD_DRAFT_KINDS = ['first', 'follow_up'];
const LEAD_PRIORITIES = ['high', 'medium', 'low'];
const LEAD_METHODS    = ['call', 'email', 'in_person', 'other'];
// What each outcome does to the lead's status
const LEAD_OUTCOMES   = [
    'no_answer'      => 'contacted',
    'message_left'   => 'contacted',
    'sent'           => 'contacted',
    'interested'     => 'talking',
    'not_interested' => 'passed',
    'do_not_contact' => 'blocked',
];

function leadsMigrate() {
    getDB()->exec("
        CREATE TABLE IF NOT EXISTS leads (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            business TEXT NOT NULL,
            contact_name TEXT,
            email TEXT,
            phone TEXT,
            website TEXT,
            industry TEXT,
            city TEXT,
            priority TEXT NOT NULL DEFAULT 'medium',
            status TEXT NOT NULL DEFAULT 'new',
            offer TEXT,
            source TEXT,
            notes TEXT,
            follow_up TEXT,
            call_rank INTEGER,
            opener TEXT,
            added_by TEXT NOT NULL DEFAULT 'jesse',
            client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS lead_findings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
            finding TEXT NOT NULL,
            url TEXT,
            checked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS lead_activity (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
            method TEXT NOT NULL,
            outcome TEXT NOT NULL,
            note TEXT,
            date TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS lead_drafts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
            kind TEXT NOT NULL,
            subject TEXT NOT NULL,
            body TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'waiting',
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS agent_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            finished_at TEXT NOT NULL,
            summary TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);
        CREATE INDEX IF NOT EXISTS idx_leads_follow_up ON leads(follow_up);
        CREATE INDEX IF NOT EXISTS idx_findings_lead ON lead_findings(lead_id);
        CREATE INDEX IF NOT EXISTS idx_lead_activity_lead ON lead_activity(lead_id);
    ");
}

// ============================================================================
// Matching and validation
// ============================================================================

/** "https://www.Example.com/about" → "example.com" */
function leadDomain($url) {
    $url = trim((string)$url);
    if ($url === '') return '';
    if (!preg_match('~^https?://~i', $url)) $url = "https://$url";
    return preg_replace('/^www\./', '', strtolower((string)parse_url($url, PHP_URL_HOST)));
}

/** Last 10 digits, so (503) 555-0100 and +1 503 555 0100 match */
function leadPhone($phone) {
    $digits = preg_replace('/\D/', '', (string)$phone);
    return strlen($digits) >= 10 ? substr($digits, -10) : '';
}

function leadName($name) {
    return preg_replace('/[^a-z0-9]/', '', strtolower((string)$name));
}

/** A lead already on file for the same business: same site, email, phone, or name and city. */
function findMatchingLead(array $f, $exceptId = 0) {
    // Many small businesses share these hosts, so the same host doesn't mean the same business
    $shared = ['facebook.com', 'instagram.com', 'linktr.ee', 'sites.google.com', 'yelp.com'];
    $domain = leadDomain($f['website']);
    if (in_array($domain, $shared, true)) $domain = '';
    $email = strtolower($f['email']);
    $phone = leadPhone($f['phone']);

    foreach (getDB()->query("SELECT * FROM leads")->fetchAll() as $l) {
        if ((int)$l['id'] === (int)$exceptId) continue;
        if ($domain !== '' && leadDomain($l['website']) === $domain) return $l;
        if ($email !== '' && strtolower((string)$l['email']) === $email) return $l;
        if ($phone !== '' && leadPhone($l['phone']) === $phone) return $l;
        if (leadName($f['business']) !== '' && leadName($l['business']) === leadName($f['business'])
            && leadName($l['city']) === leadName($f['city'])) return $l;
    }
    return null;
}

/** Cleans up lead fields. Throws InvalidArgumentException with a message fit to show. */
function leadFields(array $d) {
    $f = [];
    foreach (['business', 'contact_name', 'email', 'phone', 'website', 'industry', 'city', 'offer', 'notes'] as $k) {
        $f[$k] = trim((string)($d[$k] ?? ''));
    }
    $f['priority'] = ($d['priority'] ?? '') ?: 'medium';
    $f['status'] = ($d['status'] ?? '') ?: 'new';
    $f['follow_up'] = ($d['follow_up'] ?? '') ?: null;

    if ($f['business'] === '') throw new InvalidArgumentException('Business name is required');
    if ($f['email'] !== '' && !filter_var($f['email'], FILTER_VALIDATE_EMAIL)) throw new InvalidArgumentException('That email address doesn\'t look right');
    if ($f['website'] !== '') $f['website'] = leadUrl($f['website']);
    $f['source'] = trim((string)($d['source'] ?? '')) !== '' ? leadUrl($d['source']) : null;
    if (!in_array($f['priority'], LEAD_PRIORITIES, true)) throw new InvalidArgumentException('Invalid priority');
    if (!in_array($f['status'], LEAD_STATUSES, true) || $f['status'] === 'blocked') throw new InvalidArgumentException('Invalid status');
    if ($f['follow_up'] !== null && !validDate($f['follow_up'])) throw new InvalidArgumentException('Invalid follow-up date');
    return $f;
}

function leadUrl($url) {
    $url = trim((string)$url);
    if (!preg_match('~^[a-z][a-z0-9+.-]*://~i', $url)) $url = "https://$url";
    if (!preg_match('~^https?://~i', $url) || !filter_var($url, FILTER_VALIDATE_URL)) {
        throw new InvalidArgumentException('That web address doesn\'t look right');
    }
    return $url;
}

function getLead($id) {
    $stmt = getDB()->prepare("SELECT * FROM leads WHERE id = ?");
    $stmt->execute([(int)$id]);
    return $stmt->fetch() ?: null;
}

/** The lead, if it exists and can still be changed. Otherwise answers with an error and returns null. */
function editableLead($id) {
    $lead = getLead($id);
    if (!$lead) { fail(404, 'Lead not found'); return null; }
    if ($lead['status'] === 'blocked') { fail(409, "{$lead['business']} asked not to be contacted, so this can't be changed"); return null; }
    return $lead;
}

function insertLead(array $f) {
    $cols = implode(', ', array_keys($f));
    $marks = implode(', ', array_fill(0, count($f), '?'));
    getDB()->prepare("INSERT INTO leads ($cols) VALUES ($marks)")->execute(array_values($f));
    return (int)getDB()->lastInsertId();
}

function addFinding($leadId, $finding, $url, $checkedAt) {
    getDB()->prepare("INSERT INTO lead_findings (lead_id, finding, url, checked_at) VALUES (?, ?, ?, ?)")
           ->execute([$leadId, $finding, $url, $checkedAt]);
}

// ============================================================================
// Leads
// ============================================================================

function leadSummary() {
    $open = "status IN ('new', 'contacted', 'talking')";
    $stmt = getDB()->prepare("
        SELECT COALESCE(SUM(status = 'new'), 0) AS to_contact,
               COALESCE(SUM(status IN ('new', 'contacted', 'talking') AND follow_up <= ?), 0) AS due,
               COALESCE(SUM(status = 'talking'), 0) AS talking,
               COALESCE(SUM(status = 'won'), 0) AS won,
               COALESCE(SUM($open AND call_rank IS NOT NULL), 0) AS calls,
               (SELECT COUNT(*) FROM lead_drafts d JOIN leads l ON l.id = d.lead_id WHERE d.status = 'waiting' AND l.$open) AS drafts
        FROM leads");
    $stmt->execute([date('Y-m-d')]);
    return array_map('intval', $stmt->fetch());
}

function handleLeads() {
    $db = getDB();
    $open = "status IN ('new', 'contacted', 'talking')";
    $where = [
        'open'   => $open,
        'calls'  => "$open AND call_rank IS NOT NULL",
        'due'    => "$open AND follow_up <= :today",
        'won'    => "status = 'won'",
        'closed' => "status IN ('passed', 'blocked')",
        'all'    => '1',
    ][$_GET['status'] ?? 'open'] ?? null;
    if ($where === null) return fail(400, 'Invalid filter');

    // Due follow-ups first, then people already talking, then by priority, in the order they were added
    // (so an imported list keeps its own ranking)
    $stmt = $db->prepare("
        SELECT * FROM leads WHERE $where
        ORDER BY " . (($_GET['status'] ?? '') === 'calls' ? 'call_rank, ' : '') . "($open AND follow_up IS NOT NULL AND follow_up <= :today) DESC,
                 status = 'talking' DESC,
                 CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
                 id");
    $stmt->execute([':today' => date('Y-m-d')]);
    $leads = $stmt->fetchAll();

    $findings = [];
    foreach ($db->query("SELECT * FROM lead_findings ORDER BY id")->fetchAll() as $r) $findings[$r['lead_id']][] = $r;
    foreach ($leads as &$l) $l['findings'] = $findings[$l['id']] ?? [];
    unset($l);

    echo json_encode([
        'leads' => $leads,
        'summary' => leadSummary(),
        'last_run' => $db->query("SELECT finished_at, summary FROM agent_runs ORDER BY id DESC LIMIT 1")->fetch() ?: null,
    ]);
}

function handleLeadHistory() {
    $stmt = getDB()->prepare("SELECT * FROM lead_activity WHERE lead_id = ? ORDER BY date DESC, id DESC LIMIT 50");
    $stmt->execute([(int)($_GET['id'] ?? 0)]);
    echo json_encode(['activity' => $stmt->fetchAll()]);
}

function handleSaveLead() {
    $d = jsonInput();
    $id = (int)($d['id'] ?? 0);
    if ($id && !editableLead($id)) return;
    try {
        $f = leadFields($d);
    } catch (InvalidArgumentException $e) {
        return fail(400, $e->getMessage());
    }

    if ($match = findMatchingLead($f, $id)) {
        return fail(409, $match['status'] === 'blocked'
            ? "{$match['business']} asked not to be contacted, so it can't be added again"
            : "This looks like {$match['business']}, which is already in your leads");
    }

    if ($id) {
        $set = implode(', ', array_map(fn($k) => "$k = ?", array_keys($f)));
        getDB()->prepare("UPDATE leads SET $set, updated_at = datetime('now', 'localtime') WHERE id = ?")
               ->execute([...array_values($f), $id]);
    } else {
        $id = insertLead($f);
    }
    echo json_encode(['success' => true, 'id' => $id]);
}

function handleDeleteLead() {
    $lead = editableLead(jsonInput()['id'] ?? 0);
    if (!$lead) return;
    getDB()->prepare("DELETE FROM leads WHERE id = ?")->execute([$lead['id']]);
    echo json_encode(['success' => true]);
}

// ============================================================================
// Findings: what's wrong with the site, where it was seen and when
// ============================================================================

function handleSaveFinding() {
    $d = jsonInput();
    $lead = editableLead($d['lead_id'] ?? 0);
    if (!$lead) return;
    $finding = trim((string)($d['finding'] ?? ''));
    $checked = ($d['checked_at'] ?? '') ?: date('Y-m-d');
    if ($finding === '') return fail(400, 'Say what you found');
    if (!validDate($checked)) return fail(400, 'Invalid date');
    try {
        $url = trim((string)($d['url'] ?? '')) !== '' ? leadUrl($d['url']) : null;
    } catch (InvalidArgumentException $e) {
        return fail(400, $e->getMessage());
    }
    addFinding($lead['id'], $finding, $url, $checked);
    echo json_encode(['success' => true, 'id' => (int)getDB()->lastInsertId()]);
}

function handleDeleteFinding() {
    $stmt = getDB()->prepare("DELETE FROM lead_findings WHERE id = ?");
    $stmt->execute([(int)(jsonInput()['id'] ?? 0)]);
    if ($stmt->rowCount() === 0) return fail(404, 'Finding not found');
    echo json_encode(['success' => true]);
}

// ============================================================================
// Contact log
// ============================================================================

function recordContact(array $lead, $method, $outcome, $note, $followUp) {
    $db = getDB();
    $status = LEAD_OUTCOMES[$outcome];
    // A missed call doesn't undo a conversation that's already going, or a won client
    if ($status === 'contacted' && in_array($lead['status'], ['talking', 'won'], true)) $status = $lead['status'];
    if ($status === 'talking' && $lead['status'] === 'won') $status = 'won';
    if (in_array($status, ['passed', 'blocked', 'won'], true)) $followUp = null;

    $db->beginTransaction();
    $db->prepare("INSERT INTO lead_activity (lead_id, method, outcome, note, date) VALUES (?, ?, ?, ?, ?)")
       ->execute([$lead['id'], $method, $outcome, $note, date('Y-m-d')]);
    $db->prepare("UPDATE leads SET status = ?, follow_up = ?, call_rank = NULL, opener = NULL, updated_at = datetime('now', 'localtime') WHERE id = ?")
       ->execute([$status, $followUp, $lead['id']]);
    $db->commit();
}

function handleLogContact() {
    $d = jsonInput();
    $lead = editableLead($d['lead_id'] ?? 0);
    if (!$lead) return;
    $method = $d['method'] ?? '';
    $outcome = $d['outcome'] ?? '';
    $followUp = ($d['follow_up'] ?? '') ?: null;
    if (!in_array($method, LEAD_METHODS, true)) return fail(400, 'Choose how you got in touch');
    if (!is_string($outcome) || !isset(LEAD_OUTCOMES[$outcome])) return fail(400, 'Choose how it went');
    if ($followUp !== null && !validDate($followUp)) return fail(400, 'Invalid follow-up date');
    recordContact($lead, $method, $outcome, trim((string)($d['note'] ?? '')), $followUp);
    echo json_encode(['success' => true]);
}

function handleBlockLead() {
    $lead = editableLead(jsonInput()['id'] ?? 0);
    if (!$lead) return;
    recordContact($lead, 'other', 'do_not_contact', '', null);
    echo json_encode(['success' => true]);
}

// ============================================================================
// Email drafts
// ============================================================================

/** Goes under every outreach email. US law (CAN-SPAM) requires the postal address and a way to opt out. */
function outreachFooter() {
    $address = defined('OUTREACH_ADDRESS') ? trim(OUTREACH_ADDRESS) : '';
    if ($address === '') return null;
    return "Jesse\nBitGlow, Salem, Oregon\n" . CONTACT_EMAIL . "\n$address\n\nIf you'd rather not hear from me again, just reply and say so.";
}

function handleLeadDrafts() {
    $rows = getDB()->query("
        SELECT d.id, d.lead_id, d.kind, d.subject, d.body, l.business, l.contact_name, l.email
        FROM lead_drafts d JOIN leads l ON l.id = d.lead_id
        WHERE d.status = 'waiting' AND l.status IN ('new', 'contacted', 'talking')
        ORDER BY d.kind = 'follow_up' DESC, d.id")->fetchAll();
    echo json_encode(['drafts' => $rows, 'footer' => outreachFooter()]);
}

/** The draft, if it's still waiting and its lead can be contacted. Otherwise answers with an error and returns null. */
function waitingDraft($id) {
    $stmt = getDB()->prepare("SELECT * FROM lead_drafts WHERE id = ? AND status = 'waiting'");
    $stmt->execute([(int)$id]);
    $draft = $stmt->fetch();
    if (!$draft) { fail(404, 'That draft isn\'t waiting any more'); return null; }
    return editableLead($draft['lead_id']) ? $draft : null;
}

function handleSaveDraft() {
    $d = jsonInput();
    $draft = waitingDraft($d['id'] ?? 0);
    if (!$draft) return;
    $subject = trim(preg_replace('/\s+/', ' ', (string)($d['subject'] ?? '')));
    $body = trim((string)($d['body'] ?? ''));
    if ($subject === '' || $body === '') return fail(400, 'The email needs a subject and a message');
    getDB()->prepare("UPDATE lead_drafts SET subject = ?, body = ? WHERE id = ?")->execute([$subject, $body, $draft['id']]);
    echo json_encode(['success' => true]);
}

function handleSkipDraft() {
    $draft = waitingDraft(jsonInput()['id'] ?? 0);
    if (!$draft) return;
    getDB()->prepare("UPDATE lead_drafts SET status = 'skipped' WHERE id = ?")->execute([$draft['id']]);
    echo json_encode(['success' => true]);
}

function handleDraftSent() {
    $draft = waitingDraft(jsonInput()['id'] ?? 0);
    if (!$draft) return;
    recordContact(getLead($draft['lead_id']), 'email', 'sent', $draft['subject'],
        $draft['kind'] === 'first' ? date('Y-m-d', strtotime('+7 days')) : null);
    getDB()->prepare("UPDATE lead_drafts SET status = 'sent' WHERE id = ?")->execute([$draft['id']]);
    echo json_encode(['success' => true]);
}

// ============================================================================
// Lead → client
// ============================================================================

function handleLeadToClient() {
    $lead = editableLead(jsonInput()['id'] ?? 0);
    if (!$lead) return;
    if ($lead['client_id']) return fail(409, "{$lead['business']} is already a client");

    $db = getDB();
    $db->beginTransaction();
    $db->prepare("INSERT INTO clients (name, business, email, phone, website, notes) VALUES (?, ?, ?, ?, ?, ?)")
       ->execute([$lead['contact_name'] ?: $lead['business'], $lead['contact_name'] ? $lead['business'] : '',
                  $lead['email'], $lead['phone'], $lead['website'], $lead['notes']]);
    $clientId = (int)$db->lastInsertId();
    $db->prepare("UPDATE leads SET status = 'won', follow_up = NULL, client_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ?")
       ->execute([$clientId, $lead['id']]);
    $db->commit();
    echo json_encode(['success' => true, 'client_id' => $clientId]);
}

// ============================================================================
// CSV import
// ============================================================================

function handleImportLeads() {
    $csv = jsonInput()['csv'] ?? '';
    if (!is_string($csv) || trim($csv) === '') return fail(400, 'That file is empty');
    if (strlen($csv) > 1024 * 1024) return fail(400, 'That file is too big. The limit is 1 MB.');

    $h = fopen('php://temp', 'r+');
    fwrite($h, preg_replace('/^\xEF\xBB\xBF/', '', $csv));
    rewind($h);
    $header = array_map(fn($c) => strtolower(trim((string)$c)), fgetcsv($h, null, ',', '"', '') ?: []);
    if (!in_array('business', $header, true)) return fail(400, 'That file needs a "Business" column');

    $added = 0;
    $skipped = [];
    $db = getDB();
    $db->beginTransaction();
    while (($cells = fgetcsv($h, null, ',', '"', '')) !== false) {
        $r = [];
        foreach ($header as $i => $name) $r[$name] = trim((string)($cells[$i] ?? ''));
        if ($r['business'] === '') continue;
        $get = fn($k) => $r[$k] ?? '';

        $status = strtolower($get('status'));
        if (!in_array($status, LEAD_STATUSES, true)) {
            $status = $get('replied') !== '' || $get('call booked') !== '' ? 'talking' : ($get('date sent') !== '' ? 'contacted' : 'new');
        }
        $checked = validDate($get('last checked')) ? $get('last checked') : null;
        try {
            // leadFields() refuses 'blocked', so that status is set after the other fields are checked
            $f = leadFields([
                'business' => $r['business'], 'contact_name' => $get('contact name'), 'email' => $get('email'),
                'phone' => $get('phone'), 'website' => $get('website'), 'industry' => $get('industry'), 'city' => $get('city'),
                'priority' => strtolower($get('priority')), 'status' => $status === 'blocked' ? 'passed' : $status,
                'offer' => $get('offer'), 'source' => $get('source'), 'notes' => $get('notes'),
            ]);
        } catch (InvalidArgumentException $e) {
            $skipped[] = "{$r['business']}: {$e->getMessage()}";
            continue;
        }
        if (findMatchingLead($f)) { $skipped[] = "{$r['business']}: already in your leads"; continue; }

        if ($status === 'blocked') $f['status'] = 'blocked';
        $id = insertLead($f);
        foreach (preg_split('~\s+/\s+~', $get('site problems (top 3)'), -1, PREG_SPLIT_NO_EMPTY) as $finding) {
            addFinding($id, $finding, $f['website'] ?: $f['source'], $checked);
        }
        $added++;
    }
    $db->commit();
    echo json_encode(['success' => true, 'added' => $added, 'skipped' => $skipped]);
}
