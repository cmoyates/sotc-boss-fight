"""Sixteen bars between strikes. Entries in beats, notes relative to E1."""
from instruments import (A,B,BEAT,D,E,F,G,LOOP,SONG,Hall,air_stone,bow,chorus,
                         lyre,metal,sing,skin)

C = 8


def drone(hall):
    for beat, note, length, volume, pan in [
        (-6,E+12,21,1,-.14),(8,B+12,16,.42,.51),(14,E+12,24,.68,.12),
        (26,E+24,17,.43,-.43),(34,E+12,27,.91,-.07),(51,B+12,18,.37,.52)]:
        hall.put(beat*BEAT,metal(hall.rng,note,length*BEAT,True),volume,pan,.36)
    for index in range(8):
        hall.put((8*index-4)*BEAT,air_stone(hall.rng,14,index%2==0),
                 .27 if index%2==0 else .051,(-1)**index*.43,.7)


def viol(hall):
    sing(hall,.12)
    sing(hall,18*BEAT,song=SONG[:3],volume=.73)
    sing(hall,31.96*BEAT,tempo=BEAT*1.26,volume=1.1)
    sing(hall,49*BEAT,song=[(0,A,2.25),(2.25,G,.75),(3,E,2.75)],volume=.81)


def bronze(hall):
    for beat,note,gain,pan in [(0,E+24,.72,.3),(6.5,B+24,.28,-.5),(14,D+24,.19,.6),
                               (24,A+24,.47,-.41),(27,E+36,.14,.44),(32,E+24,.86,.13),
                               (42.5,D+24,.23,-.35),(49,G+24,.21,.4),(60,B+24,.43,-.35)]:
        hall.put(beat*BEAT,metal(hall.rng,note,13),gain,pan,.93)
    for beat,note in [(8,19),(24,24),(41,19),(57,24)]:
        hall.put((beat-6)*BEAT,metal(hall.rng,note,10,True),.32,.22,.65)


def plucked(hall):
    # Only answer the singer. Leave nearly half the bars empty.
    for beat,notes in [(9,[E+24,B+24,G+36,F+36,E+36]),(15.5,[D+24,A+24]),
                       (22,[C+24,E+36,B+24,G+24]),(28.25,[B+24,F+36,B+36]),
                       (38,[G+24,D+36,B+24]),(44.75,[A+24,E+36,F+36,D+36]),
                       (54,[E+24,A+24,B+24,E+36]),(61.5,[F+24,B+24])]:
        for index,note in enumerate(notes):
            start = (beat+[0,.47,.78,1.56,2.55][index])*BEAT+hall.rng.normal()*.014
            hall.put(start,lyre(hall.rng,note,4.8),[.67,.45,.58,.31,.23][index],.37,.86)


def choir(hall):
    for beat,note,duration,volume in [(5.5,19,7,.46),(14,24,8,.52),(19,27,6,.38),
                                      (23.5,17,6.5,.5),(28,26,4,.65),(31.5,24,9,.64),
                                      (37,19,6,.66),(40,29,6,.71),(44,22,6,.62),
                                      (48,24,9,.91),(51.5,27,5,.51),(56,26,5,.58)]:
        chorus(hall,beat*BEAT,note,duration*BEAT,volume,.37 if beat<25 else .81,4)
    for beat,note,duration in SONG:
        chorus(hall,(32+beat*1.26)*BEAT,note+36,(duration*1.26+.21)*BEAT,.54,.72,4)


def desk(hall, beat, note, duration, strength, players, pan, force):
    for player in range(players):
        rng = hall.rng
        length = duration*BEAT*rng.uniform(.94,1.03)
        sound = bow(rng,note,length,force,rng.normal()*6,rng.normal()*14-13)
        hall.put(beat*BEAT+rng.normal()*.023,sound,strength/players**.5,
                 pan+rng.uniform(-.25,.25),.53)


