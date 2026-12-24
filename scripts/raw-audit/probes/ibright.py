import struct, sys, zipfile, glob, os
D = sys.argv[1]
TY = {1:1,2:1,3:2,4:4,5:8,6:1,7:1,8:2,9:4,10:8,11:4,12:8,16:8}
def ifds(f):
    d = open(f,'rb')
    h = d.read(8); bo = '<' if h[:2]==b'II' else '>'
    off = struct.unpack(bo+'I',h[4:8])[0]; out=[]
    while off:
        d.seek(off); n = struct.unpack(bo+'H',d.read(2))[0]
        tags={}
        for i in range(n):
            t,ty,c,v = struct.unpack(bo+'HHI4s',d.read(12))
            sz = TY.get(ty,1)*c
            if sz<=4: raw=v[:sz]
            else:
                p=d.tell(); d.seek(struct.unpack(bo+'I',v)[0]); raw=d.read(min(sz,4000)); d.seek(p)
            if ty==2: val=raw.rstrip(b'\0').decode('latin1')
            elif ty==3: val=struct.unpack(bo+'%dH'%min(c,8),raw[:2*min(c,8)])
            elif ty==4: val=struct.unpack(bo+'%dI'%min(c,8),raw[:4*min(c,8)])
            elif ty==5: val=struct.unpack(bo+'%dI'%min(2*c,4),raw[:4*min(2*c,4)])
            else: val=raw[:40]
            tags[t]=(ty,c,val)
        off = struct.unpack(bo+'I',d.read(4))[0]; out.append(tags)
    return out
for f in sorted(glob.glob(D+'/*.tif')):
    print('==',os.path.basename(f))
    for i,t in enumerate(ifds(f)):
        print(' IFD',i)
        for k,(ty,c,v) in sorted(t.items()):
            s=str(v)
            print('   ',k,ty,c,s[:1500])
z = zipfile.ZipFile(glob.glob(D+'/*.g2i')[0])
for i in z.infolist(): print(i.filename,i.file_size)
