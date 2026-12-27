"""Makes src/renderer/src/assets/mars.webp: Mars as it hangs over Phobos.

Colour: Viking colour mosaic, 925 m. Heights: MGS MOLA, 463 m. Both NASA/JPL/USGS, public domain, from
https://asc-pds-services.s3.us-west-2.amazonaws.com/mosaic/ (Mars_Viking_ClrMosaic_global_925m.tif and
Mars_MGS_MOLA_DEM_mosaic_global_463m.tif). Expects, in the current folder, color8k.npy (the colour mosaic scaled to
8192 x 4096 x 3 bytes) and d0..d3.npy (the heights averaged over 5 x 5 pixels, in four slices from north to south).

usage: mars.py 2304 mars.png, then save as webp, quality 90, keeping the colours under transparent pixels.
"""
import sys,numpy as np
from PIL import Image
N=int(sys.argv[1]);out=sys.argv[2]
col=np.load('color8k.npy').astype(np.float32)/255
dem=np.concatenate([np.load(f'd{i}.npy') for i in range(4)])
def bil(img,u,v):
    H,W=img.shape[:2];x=u*W-.5;y=np.clip(v*H-.5,0,H-1.001);x0=np.floor(x).astype(int);y0=np.floor(y).astype(int);fx=(x-x0).astype(np.float32);fy=(y-y0).astype(np.float32)
    if img.ndim==3:fx=fx[...,None];fy=fy[...,None]
    x1=(x0+1)%W;x0=x0%W;y1=np.minimum(y0+1,H-1)
    return (img[y0,x0]*(1-fx)+img[y0,x1]*fx)*(1-fy)+(img[y1,x0]*(1-fx)+img[y1,x1]*fx)*fy
rs=np.random.default_rng(4)
# view: from 2.77 radii, a little north of west Valles Marineris, tipped so the canyon runs across
D=2.77;R=0.94*1.0
g=(np.arange(N,dtype=np.float32)+.5)/N*2-1
X,Y=np.meshgrid(g,-g);X=X/R;Y=Y/R           # 1 = limb
r=np.hypot(X,Y)
s=np.sqrt(1/(1-1/D**2)-1)                      # tan of the limb angle
dx,dy=X*s,Y*s;L=np.sqrt(dx*dx+dy*dy+1);dx/=L;dy/=L;dz=-1/L
b=D*dz;disc=b*b-(D*D-1);hit=disc>0
t=-b-np.sqrt(np.maximum(disc,0));px,py,pz=dx*t,dy*t,D+dz*t
n=np.sqrt(px*px+py*py+pz*pz);px/=n;py/=n;pz/=n
def rot(a,b,th):c,s_=np.cos(th),np.sin(th);return a*c-b*s_,a*s_+b*c
def world(x,y,z):
    x,y=rot(x,y,np.radians(-17));y,z=rot(y,z,np.radians(3));return x,y,z
