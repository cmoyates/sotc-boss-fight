from stone import *
from anatomy import BONES, EYES


def radius(name):
    return BONES[name]['radius']


def span(name):
    b=BONES[name]
    return np.linalg.norm(np.subtract(b['tail'],b['head']))


def digit(p,a,b,r,end):
    # Chamfered stone scales step back from the recessed pivot.
    basis=axes(np.subtract(b,a)).astype(F)
    x,t,z=((p-np.array(a,F))@basis).T
    h=np.linalg.norm(np.subtract(b,a))
    width=r+(end-r)*clip(t/h,0,1)
    edge=mn(t,h-t)
    mould=profile(edge,[(0,.24),(.19,0),(.4,0),(.52,.16),(.69,.04)])
    radial=mx(mx(abs(x),abs(z)),(abs(x)+abs(z))*.704)
    d=mx(-edge,radial-width+mould)
    hollow=mx(abs(x)-.41*width,abs(t-h*.51)-.26*h)
    d=mx(d,mn(-hollow,abs(z)-width+.25))
    return mn(d,mx(hypot(t,z)-.81*r,abs(x)-1.09*r))


def hand(p):
    x,y,z=p.T
    palm=ellipsoid(p,[0,-1.68,0],[5.68,2.59,6.14])
    hollow=mx(hypot(x,z)-3.31,-y)
    d=carve(palm,hollow,.81)
    # Inlaid lunar border and a split cuff at the buried wrist.
    d=mn(d,hypot(hypot(x,z)-3.54,y-.23)-.26)
    d=smin(d,cylinder(p,[0,-2.53,-7],[0,-1.61,-3],3.12,3.28,.34),.36)
    d=mx(d,mn(-z-3,y-.39-.16*abs(x)))
    for i,key in enumerate('ABC'):
        length1=span('finger'+key+'1L')
        length2=span('finger'+key+'2L')
        lateral=(i-1)*2.64
        h=length1+1.67
        knuckle=[lateral,1.64,5.85-abs(i-1)*.65]
        hinge=[lateral*1.26,h,6.62-i*.62]
        tip=[lateral*1.12,h+length2,4.37-i*.59]
        d=smin(d,capsule(p,[lateral,-1.6,2.9],knuckle,1.43,1.22),.32)
        d=mn(d,digit(p,knuckle,hinge,1.19,1.06))
        d=mn(d,digit(p,hinge,tip,1.04,.74))
    thumb=mn(digit(p,[-5,-.32,-.42],[-7,3.54,.71],1.38,1.16),
             digit(p,[-7,3.54,.71],[-6.12,5.85,2.25],1.08,.78))
    stump=mx(capsule(p,[3.44,-1,1.85],[5.76,3.6,4.12],1.21),y-2.65+.29*z+.31*sin(x*5))
    return smin(d,mn(thumb,stump),.41)


def garden(p,n,ao,cavity):
    result=plant(p,n,ao,cavity)
    result['moss']=mx(result['moss'],.84*smoothstep(3.9,2,hypot(p[:,0],p[:,2]))*clip(n[:,1],0,1))
    return result


palm,patina=rooted(hand,[
    ([[-3,4,5.8],[-2,3.3,5],[-1.96,1.72,4.21],[-2.48,.55,3.11],[-2,.27,2.97],[-2.69,-.02,1.6]],.21),
    ([[-2,1.72,4.21],[-1,.72,4.18],[-.22,.49,3.46],[.6,.04,2.4]],.13),
    ([[4.7,1.1,3.35],[4.64,.48,2.63],[4.27,-.25,1.15],[4.92,-.91,.72]],.18)
],garden)
add('dead_hand','dead_hand',palm,(8.7,8.5),11,'Origin on hollow floor. Open view -Z. Fingers +Z, thumb -X.',.102,-6,.22,patina,.72)




