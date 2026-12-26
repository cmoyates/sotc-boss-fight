import gzip,json,struct
import numpy as np
from PIL import Image
from mesh import OUT

def meshes(file):
    raw=gzip.decompress((OUT/file).read_bytes())
    assert raw[:4]==b'TMSH'
    end=8+struct.unpack_from('<I',raw,4)[0]
    for h in json.loads(raw[8:end])['parts']:
        def read(key,dtype,k=4):
            count=h['vertices']*4 if k==4 else h['indices']
            return np.frombuffer(raw,dtype,count,end+h[key]).reshape(-1,k)
        p=h['min']+read('position','<u2')[:,:3]/65535*(np.subtract(h['max'],h['min']))
        n=read('normal','i1')[:,:3]/127
        a=read('attributes','u1')
        t=read('index','<u4',3)
        assert t.max()<len(p) and np.isfinite(p).all()
        yield h['name'],p,n,a,t

def bounds(p):
    return dict(min=p.min(0).round(4).tolist(),max=p.max(0).round(4).tolist(),
                dimensions=np.ptp(p,axis=0).round(4).tolist())

def catalog():
    entries={}
    for file in ('rocks.tmsh.gz','trees.tmsh.gz','small.tmsh.gz'):
        parts={}
        for name,p,n,a,t in meshes(file):
            if name.endswith('#c'):
                parts[name[:-2]]['collisionTriangles']=len(t)
                continue
            if file.startswith('rocks'):
                assert len(t)<(3000 if name.startswith('rock_small') else 60000)
                assert (a[:,3]==3).all() and p[:,1].min()<0
            if file.startswith('trees'): assert (a[:,3]==10).all()
            parts[name]=dict(**bounds(p),triangles=len(t))
            print(name,parts[name]['dimensions'],len(t))
        entries[file]=dict(parts=parts,collisionSuffix='#c')
    bird=json.loads((OUT/'birds.json').read_text())
    v=np.array(bird['vertices']).reshape(-1,3)
    assert len(v)==len(bird['side'])==len(bird['wing']) and max(bird['indices'])<len(v)
    assert len(bird['indices'])<600 and np.ptp(v[:,0])==1.4
    entries['birds.json']=dict(**bounds(v),triangles=len(bird['indices'])//3,forward='-Z')
    leaves=json.loads((OUT/'foliage.json').read_text())
    for name,rows in leaves.items():
        if name!='dead_tree':
            assert 400<=len(rows)<=900 and np.shape(rows)[1]==8
            assert np.allclose(np.linalg.norm(np.array(rows)[:,3:6],axis=1),1,atol=.00002)
    entries['foliage.json']=dict(format='x y z nx ny nz size phaseRadians',parts={k:len(v) for k,v in leaves.items()})
    for name,role in [('lichen','lichen, grain, cracks, blotches'),('stone_detail','normal X, normal Y, height, roughness'),
                      ('leafcluster','2x2 twig cards'),('seedheads','2x2 grass and flower cards'),('ribbon','cloth')]:
        img=Image.open(OUT/(name+'.png'))
        assert img.mode=='RGBA'
        entries[name+'.png']=dict(pixels=img.size,usage=role,tile=name in ['lichen','stone_detail'])
    (OUT/'index.json').write_text(json.dumps(dict(units='metres XYZ, Y up',ramp='uphill +X',files=entries),indent=2)+'\n')
    assert sum(p.stat().st_size for p in OUT.iterdir())<35000000

if __name__=='__main__': catalog()
