<?php
/**
 * Bit Party firmware releases.
 *
 * Included by admin.php, which routes these actions after requireAdmin(). Opening this file directly does nothing.
 *
 * GET  ?action=bp-releases       every published release, and which one is live
 * POST ?action=bp-preview        multipart: zip. Checks the zip and describes it. Writes nothing.
 * POST ?action=bp-publish        multipart: zip, sha256 (from the preview), notes (one per line)
 * POST ?action=bp-make-live      {version}
 * POST ?action=bp-delete-release {version}
 *
 * Files go to bit-party/update/firmware/<version>/ and bit-party/update/manifest.json. Both are gitignored, so Git
 * deploys and the panel don't touch each other's files. Hubs in people's homes read manifest.json: its URL and format
 * must not change.
 */

const BP_UPDATE_DIR = __DIR__ . '/../bit-party/update';
const BP_FIRMWARE_DIR = BP_UPDATE_DIR . '/firmware';
const BP_MANIFEST = BP_UPDATE_DIR . '/manifest.json';

const BP_MAX_ZIP = 8 * 1024 * 1024;
const BP_MAX_MANIFEST = 64 * 1024;
const BP_MAX_NOTES = 30;
const BP_MAX_NOTE_LENGTH = 300;

// Flash addresses and the most each piece may hold. The hub keeps its Wi-Fi setup at 0x9000-0xDFFF, between
// partitions.bin and boot_app0.bin, so a piece that ran past its space would wipe it.
const BP_PARTS = [
    'bootloader.bin' => ['offset' => 0,     'max' => 0x8000],
    'partitions.bin' => ['offset' => 32768, 'max' => 0x1000],
    'boot_app0.bin'  => ['offset' => 57344, 'max' => 8192],
    'bit_party.bin'  => ['offset' => 65536, 'max' => 0x300000],
];

/** A problem to show Jesse as is. */
class BpError extends Exception {
    public function __construct($message, $status = 400) { parent::__construct($message, $status); }
}

/** Run a handler body and turn its result, or whatever went wrong, into JSON. */
function bpRespond(callable $fn, $method = 'POST') {
    try {
        if ($_SERVER['REQUEST_METHOD'] !== $method) throw new BpError("$method required", 405);
        echo json_encode(['success' => true] + $fn(), JSON_THROW_ON_ERROR);
    } catch (BpError $e) {
        http_response_code($e->getCode());
        echo json_encode(['success' => false, 'error' => $e->getMessage()], JSON_INVALID_UTF8_SUBSTITUTE);
    } catch (Throwable $e) {
        error_log('Bit Party releases: ' . $e);
        http_response_code(500);
        echo json_encode(['success' => false, 'error' => 'Something went wrong on the server. The details are in the PHP error log.']);
    }
}

// ── Handlers ──

function handleBpReleases() {
    bpRespond(function () {
        $manifestVersion = bpManifestVersion();
        $releases = [];
        foreach (getDB()->query("SELECT * FROM bitparty_releases")->fetchAll() as $r) {
            $files = bpFilesOnDisk($r['version']);
            $releases[] = [
                'version' => $r['version'],
                'notes' => json_decode($r['notes'], true) ?: [],
                'released' => $r['released'],
                'published_at' => $r['published_at'],
                'is_live' => (bool)$r['is_live'],
                'size' => array_sum(array_map('strlen', $files)),
                'files_ok' => bpHash($files) === $r['files_sha256'],
            ];
        }
        usort($releases, fn($a, $b) => version_compare($b['version'], $a['version']));
        return ['releases' => $releases, 'manifest_version' => $manifestVersion];
    }, 'GET');
}

function handleBpPreview() {
    bpRespond(function () {
        $up = bpReadUpload();
        $row = bpCheckReuse($up['version'], $up['files']);
        $live = bpLiveVersion();
        return [
            'sha256' => $up['sha256'],
            'version' => $up['version'],
            'released' => $up['released'],
            'notes' => $up['notes'],
            'files' => array_map('strlen', $up['files']),
            'live_version' => $live,
            'already_published' => $row !== null,
            'older_than_live' => $live !== null && version_compare($up['version'], $live, '<'),
        ];
    });
}

