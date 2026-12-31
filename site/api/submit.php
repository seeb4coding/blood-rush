<?php
// POST {run, name, key, inputs} -> {rank, best, mode, score}. The score isn't taken on trust: the
// run is played again from its seed and the inputs, which rush.js packs.
// The first to use a name owns it: `key` is a secret the player's browser keeps.
declare(strict_types=1);
require __DIR__ . '/private/lib.php';
require __DIR__ . '/private/replay.php';

/** The longest run that can be saved, in ticks. Endless ones are lost long before. */
const MOST_TICKS = 15 * 60 * TICKS_PER_SECOND;

/** The id of the player who owns `$name`, or null if nobody does yet. */
function owner(PDO $db, string $name, string $keyHash): ?int
{
    $player = query($db, 'SELECT id, key_hash FROM players WHERE name = ?', [$name])->fetch();
    if ($player && !hash_equals($player['key_hash'], $keyHash)) {
        throw new Refusal(409, 'That name is taken. Pick another.');
    }
    return $player ? (int) $player['id'] : null;
}

answer('POST', function (array $body): array {
    $id = text_in($body, 'run', '/^[0-9a-f]{32}$/D', 'Unknown run');
    $keyHash = hash('sha256', text_in($body, 'key', '/^[0-9a-f]{32}$/D', 'Bad key'));
    $name = text_in(
        $body,
        'name',
        '/^(?=.{2,16}$)[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[ _.-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*$/Du',
        'Use 2 to 16 letters or numbers, with single spaces, dots or dashes between them',
    );
    if (!isset($body['inputs'])) {
        throw new Refusal(422, 'The game has been updated. Refresh the page to save scores.');
    }
    $inputs = is_string($body['inputs']) ? base64_decode($body['inputs'], true) : false;
    if ($inputs === false || $inputs === '' || strlen($inputs) > MOST_TICKS * BYTES_PER_TICK) {
        throw new Refusal(422, 'Bad recording');
    }

    $db = database();
    // The run is used up before it is played, so none can be sent again and again to tie up the server.
    $run = in_transaction($db, function () use ($db, $id, $name, $keyHash, $inputs) {
        $now = time();
        $run = query($db, 'SELECT * FROM runs WHERE id = ? AND started_at >= ?', [$id, $now - RUN_EXPIRES])->fetch();
        if (!$run) {
            throw new Refusal(404, 'That run is unknown or too old');
        }
        if ($run['used']) {
            throw new Refusal(409, 'That run was already handed in');
        }
        if (strlen($inputs) / BYTES_PER_TICK > ($now - $run['started_at'] + CLOCK_SLACK) * TICKS_PER_SECOND) {
            throw new Refusal(422, "That run can't have been played yet");
        }
        owner($db, $name, $keyHash);
        query($db, 'UPDATE runs SET used = 1 WHERE id = ?', [$id]);
        return $run;
    });

    set_time_limit(60);
    $game = new Replay(run_seed($db, $run['id'], $run['mode'], $run['day']), $run['mode'] === 'endless');
    if (!$game->play($inputs) || $game->outcome === 'playing' || $game->score === 0) {
        throw new Refusal(422, "That run doesn't add up, so it can't be saved");
    }

    return in_transaction($db, function () use ($db, $run, $name, $keyHash, $game) {
        $playerId = owner($db, $name, $keyHash);
        if ($playerId === null) {
            query($db, 'INSERT INTO players (name, key_hash) VALUES (?, ?)', [$name, $keyHash]);
            $playerId = (int) $db->lastInsertId();
        }
        query(
            $db,
            'INSERT INTO scores (player_id, mode, day, score, kills, bosses, best_combo, ticks, won, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [
                $playerId, $run['mode'], $run['day'], $game->score, $game->kills, $game->bosses,
                $game->bestCombo, $game->tick, (int) ($game->outcome === 'won'), time(),
            ],
        );
        $board = [$run['mode'], $run['day']];
        $best = (int) query($db, 'SELECT MAX(score) FROM scores WHERE mode = ? AND day = ? AND player_id = ?', [...$board, $playerId])->fetchColumn();
        $above = query($db, 'SELECT COUNT(DISTINCT player_id) FROM scores WHERE mode = ? AND day = ? AND score > CAST(? AS INTEGER)', [...$board, $best]);
        return ['rank' => (int) $above->fetchColumn() + 1, 'best' => $best, 'mode' => $run['mode'], 'score' => $game->score];
    });
}, MOST_TICKS * BYTES_PER_TICK * 4 / 3 + 2048);
