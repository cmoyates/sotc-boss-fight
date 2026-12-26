"""Run from the repository root. Intermediate renders stay in .tmp."""
from pathlib import Path
import json
import sys
import subprocess
import re

import numpy as np
from scipy.io import wavfile

from instruments import BEAT, Hall, RATE, LOOP, sing
from parts import PARTS, part
from cues import CUES, cue

CACHE = Path('.tmp/score')
CACHE.mkdir(parents=True,exist_ok=True)
OUTPUT = Path('public/assets/audio/score')
GUARD = 6144


def audition(name, mix):
    wavfile.write(CACHE / (name+'.wav'),RATE,(mix * (.85/np.max(abs(mix)))).astype(np.float32))


def ffmpeg(samples, *args):
    return subprocess.run(['ffmpeg','-nostats','-hide_banner','-threads','1','-filter_threads','1',
                           '-f','f32le','-ar',str(RATE),'-ac','2','-i','pipe:0',*args],
                          input=samples.astype('<f4').tobytes(),stderr=subprocess.PIPE,check=True)


def meter(samples):
    output = ffmpeg(samples,'-af','ebur128=peak=true:framelog=verbose','-f','null','-')
    summary = output.stderr.decode().split('Summary:')[-1]
    return tuple(float(re.search(label+r':\s+([-.\d]+)',summary)[1]) for label in ('I','Peak'))


def balance(name, samples, target, ceiling=None):
    loudness, peak = meter(samples)
    gain = target-loudness if ceiling is None else min(target-loudness,ceiling-peak)
    print(f'{name}: {loudness+gain:.1f} LUFS, {peak+gain:.1f} dBTP',flush=True)
    return samples*10**(gain/20)


def parts(names):
    for index,(name,_,target,_,_) in enumerate(PARTS):
        if not names or name in names:
            samples = balance(name,part(index),target)
            np.save(CACHE / name,samples)


def mock():
    for name,weights in [('struggle',[1]*8),('exploration',[.82,0,0,.56,0,.49,0,.78])]:
        mix = sum(weight*np.load(CACHE / (entry[0]+'.npy')) for weight,entry in zip(weights,PARTS) if weight)
        print(name,meter(mix))
        audition(name,mix)


def encode(path, samples):
    path.parent.mkdir(exist_ok=True,parents=True)
    ffmpeg(samples,'-c:a','aac','-b:a','160k','-movie_timescale',str(RATE),
           '-movflags','+faststart','-y',str(path))


def decode(name, seconds, guard=0):
    result = subprocess.check_output(['ffmpeg','-v','error','-threads','1','-i',str(OUTPUT/(name+'.m4a')),
                                      '-f','f32le','-'])
    samples = np.frombuffer(result,dtype='<f4').reshape(-1,2)[guard:guard+round(seconds*RATE)]
    assert len(samples)==round(seconds*RATE)
    return samples


def worst_case(tracks):
    # The largest possible sample over all 256 subsets is the sum of one polarity.
    positive = np.zeros_like(tracks[0])
    negative = np.zeros_like(positive)
    for track in tracks:
        positive += np.maximum(track,0)
        negative += np.maximum(-track,0)
    return np.maximum(positive,negative).max(axis=1)


def stems():
    tracks = [np.load(CACHE / (name+'.npy'))*(1 if name=='drone' else 1.055)
              for name,*_ in PARTS]
    # Millisecond detector with a shared 20 ms ramp either side of loud transients.
    envelope = worst_case(tracks)
    blocks = np.maximum.reduceat(envelope,np.arange(0,len(envelope),48))
    from scipy.ndimage import maximum_filter1d, uniform_filter1d
    control = np.minimum(1,.755/maximum_filter1d(blocks,25,mode='wrap'))
    gain = np.repeat(uniform_filter1d(control,21,mode='wrap'),48)[:len(envelope)]
    for (name,*_),track in zip(PARTS,tracks):
        encode(OUTPUT / (name+'.m4a'),np.pad(track*gain[:,None],((GUARD,GUARD),(0,0)),mode='wrap'))
    verify()


