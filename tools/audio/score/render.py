"""Run from the repository root. Intermediate renders stay in .tmp."""
from pathlib import Path
import sys
import subprocess
import re

import numpy as np
from scipy.io import wavfile

from instruments import Hall, RATE, sing
from parts import PARTS, part

CACHE = Path('.tmp/score')
CACHE.mkdir(parents=True,exist_ok=True)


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


if __name__ == '__main__' and 'solo' in sys.argv:
    hall = Hall(14, 107)
    sing(hall,.3)
    audition('solo',hall.mix())
elif __name__ == '__main__' and 'parts' in sys.argv:
    parts(sys.argv[2:])
elif __name__ == '__main__' and 'mock' in sys.argv:
    mock()