def face(p):
    q=p@euler(x=-.92).astype(F)
    x,y,z=q.T
    r=radius('head')
    d=mn(cylinder(q,[0,0,-3],[0,0,.74],r,r-.29,.43),torus(q,[0,0,.23],[0,0,1],r-.18,.34))
    d=mn(d,ellipsoid(q,[0,0,0],[4,4,1.48]))
    # Double halo, broad cheek planes and the surviving lower lid.
    d=mn(d,torus(q,[0,0,.71],[0,0,1],3.84,.14))
    eye=ellipsoid(mirror_x(q),[EYES[0][0],.23,1],[1.32,1.34,2.32])
    d=carve(d,eye,.19)
    rim=hypot(abs(x)-EYES[0][0],y-.23)
    lid=hypot(rim-1.3,z-1.19+.13*(abs(x)-1.4))-.165
    d=mn(d,mx(lid,-y+.21))
    seam=mx(abs(y-.21)-.068,.4-z)
    chip=mx(x+2.27,y+2.17+.27*x+.24*sin(z*4))
    return mx(d,mx(-seam,-chip))




add('dead_face','dead_face',face,(5,6),5,'At water level facing +Z and sky.',.084,-6)


def ribs(p):
    x,y,z=p.T
    # The ribs spring from a segmented spine. The sternum is tilted
    # downhill and the last two pairs have snapped under their load.
    along=z+.073*(y-15)+.92*sin(y*.184)
    u=joint(along,5.16)
    d=capsule(p,[-8,14,-11],[-8,21,11],radius('spine2'))
    d+=.27*smoothstep(.37,.04,joint(z,2.91))
    curve=hypot(x+.119*(y-15),(y-14-.25*z)*.61)-10+.018*(z-2)**2
    ledge=joint(y+.1*z+.37*sin(z),2.76)
    archway=mx(abs(curve)-1.09,u-1.17)
    archway=mx(archway,(abs(curve)+u-1.75)*.71)
    archway+=.16*smoothstep(.22,.03,ledge)-.38*smoothstep(.45,.12,ledge-.32)*clip(.21*x+.22,0,1)
    fracture=mn(-z-3,mn(x-2,y-14-.39*z+sin(z*3)))
    d=mn(d,mx(archway,mx(fracture,mx(-1.52-y,abs(along)-12))))
    d=mn(d,capsule(p,[-2,26,-11],[-2,32,11],1.62))
    d=mn(d,ellipsoid(p,[2,29.6,10],[5.63,4.44,5.51]))
    d=mn(d,hypot(hypot(x-2,z-10)-4.94,y-31.1)-.81)
    elbow=[13,19,13]
    upper=digit(p,[3,30,11],elbow,radius('upperArmL')*1.35,2.11)
    arm=digit(p,elbow,[21,3,6],radius('forearmL')*1.26,3.22)
    steps=.32*smoothstep(.58,.23,joint(y,1.97))
    return mn(d,mn(upper,arm)-steps)



add('dead_ribs','dead_ribs',ribs,(26,18),37,'Cliff behind -X. Arm descends to +X, +Z.',.2,-3,.3)


def effigy(p):
    q=mirror_x(p)
    x,y,z=q.T
    d=capsule(p,[0,9,-2],[0,25,-2],radius('pelvis'),3.1)
    d=mn(d,capsule(q,[4,10,-3],[6,2,7],radius('thighL')))
    d=mn(d,capsule(q,[6,2,7],[6,1,-6],radius('shinL')))
    d=mn(d,capsule(q,[1,25,1],[10,24,2],radius('clavL')))
    d=mn(d,capsule(q,[10,24,2],[14,12,4],radius('upperArmL')))
    d=mn(d,capsule(q,[14,12,4],[6,1,13],radius('forearmL')))
    d=mn(d,ellipsoid(q,[6,.5,13],[3,2.18,3.74]))
    d=mn(d,cylinder(p,[0,24,1],[0,22,8],4,4.54,.57))
    d=mx(d,-sphere(q,[1.68,22,8],1.22))
    d=mn(d,cylinder(p,[0,10,3],[0,18,3],4,2.22))
    yoke=mx(hypot(hypot(x,y-39)-14,z+1)-clip(2.8-.17*(y-26),.8,2.8),mx(y-40,mn(p[:,0],y-33)))
    return mn(d,yoke)



add('dead_kneeling','dead_kneeling',effigy,(18,18),41,'Far ridges only. Face +Z, disable collision.',.4,-2,.55,wear=.32)