function handleBpPublish() {
    bpRespond(function () {
        // Everything is checked again from the file itself: nothing from the preview is trusted.
        $up = bpReadUpload();
        if (!hash_equals($up['sha256'], (string)($_POST['sha256'] ?? ''))) {
            throw new BpError('This isn\'t the same zip you previewed. Choose it again to see what\'s in it now.', 409);
        }
        $notes = bpCleanNotes(preg_split('/\R/', (string)($_POST['notes'] ?? '')) ?: []);

        bpLocked(function ($db) use ($up, $notes) {
            bpCheckReuse($up['version'], $up['files']);
            bpWriteFirmware($up['version'], $up['files']);
            $db->exec("UPDATE bitparty_releases SET is_live = 0");
            $db->prepare("
                INSERT INTO bitparty_releases (version, notes, released, files_sha256, is_live) VALUES (?, ?, ?, ?, 1)
                ON CONFLICT(version) DO UPDATE SET notes = excluded.notes, released = excluded.released, is_live = 1
            ")->execute([$up['version'], json_encode($notes, JSON_THROW_ON_ERROR), $up['released'], bpHash($up['files'])]);
            bpWriteManifest($up['version'], $up['released'], $notes);
        });
        return ['version' => $up['version']];
    });
}

function handleBpMakeLive() {
    bpRespond(function () {
        $version = bpRequestedVersion();
        bpLocked(function ($db) use ($version) {
            $row = bpFindRelease($version);
            if (bpHash(bpFilesOnDisk($version)) !== $row['files_sha256']) {
                throw new BpError("The firmware files for $version are missing or changed on the server. Upload its zip again to put them back.", 409);
            }
            $db->exec("UPDATE bitparty_releases SET is_live = 0");
            $db->prepare("UPDATE bitparty_releases SET is_live = 1 WHERE version = ?")->execute([$version]);
            bpWriteManifest($version, $row['released'], json_decode($row['notes'], true) ?: []);
        });
        return ['version' => $version];
    });
}

function handleBpDeleteRelease() {
    bpRespond(function () {
        $version = bpRequestedVersion();
        bpLocked(function ($db) use ($version) {
            $row = bpFindRelease($version);
            if ($row['is_live'] || bpManifestVersion() === $version) {
                throw new BpError("$version is live. Make another release live before deleting it.", 409);
            }
            $db->prepare("DELETE FROM bitparty_releases WHERE version = ?")->execute([$version]);
            $dir = BP_FIRMWARE_DIR . '/' . $version;
            foreach (array_keys(BP_PARTS) as $name) {
                if (is_file("$dir/$name") && !unlink("$dir/$name")) throw new RuntimeException("Could not delete $dir/$name");
            }
            if (is_dir($dir) && !rmdir($dir)) throw new RuntimeException("Could not remove $dir");
        });
        return ['version' => $version];
    });
}

// ── Reading the upload (untrusted) ──

function bpIsVersion($v) {
    // \z, not $: in PHP, $ also matches just before a trailing newline
    return is_string($v) && strlen($v) <= 32 && preg_match('/^\d+\.\d+\.\d+\z/', $v) === 1;
}

/** Check the uploaded zip and return its version, released date, notes, sha256 and the bytes of the four files. */
function bpReadUpload() {
    if (!class_exists('ZipArchive')) throw new BpError('This server\'s PHP is missing the zip extension. Turn it on in hPanel, PHP Configuration.', 500);

    $f = $_FILES['zip'] ?? null;
    $error = is_array($f) && is_int($f['error']) ? $f['error'] : UPLOAD_ERR_NO_FILE;
    if (!$f && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > BP_MAX_ZIP) throw new BpError('The zip is too big. The limit is 8 MB.', 413);
    if ($error === UPLOAD_ERR_INI_SIZE || (!$f && !$_POST && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0)) {
        throw new BpError('The zip is bigger than this server\'s PHP upload limit (upload_max_filesize ' . ini_get('upload_max_filesize')
            . ', post_max_size ' . ini_get('post_max_size') . '). Raise it in hPanel, PHP Configuration.', 413);
    }
    if ($error === UPLOAD_ERR_NO_FILE) throw new BpError('Choose bitparty_update_site.zip first.');
    if ($error !== UPLOAD_ERR_OK || !is_uploaded_file($f['tmp_name'])) throw new BpError('The upload didn\'t finish. Try again.');
    if (filesize($f['tmp_name']) > BP_MAX_ZIP) throw new BpError('The zip is too big. The limit is 8 MB.', 413);

    $zip = new ZipArchive();
    if ($zip->open($f['tmp_name'], ZipArchive::RDONLY) !== true) throw new BpError('That file isn\'t a zip, or it\'s damaged.');
    try {
        // Entries are only ever read by exact name, so a path like this couldn't do anything. It does mean the zip
        // didn't come from make_flasher.py.
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $name = (string)$zip->getNameIndex($i, ZipArchive::FL_UNCHANGED);
            if (preg_match('#(^|[/\\\\])\.\.([/\\\\]|\z)|^[/\\\\]|^[A-Za-z]:|\x00#', $name)) {
                throw new BpError('The zip has an unsafe file path in it (' . substr($name, 0, 80) . '), so nothing was read from it.');
            }
        }

        $manifest = json_decode(bpZipRead($zip, 'manifest.json', BP_MAX_MANIFEST), true);
        if (!is_array($manifest)) throw new BpError('manifest.json in the zip isn\'t valid JSON.');

        $version = $manifest['version'] ?? null;
        if (!bpIsVersion($version)) {
            throw new BpError('The version in manifest.json has to look like 1.2.3' . (is_string($version) ? ', not "' . substr($version, 0, 40) . '".' : '.'));
        }
        $released = $manifest['released'] ?? null;
        if (!is_string($released) || !preg_match('/^(\d{4})-(\d{2})-(\d{2})\z/', $released, $d) || !checkdate((int)$d[2], (int)$d[3], (int)$d[1])) {
            throw new BpError('The release date in manifest.json has to be a real date like 2026-12-17.');
        }
        $notes = $manifest['notes'] ?? [];
        if (!is_array($notes)) throw new BpError('The notes in manifest.json have to be a list of lines.');

        $files = [];
        foreach (BP_PARTS as $name => $part) $files[$name] = bpZipRead($zip, "firmware/$version/$name", $part['max']);
    } finally {
        $zip->close();
    }
    bpCheckFirmware($files);

    return [
        'sha256' => hash_file('sha256', $f['tmp_name']),
        'version' => $version,
        'released' => $released,
        'notes' => bpCleanNotes($notes),
        'files' => $files,
    ];
}

