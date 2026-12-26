# The step that comes up short

The first thing to learn is B3, G3, A3, F♯3, G3, E3. Sing the long B and let the G catch almost immediately on A. Repeat the gesture a step lower. Let the last G hang for a little longer than the first. The six onsets in quarter notes are 0, 1¾, 2¼, 3½, 5¾ and 6½. The last bow lasts 3½ beats. There is time to take another breath.

The skin plays those six attacks in the first half of every four bars. The upper strings and choir stretch the tune at bar nine. The eye turns it upside down about B. Its D♯ and C♯ should feel foreign after so long in E minor. The broken bell tries three times and never reaches E. In the remain ending a lone player finally gets there, late.

## Tuning and orchestration

The bell hums at 41.2 Hz. Prime, tierce, quint and nominal are 82.4, 98.47, 123.6 and 164.8 Hz. The third pulls a few cents against the living bell. The open fifth stays in the air over a bass that walks E E D E / C C A B / E G D D / C A B E. Seconds and fourths can hang over that pedal. Keep the major third out of the dominant until the eye opens.

The bow uses separate body and bridge tables, friction, finger slides and late vibrato. The desks have independent tuning and attacks. Mouth shapes move from oo to ah. Split bronze modes, paired strings, pitched skins, filtered stone and breath all feed the same pair of generated valley responses. The wet returns and the ends of notes fold over the downbeat. No samples or runtime reverb are needed for the score.

## Director

Read filenames relative to the score manifest. Use one transport at 66 BPM in 4/4. Each file has 128 ms of duplicate audio on either side of the music to keep AAC boundaries outside playback. Start at loopStart and wrap at loopEnd. The seconds field is the playable length, 2,792,727 frames at 48 kHz. For late entries, add the elapsed transport time modulo seconds to loopStart. Keep muted parts moving or seek them to that position. Do not restart a motif on every change of grip.

- Give the first sight ten seconds. In the meadow try drone at 0.82, bronze at 0.49, plucked at 0.78 and viol at 0.56. Leave whole turns of the loop to the wind and the actual bell. Avoid a viol entry on every pass.
- On first notice pull the music away in about 100 ms. The held breath needs the gap. First grab can launch low strings and drums. Bring high strings with altitude and save the choir for sustained danger. Reserve unity on all eight faders for a few bars. Let the music drop a few dB under a toll or a large stinger. Keep headroom on the music bus for effects.
- Drop drums permanently with the knee, high strings with the shoulder and choir with the crown, whichever comes first. These three voices can all be present in struggle and summit. Leave the plucked answer in the hands of the climber. The numbered cues count extractions. They quote three notes, one note, then broken bronze. Dip the surviving layers to about 0.2 while the cue speaks, then return over four beats. The third extraction clears the whole bed.
- Play surrender once with no backing. Interrupt it when the tongue comes out. Leave real silence. If the choice lingers, skyTone can loop from zero to 40 seconds very quietly. Fade it completely away for either ending. Give remain or leave the rest of the scene alone.

The 4:05 preview compresses the encounter. Notice arrives at 0:24, the climb at 0:29, the three stays at 1:13, 1:27 and 1:42, surrender at 1:48 and remain at 2:55. It contains music only. The seven-second rest is intentional. Suggested gains here are linear. The director at audio commit 12f6824 squares its faders, cuts for mourning and can repeat surrender after 75 seconds. The preview is an arrangement of the masters, independent of those runtime choices.

## Rebuild from the repository root

Use ffmpeg with AAC and EBU R128 support. Each render command runs independently. Intermediate WAVs and arrays go in .tmp/score. For a partial iteration pass space-separated IDs after parts or cues. Regenerate all eight encoded stems together because they share transient gain.

    uv venv --python 3.12 .venv
    uv pip install --python .venv numpy scipy
    export OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1 OMP_NUM_THREADS=1
    .venv/bin/python tools/audio/score/render.py solo
    .venv/bin/python tools/audio/score/render.py parts
    .venv/bin/python tools/audio/score/render.py mock
    .venv/bin/python tools/audio/score/render.py stems
    .venv/bin/python tools/audio/score/render.py cues
    .venv/bin/python tools/audio/score/render.py manifest
    .venv/bin/python tools/audio/score/render.py preview

The solo and mock WAVs are peak-scaled for audition. The stems command measures the actual decoded sum and writes a seam audition. To repeat only that check use render.py verify. The delivered sum measures −16.1 LUFS integrated and −2.5 dBTP. Drone alone measures −30 LUFS.
