<?php
// GET -> {classic, daily, endless}: the top 10 players of each board, by their best score.
declare(strict_types=1);
require __DIR__ . '/private/lib.php';

answer('GET', function (): array {
    $db = database();
    $boards = [];
    foreach (MODES as $mode) {
        $boards[$mode] = query(
            $db,
            'SELECT players.name, MAX(scores.score) AS score FROM scores
             JOIN players ON players.id = scores.player_id
             WHERE mode = ? AND day = ? GROUP BY player_id
             ORDER BY MAX(scores.score) DESC, MIN(scores.id) LIMIT ' . TOP,
            [$mode, board_day($mode)],
        )->fetchAll();
    }
    return $boards;
});
