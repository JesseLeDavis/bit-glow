<?php
/**
 * BitGlow Lead Agent API — the only way the morning agent reaches the site
 *
 * Every request needs the key whose SHA-256 is LEAD_AGENT_KEY_HASH in config.php, sent as X-Agent-Key.
 * Without that setting this file answers 503, so the agent is off until it's added.
 *
 * GET  ?action=context        everything the agent needs to plan its run
 * POST ?action=add-leads      {leads: [{business, contact_name?, email?, phone?, website?, industry?, city?, priority?, offer?, notes?, source, findings: [{finding, url}]}]}
 * POST ?action=recheck-lead   {lead_id, findings: [{finding, url}]}      (replaces the lead's findings)
 * POST ?action=set-calls      {calls: [{lead_id, opener}]}               (replaces the call list, best first)
 * POST ?action=add-drafts     {drafts: [{lead_id, kind: first|follow_up, subject, body}]}
 * POST ?action=finish-run     {summary}
 *
 * The agent can't send email, change a lead's status, delete anything, or see clients, messages,
 * bookings or the waitlist. What it writes waits for Jesse in the admin panel.
 */

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/config.php';
require_once __DIR__ . '/clients.php';
require_once __DIR__ . '/leads.php';

const AGENT_MAX_LEADS_A_DAY  = 10;
const AGENT_MAX_DRAFTS_A_DAY = 5;
const AGENT_MAX_CALLS        = 5;
const FOLLOW_UP_AFTER_DAYS   = 5;

header('Content-Type: application/json');
header('Cache-Control: no-store');

if (!defined('LEAD_AGENT_KEY_HASH') || !preg_match('/^[0-9a-f]{64}$/', LEAD_AGENT_KEY_HASH)) {
    fail(503, 'The lead agent is turned off');
    exit();
}
if (!hash_equals(LEAD_AGENT_KEY_HASH, hash('sha256', $_SERVER['HTTP_X_AGENT_KEY'] ?? ''))) {
    fail(401, 'Invalid agent key');
    exit();
}

$action = $_GET['action'] ?? '';
$isPost = $_SERVER['REQUEST_METHOD'] === 'POST';
if ($isPost === ($action === 'context')) {
    fail(405, $isPost ? 'GET required' : 'POST required');
    exit();
}

clientsMigrate();
leadsMigrate();

switch ($action) {
    case 'context':      agentContext(); break;
    case 'add-leads':    agentAddLeads(); break;
    case 'recheck-lead': agentRecheckLead(); break;
    case 'set-calls':    agentSetCalls(); break;
    case 'add-drafts':   agentAddDrafts(); break;
    case 'finish-run':   agentFinishRun(); break;
    default:             fail(400, 'Invalid action');
}

function agentUsedToday() {
    $db = getDB();
    return [
        'leads'  => (int)$db->query("SELECT COUNT(*) FROM leads WHERE added_by = 'agent' AND date(created_at) = date('now', 'localtime')")->fetchColumn(),
        'drafts' => (int)$db->query("SELECT COUNT(*) FROM lead_drafts WHERE date(created_at) = date('now', 'localtime')")->fetchColumn(),
    ];
}

/** A list from the request body, or an empty list if it's missing or isn't one. */
function agentList($key) {
    $list = jsonInput()[$key] ?? [];
    return is_array($list) ? array_values(array_filter($list, 'is_array')) : [];
}

/** Findings with the page each was seen on. Throws InvalidArgumentException if one has no page. */
function agentFindings($raw) {
    $out = [];
    foreach (is_array($raw) ? $raw : [] as $f) {
        $text = trim((string)($f['finding'] ?? ''));
        if ($text === '') continue;
        if (trim((string)($f['url'] ?? '')) === '') throw new InvalidArgumentException('Every finding needs the page it was seen on');
        $out[] = [mb_substr($text, 0, 300), leadUrl($f['url'])];
    }
    return $out;
}

