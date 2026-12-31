<?php
// For replay.test.mjs: plays each run in the JSON file named, and prints how each ended.
declare(strict_types=1);
require __DIR__ . '/../site/api/private/replay.php';

foreach (json_decode(file_get_contents($argv[1]), true) as ['seed' => $seed, 'endless' => $endless, 'inputs' => $inputs]) {
    $start = hrtime(true);
    $run = new Replay($seed, $endless);
    $whole = $run->play(base64_decode($inputs));
    $ms = (hrtime(true) - $start) / 1e6;
    echo json_encode([$whole, $run->outcome, $run->tick, $run->score, $run->kills, $run->bosses, $run->bestCombo, $run->x, $run->y, $run->beat]), "\t$ms\n";
}