/** Read one entry by its exact name, never unpacking more than $max bytes. */
function bpZipRead(ZipArchive $zip, $name, $max) {
    $stat = $zip->statName($name);
    if (!$stat) throw new BpError("The zip is missing $name.");
    $limit = $max >= 1048576 ? ($max / 1048576) . ' MB' : ($max / 1024) . ' KB';
    if ($stat['size'] > $max) throw new BpError("$name is too big. The limit is $limit.");
    $data = $zip->getFromName($name, $max + 1);
    // PHP doesn't check an entry's checksum for us, and a damaged firmware file must never reach a hub
    if ($data === false || strlen($data) !== $stat['size'] || crc32($data) !== ($stat['crc'] & 0xFFFFFFFF)) throw new BpError("$name in the zip is damaged.");
    return $data;
}

function bpCheckFirmware($files) {
    foreach (['bootloader.bin', 'bit_party.bin'] as $name) {
        $data = $files[$name];
        if (strlen($data) < 24 || $data[0] !== "\xE9") throw new BpError("$name isn't an ESP32 firmware image.");
        $chip = unpack('v', $data, 12)[1];
        if ($chip !== 5) throw new BpError("$name was built for a different chip (id $chip). Bit Party needs ESP32-C3 (id 5).");
    }
    if (strncmp($files['partitions.bin'], "\xAA\x50", 2) !== 0) throw new BpError('partitions.bin isn\'t an ESP32 partition table.');
    $n = strlen($files['boot_app0.bin']);
    if ($n !== 8192) throw new BpError("boot_app0.bin is $n bytes. It has to be exactly 8192.");
}

/** Notes are plain text, one line each. Whatever shows them has to escape them. */
function bpCleanNotes($lines) {
    $notes = [];
    foreach ($lines as $line) {
        if (!is_string($line) || !preg_match('//u', $line)) throw new BpError('The release notes have to be plain text.');
        $line = trim(preg_replace('/[\p{Cc}\s]+/u', ' ', $line));
        if ($line === '') continue;
        if (preg_match_all('/./u', $line) > BP_MAX_NOTE_LENGTH) throw new BpError('Keep each release note under ' . BP_MAX_NOTE_LENGTH . ' characters.');
        $notes[] = $line;
    }
    if (count($notes) > BP_MAX_NOTES) throw new BpError('Keep the release notes to ' . BP_MAX_NOTES . ' lines.');
    return $notes;
}

// ── Releases ──

function bpRequestedVersion() {
    $data = json_decode(file_get_contents('php://input'), true);
    $version = is_array($data) ? ($data['version'] ?? null) : null;
    if (!bpIsVersion($version)) throw new BpError('A version like 1.2.3 is required.');
    return $version;
}