/** Why this kind of draft can't be written for this lead now, or null if it can. */
function draftBlockedBecause(array $lead, $kind) {
    if (!in_array($lead['status'], LEAD_OPEN, true)) return 'this lead is closed';
    if (!$lead['email']) return 'this lead has no email address';
    $db = getDB();
    $had = $db->prepare("SELECT 1 FROM lead_drafts WHERE lead_id = ? AND kind = ?");
    $had->execute([$lead['id'], $kind]);
    if ($had->fetch()) return 'it already had this kind of draft';

    $sent = $db->prepare("SELECT MAX(date) FROM lead_activity WHERE lead_id = ? AND method = 'email' AND outcome = 'sent'");
    $sent->execute([$lead['id']]);
    $lastSent = $sent->fetchColumn();
    if ($kind === 'first') return $lead['status'] === 'new' ? null : 'this lead has already been contacted';
    if (!$lastSent) return 'no first email has been sent';
    if ($lead['status'] !== 'contacted') return 'they have already replied';
    if ($lastSent > date('Y-m-d', strtotime('-' . FOLLOW_UP_AFTER_DAYS . ' days'))) return 'the first email went out less than ' . FOLLOW_UP_AFTER_DAYS . ' days ago';
    return null;
}

function agentContext() {
    $db = getDB();
    $findings = $activity = [];
    foreach ($db->query("SELECT lead_id, finding, url, checked_at FROM lead_findings ORDER BY id") as $r) $findings[$r['lead_id']][] = array_slice($r, 1);
    foreach ($db->query("SELECT lead_id, method, outcome, note, date FROM lead_activity ORDER BY date, id") as $r) $activity[$r['lead_id']][] = array_slice($r, 1);

    $known = $open = [];
    foreach ($db->query("SELECT * FROM leads ORDER BY id")->fetchAll() as $l) {
        $known[] = ['business' => $l['business'], 'city' => $l['city'], 'site' => leadDomain($l['website']), 'phone' => leadPhone($l['phone'])];
        if (!in_array($l['status'], LEAD_OPEN, true)) continue;
        $o = ['lead_id' => (int)$l['id']];
        foreach (['business', 'contact_name', 'email', 'phone', 'website', 'industry', 'city', 'priority', 'status', 'offer', 'notes', 'follow_up'] as $k) $o[$k] = $l[$k];
        $o['findings'] = $findings[$l['id']] ?? [];
        $o['activity'] = $activity[$l['id']] ?? [];
        $o['can_draft'] = array_values(array_filter(LEAD_DRAFT_KINDS, fn($k) => draftBlockedBecause($l, $k) === null));
        $open[] = $o;
    }

    $used = agentUsedToday();
    echo json_encode([
        'today' => date('Y-m-d'),
        'left_today' => [
            'leads' => max(0, AGENT_MAX_LEADS_A_DAY - $used['leads']),
            'drafts' => max(0, AGENT_MAX_DRAFTS_A_DAY - $used['drafts']),
            'calls' => AGENT_MAX_CALLS,
        ],
        'known' => $known,
        'open_leads' => $open,
    ]);
}

function agentAddLeads() {
    $db = getDB();
    $left = AGENT_MAX_LEADS_A_DAY - agentUsedToday()['leads'];
    $results = [];
    foreach (agentList('leads') as $d) {
        $name = trim((string)($d['business'] ?? ''));
        try {
            if ($left <= 0) throw new InvalidArgumentException('Today\'s limit of ' . AGENT_MAX_LEADS_A_DAY . ' new leads is used up');
            $f = leadFields(['status' => 'new', 'follow_up' => null] + $d);
            if (!$f['source']) throw new InvalidArgumentException('Every lead needs the page it was found on, as source');
            $findings = agentFindings($d['findings'] ?? []);
            if (!$findings) throw new InvalidArgumentException('Every lead needs at least one finding');
            // Never say which business it matched: it may be one that asked not to be contacted
            if (findMatchingLead($f)) throw new InvalidArgumentException('Already known');
            $db->beginTransaction();
            $id = insertLead($f + ['added_by' => 'agent']);
            foreach ($findings as [$text, $url]) addFinding($id, $text, $url, date('Y-m-d'));
            $db->commit();
            $left--;
            $results[] = ['business' => $name, 'lead_id' => $id];
        } catch (InvalidArgumentException $e) {
            $results[] = ['business' => $name, 'error' => $e->getMessage()];
        }
    }
    echo json_encode(['success' => true, 'results' => $results]);
}

