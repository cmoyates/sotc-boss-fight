"""Contact sheets from shipped files, orthographic painter's algorithm."""
from PIL import Image,ImageDraw,ImageFont
import numpy as np
import json
from kit import parallel
from mesh import unit,OUT
from catalog import meshes

def write(image,name):
    image.save('progress/nature-'+name+'.png')

def textures():
    sheet=Image.new('RGB',(1280,800),'#404742')
    for j,name in enumerate(['leafcluster','seedheads','ribbon']):
        img=Image.open(OUT/(name+'.png')).resize((640,640 if j<2 else 160),Image.Resampling.LANCZOS)
        sheet.paste(img,[(0,0),(640,0),(320,640)][j],img)
    write(sheet,'botany')
    sheet=Image.new('RGB',(1400,700))
    for i,file in enumerate(['lichen','stone_detail']):
        rgba=np.asarray(Image.open(OUT/(file+'.png')),dtype='f')/255
        r,g,b,a=rgba.transpose(2,0,1)
        if i:
            intensity=.5+(r-.5)*1.7+g-.5+(b-.5)*.67
            rgb=intensity[:,:,None]*[215,211,202]
        else:
            rgb=(.76+.33*g-.76*b+.34*a)[:,:,None]*[89,90,86]+r[:,:,None]*[98,98,42]
        for axis in (0,1):
            d=np.abs(np.roll(rgba,1,axis)-rgba)
            print(file,axis,d.take(0,axis=axis).mean(0)/d.mean((0,1)))
        tile=Image.fromarray(rgb.clip(0,255).astype('u1')).resize((350,350),Image.Resampling.LANCZOS)
        for j in range(4): sheet.paste(tile,(700*i+350*(j%2),350*(j//2)))
    write(sheet,'tiles')

def draw(job):
    (name,p,n,a,t),size=job
    eye=unit(np.array([.53,.42,1.]))
    if 'tree' in name: eye=unit(np.array([-.87,.15,.7]))
    if 'slab' in name: eye=unit(np.array([-.34,.36,1.]))
    right=unit(np.cross([0,1,0],eye))
    axes=np.stack([right,np.cross(right,eye),eye],1)
    points=p@axes
    low,high=points.min(0),points.max(0)
    scale=size*.87/max((high-low)[:2])
    def project(q): return (q-(low+high)/2)*scale+size/2
    xy=project(points)
    if name=='bird':
        a=np.tile([255,128,0,11],(len(p),1))
        v=p[t]
        n=np.zeros_like(p)
        face=unit(np.cross(v[:,1]-v[:,0],v[:,2]-v[:,0]))
        for ids in t.T: np.add.at(n,ids,face)
        n=unit(n)
    base=np.full((12,3),[144.,143,134])
    base[8]=[156,141,89]
    base[9]=[167,130,83]
    base[10]=[109,84,60]
    base[6]=[189,148,107]
    base[11]=[245,240,230]
    light=np.maximum(0,n@unit(eye*.35-right*.78-axes[:,1]*.57))
    diffuse=(.58+.18*n[:,1:2])*[.92,1,1.15]+light[:,None]*[.74,.65,.47]
    moss=a[:,2:3]/255
    rgb=(base[a[:,3]]*(1-moss)+moss*[121,132,64])*diffuse*(a[:,0:1]/255)*(.8+.4*a[:,1:2]/255)
    colors=rgb[t].mean(1).clip(0,255).astype('u1')
    image=Image.new('RGB',(size,size),'#cfd8d7')
    pen=ImageDraw.Draw(image)
    triangles=xy[t]
    coords=triangles[:,:,:2].reshape(-1,6).tolist()
    colors=list(map(tuple,colors.tolist()))
    for j in triangles[:,:,2].mean(1).argsort():
        pen.polygon(coords[j],colors[j])
    if 'tree' in name:
        atlas=Image.open(OUT/'leafcluster.png')
        for i,row in enumerate(json.loads((OUT/'foliage.json').read_text())[name]):
            x,y,z=project(row[:3]@axes)
            w=int(row[6]*scale)
            tile=atlas.crop(((i%2)*512,(i//2%2)*512,(i%2+1)*512,(i//2%2+1)*512))
            card=tile.resize((w,int(w*.74))).rotate(-70+row[-1]*13,expand=True)
            image.paste(card,(int(x-card.width/2),int(y-card.height/2)),card)
    image=image.resize((size//3,)*2,Image.Resampling.LANCZOS)
    ImageDraw.Draw(image).text((14,12),name,fill='#364747',font=ImageFont.load_default(size=16))
    return image

def gallery(file,columns,width):
    jobs=[(part,width*3) for part in meshes(file+'.tmsh.gz') if '#' not in part[0]]
    if file=='small':
        bird=json.loads((OUT/'birds.json').read_text())
        jobs.append((('bird',np.array(bird['vertices']).reshape(-1,3),None,None,np.array(bird['indices']).reshape(-1,3)),width*3))
    sheet=Image.new('RGB',(columns*width,((len(jobs)+columns-1)//columns)*width),'#cfd8d7')
    for i,img in enumerate(parallel(draw,jobs)): sheet.paste(img,(i%columns*width,i//columns*width))
    write(sheet,file)

if __name__=='__main__':
    textures()
    gallery('rocks',4,310)
    gallery('small',4,330)
    gallery('trees',2,560)
