"""Jointed beds. Local X is uphill on the dipping slabs."""
import numpy as np
import kit
from kit import smax, smoothstep, Part

def pigment(scale):
    def paint(p,n,ao,cavity):
        q=p/scale
        exposure=n[:,1]+.14*n[:,0]
        damp=kit.fbm(q,.23,4,seed=73)
        flecks=kit.noise(q,.034,9)
        turf=smoothstep(.38,.96,exposure+.84*damp-.26*cavity)
        crust=smoothstep(.26,.53,flecks+.42*damp)*smoothstep(-.3,.63,exposure)
        return dict(material=3,moss=np.maximum(.93*turf,.48*crust))
    return paint

def jointed(seed,height,depth,dip,stack=False):
    rng=np.random.default_rng(seed)
    planes=[]
    for angle in np.arange(8)*np.pi/4+rng.uniform(-.3,.3,8):
        planes.append((np.cos(angle),np.sin(angle)/depth,rng.uniform(.39,.52),rng.uniform(-.12,.22)))
    def field(p):
        x,y,z=p.T
        fold=np.sin(x*9+z*7+seed)*.008+np.sin(z*23-x*17+y*12)*.004
        bed=y-dip*x-fold
        grit=np.sin(35*x+12*z-22*y)*np.cos(24*z+16*y)*.006
        h=bed/height
        # Ledges retreat on a spiral of alternating current-resistant beds.
        if stack:
            level=np.clip(h*8,0,7.99)
            floor=np.floor(level)
            t=smoothstep(.09,.28,level-floor)
            shift=floor+t
            u=x+.064*np.sin(shift*1.74)-.014*shift
            v=z+.062*np.cos(shift*1.74)
            loss=.028*shift
        else:
            u,v,loss=x,z,0
        side=-2.
        for a,b,c,rake in planes:
            face=u*a+v*b-c+rake*h+loss
            side=smax(side,face,.055)
            if not stack:
                side=smax(side,(face+.51*(bed-height)+.081)*.88,.04)
        # Weaker sediment weathers back. Thin outer sheets part along two steep joints.
        layer=bed*(3.1 if stack else 5.8)+.12*np.sin(11*bed+seed)
        seam=np.maximum(0,np.cos(6.283*layer))**5
        side+=.028*seam+.014*np.sin(43*bed+seed)+.009*np.sin(92*bed+2*x)
        d=smax(side,np.maximum(bed-height,-y-.16),.047)
        joint=np.abs(x+.27*z-.095*y+.19+fold)
        split=np.abs(z-.21*x+.12*y-.24+fold)
        d=smax(d,.009-joint-.44*np.maximum(0,.08-z),.016)
        d=smax(d,.006-split-.36*np.maximum(0,.13-x),.012)
        return d+grit+.008*np.sin(13*x+seed+7*z)*np.sin(15*y-9*z)
    return field

def scree(p):
    rng=np.random.default_rng(94)
    d=np.full(len(p),5.,np.float32)
    for i in range(86):
        x,z=rng.uniform(-1.84,1.84,2)
        r=.075+.27*(1-i/86)**3
        q=p-[x,0,z]
        dist=np.max(np.abs(q),axis=1)-1.4*r
        near=dist<.08
        local=q[near]@kit.euler(rng.uniform(-.5,.5),rng.uniform(-3,3),rng.uniform(-.4,.4))
        a,b,c=local.T/r
        pebble=smax(np.maximum(abs(a),abs(c)*1.43)-.86,abs(b)-.39,.19)
        pebble=smax(pebble,abs(.68*a+.83*c+.38*b)-.78,.12)
        dist[near]=pebble*r
        d=np.minimum(d,dist)
    return d

def parts():
    for i,(width,height,depth,dip) in enumerate([
            (1.85,.48,.81,.15),(2.8,.81,.72,-.18),(3.6,.35,.84,.08),
            (4.5,.64,.63,.24),(5.3,.52,.94,-.11),
            (4.8,.17,.67,.43),(6.25,.18,.51,.49),(8.4,.13,.55,.35),
            (.26,.32,.68,.14),(.38,.52,.78,-.1),(.56,.26,.69,.08),(.72,.47,.9,.18),
            (5.6,12/5.6,.91,.035)]):
        name=('boulder_'+chr(97+i) if i<5 else 'slab_'+chr(92+i) if i<8 else
              'rock_small_'+chr(89+i) if i<12 else 'outcrop_a')
        f=jointed(14+i,height,depth,dip,i==12)
        voxel=width/(38 if i==12 else 13 if i>=8 else 63 if i>=5 else 55)
        yield Part(name,lambda p,f=f,w=width:w*f(p/w),np.array([-.91,-.32,-.9])*width,
                   np.array([.91,height+.47,.9])*width,voxel,voxel*3,width*.36,pigment(width))
    yield Part('scree_patch',scree,[-2.5,-.55,-2.5],[2.5,.5,2.5],.032,.086,.22,pigment(.55))

if __name__=='__main__':
    kit.bake('public/assets/nature/rocks.tmsh.gz',list(parts()))
