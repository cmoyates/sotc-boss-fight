import json
import numpy as np
from kit import spline
from mesh import OUT,Mesh,save,unit

wind=np.array([.64,0,.77])
across=np.array([.77,0,-.64])
up=np.array([0,1,0])
foliage={}
names=['tree_a','tree_b','tree_c','dead_tree']

def tree(i,coarse):
    rng=np.random.default_rng(431+i)
    rand=rng.uniform
    dead=i==3
    h=[5.4,7.1,8.45,6][i]
    lean=[.65,.33,.5,.35][i]
    m=Mesh(coarse)
    cards=[]
    def branch(path,radii,n,k):
        m.tube(np.array(path)*h,np.array(radii)*h,segments=n,sides=k,bark=.12 if k>=24 else .05)
    trunk=[up*y+wind*x*lean+across*z for x,y,z in [
        (0,-.06,0),(0,.045,0),(.08,.2,.04),(.16,.32,.01),(.39,.46,-.025),
        (.47,.61,.014),(.60,.74,.02),(.76,.86,.06),(1,.92,.035)]]
    branch(trunk,[.067,.052,.041,.037,.032,.025,.018,.009,.003],87,44)
    for a in np.arange(7)*.898:
        ray=wind*np.cos(a)+across*np.sin(a)
        branch([trunk[2],ray*.033+up*.076,ray*.09+up*.014,
                ray*rand(.15,.26)-up*.024],[.02,.035,.021,.003],22,18)
    spine=spline(trunk,81)
    for j in range(12):
        start=spine[31+3*j]
        side=(-1)**j*rand(.13,.39)
        end=wind*(lean+rand(-.32,.32))+across*side+up*(.72+.023*j+rand(-.07,.035))
        if dead: end=start+(end-start)*rand(.3,.95)
        delta=end-start
        arm=[start,start+.21*delta+up*.052-wind*.056,
             start+.54*delta+across*side*.22-wind*.047,
             end-.22*delta+up*.036-wind*.048,end]
        thick=.021-.00095*j
        branch(arm,[thick,thick*.75,thick*.51,thick*.26,.006 if dead else .0015],29,20)
        limb=spline(arm,31)
        for k in range(7):
            base=limb[9+k*3]
            reach=wind*rand(.065,.18)+across*rand(-.15,.15)
            tip=base+reach+up*rand(.04,.12)
            fork=[base,base+.28*reach+up*.036,tip-wind*.055,tip]
            if not coarse: branch(fork,[.006,.004,.002,.0007],11,8)
            for sign in [-1,1]:
                bud=fork[2]+wind*.034+sign*.038*across+up*rand(-.03,.034)
                if not coarse:
                    branch([fork[1],fork[2]*.6+bud*.4,bud],[.002,.001,.00045],6,6)
                if dead: continue
                for f in range(4):
                    pos=h*(bud+rand(-.045,.045)*across+rand(-.017,.025)*up+wind*rand(-.01,.064))
                    normal=unit(rng.normal(size=3)*[.54,.32,.54]+up*.77)
                    cards.append(np.round([*pos,*normal,rand(.063,.109)*h,rand(0,6.283)],5).tolist())
    if not coarse: foliage[names[i]]=cards
    return m

if __name__=='__main__':
    save('trees',{name:lambda c,i=i:tree(i,c) for i,name in enumerate(names)})
    (OUT/'foliage.json').write_text(json.dumps(foliage,separators=(',',':')))
