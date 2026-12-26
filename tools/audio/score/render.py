"""Run from the repository root. Intermediate renders stay in .tmp."""
from pathlib import Path
import sys

import numpy as np
from scipy.io import wavfile

from instruments import Hall, RATE, sing

CACHE = Path('.tmp/score')
CACHE.mkdir(parents=True,exist_ok=True)


def audition(name, mix):
    wavfile.write(CACHE / (name+'.wav'),RATE,(mix * (.85/np.max(abs(mix)))).astype(np.float32))


if __name__ == '__main__' and 'solo' in sys.argv:
    hall = Hall(14, 107)
    sing(hall,.3)
    audition('solo',hall.mix())
