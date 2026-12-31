<?php
// Plays a run again from its seed and inputs, to learn its true score. This is game.blood in PHP:
// change the rules there and they must change here too. tests/replay.test.mjs holds the two together.
//
// The game counts in 32-bit floats, so every sum here is rounded to one by `f32`.
declare(strict_types=1);

/** Bytes a tick takes in a recording: x and y from 0 to 254 with 127 as still, then 1 for a dash. */
const BYTES_PER_TICK = 3;
const STILL = 127;

const TICKS_PER_SECOND = 60;
const RUN_TICKS = 90 * TICKS_PER_SECOND;
const INFECTION_LIMIT = 40;

const COMMON = 0;
const ARMOURED = 1;
const HUNTER = 2;
const BOSS = 3;

function f32(float $x): float
{
    return unpack('f', pack('f', $x))[1];
}

/** Blood's std.rand: SplitMix64. PHP's integers don't wrap, so sums are done in halves. */
final class Rng
{
    public function __construct(private int $state)
    {
    }

    private static function add(int $a, int $b): int
    {
        $low = ($a & 0xffffffff) + ($b & 0xffffffff);
        return ((($a >> 32) + ($b >> 32) + ($low >> 32)) << 32) | ($low & 0xffffffff);
    }

    private static function times(int $a, int $b): int
    {
        $aLow = $a & 0xffffffff;
        $bLow = $b & 0xffffffff;
        $product = self::add($aLow * ($bLow & 0xffff), ($aLow * ($bLow >> 16)) << 16);
        $high = self::add(self::cross($a >> 32 & 0xffffffff, $bLow), self::cross($aLow, $b >> 32 & 0xffffffff));
        return self::add($product, $high << 32);
    }

    /** The low 32 bits of a product of two 32-bit numbers. */
    private static function cross(int $a, int $b): int
    {
        return ($a * ($b & 0xffff) + (($a * ($b >> 16) & 0xffff) << 16)) & 0xffffffff;
    }

    private static function shift(int $x, int $by): int
    {
        return ($x >> $by) & (PHP_INT_MAX >> ($by - 1));
    }

    private function next(): int
    {
        $this->state = self::add($this->state, -0x61c8864680b583eb); // 0x9e3779b97f4a7c15
        $x = $this->state;
        $x = self::times($x ^ self::shift($x, 30), -0x40a7b892e31b1a47); // 0xbf58476d1ce4e5b9
        $x = self::times($x ^ self::shift($x, 27), -0x6b2fb644ecceee15); // 0x94d049bb133111eb
        return $x ^ self::shift($x, 31);
    }

    public function below(int $n): int
    {
        // 2^64 mod n.
        $skip = ((PHP_INT_MAX % $n + 1) * 2) % $n;
        do {
            $x = $this->next();
        } while ($x >= 0 && $x < $skip);
        return (self::shift($x, 1) % $n * 2 + ($x & 1)) % $n;
    }

    /** Only for bounds that leave no draw rounding up to `$high`, which is checked. */
    public function range(float $low, float $high): float
    {
        $x = f32($low + ($high - $low) * (self::shift($this->next(), 11) * 2 ** -53));
        if ($x < $high) {
            return $x;
        }
        // The largest 32-bit float below `$high`, which here is always above 0.
        return unpack('f', pack('L', unpack('L', pack('f', $high))[1] - 1))[1];
    }
}

final class Replay
{
    public int $tick = 0;
    public int $score = 0;
    public int $kills = 0;
    public int $bosses = 0;
    public int $bestCombo = 0;
    /** playing, won, wounded or infected. */
    public string $outcome = 'playing';
    public float $x = 40.0;
    public float $y = 50.0;
    public float $beat = 0.0;

    private Rng $rng;
    private float $facingX = 1.0;
    private float $facingY = 0.0;
    private int $lives = 3;
    private int $dashLeft = 0;
    private bool $onBeat = false;
    private int $safeLeft = 0;
    private int $restLeft = 0;
    private int $combo = 0;
    private int $dashes = 0;
    private bool $dashScored = false;
    private int $beats = 0;
    /** Each is [kind, x, y, heading x, heading y, health, beats to split, struck by]. */
    private array $viruses = [];

    private float $moveSpeed;
    private float $dashSpeed;
    private float $virusSpeed;
    private float $hunterPace;
    private float $beatWindow;
    private float $beatWindowEnd;

    public function __construct(int $seed, private bool $endless)
    {
        $this->moveSpeed = f32(0.8);
        $this->dashSpeed = f32(2.8);
        $this->virusSpeed = f32(f32(0.45) * 2.0);
        $this->hunterPace = f32(1.3);
        $this->beatWindow = f32(0.18);
        $this->beatWindowEnd = f32(1.0 - $this->beatWindow);
        $this->rng = new Rng($seed);
        for ($i = 0; $i < 4; $i++) {
            $this->arrive(COMMON);
        }
    }

