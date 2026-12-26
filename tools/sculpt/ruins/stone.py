"""Shared carving vocabulary. Distance helpers take metre coordinates."""
from kit import *
from numpy import minimum as mn, maximum as mx, hypot, sin, cos, pi, clip

groups = {}
notes = {}
draft = os.getenv('DRAFT') == '1'


def joint(u, period):
    return abs(u - period*np.rint(u/period))


def profile(t, knots):
    return np.interp(t, *zip(*knots)).astype(F)


def arch(x, y, radius, spring):
    # Inward foot below the widest point, two intersecting circles above it.
    h = (y-spring)/radius
    return radius * (hypot(abs(x)/radius+.32, mx(h, -.48)) - 1.32)


def disc(x,y,z,r):
    radial = hypot(x,y)
    rim = hypot(radial-.94*r, z)-.063*r
    core = mx(radial-.83*r, abs(z)-.115*r+.055*radial)
    return mn(rim, mx(core, .038*r-abs(y)))


def damage(p, seed):
    x,y,z = p.T
    # Bedding, local losses and a wandering fracture across several courses.
    grit = noise(p,.23,seed)
    bed = noise(p,.83,seed+3)
    strike = .51*sin(seed*2.364)
    fault = joint(x+strike*y-.57*z+.49*bed+.1*grit+seed+1.4*noise(p,3,seed+4), 10.7)
    return .039*grit + .067*bed + .33*mx(0,bed+.38*grit-.44) + .16*smoothstep(.128,.012,fault)


def bond(x,y,scale=1):
    row = np.floor(y/(.82*scale))
    seam = mn(joint(y,.82*scale), joint(x+row*1.37*scale,2.19*scale))
    return .106*scale*smoothstep(.112*scale,.014*scale,seam)


def plant(p,n,ao,cavity):
    wet = noise(p,1.8,8)*.53 + noise(p,.38,7)*.31
    moss = smoothstep(.27,.98,.79*n[:,1]+wet+.76*(1-ao)+.32*(.5-cavity))
    return dict(moss=moss)


def add(group,name,field,half,top,note,voxel=.1,bottom=-1.5,collision=.27,paint=plant,wear=1):
    def stone(p):
        d = field(p)
        if wear and not draft:
            near = abs(d)<.57*wear
            d[near] += wear*damage(p[near],sum(map(ord,name)))
        return d
    width,depth = half
    gap = max(.55,2*voxel)
    part = Part(name,stone,[-width-gap,bottom-gap,-depth-gap],[width+gap,top+gap,depth+gap],
                max(voxel*1.85,collision) if draft else voxel,collision,paint=paint)
    groups.setdefault(group,[]).append(part)
    notes[name] = note


def rootwork(p, paths):
    """Evaluate only near root bundles. Each path tapers from its first node."""
    d=np.full(len(p),10,F)
    for points,r in paths:
        coords=np.asarray(points,F)
        inside=((p>coords.min(0)-r-.15)&(p<coords.max(0)+r+.15)).all(1)
        if inside.any():
            d[inside]=mn(d[inside],polyline(p[inside],coords,np.linspace(r,.038,len(coords))))
    return d


def rooted(field, paths, base=plant):
    def shape(p):
        return smin(field(p),rootwork(p,paths),.055)
    def paint(p,n,ao,cavity):
        result=base(p,n,ao,cavity)
        result['material']=np.where(rootwork(p,paths)<.045,ROOT,result.get('material',STONE))
        return result
    return shape,paint
