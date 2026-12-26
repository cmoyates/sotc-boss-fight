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
    small=22<=seed<=25
    ramp=19<=seed<=21
    azimuth=rng.uniform(-3,3)
    fracture=rng.uniform(-.21,.24)
    tilt=rng.uniform(-.21,.21)
    slope=[.44,-.21,.12,-.32,.31][seed%5]
    def field(p):
        x,y,z=p.T
        fold=np.sin(x*9+z*7+seed)*.008+np.sin(z*23-x*17+y*12)*.004
        bed=y-dip*x-fold
        grit=np.sin(35*x+12*z-22*y)*np.cos(24*z+16*y)*.006
        h=bed/max(.48,height)
        # Ledges retreat on a spiral of alternating current-resistant beds.
        if stack:
            level=np.clip(h*8,0,7.99)
            floor=np.floor(level)
            t=smoothstep(.09,.28,level-floor)
            shift=floor+t
            u=x+.064*np.sin(shift*1.74)-.014*shift
            v=z+.062*np.cos(shift*1.74)
            loss=.021*shift
        else:
            u,v,loss=x,z,0
        side=-2.
        for a,b,c,rake in planes:
            face=u*a+v*b-c+rake*h*(.28 if ramp else 1)+loss
            side=smax(side,face,.021)
            if not stack and not (ramp and a>.5):
                # A few broad spalls cut back across bedding, leaving fresh faces.
                bevel=.48+.26*np.sin(a*3+seed)
                side=smax(side,(face+bevel*(bed-height)+.073)*.9,.016)
        cross=x*np.cos(azimuth)+z*np.sin(azimuth)
        along=z*np.cos(azimuth)-x*np.sin(azimuth)
        layer=bed*(2.1 if stack else 3.5)+.19*np.sin(8*bed+seed)
        weakness=smoothstep(-.28,.32,along+.14*np.sin(8*bed+seed))
        seam=np.maximum(0,np.cos(6.283*layer))**4
        if not small:
            side+=(.42+.58*weakness)*(.035*seam+.005*np.sin(46*bed+seed))
            side+=.006*np.sin(28*bed+seed+2*x)
            # Offset strata along shallow slips. The exposed bed shears at a steep joint.
            slip=bed-height*(.38+.15*np.sin(seed))+.026*along
            offset=smoothstep(-.021,.021,slip)
            side+=(.38 if stack else 1)*offset*(.039+.039*cross)
            side+=.02*smoothstep(-.018,.018,slip-.052)
            side+=.012*np.maximum(0,1-abs(bed-.83*height)*43)
        crown=bed-height
        if not (ramp or stack):
            crown=smax(crown,bed-height+.53*(cross-.19),.032)
            crown=smax(crown,bed-height-.36*(along+.17),.044)
            side=smax(side,.76*along+.65*cross+.23*y-.43,.035)
        d=smax(side,np.maximum(crown,-y-.16),.018)
        # Inclined clefts open only on the exposed face.
        joint=cross+tilt*y+fracture+fold
        if not (small or ramp):
            cleft=.019-abs(joint)-.39*np.maximum(0,.11-along)
            d=smax(d,cleft,.026)
            if not stack and not (ramp and a>.5):
                # A second split slopes into the first, leaving a wedge of talus at the foot.
                wedge=abs(x-.29*z+slope*y-.24+fold)
                if seed in (14,15,17):
                    d=smax(d,.013-wedge-.32*np.maximum(0,.09-z)-.52*np.maximum(0,.19*height-bed),.014)
                shard=smax(abs(x+.15*z+.33*y+.24)-.124,abs(z-.24)-.17,.023)
                shard=smax(shard,np.maximum(y-height*.34+.24*(x+.26)+.21*z,-y-.11),.016)
                shard=smax(shard,.8*z-.41*x+.16*y-.4,.017)
                if seed in (15,16): d=kit.smin(d,shard,.009)
            sheet=abs(bed-.63*height+.043*along)-.013
            d=smax(d,-sheet-.48*np.maximum(0,.19+cross),.018)
        d+=grit*.49+.004*np.sin(13*x+seed+7*z)*np.sin(15*y-9*z)
        return d
    return field

def scree(p):
    rng=np.random.default_rng(94)
    d=np.full(len(p),5.,np.float32)
    for i in range(86):
        x,z=rng.uniform(-1.9,1.9,2)
        r=.075+.27*(1-i/86)**3
        dist=np.maximum(abs(p[:,0]-x),abs(p[:,2]-z))-1.4*r
        near=dist<.08
        local=(p[near]-[x,0,z])@kit.euler(rng.uniform(-.5,.5),rng.uniform(-3,3),rng.uniform(-.4,.4))
        a,b,c=local.T/r
        pebble=smax(np.maximum(abs(a),abs(c)*rng.uniform(1.14,1.96))-.86,abs(b)-.39,.19)
        pebble=smax(pebble,abs(.68*a+.83*c+.38*b)-.78,.12)
        pebble=smax(pebble,.75*a-.39*c+.58*b-.58,.12)
        dist[near]=pebble*r
        d=np.minimum(d,dist)
    return d

def parts():
    for i,(width,height,depth,dip) in enumerate([
            (1.85,.48,.81,.15),(2.8,.81,.72,-.18),(3.6,.35,.84,.08),
            (4.5,.64,.63,.24),(5.3,.52,.94,-.11),
            (4.8,.17,.67,.43),(6.25,.18,.51,.49),(8.4,.13,.55,.35),
            (.26,.32,.68,.14),(.38,.52,.78,-.1),(.56,.26,.69,.08),(.72,.47,.9,.18),
            (5.6,11.9/5.6,.91,.035)]):
        name=('boulder_'+chr(97+i) if i<5 else 'slab_'+chr(92+i) if i<8 else
              'rock_small_'+chr(89+i) if i<12 else 'outcrop_a')
        f=jointed(14+i,height,depth,dip,i==12)
        voxel=width/(48 if i==12 else 19 if i>=8 else 78 if i>=5 else 70)
        yield Part(name,lambda p,f=f,w=width:w*f(p/w),np.array([-.91,-.32,-.9])*width,
                   np.array([.91,height+.47,.9])*width,voxel,voxel*3,width*.36,pigment(width))
    yield Part('scree_patch',scree,[-2.5,-.55,-2.5],[2.5,.5,2.5],.032,.086,.22,pigment(.55))

if __name__=='__main__':
    import gzip,json,struct
    from mesh import OUT
    path=OUT/'rocks.tmsh.gz'
    kit.bake(path,list(parts()))
    # Surface nets can pinch a few faces to zero area in the quantised file.
    # Keep offsets stable and shorten only the affected index views.
    raw=bytearray(gzip.decompress(path.read_bytes()))
    base=8+struct.unpack_from('<I',raw,4)[0]
    header=json.loads(raw[8:base])
    for part in header['parts']:
        p=np.frombuffer(raw,'<u2',part['vertices']*4,base+part['position']).reshape(-1,4)
        tri=np.frombuffer(raw,'<u4',part['indices'],base+part['index']).reshape(-1,3)
        a,b,c=p[tri,:3].astype(np.int64).transpose(1,0,2)
        keep=tri[np.any(np.cross(b-a,c-a),axis=1)]
        tri[:len(keep)]=keep
        part['indices']=keep.size
    raw[8:base]=json.dumps(header).encode().ljust(base-8)
    path.write_bytes(gzip.compress(raw,6))
