from stone import *
from anatomy import BONES, EYES


def radius(name):
    return BONES[name]['radius']


def span(name):
    b=BONES[name]
    return np.linalg.norm(np.subtract(b['tail'],b['head']))


def hand(p):
    x,y,z=p.T
    palm=ellipsoid(p,[0,-1.57,0],[5.59,2.42,5.84])
    hollow=mx(hypot(x,z)-3.55,-y)
    d=carve(palm,hollow,.68)
    d=mn(d,ellipsoid(p,[0,-2.22,-4.6],[3.6,2,3.55]))
    for i,key in enumerate('ABC'):
        length1=span('finger'+key+'1L')
        length2=span('finger'+key+'2L')
        lateral=(i-1)*2.62
        h=length1+1.67
        knuckle=[lateral,1.64,5.85-abs(i-1)*.65]
        hinge=[lateral*1.26,h,6.62-i*.62]
        tip=[lateral*1.12,h+length2,4.37-i*.59]
        d=smin(d,capsule(p,[lateral,-1.6,2.9],knuckle,1.35,1.22),.32)
        d=mn(d,cylinder(p,knuckle,hinge,1.31,1.12,.24))
        d=mn(d,sphere(p,hinge,.98))
        d=mn(d,cylinder(p,hinge,tip,1.12,.71,.29))
    thumb=polyline(p,[[-3,-1,0],[-6,1,0],[-7.1,3.9,.71],[-6.39,6,1.73]],[1.77,1.53,1.13,.78])
    stump=mx(capsule(p,[3.44,-1,1.85],[5.76,3.6,4.12],1.21),y-1+.51*z-.9)
    return smin(d,mn(thumb,stump),.28)


add('dead_hand','dead_hand',hand,(8.5,8.5),11,'Origin on hollow floor. Open view -Z. Fingers +Z, thumb -X.',.098,-4.5,.22)


def face(p):
    q=p@euler(x=-.92).astype(F)
    x,y,z=q.T
    r=radius('head')
    d=mn(cylinder(q,[0,0,-3],[0,0,.74],r,r-.29,.43),torus(q,[0,0,.23],[0,0,1],r-.18,.34))
    d=mn(d,ellipsoid(q,[0,0,0],[4,4,1.48]))
    eye=ellipsoid(mirror_x(q),[EYES[0][0],.23,1],[1.18,1.27,1.9])
    return carve(d,eye,.14)


add('dead_face','dead_face',face,(5,6),5,'At water level facing +Z and sky.',.084,-6)


def ribs(p):
    x,y,z=p.T
    u=joint(z,5.4)
    # Broken nave on its side. Spinal column along Z against the cliff.
    d=capsule(p,[-8,14,-11],[-8,21,11],radius('spine2'))
    curve=hypot(x/1.01,(y-14-.24*z)*.61)-10
    archway=hypot(curve,u)-1.21
    d=mn(d,mx(archway,mx(-1.52-y,abs(z)-13)))
    d=mn(d,capsule(p,[0,30,-11],[0,33,11],1.45))
    d=mn(d,sphere(p,[3,30,11],radius('clavL')+1))
    elbow=[13,19,13]
    d=mn(d,capsule(p,[3,30,11],elbow,radius('upperArmL')))
    return mn(d,capsule(p,elbow,[21,4.5,6],radius('forearmL'),3.4))


add('dead_ribs','dead_ribs',ribs,(25,17),35,'Cliff behind -X. Arm descends to +X, +Z.',.2,-3,.3)


def effigy(p):
    q=mirror_x(p)
    x,y,z=q.T
    d=capsule(p,[0,9,-2],[0,26,1],radius('pelvis'),4)
    d=mn(d,capsule(q,[4,10,-3],[6,2,7],radius('thighL')))
    d=mn(d,capsule(q,[6,2,7],[6,1,-6],radius('shinL')))
    d=mn(d,capsule(q,[1,25,1],[10,24,2],radius('clavL')))
    d=mn(d,capsule(q,[10,24,2],[13,12,4],radius('upperArmL')))
    d=mn(d,capsule(q,[13,12,4],[6,1,13],radius('forearmL')))
    d=mn(d,sphere(p,[0,25,6],radius('head')))
    yoke=mx(hypot(hypot(x,y-39)-14,z+1)-1.95,mx(y-40,mn(p[:,0],y-33)))
    return mn(d,yoke)


add('dead_kneeling','dead_kneeling',effigy,(17,16),41,'Far ridges only. Face +Z, disable collision.',.48,-2,.6)


def key(p):
    x,y,z=p.T
    return mn(capsule(p,[-.41,.039,.54],[.28,.039,.54],.024),
              mx(hypot(hypot(x-.28,z-.64)-.1,y-.039)-.026,mn(x-.31,.62-z)))


def pilgrim(p,i):
    x,y,z=p.T
    q=mirror_x(p)
    hood=p-[.044*(i-1),1.039-i*.044,.16+i*.054]
    d=ellipsoid(p,[0,.39,0],[.245,.35,.21])
    d=smin(d,capsule(p,[0,.34,-.1],[0,.8,.115],.171,.213),.074)
    d=mn(d,capsule(q,[.142,.108,-.45],[.156,.115,.291],.083,.112))
    d=mn(d,polyline(q,[[.214,.753,.077],[.278,.51,.132],[.092,.346,.29]],[.094,.079,.062]))
    d=mn(d,ellipsoid(hood,[0,0,0],[.177,.223,.202]))
    d=mn(d,ellipsoid(hood,[0,-.028,.143],[.129,.161,.112]))
    return mn(d,key(p))


def votive(p,n,ao,cavity):
    return dict(material=np.where(key(p)<.009,BRONZE,STONE),moss=clip(.27-p[:,1],0,.32))


for i,k in enumerate('abc'):
    add('figures','kneeler_'+k,lambda p,i=i:pilgrim(p,i),(.55,.85),1.3,'Face +Z. Set on level ground.',.02,-.1,.095,votive,0)


def bell(p):
    x,y,z=p.T
    r=hypot(x,y-.48)
    body=abs(r-.28-.25*clip(z+.42,0,1)**3)-.036
    return mn(mx(body,abs(z)-.5),cylinder(p,[0,.48,-.58],[0,.48,-.47],.23,.31,.035))


add('figures','fallen_bell_small',bell,(.62,.7),1.12,'Mouth +Z.',.02,-.15,.068,lambda *args:dict(material=BRONZE),0)
