from stone import *


def tower(p,i):
    x,y,z=p.T
    a=np.arctan2(x,z)
    r=hypot(x,z)
    flanking=joint(a,pi/4)*6
    radius=6.17+.33*smoothstep(.72,.35,flanking)+.3*smoothstep(.44,.13,joint(y-1,6))
    d=r-radius
    window=mx(arch(joint(a-pi/8,pi/4)*6,joint(y-4.6,6)*-1,.34,-.57),joint(y-3.5,6)-1.13)
    door=mx(arch(abs(a)*6,y-18*i,.64,1.28),18*i-y)
    d=mx(d,-mn(mx(window,4.86-r),mx(door,4.26-r)))
    d+=bond(a*6,y)
    # One revolution per storey. The nearest winding owns each sample.
    t=a*(50/pi)
    t+=100*np.rint((y/.18-t)/100)
    rise=.18*clip(np.floor(t)+1,0,272)
    gap=1.29-joint((t-47)*.44,44)
    stairs=mx(mx(r-8.05,5.98-r),mx(mx(-t*.4,(t-273)*.4),mx(gap,mx(y-rise,t*.18-y-.72))))
    if i==2:
        broken=52-y+1.8*sin(a*3)+.42*sin(a*11)
        crown=mx(mx(abs(r-5.38)-.85,y-52),mx(-broken,-arch(flanking,y,1.37,50.5)))
        d=mn(mx(d,y-48.96),mx(crown,48.4-y))
        d=mx(d,-ellipsoid(p,[6.9,43,0],[2.12,2.78,2.4]))
    return mx(mn(d,stairs),mx([-1.5,17.91,35.91][i]-y,y-[18.06,36.06,52][i]))


for i,name in enumerate(['base','mid','top']):
    add('campanile','tower_'+name,lambda p,i=i:tower(p,i),(8.2,8.2),18*(i+1),
        'Stack all three at identical origin. Start +Z toward +X. Platform +48.96.',.125,[-1.5,17.9,35.9][i],.23,wear=.44)


def rubble(p,i):
    x,y,z=p.T
    return mx(box(p,[0,1,0],[2+i,2.5,1.7],.2),y-2+.37*x+.41*sin(z*3+i)+.31*cos(x*2))


for i,s in enumerate('abc'):
    add('campanile','tower_chunk_'+s,lambda p,i=i:rubble(p,i),(2+i,1.8),3.5,'Scatter at tower foot.',.08)


def gate(p,sign):
    x,y,z=p.T
    x=x*sign
    u=abs(x)
    v=abs(z)
    trim=profile(y,[(-1.5,.65),(3,.6),(4,0),(6,.38),(7,0),(57,0),(60,1),(61,.2),(64,1.7),(68,1.6),(70,1)])
    depth=6.88-y*.049+trim
    width=9.4-y*.063+trim
    d=mx(u-width,v-depth)
    d=mx(d,(u-width+v-depth+1.58)*.71)
    # Deep twin channels converge in a recessed pointed bell chamber.
    panel=mx(arch(x,y,4.96,49),6-y)
    d=mx(d,mn(-panel,v-depth+1.27))
    d+=bond(x+.62*z,y,1.62)
    channel=mx(abs(u-3.47)-.64,abs(y-24)-15)
    d=mx(d,mn(-channel,v-depth+2.51))
    shaft=mx(abs(u-5.84)-.52,abs(y-28)-23)
    d=mn(d,mx(shaft,v-depth-.53))
    # A socket of shadow around the floating lid and its two retaining rails.
    moon=hypot(x,y-47)
    d=mx(d,mn(6.64-moon,v-depth+2.18))
    d=mn(d,mx(moon-5.92,v-depth-.08))
    d=mn(d,disc(x,y-47,v-depth-.37,6.15))
    d=mx(d,mn(.21-abs(y-47),mn(5.1-u,v-depth+.02)))
    d=mn(d,hypot(moon-6.61,v-depth)-.25)
    vent=mx(arch(x,y,1.59,56.84),54-y)
    d=mx(d,-vent)
    portal=mx(arch(x,y,1.21,1.67),-y)
    d=mn(d,mx(portal,v-depth-.55))
    d=mx(d,-mx(arch(x,y,.68,1.25),mx(3.55-v,-y)))
    d=mx(d,mx(-1.5-y,y-70))

    stub=mx(mx(4-x,x-15-sign*2+.34*(y-66)+sin(1.6*z)),mx(abs(y-66)-2.55,v-3.3))
    return mn(d,stub)


for sign,name in [(1,'left'),(-1,'right')]:
    add('gate','pylon_'+name,lambda p,s=sign:gate(p,s),(19,8),70,
        'Front +Z. Stub points inward toward '+('+X' if sign==1 else '-X')+'.',.2,collision=.3,wear=1.17)
for i,name in enumerate(['lintel_gate_broken','fallen_gate_block']):
    add('gate',name,lambda p,i=i:mx(box(p,[0,1,0],[9-i*5,2.5,3],.26),
        abs(p[:,0])-(8-5*i)+.52*p[:,1]+.29*sin(p[:,2]*3)),(9,3),3.5,'Fallen masonry, long axis X.',.12)