function bpFindRelease($version, $required = true) {
    $stmt = getDB()->prepare("SELECT * FROM bitparty_releases WHERE version = ?");
    $stmt->execute([$version]);
    $row = $stmt->fetch() ?: null;
    if (!$row && $required) throw new BpError("Release $version not found.", 404);
    return $row;
}

function bpLiveVersion() {
    return getDB()->query("SELECT version FROM bitparty_releases WHERE is_live = 1")->fetchColumn() ?: null;
}

/** The version hubs are really being told about, whatever the database says. */
function bpManifestVersion() {
    $m = is_file(BP_MANIFEST) ? json_decode((string)file_get_contents(BP_MANIFEST), true) : null;
    return is_array($m) && is_string($m['version'] ?? null) ? $m['version'] : null;
}

/** name => bytes for whichever of the four files exist. */
function bpFilesOnDisk($version) {
    $files = [];
    foreach (array_keys(BP_PARTS) as $name) {
        $path = BP_FIRMWARE_DIR . "/$version/$name";
        if (is_file($path)) $files[$name] = (string)file_get_contents($path);
    }
    return $files;
}

/** One hash for the set of four files, so a changed or missing one shows. */
function bpHash($files) {
    $hashes = '';
    foreach (array_keys(BP_PARTS) as $name) $hashes .= $name . ':' . (isset($files[$name]) ? hash('sha256', $files[$name]) : '-') . "\n";
    return hash('sha256', $hashes);
}

/** A version number always means the same firmware. Returns the existing release, if there is one. */
function bpCheckReuse($version, $files) {
    $row = bpFindRelease($version, false);
    $same = !$row || $row['files_sha256'] === bpHash($files);
    foreach (bpFilesOnDisk($version) as $name => $data) $same = $same && $data === $files[$name];
    if (!$same) throw new BpError("Version $version was already published with different firmware. Bump BP_VERSION and build it again.", 409);
    return $row;
}

// ── Writing ──

/** One change at a time. The write lock is held until the files are in place; any failure rolls the database back. */
function bpLocked(callable $fn) {
    $db = getDB();
    $db->exec('BEGIN IMMEDIATE');
    try {
        $fn($db);
        $db->exec('COMMIT');
    } catch (Throwable $e) {
        $db->exec('ROLLBACK');
        throw $e;
    }
}

/** Write beside the target and rename over it, so nobody ever reads half a file. */
function bpWriteFile($path, $data) {
    // Temp files live in firmware/, which is gitignored and only serves the four .bin names
    $tmp = BP_FIRMWARE_DIR . '/.tmp-' . bin2hex(random_bytes(8));
    $ok = file_put_contents($tmp, $data) === strlen($data) && chmod($tmp, 0644) && rename($tmp, $path);
    if (!$ok) {
        if (is_file($tmp)) unlink($tmp);
        throw new RuntimeException("Could not write $path");
    }
}

function bpWriteFirmware($version, $files) {
    $dir = BP_FIRMWARE_DIR . '/' . $version;
    if (!is_dir($dir) && !mkdir($dir, 0755, true)) throw new RuntimeException("Could not create $dir");

    // The root .htaccess already refuses everything in firmware/ but the four .bin files. This is a second lock on PHP.
    $guard = BP_FIRMWARE_DIR . '/.htaccess';
    if (!is_file($guard)) {
        bpWriteFile($guard, "# Written by api/bitparty.php. Only firmware lives here: never run or serve scripts.\n"
            . "<FilesMatch \"(?i)\\.(php[0-9]*|phtml|phar|phps|cgi|pl|py|sh)(\\.|$)\">\n  Require all denied\n</FilesMatch>\n");
    }

    foreach ($files as $name => $data) {
        // Files already there are byte-identical (bpCheckReuse), so leave them alone
        if (!is_file("$dir/$name")) bpWriteFile("$dir/$name", $data);
    }
}

/** Built here from scratch: the uploaded manifest is never copied. */
function bpWriteManifest($version, $released, $notes) {
    $parts = [];
    foreach (BP_PARTS as $name => $part) $parts[] = ['path' => "firmware/$version/$name", 'offset' => $part['offset']];
    bpWriteFile(BP_MANIFEST, json_encode([
        'name' => 'Bit Party',
        'version' => $version,
        'released' => $released,
        'notes' => array_values($notes),
        'new_install_prompt_erase' => true,
        'builds' => [['chipFamily' => 'ESP32-C3', 'parts' => $parts]],
    ], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR) . "\n");
}
