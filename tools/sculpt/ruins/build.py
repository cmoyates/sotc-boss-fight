"""Run with PYTHONPATH=tools/sculpt. Pass group names, 'index', or 'view NAME'."""
import sys
from stone import *
import architecture, monuments, relics
import kit

folder = pathlib.Path('public/assets/ruins')
original_ao = kit.ambient_occlusion


def sampled_ao(field,p,n,radius,*args):
    if draft:
        return np.ones(len(p),F)
    return original_ao(field,p,n,radius,9,4)


def proxy(part):
    """Cache a trilinear distance volume for the many short occlusion rays."""
    from scipy.ndimage import map_coordinates
    grid = None
    step = max(.055,part.voxel*1.95)
    low = np.array(part.lo,F)
    shape = np.ceil((part.hi-low)/step).astype(int)+1

    def distance(p):
        nonlocal grid
        if grid is None:
            grid = np.empty(shape,F)
            for i in range(0,len(grid),8):
                chunk=grid[i:i+8]
                u=np.indices(chunk.shape,dtype=F).reshape(3,-1).T
                u[:,0]+=i
                chunk[:]=part.field(u*step+low).reshape(chunk.shape)
        return map_coordinates(grid,((p-low)/step).T,order=1,cval=20)
    return distance



def index():
    result = []
    for group,parts in groups.items():
        path = folder/(group+'.tmsh.gz')
        with gzip.open(path) as f:
            assert f.read(4)==b'TMSH'
            header = json.loads(f.read(struct.unpack('<I',f.read(4))[0]))
        meshes = {m['name']:m for m in header['parts']}
        entries = {}
        for part in parts:
            m = meshes[part.name]
            assert meshes[part.name+'#c']['indices']>0
            low,high = np.array(m['min']),np.array(m['max'])
            if (low<=part.lo).any() or (high>=part.hi).any():
                print('bounds',part.name,low,high)
            entries[part.name] = dict(dimensions=np.round(high-low,2).tolist(),
                                      min=np.round(low,2).tolist(),max=np.round(high,2).tolist(),
                                      triangles=m['indices']//3, placement=notes[part.name])
        result.append(dict(file=path.name,parts=entries))
    (folder/'index.json').write_text(json.dumps(dict(units='metres XYZ, Y up, +Z front. Dimensions include buried stone.',assets=result),indent=2)+'\n')


if __name__=='__main__':
    kit.ambient_occlusion = sampled_ao
    if sys.argv[1]=='view':
        from views import render
        render(*sys.argv[2:])
    else:
        for name in sys.argv[1:]:
            if name=='index':
                index()
            else:
                for part in groups[name]:
                    part.ao_field=proxy(part)
                bake(folder/(name+'.tmsh.gz'),groups[name])
