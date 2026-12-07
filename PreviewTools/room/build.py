# Puts room.js into our local copy of the preview room. Usage: build.py <room without the script> <output room> [splat dir]
import struct,sys,os,shutil,json,hashlib,base64
import io,numpy as np
from PIL import Image
HERE=os.path.dirname(os.path.abspath(__file__)); PROJ=os.path.dirname(os.path.dirname(HERE))
SRC,DST=[os.path.abspath(a) for a in sys.argv[1:3]]
SPLAT_DIR=os.path.abspath(sys.argv[3]) if len(sys.argv)>3 else None  # optional: a Gaussian-splat room (room.gs, prefab.scn, place.json)
assert DST.startswith(PROJ+"/QuestSim/PreviewRoom/") and SRC!=DST and not os.path.exists(SRC+"/roomscript")
if os.path.exists(DST): shutil.rmtree(DST)  # only ever our own copy
shutil.copytree(SRC,DST)
# The room's surfaces come with the lamps' light painted in; take it out so room.js can light the room live.
import glob, delight as DL
LIT=[]
for f in sorted(glob.glob(DST+'/*/*/Data/*')):
    n=os.path.basename(f)
    if not (n.startswith('polySurface') or n.startswith('children3Shape')): continue
    im=Image.open(f); arr=np.asarray(im.convert('RGB')).astype(np.float32)/255; out=DL.U(DL.delight(arr))
    if im.mode=='RGBA': out.putalpha(im.getchannel('A'))
    out.save(f, format=im.format or ('PNG' if f.lower().endswith('.png') else 'JPEG'), **({'quality':92} if (im.format or '').upper()=='JPEG' else {})); LIT.append(os.path.relpath(f,DST))
print('de-lit',len(LIT),'surfaces')
d=open(SRC+'/scene.scn','rb').read()
base=struct.unpack_from('<I',d,4)[0]; n=struct.unpack_from('<I',d,0x48)[0]; p=0x4c; st=[None]
for i in range(n):
    l=struct.unpack_from('<I',d,p)[0]; p+=4; st.append(d[p:p+l]); p+=l
ix={s:i for i,s in enumerate(st) if s is not None}
def S(s):
    s=s.encode()
    if s not in ix: ix[s]=len(st); st.append(s)
    return ix[s]
K=lambda k:0 if k is None else S(k)
def raw(t,k,b): return struct.pack('<HII',t,K(k),len(b))+b
s=lambda k,v: raw(24,k,struct.pack('<I',S(v)))
b=lambda k,v: raw(1,k,bytes([v]))
u=lambda k,v: raw(6,k,struct.pack('<I',v)); i4=lambda k,v: raw(2,k,struct.pack('<i',v))
o=lambda k,*c: struct.pack('<HII',14,K(k),0)+b''.join(c)+b'\0\0'
# locate the end of the top-level containers
q=p; depth=0; ends={}; starts={}; cur=None
while q+2<=base:
    t=struct.unpack_from('<H',d,q)[0]; at=q; q+=2
    if t==0:
        depth-=1
        if depth==0: ends[cur]=at
        continue
    k,l=struct.unpack_from('<II',d,q); q+=8
    if t==15: q+=4
    elif t==14:
        if depth==0: cur=st[k].decode(); 
        depth+=1
    else: q+=l
def glb(n):
    d=open(PROJ+'/Assets/Preview/'+n+'.glb','rb').read(); jl=struct.unpack_from('<I',d,12)[0]; j=json.loads(d[20:20+jl]); B=d[28+jl:]
    bv=lambda i:B[j['bufferViews'][i]['byteOffset']:][:j['bufferViews'][i]['byteLength']]
    P=np.frombuffer(bv(0),'<f4').reshape(-1,3)*100; N=np.frombuffer(bv(1),'<f4').reshape(-1,3); T=np.frombuffer(bv(2),'<f4').reshape(-1,2); I=np.frombuffer(bv(3),'<u4')
    assert len(P)<65536
    return np.c_[P,N,T[:,0],1-T[:,1]].astype('<f4').tobytes(),I.astype('<u2').tobytes(),bv(4)
