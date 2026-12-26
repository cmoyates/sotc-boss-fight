"""One-shot cues in seconds. Only the sky can keep turning."""
import numpy as np

from instruments import (A,B,E,F,G,RATE,SONG,Hall,air_stone,bow,chorus,clock,
                         drift,lyre,metal,pitch,rise,sing,skin)


def first_sight(hall):
    hall.put(.05,metal(hall.rng,12,9.8),.39,.04,.82)
    for start,note,duration,volume,pan in [(.28,19,6,.56,-.28),(1.08,26,5.2,.34,.33),
                                           (2.53,31,4,.23,-.42),(3.12,36,4.9,.22,.18)]:
        hall.put(start,metal(hall.rng,note,duration,True),volume,pan,.86)
    chorus(hall,1.26,24,6.5,.54,.55)
    chorus(hall,2.8,31,4.8,.36,.44)


def first_notice(hall):
    hall.put(.013,air_stone(hall.rng,.65,True),1,.06,.38)
    hall.put(.21,air_stone(hall.rng,1.83),.28,-.2,.47)
    hall.put(.24,metal(hall.rng,38,3.25,True),.136,.34,.83)
    hall.put(1.39,air_stone(hall.rng,.52),.11,-.13,.37)


def first_grab(hall):
    hall.put(.002,skin(hall.rng,True,.95),.72,.12,.52)
    hall.put(.023,bow(hall.rng,12,.29,.87,slide=-39),.27,-.11,.44)
    hall.put(.035,skin(hall.rng,False,.8)[:round(1.92*RATE)],.53,.08,.49)
    hall.put(.09,lyre(hall.rng,19,1.85),.63,.24,.39)


def height_reached(hall):
    for start,note,duration,volume in [(0,17,8,.44),(.7,24,8,.49),(1.96,31,7,.37),
                                       (3.1,38,5.7,.28),(4.56,36,5,.2)]:
        chorus(hall,start,note,duration,volume,.51,4)
    for start,note in [(1.43,29),(1.79,36),(2.38,43),(3.18,50),(5.9,48)]:
        hall.put(start,lyre(hall.rng,note,4),.36,.27,.94)


def near_miss(hall):
    hall.put(0,air_stone(hall.rng,.61),.72,-.31,.32)
    hall.put(.08,air_stone(hall.rng,.92,True),.84,.24,.35)
    scrape = bow(hall.rng,19,.34,.97,slide=342)
    hall.put(.009,scrape*np.exp(-clock(len(scrape)/RATE)/.12),.47,.18,.71)


def stay(hall, number):
    hall.put(.014,metal(hall.rng,24,7,broken=True),.54,0,1.12)
    hall.put(.029,air_stone(hall.rng,1.6,True),.28,-.09,.79)
    if number<3:
        hall.put(.11,bow(hall.rng,12,4.55,.42,slide=63),.48,.16,.81)
        sing(hall,.83,tempo=1.12,song=SONG[:5-number*2],volume=.78,wet=.88)
    if number==1:
        chorus(hall,.77,27,6.8,.4,.6,4)
        chorus(hall,1.57,24,6.5,.57,.44,4)
    if number==3:
        hall.put(2.78,metal(hall.rng,19,5,broken=True),.14,.43,.67)


def surrender(hall):
    # Three attempts, increasingly far apart. Can't quite make the tonic.
    for start,note,volume in [(1.7,31,.66),(4.85,27,.49),(5.73,29,.42),
                              (11.6,26,.37),(17.4,19,.51),(21.8,15,.29),
                              (23.1,17,.24),(25.5,14,.45),(31.7,15,.23),
                              (39.2,31,.37),(44.8,27,.19),(46.5,29,.13),(51.6,26,.18)]:
        pan = hall.rng.uniform(-.36,.36)
        hall.put(start,metal(hall.rng,note,8,broken=True),volume,pan,1.1)
        if note in (31,15,26):
            hall.put(start+.043,metal(hall.rng,note+24,3.4,broken=True),volume*.16,pan,.94)