def verify():
    tracks = [decode(name,LOOP,GUARD) for name,*_ in PARTS]
    print('max subset sample',20*np.log10(worst_case(tracks).max()))
    print('drone',meter(tracks[0]))
    print('full',meter(sum(tracks)))
    for (name,*_),track in zip(PARTS,tracks):
        print(name,'join delta',abs(track[0]-track[-1]).max(),'max step',abs(np.diff(track,axis=0)).max())
    audition('join',np.concatenate([sum(tracks)[-6*RATE:],sum(tracks)[:6*RATE]]))


def stingers(names):
    for index,(name,_,_,target,_) in enumerate(CUES):
        if not names or name in names:
            encode(OUTPUT / (name+'.m4a'),balance(name,cue(index),target,-3))


def manifest():
    data = dict(bpm=66,beatsPerBar=4,stems=[],stingers=[])
    for name,_,_,role,stay in PARTS:
        entry = dict(id=name,file=name+'.m4a',bars=16,seconds=LOOP,
                     loopStart=GUARD/RATE,loopEnd=GUARD/RATE+LOOP,role=role)
        if stay:
            entry['removedBy'] = stay
        data['stems'].append(entry)
    for name,seconds,grid,_,_ in CUES:
        data['stingers'].append(dict(id=name,file=name+'.m4a',seconds=seconds,quantise=grid))
    for entry in data['stems']+data['stingers']:
        assert (OUTPUT / entry['file']).is_file()
    (OUTPUT/'manifest.json').write_text(json.dumps(data,indent=2)+'\n')
    size = sum(path.stat().st_size for path in OUTPUT.iterdir())
    print(size,'bytes')
    assert size < 16_000_000


def preview():
    # Audition the actual decoded masters. Beat 32 brings in the whole choir.
    mix = np.zeros((245*RATE,2),np.float32)
    climb = 29
    first,second,third = [climb+beat*BEAT for beat in (48,64,80)]
    time = np.arange(round((third+1)*RATE))/RATE
    def curve(*points):
        return np.interp(time,*zip(*points)).astype(np.float32)
    duck = curve((0,1),(23.93,1),(24.04,0),(28.9,0),(29.1,.56),(30.5,.85),
                 (43,.85),(44,.49),(51,.56),(56,1),
                 (first-.16,1),(first+.12,.21),(first+5,.25),(first+9,.92),
                 (second-.14,.92),(second+.11,.2),(second+5,.27),(second+9,.81),
                 (third-.09,.81),(third+.21,0))
    for index,(name,_,_,_,stay) in enumerate(PARTS):
        track = decode(name,LOOP,GUARD)
        quiet = [.81,0,0,.66,0,.55,0,.68][index]
        source = track[(np.arange(len(time))-climb*RATE)%len(track)]
        gain = curve((0,0),(7,quiet),(24,quiet),(29,1),(57,1))
        if name in ('choir','highStrings'):
            gain *= curve((29,.1),(42,.82),(54,1))
        if stay:
            cut = dict(knee=first,shoulder=second,crown=third)[stay]
            gain *= curve((cut,1),(cut+.14,0))
        mix[:len(time)] += source*(gain*duck)[:,None]
    durations = {name:duration for name,duration,*_ in CUES}
    for name,start,volume in [('firstSight',.1,1),('firstNotice',24,1),('firstGrab',29,.63),
                              ('heightReached',climb+16*BEAT,.93),('nearMiss',53,.57),
                              ('stayDrawn1',first,1),('stayDrawn2',second,1),('stayDrawn3',third,1),
                              ('surrender',108,1),('remain',175,1)]:
        source = decode(name,durations[name])
        offset = round(start*RATE)
        mix[offset:offset+len(source)] += source*volume
    print('preview',meter(mix))
    encode(Path('progress/score-preview.m4a'),mix)


def solo():
    hall = Hall(14,107)
    sing(hall,.3)
    audition('solo',hall.mix())


if __name__ == '__main__':
    commands = dict(solo=solo,parts=lambda: parts(sys.argv[2:]),mock=mock,stems=stems,
                    cues=lambda: stingers(sys.argv[2:]),manifest=manifest,preview=preview,verify=verify)
    if len(sys.argv)<2 or sys.argv[1] not in commands:
        raise SystemExit('Choose one of '+', '.join(commands))
    commands[sys.argv[1]]()