    /** Plays a whole recording. False if it isn't one, or goes on after the run is over. */
    public function play(string $inputs): bool
    {
        $length = strlen($inputs);
        if ($length % BYTES_PER_TICK !== 0) {
            return false;
        }
        $moves = [];
        for ($i = 0; $i < 255; $i++) {
            $moves[chr($i)] = f32(($i - STILL) / 127);
        }
        for ($i = 0; $i < $length; $i += BYTES_PER_TICK) {
            $x = $moves[$inputs[$i]] ?? null;
            $y = $moves[$inputs[$i + 1]] ?? null;
            if ($x === null || $y === null || $this->outcome !== 'playing') {
                return false;
            }
            $this->step($x, $y, $inputs[$i + 2] === "\x01");
        }
        return true;
    }

    private function step(float $x, float $y, bool $dash): void
    {
        $this->tick++;
        $infection = min(f32(count($this->viruses) / INFECTION_LIMIT), 1.0);
        $this->beat = f32($this->beat + f32(f32(70.0 + f32(70.0 * $infection)) / 3600.0));
        if ($this->beat >= 1.0) {
            $this->beat = f32($this->beat - 1.0);
            $this->pulse();
        }
        if ($this->isBossDue()) {
            $this->arrive(BOSS);
        }
        $this->movePlayer($x, $y, $dash);
        $this->moveViruses();
        $this->collide();
        if ($this->lives === 0) {
            $this->outcome = 'wounded';
        } elseif (count($this->viruses) >= INFECTION_LIMIT) {
            $this->outcome = 'infected';
        } elseif (!$this->endless && $this->tick >= RUN_TICKS) {
            $this->outcome = 'won';
        }
    }

    private function isBossDue(): bool
    {
        if (!$this->endless) {
            return $this->tick === 70 * TICKS_PER_SECOND;
        }
        return $this->tick % (60 * TICKS_PER_SECOND) === 0 && !in_array(BOSS, array_column($this->viruses, 0), true);
    }

    private function pulse(): void
    {
        $this->beats++;
        for ($i = 0, $count = count($this->viruses); $i < $count; $i++) {
            [$kind, $x, $y] = $this->viruses[$i];
            [$chaseX, $chaseY] = self::direction(f32($this->x - $x), f32($this->y - $y));
            if ($kind === HUNTER) {
                $this->viruses[$i][3] = $chaseX;
                $this->viruses[$i][4] = $chaseY;
                continue;
            }
            $strayX = $this->rng->range(-1.0, 1.0);
            $strayY = $this->rng->range(-1.0, 1.0);
            [$strayX, $strayY] = self::direction($strayX, $strayY);
            [$headingX, $headingY] = self::direction(f32($chaseX + $strayX), f32($chaseY + $strayY));
            $this->viruses[$i][3] = $headingX;
            $this->viruses[$i][4] = $headingY;
            if ($this->viruses[$i][6] > 1) {
                $this->viruses[$i][6]--;
            } else {
                $this->viruses[$i][6] = $this->nextSplit($kind);
                $this->add(COMMON, $x, $y, -$headingX, -$headingY);
            }
        }
        if ($this->beats % 2 === 0) {
            for ($i = 0; $i <= intdiv($this->tick, 20 * TICKS_PER_SECOND); $i++) {
                $this->arrive($this->nextKind());
            }
        }
    }

    private function nextKind(): int
    {
        if ($this->tick >= 35 * TICKS_PER_SECOND && $this->rng->below(7) === 0) {
            return HUNTER;
        }
        if ($this->tick >= 20 * TICKS_PER_SECOND && $this->rng->below(5) === 0) {
            return ARMOURED;
        }
        return COMMON;
    }

    private function arrive(int $kind): void
    {
        $radius = $kind === BOSS ? 8.0 : 2.5;
        $this->add($kind, 160.0 - $radius, $this->rng->range($radius, 100.0 - $radius), -1.0, 0.0);
    }

    private function add(int $kind, float $x, float $y, float $headingX, float $headingY): void
    {
        $split = $this->nextSplit($kind);
        $this->viruses[] = [$kind, $x, $y, $headingX, $headingY, $kind === BOSS ? 8 : 1, $split, 0];
    }

    private function nextSplit(int $kind): int
    {
        return $kind === BOSS ? 4 : 7 + $this->rng->below(4);
    }