E=lambda x:base64.b64encode(x).decode()
DATA={'things':{}}
for k,n,g in (('package','PropPackage',1.3),('dish','PropMaroni',1.2),('served','PropDishServed',1.2),('plate','PropMaroni',1.1)):
    v,i,t=glb(n); DATA['things'][k]={'v':E(v),'i':E(i),'tex':E(t),'gain':g}; print(n,len(v)//32,len(i)//6)
DATA['ovenGlow']=E(open(PROJ+'/Assets/Preview/OvenGlow.png','rb').read())
JS='var DATA = '+json.dumps(DATA)+'\n'+open(HERE+'/room.js').read(); JP='roomscript/room.js'
os.makedirs(DST+'/roomscript'); open(DST+'/'+JP,'w').write(JS)
A='1111111111111111111:2222222222222222222'
asset=o(None,b('isLazyAsset',0),s('uid',A),s('type','Asset.ScriptAsset'),s('name','RoomScript'),
  o('provider',s('type','Provider.FileScriptProvider'),o('fileinfo',s('path',JP),u('location',0)),s('filename',JP),u('fileLocation',0)))
ref=lambda k:o(k,s('uid',A))
f3=lambda k,*v: raw(8,k,struct.pack('<3f',*v))
comp=o(None,s('uid','1111111111111111112:2222222222222222223'),s('type','Component.ScriptComponent'),s('name','RoomScript'),b('isenabled',1),b('isInternal',0),i4('updatepriority',0),
  *[ref(k) for k in ('script','scriptasset','scriptAsset','asset','scriptAssetV2','scriptfile','Script')])
so=o(None,s('uid','1111111111111111113:2222222222222222224'),s('type','SceneObject'),raw(17,'layerV2',struct.pack('<Q',1)),s('name','RoomScriptHost'),f3('position',0,0,0),raw(12,'rotation',struct.pack('<4f',0,0,0,1)),f3('scale',1,1,1),b('segmentScaleCompensate',0),b('isuserenabled',1),o('components',comp))
ins=[(ends['assets'],asset),(ends['sceneobjects'],so)]
# Optional Gaussian-splat room (QuestSim/PreviewRoomBase/Splat): room.gs + prefab.scn come from Lens Studio's runtime-bundle export.
SPL=SPLAT_DIR; GS=None
if SPL:
    import scn as SC, math
    PL=json.load(open(SPL+'/place.json')); GF=[f for f in ('room.gsaf','room.gs') if os.path.exists(SPL+'/'+f)][0]; GP='splatroom/Data/'+GF; GS=GP
    os.makedirs(DST+'/splatroom/Data'); shutil.copy(SPL+'/'+GF,DST+'/'+GP)
    pr,_=SC.parse(SPL+'/prefab.scn'); pa=dict(dict(pr)['assets'][0][1]); XF=pa['assetTransform'][1]
    pd=open(SPL+'/prefab.scn','rb').read(); off,ln=dict(dict(pr)['asset'])['data'][1]; blob=pd[off:off+ln]  # the prefab's object, a nested scene document
    tmp=DST+'/splatroom/obj.scn'; open(tmp,'wb').write(blob); obj,_=SC.parse(tmp); os.remove(tmp)
    GA='3333333333333333333:4444444444444444444'
    def enc(k,v):
        if isinstance(v,list): return o(k,*[enc(kk,vv) for kk,vv in v])
        t,val=v
        if t==24: return s(k,val)
        if t==1: return b(k,1 if val else 0)
        if t==2 and isinstance(val,int): return i4(k,val)
        if t==6 and isinstance(val,int): return u(k,val)
        return raw(t,k,val)
    sasset=o(None,b('isLazyAsset',0),s('uid',GA),s('type','Asset.GaussianSplattingAsset'),s('name','SplatRoom'),
      o('provider',s('type','Provider.BinFileProvider'),s('filename',GP),o('fileinfo',s('path',GP),u('location',0))),raw(11,'assetTransform',XF))
    at=PL['at']; yw=math.radians(PL.get('yaw',0))/2; sc=PL.get('scale',100)
    def fix(kv):
        out=[]
        for k,v in kv:
            if k=='uid' and isinstance(v,tuple) and v[1]==pa['uid'][1]: v=(24,GA)
            elif k=='name' and v==(24,'Preview Splat Room'): v=(24,'SplatRoom')
            elif k=='position': v=(8,struct.pack('<3f',at[0]+42.25,at[1]+135,at[2]+204.73219))
            elif k=='rotation': v=(12,struct.pack('<4f',0,math.sin(yw),0,math.cos(yw)))
            elif k=='scale': v=(8,struct.pack('<3f',sc,sc,sc))
            elif isinstance(v,list): v=fix(v)
            out.append((k,v))
        return out
    obj=fix(obj)
    sso=o(None,*[enc(k,v) for k,v in obj])
    ins+=[(ends['assets'],sasset),(ends['sceneobjects'],sso)]
    print('splat room added at',at,'scale',sc)
ins=sorted(ins,key=lambda x:x[0],reverse=True)
body=d[p:base]
for at,x in ins: at-=p; body=body[:at]+x+body[at:]
tab=struct.pack('<I',len(st)-1)+b''.join(struct.pack('<I',len(x))+x for x in st[1:])
hd=bytearray(d[:0x48]); nb=0x48+len(tab)+len(body); struct.pack_into('<I',hd,4,nb)
open(DST+'/scene.scn','wb').write(bytes(hd)+tab+body+d[base:])
c=json.load(open(DST+'/checksum.json')); h=lambda k:base64.b64encode(hashlib.md5(open(DST+'/'+k,'rb').read()).digest()).decode()
c['scene.scn']=h('scene.scn'); c[JP]=h(JP)
if GS: c[GS]=h(GS)
for k in LIT:
    if k in c: c[k]=h(k)
json.dump(c,open(DST+'/checksum.json','w'),indent=4)
import scn; r,_=scn.parse(DST+'/scene.scn'); t=dict(r); print(len(t['assets']),len(t['sceneobjects']),str(t['sceneobjects'][-1])[:200])
