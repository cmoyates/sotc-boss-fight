"""White tern. Bind pose looking up the valley (-Z)."""
import json
import numpy as np
from mesh import OUT

def bird():
    vertices,indices,wing,side=[],[],[],[]
    def strip(rings,sign):
        start=len(wing)
        for j,ring in enumerate(rings):
            for k,p in enumerate(ring):
                vertices.extend(np.round(p,5).tolist())
                wing.append(round(max(0,(abs(p[0])-.038)/.662),4) if sign else 0)
                side.append(sign)
                if j:
                    a=start+(j-1)*len(ring)+k
                    b=start+(j-1)*len(ring)+(k+1)%len(ring)
                    face=[a,b,b+len(ring),a,b+len(ring),a+len(ring)]
                    indices.extend(face[::-1] if sign<0 else face)
    strip([[(r*np.cos(t),y+r*.94*np.sin(t),z) for t in np.arange(7)*np.pi*2/7]
          for z,y,r in [(-.32,.028,.001),(-.218,.044,.019),(-.175,.052,.044),
                        (-.111,.021,.046),(-.026,.003,.072),(.093,.003,.049),(.21,.024,.009)]],0)
    for s in [-1,1]:
        strip([[(s*x,y+dy,z+dz*w) for dy,dz in [(0,-.5),(.017,.0),(0,.5),(-.009,-.14)]]
            for x,y,z,w in [(.035,0,.015,.176),(.19,.057,-.021,.19),(.33,.074,-.069,.158),
                            (.48,.044,-.032,.139),(.625,.013,.055,.09),(.7,.021,.141,.006)]],s)
        strip([[(s*x,y,z) for x,y,z in [(0,.016,.09),(.06,.012,.11),(.035,.002,.1)]],
               [(s*.012,.021,.236),(s*.122,.048,.36),(s*.11,.039,.344)]],s)
        wing[-6:]=[0]*6
    return dict(vertices=vertices,indices=indices,wing=wing,side=side,color=[1,1,1])

if __name__=='__main__':
    (OUT/'birds.json').write_text(json.dumps(bird(),separators=(',',':')))