function agentRecheckLead() {
    $d = jsonInput();
    $lead = getLead($d['lead_id'] ?? 0);
    if (!$lead || !in_array($lead['status'], LEAD_OPEN, true)) return fail(404, 'No open lead with that id');
    try {
        $findings = agentFindings($d['findings'] ?? []);
    } catch (InvalidArgumentException $e) {
        return fail(400, $e->getMessage());
    }
    $db = getDB();
    $db->beginTransaction();
    $db->prepare("DELETE FROM lead_findings WHERE lead_id = ?")->execute([$lead['id']]);
    foreach ($findings as [$text, $url]) addFinding($lead['id'], $text, $url, date('Y-m-d'));
    $db->commit();
    echo json_encode(['success' => true, 'findings' => count($findings)]);
}

function agentSetCalls() {
    $db = getDB();
    $results = [];
    $rank = 0;
    $db->beginTransaction();
    $db->exec("UPDATE leads SET call_rank = NULL, opener = NULL WHERE call_rank IS NOT NULL");
    foreach (agentList('calls') as $c) {
        $lead = getLead($c['lead_id'] ?? 0);
        $opener = trim((string)($c['opener'] ?? ''));
        $error = $rank >= AGENT_MAX_CALLS ? 'The call list is full'
            : (!$lead || !in_array($lead['status'], LEAD_OPEN, true) ? 'No open lead with that id'
            : (!$lead['phone'] ? 'This lead has no phone number'
            : ($opener === '' ? 'Every call needs an opener' : null)));
        if (!$error) {
            $db->prepare("UPDATE leads SET call_rank = ?, opener = ? WHERE id = ?")->execute([++$rank, mb_substr($opener, 0, 600), $lead['id']]);
        }
        $results[] = ['lead_id' => (int)($c['lead_id'] ?? 0)] + ($error ? ['error' => $error] : ['rank' => $rank]);
    }
    $db->commit();
    echo json_encode(['success' => true, 'results' => $results]);
}

function agentAddDrafts() {
    $left = AGENT_MAX_DRAFTS_A_DAY - agentUsedToday()['drafts'];
    $results = [];
    foreach (agentList('drafts') as $d) {
        $lead = getLead($d['lead_id'] ?? 0);
        $kind = $d['kind'] ?? '';
        $subject = trim(preg_replace('/\s+/', ' ', (string)($d['subject'] ?? '')));
        $body = trim((string)($d['body'] ?? ''));
        if ($left <= 0) $error = 'Today\'s limit of ' . AGENT_MAX_DRAFTS_A_DAY . ' drafts is used up';
        elseif (!$lead) $error = 'No open lead with that id';
        elseif (!in_array($kind, LEAD_DRAFT_KINDS, true)) $error = 'kind must be first or follow_up';
        elseif ($subject === '' || $body === '') $error = 'A draft needs a subject and a body';
        elseif (mb_strlen($subject) > 100 || mb_strlen($body) > 1500) $error = 'Too long: 100 characters for the subject, 1,500 for the body';
        elseif (preg_match('/\[[^\]]*\]|\{\{/', $subject . $body)) $error = 'The draft still has a placeholder in it';
        else $error = draftBlockedBecause($lead, $kind);
        if (!$error) {
            getDB()->prepare("INSERT INTO lead_drafts (lead_id, kind, subject, body) VALUES (?, ?, ?, ?)")->execute([$lead['id'], $kind, $subject, $body]);
            $left--;
        }
        $results[] = ['lead_id' => (int)($d['lead_id'] ?? 0)] + ($error ? ['error' => $error] : ['saved' => true]);
    }
    echo json_encode(['success' => true, 'results' => $results]);
}

function agentFinishRun() {
    $summary = trim((string)(jsonInput()['summary'] ?? ''));
    if ($summary === '') return fail(400, 'Say what the run did');
    getDB()->prepare("INSERT INTO agent_runs (finished_at, summary) VALUES (?, ?)")->execute([date('Y-m-d H:i:s'), mb_substr($summary, 0, 500)]);
    echo json_encode(['success' => true]);
}
