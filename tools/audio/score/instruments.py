"""TOLL. All sources and the valley response are built at 48 kHz."""
import numpy as np
from scipy import signal

RATE = 48000
BEAT = 60 / 66
LOOP = round(64 * BEAT * RATE) / RATE
HUM = 41.2
# Semitones from E1. Let the minor third ring slightly high, against the bronze.
E, F, G, A, B, D = 0, 2, 3, 5, 7, 10
SONG = [(0, B, 1.75), (1.75, G, .5), (2.25, A, 1.25),
        (3.5, F, 2.25), (5.75, G, .75), (6.5, E, 3.5)]


def pitch(note):
    return HUM * 2 ** (note // 12) * {E: 1, F: 9/8, G: 1.195, A: 4/3,
                                      B: 1.5, D: 16/9}.get(note % 12, 2 ** ((note % 12) / 12))


def clock(seconds):
    return np.arange(round(seconds * RATE)) / RATE


def rise(time, seconds):
    return .5 - .5 * np.cos(np.pi * np.clip(time / seconds, 0, 1))


def unit(samples):
    return samples / (np.sqrt(np.mean(samples**2)) + 1e-10)


def noise(rng, time, low, high):
    band = signal.butter(2, (low, high), 'bandpass', fs=RATE, output='sos')
    return unit(signal.sosfilt(band, rng.standard_normal(len(time))))


def drift(rng, time, rate):
    steps = np.arange(-1, int(time[-1]*rate)+3)
    return np.interp(time, steps/rate, rng.normal(size=len(steps)))


def oscillator(rng, time, frequency, cents, vibrato, slide=0):
    hand = cents + drift(rng, time, 4)*4 + drift(rng, time, 53)*1.3
    hand += slide * np.exp(-time/.061)
    speed = rng.uniform(4.65, 5.55) + drift(rng, time, 3)*.25
    hand += vibrato * rise(time-.13, .44) * np.sin(2*np.pi*np.cumsum(speed)/RATE)
    return np.cumsum((frequency/RATE) * np.exp2(hand/1200))


def table(phase, amplitudes):
    spectrum = np.zeros(1025, complex)
    spectrum[1:len(amplitudes)+1] = -1j * amplitudes
    wave = np.fft.irfft(spectrum) * 1024
    return np.interp((phase % 1) * 2048, np.arange(2049), np.r_[wave, wave[0]])


def bow(rng, note, length, force=.55, cents=0, slide=-15, solo=False):
    frequency = pitch(note)
    release = .14 if solo else min(.21, length*.45)
    time = clock(length+release)
    attack = min(length*.44, rng.uniform(.109, .207) if solo else .19-force*.15)
    phase = oscillator(rng, time, frequency, cents, rng.uniform(11,19) if solo else 8, slide)
    pressure = rise(time, attack) * rise(length+release-time, release*1.44)
    pressure *= (.73 + .27*np.sin(np.pi*(time/(length+release))**.72)
                 + .05*drift(rng,time,5) + .021*drift(rng,time,27))
    if solo:
        pressure *= .26+.74*rise(length+release-time, min(length*.7,1.58))
        pressure *= .74+.26*rise(time,.53)
    # Bridge comb, air and wood resonances, and a separate pressure-dependent edge.
    harmonic = np.arange(1, min(94, int(15500/frequency)))
    hz = harmonic * frequency
    size = np.clip((frequency / 209)**.48, .53, 1.14)
    body = np.full_like(hz, .35)
    for mode, width, strength in [(273,49,1.4),(465,81,1.2),(708,97,.71),
                                  (1130,168,.52),(2410,410,.87),(3290,275,.29)]:
        body += strength / (1+((hz/size-mode)/width)**2)
    amplitudes = body * (.78+.22*np.cos(harmonic*np.pi*rng.uniform(.13, .24)))
    amplitudes *= rng.uniform(.8,1.2,len(hz)) / harmonic**.94
    amplitudes *= 1+2.9*np.exp(-((hz-2540)/840)**2)
    amplitudes /= np.linalg.norm(amplitudes) / np.sqrt(2)
    dark = 1/(1+(hz/990)**2)
    hair = noise(rng,time,1450,6700)
    bite = np.exp(-time/.067)
    tone = table(phase, amplitudes*dark)
    edge = table(phase + drift(rng,time,110)*.0017, amplitudes*(1-dark))
    tone += edge * (pressure*force*1.35 + bite + .16*drift(rng,time,10))
    tone += hair*(.024+.085*bite) + (.053+.14*bite)*noise(rng,time,370,2000)
    return pressure*tone + .083*bite*rise(time,.01)*hair


class Hall:
    def __init__(self, seconds, seed):
        self.rng = np.random.default_rng(seed)
        self.dry = np.zeros((round(seconds*RATE), 2), np.float32)
        self.send = np.zeros(len(self.dry), np.float32)

    def put(self, start, samples, volume, pan=0, wet=.54):
        # Fold across the barline before convolving. Events may anticipate beat one.
        start = round(start*RATE) % len(self.dry)
        direction = np.sqrt([1-pan, 1+pan])
        while len(samples):
            count = min(len(samples),len(self.dry)-start)
            region = slice(start,start+count)
            part = samples[:count]*volume
            self.dry[region] += part[:,None]*direction
            self.send[region] += part*wet
            samples, start = samples[count:], 0

    def mix(self, loop=False, decay=5.9):
        mix = self.dry.copy()
        time = clock(decay)
        for channel in range(2):
            rng = np.random.default_rng(700+channel)
            impulse = np.zeros(len(time))
            for low, high, life, level in [(90,690,1,.31),(690,2850,.77,.52),(2850,8900,.47,.45)]:
                impulse += noise(rng,time,low,high) * level * np.exp(-6.9*time/(decay*life))
            impulse *= rise(time-.054, .09)
            impulse /= np.linalg.norm(impulse)*1.8
            for delay, gain in [(.031,.32),(.064,-.24),(.097,.17),(.154,.13),(.307,-.09)]:
                impulse[int(RATE*delay*rng.uniform(.89,1.12))] += gain
            return_signal = signal.fftconvolve(self.send, impulse.astype(np.float32))
            mix[:,channel] += return_signal[:len(mix)]
            if loop:
                mix[:len(impulse)-1,channel] += return_signal[len(mix):]
        return mix


def sing(hall, start, octave=24, tempo=BEAT, song=SONG, volume=1, pan=-.13, wet=.65):
    last = None
    for index,(beat, interval, duration) in enumerate(song):
        length = duration*tempo
        note = octave+interval
        slide = (last-note)*40 if last is not None else -37
        strength = [1,.63,.87,.86,.59,.79][index]
        voice = bow(hall.rng,note,length-.034,.46*strength,hall.rng.normal()*2,slide,True)
        hall.put(start+beat*tempo+hall.rng.uniform(-.016,.016),voice,volume*strength,pan,wet)
        last = note