    private function movePlayer(float $x, float $y, bool $dash): void
    {
        $onBeat = $this->beat <= $this->beatWindow || $this->beat >= $this->beatWindowEnd;
        $length = f32(sqrt(f32(f32($x * $x) + f32($y * $y))));
        if ($length > 0.0 && $this->dashLeft === 0) {
            $this->facingX = f32($x / $length);
            $this->facingY = f32($y / $length);
        }
        if ($this->safeLeft > 0) {
            $this->safeLeft--;
        }
        if ($this->dashLeft > 0) {
            $this->dashLeft--;
            if ($this->dashLeft === 0) {
                $this->restLeft = 14;
            }
        } elseif ($this->restLeft > 0) {
            $this->restLeft--;
        }
        if ($dash && $this->dashLeft === 0 && $this->restLeft === 0) {
            $this->dashLeft = $onBeat ? 15 : 10;
            $this->onBeat = $onBeat;
            $this->dashScored = false;
            $this->dashes++;
            if (!$onBeat) {
                $this->combo = 0;
            }
        }
        $speed = $this->dashLeft > 0 ? $this->dashSpeed : f32($this->moveSpeed * min($length, 1.0));
        $this->x = max(3.0, min(157.0, f32($this->x + f32($this->facingX * $speed))));
        $this->y = max(3.0, min(97.0, f32($this->y + f32($this->facingY * $speed))));
    }

    private function moveViruses(): void
    {
        $common = f32($this->virusSpeed * f32(1.0 - $this->beat));
        $paces = [$common, $common, f32($common * $this->hunterPace), f32($common * 0.5)];
        foreach ($this->viruses as &$virus) {
            $speed = $paces[$virus[0]];
            $radius = $virus[0] === BOSS ? 8.0 : 2.5;
            $virus[1] = max($radius, min(160.0 - $radius, f32($virus[1] + f32($virus[3] * $speed))));
            $virus[2] = max($radius, min(100.0 - $radius, f32($virus[2] + f32($virus[4] * $speed))));
        }
    }

    private function collide(): void
    {
        if ($this->dashLeft > 0) {
            $this->strike();
        } elseif ($this->safeLeft === 0) {
            foreach ($this->viruses as $virus) {
                if ($this->isWithin($virus, 3.0)) {
                    $this->lives--;
                    $this->safeLeft = 90;
                    $this->combo = 0;
                    break;
                }
            }
        }
    }

    private function strike(): void
    {
        $landed = false;
        foreach ($this->viruses as $i => $virus) {
            if ($virus[7] === $this->dashes || !$this->isWithin($virus, $this->onBeat ? 5.5 : 3.0)) {
                continue;
            }
            $this->viruses[$i][7] = $this->dashes;
            if ($virus[0] !== ARMOURED || $this->onBeat) {
                $this->wound($i, $this->onBeat ? 2 : 1);
                $landed = true;
            }
        }
        if (!$landed) {
            return;
        }
        $this->bury();
        if ($this->onBeat && !$this->dashScored) {
            $this->combo++;
            $this->bestCombo = max($this->bestCombo, $this->combo);
            if ($this->combo % 5 === 0) {
                foreach ($this->viruses as $i => $virus) {
                    if ($this->isWithin($virus, 30.0)) {
                        $this->wound($i, 2);
                    }
                }
                $this->bury();
            }
        }
        $this->dashScored = true;
    }

    private function multiplier(): int
    {
        return min($this->combo + 1, 10);
    }

    private function wound(int $i, int $blow): void
    {
        if ($this->viruses[$i][0] === BOSS) {
            $this->score += 10 * $this->multiplier();
        }
        $this->viruses[$i][5] = max(0, $this->viruses[$i][5] - $blow);
    }

    private function bury(): void
    {
        $living = [];
        foreach ($this->viruses as $virus) {
            if ($virus[5] > 0) {
                $living[] = $virus;
            } elseif ($virus[0] === BOSS) {
                $this->bosses++;
                $this->score += 500;
            } else {
                $this->kills++;
                $this->score += 10 * $this->multiplier();
            }
        }
        $this->viruses = $living;
    }

    /** Whether a virus is within `$reach` of the player, plus its own radius. */
    private function isWithin(array $virus, float $reach): bool
    {
        $reach += $virus[0] === BOSS ? 8.0 : 2.5;
        $dx = f32($virus[1] - $this->x);
        $dy = f32($virus[2] - $this->y);
        return f32(f32($dx * $dx) + f32($dy * $dy)) < f32($reach * $reach);
    }

    private static function direction(float $x, float $y): array
    {
        $length = f32(sqrt(f32(f32($x * $x) + f32($y * $y))));
        return $length > 0.0 ? [f32($x / $length), f32($y / $length)] : [1.0, 0.0];
    }
}
