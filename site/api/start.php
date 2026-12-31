<?php
// POST {mode} -> {run, seed}. Starts a run whose score can be handed in once, to submit.php.
declare(strict_types=1);
require __DIR__ . '/private/lib.php';

answer('POST', function (array $body): array {
    $mode = text_in($body, 'mode', '/^(' . implode('|', MODES) . ')$/D', 'Unknown mode');
    $db = database();
    $now = time();
    $day = board_day($mode);
    $address = keyed_hash($db, 'address ' . ($_SERVER['REMOTE_ADDR'] ?? ''));
    $run = bin2hex(random_bytes(16));
    in_transaction($db, function () use ($db, $now, $mode, $day, $address, $run) {
        query($db, 'DELETE FROM runs WHERE started_at < ?', [$now - RUN_EXPIRES]);
        $recent = query($db, 'SELECT COUNT(*) FROM runs WHERE address = ? AND started_at > ?', [$address, $now - STARTS_WINDOW]);
        if ((int) $recent->fetchColumn() >= STARTS_ALLOWED) {
            throw new Refusal(429, 'Too many runs. Wait a few minutes.');
        }
        query($db, 'INSERT INTO runs (id, mode, day, address, started_at) VALUES (?, ?, ?, ?, ?)', [$run, $mode, $day, $address, $now]);
    });
    return ['run' => $run, 'seed' => run_seed($db, $run, $mode, $day)];
});
