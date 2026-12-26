import numpy as np
from kit import BRONZE,WOOD,ROOT,STONE
from mesh import Mesh,save

def turn(m,profile,material,deform=None,closed=True):
    a=np.linspace(0,2*np.pi,20 if m.coarse else 88,endpoint=False)
    r,y=np.array(profile).T[:,:,None]
    y=y+a*0
    if deform: r,y=deform(r,y,a)
    m.grid(np.stack([r*np.cos(a),y,-r*np.sin(a)],2),material,closed=closed)

def ring(m,r,y,gauge,mat):
    a=np.linspace(0,2*np.pi,6 if m.coarse else 16,endpoint=False)
    turn(m,np.stack([r+gauge*np.cos(a),y+gauge*np.sin(a)],1),mat)

def bell(coarse):
    m=Mesh(coarse)
    turn(m,[(.083,0),(.086,.003),(.086,.006),(.082,.011),(.071,.02),(.061,.04),
            (.055,.066),(.051,.101),(.048,.112),(.043,.119),(.035,.124),
            (.017,.129),(.016,.138),(.01,.14),(.009,.118),(.036,.112),(.043,.102),
            (.05,.045),(.059,.02),(.075,0)],BRONZE)
    for r,y in [(.079,.014),(.075,.017),(.051,.095),(.05,.101),(.021,.129)]:
        ring(m,r,y,.0018,BRONZE)
    turn(m,[(.001,.122),(.012,.122),(.013,.15),(.009,.162),(.008,.193),
            (.014,.206),(.014,.212),(.001,.213)],WOOD)
    for y in [.149,.154,.196,.201]:
        ring(m,.011,y,.00165,BRONZE)
    a=np.linspace(0,2*np.pi,32)
    m.tube(np.stack([.018*np.sin(a),.23+.018*np.cos(a),a*0],1),.004,BRONZE,48)
    turn(m,[(.0002,.006),(.011,.01),(.015,.02),(.011,.03),(.004,.033),(.003,.123),(.0002,.123)],BRONZE)
    return m

def jar(coarse,i):
    m=Mesh(coarse)
    def fracture(r,y,a):
        jag=.009*np.sin(9*a)+.005*np.sin(23*a+.4)+.004*np.sin(a*37)
        rim=.238+.088*np.cos(a+1.7)+.03*np.sin(4*a)+jag
        if i:
            rim=.33+.12*np.cos(a+.8)+.019*np.sin(5*a)+jag
        rim-=.052*np.maximum(0,1-abs(np.sin(a-.68))*6)
        # Vary the cut along the wheel profile, retaining the lip where unbroken.
        y=.022+(y-.022)*np.minimum(1,(rim+.025*i-.022)/.378)
        r=np.interp(y,[0,.027,.072,.15,.225,.305,.346,.375,.387,.4],
                   [.088,.09,.134,.166,.17,.143,.087,.081,.094,.092])+r
        return (r*(1+.013*np.sin(3*a+y*5))*(1-.21*i),y*(1+.28*i))
    levels=np.linspace(.022,.4,42 if not coarse else 14)
    turn(m,[(0,y) for y in levels]+[(-.013,y) for y in levels[::-1]],STONE,fracture)
    turn(m,[(.001,0),(.087,0),(.093,.01),(.09,.032),(.001,.032)],STONE,
         lambda r,y,a:(r*(1-.21*i),y*(1+.28*i)))
    for y,r in [(.067,.131),(.08,.141),(.084,.143)]:
        ring(m,r*(1-.21*i),y*(1+.28*i),.0038,STONE)
    if i:
        m.tube([[.095,.377,0],[.142,.38,0],[.16,.318,0],
                    [.148,.259,0],[.125,.239,0]],.014,STONE,29,14)
    return m

def stake(coarse):
    m=Mesh(coarse)
    def split(r,y,a):
        return r*(1+.033*np.sin(a*9+2*y)+.026*np.sin(17*a-y)),y+.022*np.sin(4*a)*np.maximum(0,y-1)
    turn(m,[(.001,-.23),(.062,-.09),(.068,.03),(.054,.73),(.047,1.37),
            (.055,1.75),(.051,1.88),(.023,1.98),(.001,2)],WOOD,split)
    for y in [1.54,1.76,1.84]:
        turn(m,[(.046,y),(.059,y),(.06,y+.036),(.044,y+.036)],BRONZE)
        ring(m,.06,y+.006,.003,BRONZE)
    a=np.linspace(0,2*np.pi,48)
    m.tube([[0,1.75,0],[.09,1.75,0],[.121,1.72,0],[.09,1.69,0],[0,1.69,0]],.014,BRONZE)
    m.tube(np.stack([a*0+.095,1.595+.13*np.cos(a),.13*np.sin(a)],1),.012,BRONZE,66,16)
    t=np.linspace(0,9*np.pi,85)
    m.tube(np.stack([.056*np.sin(t),1.35+.004*t,.056*np.cos(t)],1),.01,ROOT,240,12,.1,72)
    return m

def coil(coarse):
    m=Mesh(coarse)
    t=np.linspace(0,12*np.pi,245)
    r=.092+.0056*t+.006*np.sin(3*t)
    path=np.stack([r*np.cos(t),.018+.003*np.cos(2*t),.88*r*np.sin(t)],1)
    tail=[[.29,.019,.105],[.237,.025,.228],[.14,.056,.213],[.08,.057,.11],[-.035,.037,.041]]
    m.tube(np.vstack([path,tail]),.016,ROOT,1080,18,.14,50)
    return m

def cairn(coarse):
    m=Mesh(coarse)
    rng=np.random.default_rng(54)
    base=0
    for j,(width,height) in enumerate([(.37,.19),(.27,.145),(.31,.093),(.195,.13),(.147,.071),(.086,.128)]):
        phase=rng.uniform(0,6)
        def shape(r,y,a):
            return (r*width*(1+.09*np.cos(3*a+phase)+.052*np.sin(5*a)+.06*np.sin(a*2+phase)),
                    base+height*(y+.056*r*np.cos(3*a+phase)+.04*r*np.sin(6*a)))
        turn(m,[(.006,0),(.55,0),(.82,.12),(.99,.36),(1,.55),(.92,.71),(.69,.92),(.42,1),(.006,1)],3,shape)
        v,n,attr,t=m.groups[-1]
        v[:,2]*=.69
        n[:,2]/=.69
        n/=np.linalg.norm(n,axis=1,keepdims=True)
        v[:,1]+=.085*v[:,0]*np.cos(j*2)
        v[:,0]+=np.sin(j*2)*.036
        attr[:,2]=np.maximum(n[:,1],0)*98
        base+=height*.92
    return m

if __name__=='__main__':
    save('small',dict(handbell=bell,rope_coil=coil,broken_jar_a=lambda c:jar(c,0),
         broken_jar_b=lambda c:jar(c,1),prayer_stake=stake,cairn_a=cairn))
