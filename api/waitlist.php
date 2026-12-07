<?php
/**
 * Bit Party waitlist signup (public)
 *
 * POST {email, interest: "kit" | "ready" | "either", website: ""}
 *
 * "website" is a honeypot: people never see it, bots fill it in.
 * Signing up again with the same email updates the interest instead of adding a row.
 * Entries show up in the admin panel's Waitlist tab.
 */

require_once __DIR__ . '/db.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');
// No CORS headers: only the Bit Party page on this site posts here.

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['success' => false, 'error' => 'Method not allowed']);
    exit();
}

$data = json_decode(file_get_contents('php://input'), true);
if (!is_array($data)) $data = $_POST;

// Honeypot filled in: answer like it worked so the bot moves on.
if (!empty($data['website'])) {
    echo json_encode(['success' => true]);
    exit();
}

$email = strtolower(trim((string)($data['email'] ?? '')));
$interest = (string)($data['interest'] ?? 'either');
if (!in_array($interest, ['kit', 'ready', 'either'], true)) $interest = 'either';

if ($email === '' || strlen($email) > 254 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
    http_response_code(400);
    echo json_encode(['success' => false, 'error' => 'Enter a valid email address, like you@example.com.']);
    exit();
}

if (waitlistRateLimited()) {
    http_response_code(429);
    echo json_encode(['success' => false, 'error' => 'Too many signups from this connection. Try again in 15 minutes.']);
    exit();
}

try {
    $db = getDB();
    $db->beginTransaction();
    $find = $db->prepare("SELECT id FROM waitlist WHERE email = ?");
    $find->execute([$email]);
    $row = $find->fetch();
    if ($row) {
        $stmt = $db->prepare("UPDATE waitlist SET interest = ?, updated_at = datetime('now', 'localtime') WHERE id = ?");
        $stmt->execute([$interest, $row['id']]);
    } else {
        $stmt = $db->prepare("INSERT INTO waitlist (email, interest, source, ip_address) VALUES (?, ?, 'bit-party', ?)");
        $stmt->execute([$email, $interest, $_SERVER['REMOTE_ADDR'] ?? '']);
    }
    $db->commit();
    echo json_encode(['success' => true, 'already' => (bool)$row]);
} catch (Exception $e) {
    if (isset($db) && $db->inTransaction()) $db->rollBack();
    error_log('Waitlist signup failed: ' . $e->getMessage());
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'Your signup didn\'t save. Try again in a minute, or email hello@bitglow.tech.']);
}

// 20 signups per IP per 15 minutes (a demo table on shared Wi-Fi can bring several at once), tracked in a temp file like the admin login limit.
function waitlistRateLimited() {
    $ip = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
    $file = sys_get_temp_dir() . '/bitglow_rate_waitlist.json';
    $now = time();

    $fh = @fopen($file, 'c+');
    if (!$fh) return false;
    flock($fh, LOCK_EX);
    $data = json_decode(stream_get_contents($fh), true) ?: [];
    $data = array_filter($data, function ($ts) use ($now) { return ($now - $ts) < 900; });

    $count = 0;
    foreach ($data as $key => $ts) {
        if (strpos($key, $ip . '_') === 0) $count++;
    }
    $limited = $count >= 20;
    if (!$limited) $data[$ip . '_' . $now . '_' . mt_rand()] = $now;

    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, json_encode($data));
    flock($fh, LOCK_UN);
    fclose($fh);
    return $limited;
}
