"""Makes the interface sounds that Big Picture plays: short, soft tones. python tests/sounds.py <folder>"""
import math, struct, sys, wave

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


SOUNDS = {
    "Confirm": ([(0, 587.3, 0.26, 0.07), (0.045, 880, 0.24, 0.11)], 0.4),
    "Back": ([(0, 659.3, 0.22, 0.06), (0.045, 440, 0.24, 0.1)], 0.36),
    "Open": ([(0, 392, 0.18, 0.1), (0.03, 587.3, 0.16, 0.12), (0.06, 784, 0.12, 0.16)], 0.5),
    "Start": ([(0, 261.6, 0.24, 0.5), (0.09, 392, 0.2, 0.5), (0.18, 523.3, 0.18, 0.6), (0.27, 784, 0.12, 0.7)], 1.6),
    "Alert": ([(0, 698.5, 0.24, 0.09), (0.13, 698.5, 0.24, 0.14)], 0.5),
}

for name, (notes, length) in SOUNDS.items():
    with wave.open(f"{sys.argv[1]}/{name}.wav", "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, x)) * 32000)) for x in tone(notes, length)))