def low_strings(hall):
    roots = [E,E,D,E,C,C,A,B,E,G,D,D,C,A,B,E]
    for bar,root in enumerate(roots):
        accent = [.76,.6,.69,.49,.78,.71,.79,.96,1,.89,.84,.87,1,.92,.83,.48][bar]
        if bar == 7 or bar == 15:
            continue
        desk(hall,bar*4,root,3.15,accent*.82,2,.14,.68)
        strokes = [(0,.66,.91),(.84,.32,.39),(1.5,.72,.89),(2.53,.37,.61),(3,.64,.76)]
        if bar in (3,5,15):
            strokes = [(0,1.88,.79),(2.5,.72,.61)]
        if bar in (7,9,11,13):
            strokes = [(0,.67,1),(.77,.38,.54),(1.5,.69,.94),(2.5,.31,.64),
                       (3,.28,.72),(3.52,.28,.79)]
        for index,(beat,length,weight) in enumerate(strokes):
            note = root+12 if index not in (1,3) else (root+19 if root!=B else 26)
            desk(hall,4*bar+beat,note,length*.79,accent*weight,2,-.27,.87)


def high_strings(hall):
    for beat,note,duration,volume in [
        (2,36,4.35,.43),(7.5,34,3.7,.62),(11,31,3,.49),
        (15,31,5,.62),(19.5,36,2.5,.51),(22,39,2,.55),(24,36,3,.78),
        (27,38,1.45,.57),(30.5,38,1.4,.75),
        (32,43,3,.94),(35,39,1.4,.59),(36.5,41,2,.7),(38.5,38,3,.86),
        (41.5,39,1.35,.68),(43,36,2.45,.77),(45.5,34,2.2,.65),
        (48,39,3,.9),(51,38,1,.57),(52,36,3.6,.81),(56,31,4.5,.52)]:
        desk(hall,beat,note,duration,volume,3,-.34,.56)
    for beat,note,length in [(11,24,4),(15,27,6),(23,29,4),(27,31,1),(32,36,4),
                             (36,34,4),(40,29,4),(44,31,4),(48,31,4),(52,29,4),(56,26,4)]:
        desk(hall,beat,note,length,.5,2,.32,.55)
    for bar in (6,9,10,11,12,13):
        for index,step in enumerate([0,.5,1.5,2.25,2.5,3,3.5]):
            note = [29,31,36,31,29,31,36][index] + (2 if bar in (9,10,11) else 0)
            desk(hall,bar*4+step,note,.19,.55 if index in (0,2,5) else .34,2,.37,1)


def drums(hall):
    for phrase in range(4):
        for index,(beat,_,_) in enumerate(SONG):
            level = [1,.46,.68,.98,.53,.94][index] * [.84,.91,1,.97][phrase]
            start = (phrase*16+beat)*BEAT
            hall.put(start,skin(hall.rng,False,level),level,0,.48)
            if index in (0,3,5):
                hall.put(start+.053,skin(hall.rng,False,.85),.54*level,.38,.78)
        for beat in [[10,11.5,14.5],[10,11.5],[10,11.5,14.5],[8,9.5]][phrase]:
            hall.put((phrase*16+beat)*BEAT,skin(hall.rng,False,.79),.76,-.15,.69)
    for bar in range(15):
        if bar in (3,7,14):
            continue
        for beat,volume in [(0,.46),(.75,.19),(1.5,.41),(2,.22),(2.5,.27),(3.5,.36),(3.75,.16)]:
            rng = hall.rng
            if rng.random()<(.44 if bar<6 else .16):
                continue
            start = (bar*4+beat)*BEAT+rng.normal()*.017
            hall.put(start,skin(rng,True,rng.uniform(.54,1)),volume*1.42,rng.uniform(-.54,.54),.62)
    for end in (32,48):
        for index in range(12):
            level = .08+.045*index
            start = (end-1.5+index*.125)*BEAT+hall.rng.normal()*.009
            hall.put(start,skin(hall.rng,index%3!=0,level),level,(-1)**index*.37,.54)


# id, part, loudness before summing, role, stay
PARTS = [
    ('drone', drone, -30, 'breath', None),
    ('lowStrings', low_strings, -23, 'stride', None),
    ('highStrings', high_strings, -24, 'ascent', 'shoulder'),
    ('viol', viol, -24, 'lullaby', None),
    ('choir', choir, -22.5, 'vigil', 'crown'),
    ('bronze', bronze, -29, 'resonance', None),
    ('drums', drums, -22.5, 'pulse', 'knee'),
    ('plucked', plucked, -28.5, 'reply', None),
]


def part(index):
    hall = Hall(LOOP, 700+index)
    PARTS[index][1](hall)
    return hall.mix(True)
