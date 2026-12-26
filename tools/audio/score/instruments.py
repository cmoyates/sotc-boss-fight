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


def vowel(rng, note, length, cents, open_mouth):
    time = clock(length)
    phase = oscillator(rng,time,pitch(note),cents,rng.uniform(9,21),rng.normal()*23)
    harmonic = np.arange(1,int(7400/pitch(note)))
    hz = harmonic*pitch(note)
    throat = rng.uniform(.89,1.13)
    air = noise(rng,time,820,4800)
    def formants(centres):
        energy = .05+np.zeros_like(hz)
        for centre, width, gain in zip(centres,[85,123,160,290,420],[1.2,.6,.41,.27,.09]):
            energy += gain / (1+((hz-centre*throat)/width)**2)
        return unit(table(phase,energy/harmonic**.87))
    closed = formants([320,830,2380,3150,4180])
    opened = formants([680,1080,2700,3340,4100])
    mouth = open_mouth * rise(time,length*.43)*rise(length-time,length*.47)
    swell = rise(time,min(length*.38,.65))*rise(length-time,min(length*.39,1.25))
    return swell*(.86+drift(rng,time,3)*.087)*(closed*(1-mouth)+opened*mouth+.031*air)


def chorus(hall, start, note, length, volume, openness=.65, count=5):
    rng = hall.rng
    for singer in range(count):
        delay = rng.uniform(0,min(length*.14,.16))
        sound = vowel(rng,note,length-delay,rng.normal()*9,openness)
        hall.put(start+delay,sound,volume/np.sqrt(count),rng.uniform(-.75,.75),.95)


def metal(rng, note, length, bowed=False, broken=False):
    time = clock(length)
    sound = np.zeros_like(time)
    modes = [.5,1,1.195,1.5,2.004,2.51,2.74,3.012,3.76,4.19,5.38,6.51,8.82]
    for ratio,level in zip(modes,[.46,1,.34,.24,.58,.105,.16,.14,.085,.07,.05,.043,.02]):
        detune = rng.normal()*(.008 if broken else .0009)
        frequency = pitch(note)*ratio*(1+detune)
        if broken and ratio < 1:
            continue
        life = rng.uniform(.74,1.2) * (1.8 if broken else 3.4) / ratio**.74
        amplitude = np.exp(-time/life)
        if bowed:
            amplitude = (.72+.19*drift(rng,time,1.8)) * ratio**-.55
        # Slightly split circular modes beat as the shell flexes.
        angle = 2*np.pi*time*frequency
        pair = np.sin(angle)+.52*np.sin(angle*(1+rng.uniform(.001,.0037)))
        sound += level * amplitude * pair
    friction = noise(rng,time,820,5300)
    if bowed:
        return (sound+.018*friction)*rise(time,length*.48)*rise(length-time,length*.49)
    return (sound + .38*friction*np.exp(-time/.014))*rise(time,.002)*rise(length-time,length*.27)


def lyre(rng, note, length):
    time = clock(length)
    point = rng.uniform(.11,.32)
    base = pitch(note)
    sound = np.zeros_like(time)
    for harmonic in range(1,min(23,int(12000/base))):
        frequency = base*harmonic*(1+.000063*harmonic**2)
        angle = 2*np.pi*frequency*(time-.00024*np.exp(-time/.029))
        strike = np.sin(np.pi*harmonic*point)/harmonic**.95
        decay = np.exp(-time*(1.13+.16*harmonic**1.32))
        sound += strike*decay*(np.sin(angle)+.42*np.sin(angle*1.003))
    nail = noise(rng,time,1700,7300)*.16*np.exp(-time/.009)
    wood = noise(rng,time,278,720)*.27*np.exp(-time/.044)
    return (sound+nail+wood)*rise(time,.0013)*rise(length-time,.3)


def skin(rng, frame, strength):
    time = clock(1.22 if frame else 3.2)
    base = (123.6 if frame else 46.35)*rng.uniform(.94,1.04)
    membrane = np.zeros_like(time)
    for ratio,volume in zip([1,1.51,2.08,2.41,2.67,3.48,4.7,6.3],[1,.56,.4,.24,.23,.13,.12,.07]):
        life = (.22 if frame else .64)*rng.uniform(.85,1.24)/ratio**.79
        bend = .032*strength*(1-np.exp(-time/.058))
        angle = 2*np.pi*base*ratio*(time+bend)+rng.uniform(-1,1)
        membrane += volume*np.sin(angle)*np.exp(-time/life)
    smack = .49*noise(rng,time,410,5200 if frame else 3100)*np.exp(-time/.036)
    rim = .73*noise(rng,time,128,590)*np.exp(-time/.089)
    wave = membrane+.82*smack*strength+rim
    return np.tanh(wave*1.4)*rise(time,.0025)*rise(time[-1]-time,.14)


def air_stone(rng, length, stone=False):
    time = clock(length)
    breath = noise(rng,time,170,560) + .45*noise(rng,time,1100,2800)
    if stone:
        breath = noise(rng,time,35,116)+.19*noise(rng,time,260,520)
        breath *= .83+.19*drift(rng,time,26)
    return breath*(.78+.15*drift(rng,time,4))*rise(time,length*.42)*rise(length-time,length*.49)
