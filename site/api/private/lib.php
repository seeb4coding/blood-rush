<?php
// What the score API's endpoints share: the database and requests.
declare(strict_types=1);

const MODES = ['classic', 'daily', 'endless'];
const TOP = 10;
/** A run must be handed in within this many seconds of starting. */
const RUN_EXPIRES = 6 * 3600;
/** The most runs one address may start in this many seconds. */
const STARTS_ALLOWED = 60;
const STARTS_WINDOW = 600;
/** How far the page's clock may run ahead of the server's, in seconds. */
const CLOCK_SLACK = 2;

final class Refusal extends Exception
{
    public function __construct(public readonly int $status, string $message)
    {
        parent::__construct($message);
    }
}

/** Runs one endpoint, and answers with its result as JSON. Unexpected errors go only to the log. */
function answer(string $method, callable $work, int $mostBytes = 2048): void
{
    ini_set('display_errors', '0');
    header_remove('X-Powered-By');
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    try {
        if ($_SERVER['REQUEST_METHOD'] !== $method) {
            header("Allow: $method");
            throw new Refusal(405, 'Wrong method');
        }
        $result = $method === 'POST' ? $work(read_body($mostBytes)) : $work();
    } catch (Refusal $refusal) {
        http_response_code($refusal->status);
        $result = ['error' => $refusal->getMessage()];
    } catch (Throwable $error) {
        error_log('Blood Rush: ' . $error);
        http_response_code(500);
        $result = ['error' => 'The score server had a problem'];
    }
    echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
}

function read_body(int $mostBytes): array
{
    // Other sites can't send JSON here without asking first, and are never told yes.
    $site = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin';
    $origin = $_SERVER['HTTP_ORIGIN'] ?? null;
    $host = $origin === null ? null : preg_replace('#^https?://#i', '', $origin);
    if ($site !== 'same-origin' || ($host !== null && strcasecmp($host, $_SERVER['HTTP_HOST'] ?? '') !== 0)) {
        throw new Refusal(403, 'Not allowed from another site');
    }
    if (!preg_match('#^application/json\b#i', $_SERVER['CONTENT_TYPE'] ?? '')) {
        throw new Refusal(415, 'Send JSON');
    }
    $text = file_get_contents('php://input', false, null, 0, $mostBytes + 1);
    if (strlen($text) > $mostBytes) {
        throw new Refusal(413, 'Too long');
    }
    $body = json_decode($text, true, 4);
    if (!is_array($body)) {
        throw new Refusal(400, 'Not valid JSON');
    }
    return $body;
}

function text_in(array $body, string $key, string $pattern, string $message): string
{
    $value = $body[$key] ?? null;
    if (!is_string($value) || !preg_match($pattern, $value)) {
        throw new Refusal(422, $message);
    }
    return $value;
}

/** Set RUSH_DB to a path outside the web root where the host allows it. */
function database(): PDO
{
    $path = getenv('RUSH_DB') ?: ($_SERVER['RUSH_DB'] ?? __DIR__ . '/rush.sqlite');
    $db = new PDO("sqlite:$path", null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 5,
    ]);
    $db->exec('PRAGMA foreign_keys = ON');
    if ((int) $db->query('PRAGMA user_version')->fetchColumn() < 1) {
        in_transaction($db, function () use ($db) {
            // Another request may have got here first.
            if ((int) $db->query('PRAGMA user_version')->fetchColumn() < 1) {
                create_tables($db);
            }
        });
    }
    return $db;
}

function create_tables(PDO $db): void
{
    $db->exec('CREATE TABLE settings (secret TEXT NOT NULL)');
    query($db, 'INSERT INTO settings VALUES (?)', [bin2hex(random_bytes(32))]);
    $db->exec('CREATE TABLE runs (
        id TEXT PRIMARY KEY, mode TEXT NOT NULL, day TEXT NOT NULL, address TEXT NOT NULL,
        started_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0
    )');
    $db->exec('CREATE INDEX runs_by_address ON runs (address, started_at)');
    $db->exec('CREATE INDEX runs_by_start ON runs (started_at)');
    $db->exec('CREATE TABLE players (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, key_hash TEXT NOT NULL
    )');
    $db->exec('CREATE TABLE scores (
        id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL REFERENCES players (id),
        mode TEXT NOT NULL, day TEXT NOT NULL, score INTEGER NOT NULL, kills INTEGER NOT NULL,
        bosses INTEGER NOT NULL, best_combo INTEGER NOT NULL, ticks INTEGER NOT NULL,
        won INTEGER NOT NULL, created_at INTEGER NOT NULL
    )');
    $db->exec('CREATE INDEX scores_by_board ON scores (mode, day, score)');
    $db->exec('PRAGMA user_version = 1');
}

function query(PDO $db, string $sql, array $values = []): PDOStatement
{
    $statement = $db->prepare($sql);
    $statement->execute($values);
    return $statement;
}

/** Takes the write lock at once, so what `$work` reads can't change before it writes. */
function in_transaction(PDO $db, callable $work): mixed
{
    $db->exec('BEGIN IMMEDIATE');
    try {
        $result = $work();
        $db->exec('COMMIT');
        return $result;
    } catch (Throwable $error) {
        $db->exec('ROLLBACK');
        throw $error;
    }
}

/** A keyed hash, so that neither addresses nor coming daily seeds can be worked out. */
function keyed_hash(PDO $db, string $text): string
{
    $secret = $db->query('SELECT secret FROM settings')->fetchColumn();
    return hash_hmac('sha256', $text, $secret);
}

/** Only the daily board is split by day; the others have the day ''. */
function board_day(string $mode): string
{
    return $mode === 'daily' ? gmdate('Y-m-d') : '';
}

/**
 * The seed of a run, worked out from the secret, so a database from before replays needs no change.
 * Everyone's daily run has the same one.
 */
function run_seed(PDO $db, string $run, string $mode, string $day): int
{
    return hexdec(substr(keyed_hash($db, $mode === 'daily' ? "daily $day" : "run $run"), 0, 8));
}
