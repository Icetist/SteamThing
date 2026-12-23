"""Makes the interface sounds that Big Picture plays: soft tones, and the keys of a quiet mechanical keyboard. python tests/sounds.py <folder>"""
import math, random, struct, sys, wave

RATE = 44100


def tone(notes, length, attack=0.004, bright=0.18):
    """notes: (start s, frequency, loudness, decay s). Returns samples from -1 to 1."""
    out = [0.0] * int(RATE * length)
    for start, freq, loud, decay in notes:
        first = int(start * RATE)
        for i in range(first, len(out)):
            t = (i - first) / RATE
            env = min(t / attack, 1) * math.exp(-t / decay) * loud
            if t > attack and env < 1e-4:
                break
            out[i] += env * (math.sin(2 * math.pi * freq * t) + bright * math.sin(4 * math.pi * freq * t) * math.exp(-t / (decay / 2)))
    fade = int(0.01 * RATE)
    return [x * min(1, (len(out) - i) / fade) for i, x in enumerate(out)]


def low_pass(samples, cutoff):
    """Two gentle filters in a row, which take the sharp edge off."""
    k = 1 - math.exp(-2 * math.pi * cutoff / RATE)
    a = b = 0.0
    out = []
    for x in samples:
        a += k * (x - a)
        b += k * (a - b)
        out.append(b)
    return out


# A lubed switch in a padded case: (frequency, loudness, decay s). The weight sits between 250 and 900 Hz: warm, and
# still there on laptop speakers.
BODY = [(168, 0.34, 0.030), (284, 0.9, 0.030), (452, 1.0, 0.022), (676, 0.72, 0.015), (985, 0.44, 0.010), (1480, 0.22, 0.006), (2150, 0.08, 0.004)]


def press(rng, deep, loud, length):
    """One stroke: the soft tap of the plastic, then the body it lands in."""
    n = int(RATE * length)
    tap = low_pass([rng.uniform(-1, 1) * min(i / 44, 1) * math.exp(-i / RATE / 0.0055) for i in range(n)], 2600 / deep)
    out = [x * 4.2 for x in tap]
    for freq, level, decay in BODY:
        f, l, d = freq / deep * rng.uniform(0.97, 1.03), level * rng.uniform(0.85, 1.15), decay * deep
        for i in range(n):
            t = i / RATE
            # The pitch settles a little as the key lands.
            out[i] += l * min(t / 0.0016, 1) * math.exp(-t / d) * math.sin(2 * math.pi * f * (t - 0.0012 * math.exp(-t / 0.006)))
    return [x * loud for x in out]


def key(seed, deep=1.0, peak=0.34, length=0.24):
    """A key going down and, much quieter, coming back up."""
    rng = random.Random(seed)
    out = press(rng, deep, 1, length)
    up = int(rng.uniform(0.078, 0.092) * RATE)
    for i, x in enumerate(press(rng, deep * 0.8, 0.13, length - up / RATE)):
        out[up + i] += x
    out = low_pass(out, 5200)
    top, fade = max(map(abs, out)), int(0.03 * RATE)
    return [x / top * peak * min(1, (len(out) - i) / fade) for i, x in enumerate(out)]


SOUNDS = {
    "Confirm": ([(0, 587.3, 0.26, 0.07), (0.045, 880, 0.24, 0.11)], 0.4),
    "Back": ([(0, 659.3, 0.22, 0.06), (0.045, 440, 0.24, 0.1)], 0.36),
    "Open": ([(0, 392, 0.18, 0.1), (0.03, 587.3, 0.16, 0.12), (0.06, 784, 0.12, 0.16)], 0.5),
    "Start": ([(0, 261.6, 0.24, 0.5), (0.09, 392, 0.2, 0.5), (0.18, 523.3, 0.18, 0.6), (0.27, 784, 0.12, 0.7)], 1.6),
    "Alert": ([(0, 698.5, 0.24, 0.09), (0.13, 698.5, 0.24, 0.14)], 0.5),
}

made = {name: tone(notes, length) for name, (notes, length) in SOUNDS.items()}
made |= {f"Key{n}": key(n, deep) for n, deep in enumerate((1.0, 1.05, 0.96, 1.08, 1.02), 1)}
made["KeySpace"] = key(9, 1.32, 0.38, 0.3)

for name, samples in made.items():
    with wave.open(f"{sys.argv[1]}/{name}.wav", "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, x)) * 32000)) for x in samples))