def sky(hall):
    # Mirror each interval about B. Desynchronise a glass double by a few cents.
    rng = hall.rng
    for beat,note,duration in SONG:
        time = clock(duration*3.5+3)
        angle = 2*np.pi*pitch(48+2*B-note)*time
        veil = np.sin(angle)+.47*np.sin(angle*1.0022)+.16*np.sin(angle*2.007)
        veil *= rise(time,time[-1]*.42)*rise(time[-1]-time,time[-1]*.52)
        hall.put(2+beat*3.5,veil*(.74+.1*drift(rng,time,2)),.24,rng.uniform(-.61,.61),1.64)
    for start in (-7,11):
        hall.put(start,metal(rng,43,23,True),.14,-.14,1.33)
        hall.put(start+3,air_stone(rng,25),.023,.43,1.29)


def remain(hall):
    # Human hands on the strings. A single answer, no ensemble returning.
    for start,note,volume in [(1.7,24,.49),(4.42,31,.38),(8.2,36,.17),
                              (12.6,19,.32),(13.4,26,.29),(16.4,31,.2),
                              (21.6,24,.38),(23.8,31,.18),(27.6,29,.23),
                              (28.5,36,.11),(31.2,19,.29),(37.95,24,.31),
                              (42.12,31,.19),(42.21,36,.13),
                              (48.8,31,.24),(53.6,24,.15),(58.5,36,.13),(61.25,24,.11)]:
        hall.put(start,lyre(hall.rng,note,6),volume,.18,.49)
    for start in (6,18,45,53):
        hall.put(start,air_stone(hall.rng,10),.012,-.46,.35)
    hall.put(9.2,bow(hall.rng,19,4.4,.31,slide=17,solo=True),.18,-.12,.67)
    # Lengthen the wait before the final E and let the last bow run out.
    song = [(0,B,1.75),(1.75,G,.5),(2.25,A,1.25),(3.5,F,2.05),(5.75,G,.75),(7.55,E,2)]
    sing(hall,23.87,tempo=1.86,song=song,volume=.29,pan=-.07,wet=.53)
    hall.put(48.84,metal(hall.rng,24,13,True),.052,.16,.47)


def leave(hall):
    hall.put(0,metal(hall.rng,31,17,True),.17,.28,1.22)
    hall.put(5,metal(hall.rng,26,20,True),.13,-.44,1.37)
    hall.put(13.4,metal(hall.rng,19,23,True),.054,.25,1.32)


# id, length in seconds, grid, loudness, performance
CUES = [
    ('firstSight',10,'none',-22,first_sight),
    ('firstNotice',6,'none',-27,first_notice),
    ('firstGrab',2,'none',-21,first_grab),
    ('heightReached',12,'bar',-23,height_reached),
    ('nearMiss',1.5,'none',-23,near_miss),
    ('stayDrawn1',11,'beat',-21,lambda hall: stay(hall,1)),
    ('stayDrawn2',10,'beat',-23,lambda hall: stay(hall,2)),
    ('stayDrawn3',9,'beat',-25,lambda hall: stay(hall,3)),
    ('surrender',60,'none',-27,surrender),
    ('skyTone',40,'none',-36,sky),
    ('remain',70,'none',-24,remain),
    ('leave',40,'none',-35,leave),
]


def cue(index):
    name,seconds,_,_,perform = CUES[index]
    hall = Hall(seconds,3200+index)
    perform(hall)
    loop = name=='skyTone'
    mix = hall.mix(loop,8.7 if seconds>8 else 3.8)
    if loop:
        # The sky uses the entire file. Breathe through zero at the codec boundary.
        mix *= rise(clock(seconds),.38)[:,None]*rise(clock(seconds)[::-1],.38)[:,None]
    else:
        fade = min(round(seconds*RATE*.28),2*RATE)
        mix[-fade:] *= rise(np.arange(fade)[::-1]/RATE,fade/RATE)[:,None]
    return mix
