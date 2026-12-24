import sys, os, io, re, json, hashlib, struct, zipfile
import xml.etree.ElementTree as ET
ROOT = sys.argv[1]; OUT = sys.argv[2]
TAGN = {256:'ImageWidth',257:'ImageLength',258:'BitsPerSample',259:'Compression',262:'Photometric',270:'ImageDescription',
 271:'Make',272:'Model',273:'StripOffsets',274:'Orientation',277:'SamplesPerPixel',278:'RowsPerStrip',279:'StripByteCounts',
 282:'XResolution',283:'YResolution',284:'PlanarConfig',296:'ResolutionUnit',305:'Software',306:'DateTime',315:'Artist',
 317:'Predictor',322:'TileWidth',323:'TileLength',339:'SampleFormat',33445:'MD_FileTag',33446:'MD_ScalePixel',
 33447:'MD_ColorTable',33448:'MD_LabName',33449:'MD_SampleInfo',33450:'MD_PrepDate',33451:'MD_PrepTime',33452:'MD_FileUnits',
 34665:'ExifIFD',50341:'PrintIM'}
TS = {1:('B',1),2:('s',1),3:('H',2),4:('I',4),5:('II',8),6:('b',1),7:('B',1),8:('h',2),9:('i',4),10:('ii',8),11:('f',4),12:('d',8),16:('Q',8),17:('q',8),18:('Q',8)}
def sha(b): return hashlib.sha256(b).hexdigest()