wx,wy,wz=world(px,py,pz);lat=np.arcsin(np.clip(wy,-1,1));lon=np.arctan2(wx,wz)+np.radians(-76)
u=(lon/(2*np.pi)+.5)%1;v=.5-lat/np.pi
c=bil(col,u,v)
# relief: slope east and north, from heights in metres
Rm=3389500.;Hh,Ww=dem.shape;cl=np.maximum(np.cos((.5-(np.arange(Hh)+.5)/Hh)*np.pi),.08)[:,None]
ge=(np.roll(dem,-1,1)-np.roll(dem,1,1))/(2*2*np.pi*Rm/Ww*cl);gn=-np.gradient(dem,axis=0)/(np.pi*Rm/Hh)
E,Nn=bil(ge,u,v)*8.5,bil(gn,u,v)*8.5
h=bil(dem,u,v)
sl,cl_=np.sin(lat),np.cos(lat);so,co=wx/np.maximum(cl_,1e-4),wz/np.maximum(cl_,1e-4)
ex,ey,ez=co,0*co,-so;nx_,ny_,nz_=-sl*so,cl_,-sl*co
nx=wx-E*ex-Nn*nx_;ny=wy-E*ey-Nn*ny_;nz=wz-E*ez-Nn*nz_;m=np.sqrt(nx*nx+ny*ny+nz*nz);nx/=m;ny/=m;nz/=m
S_=np.array([-.80,.24,.55]);S_/=np.linalg.norm(S_);sw=world(*S_)
base=px*S_[0]+py*S_[1]+pz*S_[2];lit=nx*sw[0]+ny*sw[1]+nz*sw[2]
sm=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1))
day=np.clip(lit,0,None)*sm(-.06,.16,base)
# grade: Viking filters read too red. Towards butterscotch, basalt and dust.
lum=(c@np.array([.35,.45,.2],np.float32))[...,None]
lm=c.mean(-1,keepdims=True);w=np.clip((c[...,2:]/np.maximum(c[...,:1],.02)-.62)/.35,0,1);c=c*(1-w)+w*lm*np.array([1.22,.96,.80],np.float32);c=lum+(c-lum)*.95;c=np.clip(c,0,1)**2.15*np.array([2.05,2.02,1.62],np.float32)
f=(day**.95)[...,None]*1.62
dusk=(1-sm(.12,.62,base))[...,None]
rgb=c*f*np.array([1.,.965,.9])*(1-dusk*np.array([-.08,.27,.10]))
# ice clouds in the lee of the volcanoes and along the evening side
def fbm(x,y,z,o=6):
    a=0;amp=.5
    G=rs.random((o,32,32,32)).astype(np.float32)
    for i in range(o):
        k=2.02**i;q=[(w*k*3.1+i*7.3)%32 for w in(x,y,z)];i0=[np.floor(w).astype(int)%32 for w in q];fr=[w-np.floor(w) for w in q];fr=[w*w*(3-2*w) for w in fr]
        s_=0
        for a0 in(0,1):
            for b0 in(0,1):
                for c0 in(0,1):
                    s_=s_+G[i][(i0[0]+a0)%32,(i0[1]+b0)%32,(i0[2]+c0)%32]*(fr[0] if a0 else 1-fr[0])*(fr[1] if b0 else 1-fr[1])*(fr[2] if c0 else 1-fr[2])
        a=a+amp*s_;amp*=.52
    return a
q=fbm(wx,wy*2.4,wz,4)-.5;cn=fbm(wx+q*.5,wy*1.9+q*.3,wz+q*.4,7)
high=sm(3500,12500,bil(dem,(u+.004)%1,v))
cloud=np.clip(sm(.54,.80,cn+.17*high)*(.26+.56*high)+sm(.60,.95,cn+.16*sm(.45,.75,np.abs(lat)))*.4,0,.72)*sm(-.05,.35,base)
rgb=rgb*(1-cloud[...,None])+cloud[...,None]*np.array([.93,.95,1.0])*(np.clip(base,0,1)**.8)[...,None]*1.12
# air: dust haze towards the limb, bluer where the sun is low
mu=np.clip(pz*0+(-(px*dx+py*dy+pz*dz)),0,1);haze=(1-mu)**3.1
dl=sm(-.18,.6,base)
dl=sm(-.02,.75,base)
hc=np.array([1.0,.66,.50])*dl[...,None]+np.array([.40,.40,.62])*(sm(-.12,.1,base)*(1-sm(.1,.5,base)))[...,None]*.38
rgb=rgb*(1-.55*haze[...,None])+hc*haze[...,None]*.72
rgb+=np.array([.0035,.0018,.0042])*(1-dl[...,None])
# outside the disc: thin air, pale blue over peach
ang=np.arctan2(Y,X);lx,ly=np.cos(ang),np.sin(ang);bl=lx*S_[0]+ly*S_[1]+.18*S_[2];dlo=sm(-.35,.55,bl)
o=np.clip(r-1,0,None)
glow=np.exp(-o/.0052)[...,None]*np.array([.86,.80,.80])*.9+np.exp(-o/.016)[...,None]*np.array([.40,.56,.92])*.42+np.exp(-o/.05)[...,None]*np.array([.75,.40,.28])*.07
glow=glow*dlo[...,None]
edge=np.clip((1-r)*N*R/2/1.2+.5,0,1)[...,None]
rgb=np.where(hit[...,None],rgb,0)*edge+glow*(1-edge)
alpha=np.maximum(edge[...,0],np.clip(glow.max(-1),0,1))
x=rgb
x=1-np.exp(-x*1.34)                              # shoulder
x=np.clip(x,0,1)**(1/2.2)
x=np.clip(x+(x-.5)*.10,0,1)
x+=(rs.random(x.shape)-.5)/255
pm=x                                              # already over black: premultiplied
Image.fromarray((np.clip(np.dstack([pm,alpha]),0,1)*255+.5).astype(np.uint8),'RGBA').save(out)