def key(p):
    x,y,z=p.T
    return mn(capsule(p,[-.41,.039,.54],[.28,.039,.54],.024),
              mx(hypot(hypot(x-.28,z-.64)-.1,y-.039)-.026,mn(x-.31,.62-z)))


def pilgrim(p,i):
    x,y,z=p.T
    q=mirror_x(p)
    lean=.044*i
    hood=(p-np.array([.043*(i-1),1.039-lean,.158+1.26*lean],F))@euler(x=.28+i*.19,y=(i-1)*.29).astype(F)
    hx,hy,hz=hood.T
    hips=ellipsoid(p,[0,.36,-.032],[.245,.26,.21])
    d=smin(hips,capsule(p,[0,.34,-.1],[0,.8-lean,.091+lean],.172,.202),.074)
    shin=capsule(q,[.142,.093,-.43],[.156,.115,.291],.083,.112)
    thigh=capsule(q,[.132,.332,-.137],[.157,.159,.276],.122,.123)
    d=mn(d,smin(shin,thigh,.036))
    # Gathered robe flares behind the heels, separate from the stiff mantle.
    phi=np.arctan2(x,z+.091)
    fold=.018*cos(12*phi+5*y)+.007*sin(19*phi-7*y)
    skirt=mx(hypot(x,(z+.11)*.82)-.32+.25*y+fold,mx(y-.49,.035-y+.022*sin(phi*6)))
    d=smin(d,skirt,.02)
    d=mn(d,polyline(q,[[.214,.744-lean,.077],[.272,.48,.139],[.073,.316,.278]],[.097,.085,.057]))
    d=mn(d,capsule(q,[.076,.326,.275],[.047,.245,.345],.059,.036))
    mantle=hypot(x*.84,z-.058-lean)-.274+.39*(y-.62)+.44*fold
    hem=.578-lean+.061*cos(2*phi)+.017*cos(7*phi)
    d=mn(d,mx(mantle,mx(y-.89+lean,hem-y)))
    mantle_edge=mx(mantle-.022,mx(y-hem-.039,hem-y))
    d=mn(d,mantle_edge)
    cowl=ellipsoid(hood,[0,0,0],[.199,.237,.229])
    peak=capsule(hood,[0,.075,-.088],[0,.163,-.229],.139,.042)
    cowl=smin(cowl,peak,.062)
    recess=ellipsoid(hood,[0,-.032,.193],[.139,.188,.155])
    mask=ellipsoid(hood,[0,-.033,.143],[.111,.144,.083])
    slit=mx(abs(hx)-.016,mx(abs(hy+.021)-.083,.165-hz))
    d=mn(d,mn(carve(cowl,recess,.018),mx(mask,-slit)))
    return mn(d+.0038*noise(p,.048,13),key(p))




def votive(p,n,ao,cavity):
    return dict(material=np.where(key(p)<.009,BRONZE,STONE),moss=clip(.27-p[:,1],0,.32))


for i,k in enumerate('abc'):
    add('figures','kneeler_'+k,lambda p,i=i:pilgrim(p,i),(.55,.85),1.3,'Face +Z. Set on level ground.',.02,-.1,.095,votive,0)


def bell(p):
    x,y,z=p.T
    h=y-.445-.19*z
    r=hypot(x,h)
    outer=profile(z,[(-.56,.165),(-.48,.271),(-.38,.3),(-.35,.326),(-.324,.301),
                     (.12,.341),(.28,.397),(.36,.468),(.41,.465),(.46,.532),(.53,.54)])
    body=mx(abs(r-outer+.024)-.024,mx(-z-.56,z-.53))
    cap=mx(r-.226,abs(z+.537)-.046)
    loop=hypot(hypot(x,z+.62)-.109,h)-.036
    tongue=capsule(p,[0,.461,-.52],[0,.082,.352],.031)
    return union(body,cap,loop,tongue,sphere(p,[0,.082,.352],.083))



add('figures','fallen_bell_small',bell,(.62,.82),1.12,'Mouth +Z.',.02,-.15,.068,lambda *args:dict(material=BRONZE),0)