def parse_tiff(b):
    if b[:4] not in (b'II*\x00',b'MM\x00*',b'II+\x00',b'MM\x00+'): return None
    e = '<' if b[:2]==b'II' else '>'
    big = b[2:4] in (b'+\x00', b'\x00+')
    try:
        if big: off = struct.unpack(e+'Q', b[8:16])[0]
        else: off = struct.unpack(e+'I', b[4:8])[0]
    except Exception: return None
    ifds=[]; seen=set()
    while off and off not in seen and len(ifds)<64 and off < len(b):
        seen.add(off)
        try:
            if big:
                n = struct.unpack(e+'Q', b[off:off+8])[0]; p=off+8; es=20
            else:
                n = struct.unpack(e+'H', b[off:off+2])[0]; p=off+2; es=12
            tags={}
            for i in range(n):
                ent=b[p+i*es:p+(i+1)*es]
                if big: tag,typ,cnt=struct.unpack(e+'HHQ',ent[:12]); vf=ent[12:20]; inl=8
                else: tag,typ,cnt=struct.unpack(e+'HHI',ent[:8]); vf=ent[8:12]; inl=4
                if typ not in TS: tags[tag]=('?type%d'%typ,cnt); continue
                fmt,sz=TS[typ]; tot=sz*cnt
                if tot<=inl: raw=vf[:tot]
                else:
                    vo=struct.unpack(e+('Q' if big else 'I'),vf[:(8 if big else 4)])[0]; raw=b[vo:vo+min(tot,200000)]
                if typ==2: val=raw.split(b'\x00')[0].decode('latin-1')[:600]
                elif typ in (1,7): val=raw[:64].hex() if cnt>8 else list(raw[:cnt])
                else:
                    m=len(fmt) if typ in (5,10) else 1
                    k=min(cnt*m, len(raw)//(sz//m))
                    vals=list(struct.unpack(e+fmt[0]*k,raw[:k*(sz//m)])) if typ not in (5,10) else list(struct.unpack(e+fmt[0]*k,raw[:k*4]))
                    val = vals[:8] if cnt>8 else vals
                    if len(val)==1: val=val[0]
                tags[tag]=val
            ifds.append({ (TAGN.get(t,str(t))):v for t,v in tags.items() if t not in (273,279,324,325) })
            q=p+n*es
            off=struct.unpack(e+('Q' if big else 'I'), b[q:q+(8 if big else 4)])[0]
        except Exception as ex:
            ifds.append({'_error':str(ex)}); break
    return {'endian':'little' if e=='<' else 'big','bigtiff':big,'ifd_count':len(ifds),'ifds':ifds[:6]}

KEYRE = re.compile(r'size|endian|max|exposure|gain|bin|serial|phys|pix|bit|width|height|channel|light|filter|flat|instrument|device|model|date|time|name|software|imager|application|version|bytes|type|dye|label|resol|unit|offset|invert|dynamic',re.I)
def parse_mime(b, boundary=None, depth=0):
    if boundary is None:
        hdr_end = b.find(b'\r\n\r\n'); top = b[:hdr_end].decode('latin-1')
        bm = re.search(r'boundary="([^"]+)"', top); boundary = bm.group(1) if bm else None
    else: top=''
    res={'top_header':top,'parts':[]}
    if not boundary: return res
    bd = ('--'+boundary).encode()
    p = b.find(bd)
    while p>=0 and p < len(b):
        p2 = p+len(bd)
        if b[p2:p2+2]==b'--': res['terminator_at']=p; break
        he = b.find(b'\r\n\r\n', p2)
        if he<0: break
        heads = b[p2:he].decode('latin-1').strip()
        hd = dict(l.split(': ',1) for l in heads.split('\r\n') if ': ' in l)
        cl = int(hd.get('Content-Length','-1'))
        body_start=he+4
        if cl>=0: body=b[body_start:body_start+cl]; nxt=b.find(bd, body_start+cl)
        else:
            nxt=b.find(b'\r\n'+bd, body_start); body=b[body_start:nxt]; 
        part={'depth':depth,'content_type':hd.get('Content-Type'),'description':hd.get('Content-Description'),'content_length':cl,'actual_len':len(body),'rank':hd.get('X-EntityRank'),'headers':hd,'offset':body_start}
        if 'xml' in (hd.get('Content-Type') or ''):
            try:
                root=ET.fromstring(body.decode('utf8','replace').replace('<!DOCTYPE XML>',''))
                els={}
                for el in root.iter():
                    if KEYRE.search(el.tag) and len(list(el))==0:
                        t=(el.text or '').strip()
                        if len(t)<120: els.setdefault(el.tag,[]).append(t)
                    for a,v in el.attrib.items():
                        els.setdefault(el.tag+'@'+a,[]).append(v[:80])
                part['xml_root']=root.tag
                part['top_level_children']=sorted({c.tag for c in root})
                part['interesting']={k:(v[:4] if len(set(v))>1 else v[:1]) for k,v in list(els.items())[:400]}
                part['xml_text']=body.decode('utf8','replace') if len(body)<30000 else None
                part['all_tags']=sorted({el.tag for el in root.iter()})[:300]
            except Exception as ex: part['xml_error']=str(ex)
        else:
            part['first_bytes_hex']=body[:16].hex()
            part['body_bytes']=body  # stripped before json
        res['parts'].append(part)
        ct=hd.get('Content-Type') or ''
        cb=re.search(r'boundary="([^"]+)"',ct)
        if ct.startswith('multipart') and cb:
            sub=parse_mime(body,cb.group(1),depth+1); part['children']=len(sub['parts']); part.pop('body_bytes',None); res['parts'].extend(sub['parts'])
        if nxt<0: break
        p = nxt+ (2 if b[nxt:nxt+2]==b'\r\n' else 0)
    return res

def find_first(parts, tagname):
    for p in parts:
        ip=p.get('interesting',{})
        for k,v in ip.items():
            if k==tagname or k.endswith('.'+tagname): return v
    return None

def analyse(name, b, ext_hint=None):
    r={'name':name,'size':len(b),'sha256':sha(b)}
    ext=os.path.splitext(name)[1].lower()
    h=b[:16]
    if b.startswith(b'MIME-Version'):
        mi=parse_mime(b)
        r['detected']='Bio-Rad Image Lab '+('.mscn (multichannel)' if ext=='.mscn' else '.scn')
        r['mime_top']=mi['top_header']
        gen=re.search(r'Generated by ([^)]*)',mi['top_header']); r['software']=gen.group(1) if gen else None
        parts=[]
        for p in mi['parts']:
            body=p.pop('body_bytes',None)
            if body is not None and len(body)>0:
                import array
                p['sha256']=sha(body)
            parts.append(p)
        r['mime_parts']=[{k:v for k,v in p.items() if k not in('interesting','all_tags','xml_text','headers')} for p in parts]
        r['xml_parts_detail']=[{'description':p.get('description'),'top_level_children':p.get('top_level_children'),'interesting':p.get('interesting'),'xml_text':p.get('xml_text')} for p in parts if 'xml_root' in p]
        r['octet_parts']=[{'description':p.get('description'),'len':p['actual_len'],'declared':p['content_length'],'headers':p['headers']} for p in parts if 'xml_root' not in p and 'xml_error' not in p]
        r['xml_errors']=[p.get('xml_error') for p in parts if p.get('xml_error')]
        return r
    if b[:4] in (b'II*\x00',b'MM\x00*',b'II+\x00',b'MM\x00+'):
        t=parse_tiff(b); r['tiff']=t
        i0=t['ifds'][0] if t and t['ifds'] else {}
        if 'MD_FileTag' in i0 or 'MD_ScalePixel' in i0: r['detected']='Molecular Dynamics Typhoon/Storm .gel (TIFF with MD tags)'
        else: r['detected']='TIFF'
        return r
    if b[:2]==b'PK':
        r['detected']='zip'; return r
    if b[:14]==b'FLA_IMAGE_FILE':
        L=b.decode('latin-1').replace('\r','').split('\n')
        r['detected']='Typhoon/FLA .inf (FLA_IMAGE_FILE text header for a headerless .img)'
        r['fla']={'image_name':L[1],'pixel_x_um':L[3],'pixel_y_um':L[4],'bits':L[5],'width':L[6],'height':L[7],'date':L[10] if len(L)>10 else None,'instrument':L[12] if len(L)>12 else None,
                  'kv':{l[2:].split('=',1)[0]:l.split('=',1)[1] for l in L if l[:2] in ('S,','H,') and '=' in l}}
        return r
    if b[:2]==b'BM' and len(b)>54:
        r['detected']='BMP'; r['bmp']={'w':int.from_bytes(b[18:22],'little'),'h':int.from_bytes(b[22:26],'little'),'bpp':int.from_bytes(b[28:30],'little')}; return r
    if b[:4]==b'%PDF': r['detected']='PDF'; return r
    if b[:8]==b'\xff\xd8\xff\xe0\x00\x10JFIF'[:8] or b[:3]==b'\xff\xd8\xff': r['detected']='JPEG'; return r
    if b[:4]==b'\x89PNG': r['detected']='PNG'; return r
    try:
        txt=b[:200000].decode('utf8') if len(b)<300000 else None
    except Exception: txt=None
    if txt is not None:
        if txt.startswith('LI-COR LI2D'): r['detected']='LI-COR LI2D (.l2d)'
        elif 'ImageNames=' in txt or 'ScanChannels=' in txt: r['detected']='Old LI-COR Odyssey scan .scn (key=value text)'
        else: r['detected']='text'
        r['text']=txt if len(txt)<(30000 if name.lower().endswith(('_acq.txt','_west.txt','readme.txt')) else 3500) else None
        if r['text'] is None:
            kv=[l.split('=',1)[0].strip() for l in txt.splitlines() if '=' in l]
            r['text_keys']=kv[:80]; r['text_head']=txt[:600]
        return r
    r['detected']='unknown'; r['head_hex']=h.hex(); r['head_ascii']=re.sub(rb'[^\x20-\x7e]',b'.',b[:64]).decode()
    return r


def compact(e):
    if e.get('detected','').startswith('Bio-Rad'):
        ims=[]
        for x in e.get('xml_parts_detail',[]):
            if x['description']=='ImageHeader' and x.get('xml_text'):
                t=x['xml_text']; sp=re.search(r'<size_pix[^>]*>',t).group(0); ims.append({'size_pix':sp,'zero_is':re.search(r'zero_is="(\w+)"',t).group(1) if 'zero_is' in t else None,'attrs':dict(re.findall(r'<(\w+) [^>]*?value="([^"]*)"',t))})
        return {'name':e['name'],'size':e['size'],'is_dir':False,'sha256':e['sha256'],'detected':e['detected'],'software':e.get('software'),'images':ims,'n_parts':len(e['mime_parts'])}
    if e.get('tiff'):
        return {k:v for k,v in e.items() if k!='tiff'} | {'tiff':{'endian':e['tiff']['endian'],'ifd_count':e['tiff']['ifd_count'],'ifds':e['tiff']['ifds'][:1]}}
    return {k:v for k,v in e.items() if k not in('text','text_head')}
def do_zip(b,depth):
    z=zipfile.ZipFile(b if not isinstance(b,(bytes,bytearray)) else io.BytesIO(b)); infos=z.infolist(); tot=sum(i.file_size for i in infos); ents=[]
    bomb = tot>2_000_000_000
    for i in infos:
        e={'name':i.filename,'size':i.file_size,'compressed':i.compress_size,'is_dir':i.is_dir()}
        if i.filename.startswith('__MACOSX/') or i.filename.endswith('.DS_Store'): e['junk']=True; ents.append(e); continue
        if not i.is_dir() and not bomb and ('..' not in i.filename.split('/')) and i.file_size<400_000_000:
            if i.flag_bits & 1:
                e['encrypted']=True; e['detected']='encrypted zip entry (not read, no password tried)'; ents.append(e); continue
            d=z.read(i); a=analyse(i.filename,d); a.pop('name'); e.update(a)
            if len(infos)>200: e=compact(e)
            if a['detected']=='zip' and depth<2:
                e['zip_entries'],e['zip_total_uncompressed']=do_zip(d,depth+1)
        ents.append(e)
    return ents,tot

files=[]
for dp,dn,fn in os.walk(ROOT):
    for f in sorted(fn):
        files.append(os.path.join(dp,f))
out=[]
for fp in sorted(files):
    rel=os.path.relpath(fp,ROOT).replace('\\','/')
    big=os.path.getsize(fp)>200_000_000
    b=b'' if big else open(fp,'rb').read()
    r=analyse(rel,b) if not big else {'name':rel,'size':os.path.getsize(fp),'sha256':hashlib.sha256(open(fp,'rb').read()).hexdigest(),'detected':'zip'}
    r['path']=rel
    if r['detected']=='zip':
        r['zip_entries'],r['zip_total_uncompressed']=do_zip(b if not big else fp,0)
    out.append(r)
json.dump(out,open(OUT,'w'),indent=1,default=str)
print(len(out),'files analysed')
