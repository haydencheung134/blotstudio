"""Builds inventory.json + INVENTORY.md from the raw.json produced by audit.py.
usage: python -I build.py raw.json OUT_DIR   (reads/writes data only; never executes anything from the examples)"""
import sys, json, re, os, collections
import xml.etree.ElementTree as ET

raw = json.load(open(sys.argv[1])); OUT = sys.argv[2]
raw = [r for r in raw if r['path'] not in ('INVENTORY.md', 'inventory.json', 'README.md')]

# ---------------------------------------------------------------- helpers
def kv(t):
    return dict(l.split('=', 1) for l in (t or '').splitlines() if '=' in l and not l.startswith('#'))

def tiff_summary(t):
    if not t: return None
    i = t['ifds'][0]
    pyr = [f"{x.get('ImageWidth')}x{x.get('ImageLength')}" for x in t['ifds'][1:]]
    return {
        'width': i.get('ImageWidth'), 'height': i.get('ImageLength'),
        'BitsPerSample': i.get('BitsPerSample'), 'SampleFormat': i.get('SampleFormat', 1),
        'SamplesPerPixel': i.get('SamplesPerPixel'), 'Compression': i.get('Compression'),
        'Photometric': i.get('Photometric'),
        'tiled': (i.get('TileWidth'), i.get('TileLength')) if i.get('TileWidth') else None,
        'ifd_count': t['ifd_count'], 'reduced_res_ifds': pyr,
        'Make': i.get('Make'), 'Model': i.get('Model'), 'Software': i.get('Software'),
        'DateTime': i.get('DateTime'), 'Artist': i.get('Artist'),
        'DocumentName(269)': i.get('269'), 'ImageDescription': (i.get('ImageDescription') or '')[:200] or None,
        'endian': t['endian'], 'bigtiff': t['bigtiff'],
    }

def biorad(r):
    o = {'software_generated_by': r.get('software'), 'mime_parts': [], 'image_data_parts': []}
    o['mime_parts'] = [{'depth': p['depth'], 'description': p['description'], 'content_type': p['content_type'].split(';')[0],
                        'declared_length': p['content_length'], 'actual_length': p['actual_len']} for p in r['mime_parts']]
    imgs = []
    for x in r['xml_parts_detail']:
        t = x['xml_text']
        if not t: continue
        root = ET.fromstring(t.replace('<!DOCTYPE XML>', ''))
        d = x['description']
        if d == 'ItemHeaderTag':
            o['name'] = (root.findtext('name')); o['user'] = root.findtext('user'); o['scan_id'] = root.findtext('scan_id')
            o['channel_count'] = root.findtext('channel_count')
            a = root.find('FileAuthoringInfo')
            if a is not None: o['authoring'] = {c.tag: c.text for c in a if c.tag in ('version', 'applicationName', 'gitSha')}
        elif d == 'ItemProtocolSettingsTag':
            a = root.find('.//application')
            p = {c.tag: c.text for c in a} if a is not None else {}
            o['protocol'] = {'application_name': p.get('application_name'), 'binning': p.get('application_binning'),
                             'gain': p.get('application_gain'), 'invertData': p.get('application_invertData'),
                             'blackIsZero': p.get('application_blackIsZero'), 'lightSource': p.get('application_lightSource'),
                             'filter': p.get('application_filter'), 'avg_count': p.get('application_avg_count'),
                             'imager_type': root.findtext('.//imager_type'), 'exposure_time_ms_field': root.findtext('.//exposure_time'),
                             'scan_resolution': root.findtext('.//scan_resolution'), 'standard_name': root.findtext('.//standard_name')}
        elif d == 'ImageHeader':
            sp = root.find('size_pix'); sm = root.find('size_mm'); sc = root.find('scanner'); im = root.find('image')
            at = root.find('scan_attributes')
            attrs = {e.tag: e.get('value') for e in at} if at is not None else {}
            imgs.append({
                'width': int(sp.get('width')), 'height': int(sp.get('height')),
                'org_width': int(root.find('org_size_pix').get('width')) if root.find('org_size_pix') is not None else None,
                'endian': root.findtext('endian'), 'units': root.findtext('units'),
                'size_mm': {k: sm.get(k) for k in ('width', 'height', 'known')} if sm is not None else None,
                'max_value': sc.get('max_value') if sc is not None else None, 'data_ceiling': sc.get('data_ceiling') if sc is not None else None,
                'zero_is': im.get('zero_is') if im is not None else None, 'creation_date_epoch': root.findtext('creation_date'),
                'scan_attributes': attrs})
    octets = [p for p in r['mime_parts'] if p['description'] == 'ImageData']
    for k, im in enumerate(imgs):
        if k < len(octets):
            im['image_data_bytes'] = octets[k]['actual_len']
            im['bytes_per_pixel_check'] = octets[k]['actual_len'] / (im['width'] * im['height'])
    o['images'] = imgs
    o['xml_names_of_interest'] = {
        'size_pixels': 'ImageHeader/size_pix@width,@height (+ org_size_pix)', 'physical_size': 'ImageHeader/size_mm@width,@height,@known',
        'endianness': 'ImageHeader/endian', 'max_value': 'ImageHeader/scanner@max_value,@data_ceiling', 'polarity': 'ImageHeader/image@zero_is',
        'units': 'ImageHeader/units', 'exposure_serial_date': 'ImageHeader/scan_attributes/{exposure_time,serial_number,image_date,imager,software_version,application,excitation_source,emission_filter,binning,flat_field}@value',
        'gain_binning_invert': 'ItemProtocolSettingsTag/protocol_settings/application/{application_gain,application_binning,application_invertData,application_blackIsZero,application_lightSource,application_filter}'}
    return o

def biorad_row(b):
    ims = b['images']
    dims = ' + '.join(f"{i['width']}x{i['height']}" for i in ims)
    ex = ' / '.join(f"{i['scan_attributes'].get('application')} {i['scan_attributes'].get('exposure_time')}s"
                    + (f" bin {i['scan_attributes'].get('binning')}" if i['scan_attributes'].get('binning') else '') for i in ims)
    inst = ims[0]['scan_attributes']
    return dims, ex, inst

# ---------------------------------------------------------------- licence / source mapping
SRC = {}
def src(prefix, **kw): SRC[prefix] = kw
src('bio-rad/scn/figshare-4516847', source='Figshare 4516847 "Fig. S2E"', licence='CC BY 4.0', url='https://figshare.com/articles/dataset/Fig_S2E/4516847', brief_item=2)
src('_duplicates/figshare-4516847', source='Figshare 4516847 "Fig. S2E" (loose duplicate of zip member)', licence='CC BY 4.0', url='https://figshare.com/articles/dataset/Fig_S2E/4516847', brief_item=2)
src('bio-rad/scn/zenodo-13882568', source='Zenodo 13882568', licence='CC BY 4.0 (per brief; not re-verified)', url='https://zenodo.org/records/13882568', brief_item=3)
src('bio-rad/mscn/zenodo-13882568', source='Zenodo 13882568', licence='CC BY 4.0 (per brief; not re-verified)', url='https://zenodo.org/records/13882568', brief_item=3)
src('bio-rad/scn/zenodo-7581530', source='Zenodo 7581530 "Fig.2- WB and 2D-rawdata"', licence='CC BY 4.0 (per brief; not re-verified)', url='https://zenodo.org/records/7581530', brief_item=7)
src('typhoon/gel-zenodo-17516010', source='Zenodo 17516010', licence='CC BY 4.0 (per brief; not re-verified)', url='https://zenodo.org/records/17516010', brief_item=4)
src('typhoon/img-inf-zenodo-19248269', source='Zenodo 19248269 (Typhoon raw gels; local copy is a subset)', licence='CC BY 4.0 (per brief; not re-verified)', url='https://zenodo.org/records/19248269', brief_item=8)
src('bio-rad/1sc-', source='GitHub itsayellow/biorad1sc_reader tests/testdata (master)', licence='MIT for the package (LICENSE.txt kept alongside); testdata has no separate licence statement', url='https://github.com/itsayellow/biorad1sc_reader/tree/master/tests/testdata', brief_item='1sc')
src('licor/personal-odyssey-m', source="the project author's own Odyssey M scans (2026-08-07)", licence='own data - no restriction', url=None, brief_item='n/a')

EMP = {
    'Antibody Validation.zip': 'Empiria sample "Antibody Validation"',
    'HKP Validation.zip': 'Empiria sample "HKP Validation"',
    'Bcl-2 normalized with Tubulin.zip': 'Empiria sample, probably "HKP Analysis" (name differs from brief; mapping inferred)',
    'REVERT Normalization of Bcl2 target.zip': 'Empiria sample, probably "TPS Analysis" (name differs from brief; mapping inferred)',
    'Linear Range of Bcl2 target and COXIV HKP.zip': 'Empiria sample, probably "Linear Range HKP + Target" (inferred)',
    'Linear Range of Total Protein Stain and GAPDH.zip': 'Empiria sample, probably "Linear Range TPS + Target" (inferred)',
    'empiria-studio-sample-images-guide.pdf': 'Empiria "Sample Image Guide" PDF',
}
def source_of(path):
    for pre, s in SRC.items():
        if path.startswith(pre): return s
    base = os.path.basename(path)
    if path.startswith('licor/'):
        if base in EMP:
            return dict(source='LI-COR Empiria Studio sample set: ' + EMP[base], licence='none stated by LI-COR; testing only, do not redistribute',
                        url='https://www.licorbio.com/empiria-studio/download-empiria', brief_item=1)
        if base.startswith('Data for A systematic'):
            return dict(source='Mendeley Data vwcy56z5jh (10 nested zips)', licence='CC BY 4.0 (per test-corpus/MANIFEST.md)', url='https://data.mendeley.com/datasets/vwcy56z5jh', brief_item=5)
        if base.startswith('Data from Sawyer'):
            return dict(source='Northwestern Prism ejh48-s3d04 (inferred: 36 MB, Empiria analyses, Northwestern-affiliated authors) - not stated in the file', licence='CC BY 4.0 (per brief; not re-verified)', url=None, brief_item=6)
    return dict(source='unknown', licence='unknown', url=None, brief_item=None)

# ---------------------------------------------------------------- walk
def walk(es, path=''):
    for e in es:
        yield path, e
        if 'zip_entries' in e: yield from walk(e['zip_entries'], path + e['name'] + '::')

def licor_folders(zip_rec, zip_path):
    """group the leaf image-bearing members of a (possibly nested) LI-COR/Empiria zip into image folders"""
    groups = collections.OrderedDict()
    for p, e in walk(zip_rec.get('zip_entries', []), zip_path + '::'):
        if e.get('junk') or e['is_dir'] or 'zip_entries' in e: continue
        d = e['name'].rsplit('/', 1)[0] if '/' in e['name'] else ''
        groups.setdefault((p, d), []).append(e)
    out = []
    for (p, d), es in groups.items():
        tifs = [e for e in es if e.get('detected') == 'TIFF' and e['name'].lower().endswith(('.tif', '.tiff')) and not e['name'].lower().endswith('.gel')]
        acqs = [e for e in es if e['name'].endswith('_acq.txt')]
        if not (tifs or acqs): continue
        a = kv(acqs[0].get('text')) if acqs and acqs[0].get('text') else {}
        ch = []
        for t in tifs:
            s = tiff_summary(t['tiff']); s['file'] = t['name'].rsplit('/', 1)[-1]; s['sha256'] = t['sha256']; s['size'] = t['size']
            ch.append(s)
        ts = a.get('TimeStamp', '')
        try:
            y, m, dd, hh, mi, ss, ms = [int(x) for x in ts.split(',')]; iso = f"{y:04d}-{m + 1:02d}-{dd:02d}T{hh:02d}:{mi:02d}:{ss:02d}"
        except Exception: iso = None
        folder = {
            'kind': 'licor_image_folder', 'container': p + d, 'image_id': a.get('ImageId') or d,
            'instrument': a.get('InstrumentModel'), 'instrument_name_serial': a.get('InstrumentName'),
            'instrument_version': a.get('InstrumentVersion'), 'acquisition_resolution': a.get('AcqResolution'),
            'acquired_local_iso': iso, 'acquired_note': 'acq.txt TimeStamp month is 0-based (Java Calendar); converted +1 here',
            'channel_names': a.get('ChannelNames'), 'channel_files_listed': a.get('ChannelFileNames'),
            'image_modifications': a.get('ImageModifications') or None, 'application_type': a.get('ApplicationType'),
            'user_info': a.get('UserInfo') or None, 'remarks': a.get('Remarks') or None,
            'channels': ch,
            'other_members': [{'name': e['name'].rsplit('/', 1)[-1], 'size': e['size'], 'detected': e.get('detected'),
                               'keys_if_large': e.get('text_keys')} for e in es if e not in tifs],
        }
        folder['acq_txt_keys'] = sorted(a)
        out.append(folder)
    return out

# ---------------------------------------------------------------- build records
records = []
for r in raw:
    path = r['path']; s = source_of(path)
    rec = {'path': path, 'size': r['size'], 'sha256': r['sha256'], 'detected_format': r['detected'],
           'source': s['source'], 'licence': s['licence'], 'source_url': s['url'], 'brief_source_item': s['brief_item']}
    det = r['detected']
    if det.startswith('Bio-Rad'):
        b = biorad(r); rec['biorad'] = b
        rec['instrument'] = b['images'][0]['scan_attributes'].get('imager', '').replace('\ufffd', '(R)')
        rec['software'] = b['software_generated_by']
        rec['serial'] = b['images'][0]['scan_attributes'].get('serial_number')
        rec['acquired'] = b['images'][0]['scan_attributes'].get('image_date')
        rec['anomalies'] = []
        if len(b['images']) > 1: rec['anomalies'].append(f"{len(b['images'])} ImageData parts in one file (multichannel)")
        if det.endswith('(multichannel)') is False and len(b['images']) == 1 and path.endswith('.mscn'): rec['anomalies'].append('.mscn with one image')
        for im in b['images']:
            if im.get('bytes_per_pixel_check') != 2.0: rec['anomalies'].append(f"ImageData bytes != 2*w*h ({im.get('image_data_bytes')})")
    elif det.startswith('Molecular Dynamics'):
        ifd = r['tiff']['ifds'][0]
        rec['tiff'] = tiff_summary(r['tiff'])
        desc = dict(l.split('=', 1) for l in (ifd.get('ImageDescription') or '').replace('\r', '').split('\n') if '=' in l)
        rec['gel'] = {'MD_FileTag(33445)': ifd.get('MD_FileTag'), 'MD_FileTag_meaning': {2: 'square-root', 128: 'linear'}.get(ifd.get('MD_FileTag'), '?'),
                      'MD_ScalePixel(33446)': ifd.get('MD_ScalePixel'), 'MD_FileUnits(33452)': ifd.get('MD_FileUnits'), 'MD_PrepDate': ifd.get('MD_PrepDate'),
                      'MD_SampleInfo_equals_ImageDescription': ifd.get('MD_SampleInfo') == ifd.get('ImageDescription'),
                      'ImageDescription_keys': desc, 'XResolution': ifd.get('XResolution'), 'ResolutionUnit': ifd.get('ResolutionUnit'),
                      'tag_254_255_280_281': [ifd.get('254'), ifd.get('255'), ifd.get('280'), ifd.get('281')]}
        rec['instrument'] = ifd.get('Model'); rec['software'] = ifd.get('Software'); rec['serial'] = desc.get('Serial number'); rec['acquired'] = ifd.get('DateTime')
        rec['anomalies'] = [f"embedded file name is '{desc.get('File name')}' (Trial 1, Phosphor) but the file is named 'FIG S3_TRIAL 2.gel'"] if 'FIG S3' in path else []
    elif det == 'zip' and len(r.get('zip_entries', [])) > 200:
        for e in r['zip_entries']:
            if e['name'].rsplit('/', 1)[-1].startswith('._'): e['junk'] = True
        for e in r['zip_entries']:
            if e['name'].rsplit('/', 1)[-1].startswith('._'): e['junk'] = True
        es = [e for e in r['zip_entries'] if not e.get('junk') and not e['is_dir']]
        rec['zip_total_uncompressed'] = r['zip_total_uncompressed']
        rec['zip_junk_entries'] = sum(1 for e in r['zip_entries'] if e.get('junk'))
        cls = collections.Counter((e['name'].rsplit('.', 1)[-1].lower(), e.get('detected', '?').split(' (')[0]) for e in es)
        rec['zip_member_classes'] = {f'{k[0]} -> {k[1]}': v for k, v in cls.most_common()}
        brs = [e for e in es if (e.get('detected') or '').startswith('Bio-Rad')]
        rec['biorad_members'] = {
            'count': len(brs), 'distinct_sha256': len({e['sha256'] for e in brs}),
            'image_lab': dict(collections.Counter(e['software'] for e in brs)),
            'imager': dict(collections.Counter(re.sub(r'[^\x20-\x7e]', '(R)', i['attrs'].get('imager', '')) for e in brs for i in e['images'])),
            'serial': dict(collections.Counter(i['attrs'].get('serial_number') for e in brs for i in e['images'])),
            'application': dict(collections.Counter(i['attrs'].get('application') for e in brs for i in e['images'])),
            'size_pix': dict(collections.Counter(re.sub(r'\s+', ' ', i['size_pix']) for e in brs for i in e['images'])),
            'zero_is': dict(collections.Counter(i['zero_is'] for e in brs for i in e['images'])),
            'top_level_parts_per_file': dict(collections.Counter(e['n_parts'] for e in brs))}
        ts = [e for e in es if e.get('tiff')]
        tc = collections.Counter((e['tiff']['endian'], str(e['tiff']['ifds'][0].get('BitsPerSample')), str(e['tiff']['ifds'][0].get('SamplesPerPixel')), str(e['tiff']['ifds'][0].get('Compression'))) for e in ts)
        rec['tiff_members'] = {'count': len(ts), 'distinct_sha256': len({e['sha256'] for e in ts}), 'classes(endian,bits,spp,compression)': {str(k): v for k, v in tc.items()},
                               'big_endian_16bit': [e['name'] for e in ts if e['tiff']['endian'] == 'big' and e['tiff']['ifds'][0].get('BitsPerSample') == 16]}
        rec['image_folders'] = []
        rec['anomalies'] = [f"{rec['zip_junk_entries']} __MACOSX/.DS_Store junk entries (macOS-made zip)",
                            'brief expected old LI-COR text .scn; content is Bio-Rad Image Lab .scn (ChemiDoc XRS+) - 317 of them',
                            'unrelated extras: .pzfx (Prism), .xlsx, a 42 MB .svg']
    elif det == 'zip':
        rec['zip_total_uncompressed'] = r['zip_total_uncompressed']
        names = [e['name'] for e in r['zip_entries'] if not e.get('junk')]
        rec['zip_tree'] = [{'name': p_[len(path) + 2:] + e['name'] if p_ else e['name'], 'size': e['size'], 'detected': e.get('detected')}
                           for p_, e in walk(r['zip_entries'], path + '::') if not e.get('junk') and not e['is_dir']]
        rec['zip_junk_entries'] = sum(1 for _, e in walk(r['zip_entries']) if e.get('junk'))
        rec['image_folders'] = [] if path.startswith('licor/northwestern-ejh48-s3d04-sawyer-2025/Data from Sawyer') else licor_folders(r, path)
        rec['anomalies'] = []
        if rec['zip_junk_entries']: rec['anomalies'].append(f"{rec['zip_junk_entries']} __MACOSX/.DS_Store junk entries (macOS-made zip)")
        if any(e.get('detected') == 'zip' for _, e in walk(r['zip_entries'])): rec['anomalies'].append('zip of zips (nested archives)')
        # Bio-Rad scn inside zips
        brs = [(p_, e) for p_, e in walk(r['zip_entries']) if (e.get('detected') or '').startswith('Bio-Rad')]
        if brs: rec['zip_members_biorad'] = [{'name': e['name'], 'size': e['size'], 'sha256': e['sha256']} for _, e in brs]
        if path.startswith('licor/northwestern-ejh48-s3d04-sawyer-2025/Data from Sawyer'):
            rec['sawyer_note'] = 'Empiria Studio analysis exports only: 8-bit RGB TIFF screenshots, PDFs, CSVs. No raw LI-COR 16-bit float TIFFs.'
            rec['anomalies'].append('contains NO raw instrument images (8-bit RGB TIFF exports + PDFs + CSV); not usable as decoder input')
    elif det.startswith('Typhoon/FLA'):
        f = r['fla']; k = f['kv']
        rec['fla_inf'] = {'pixel_um': (f['pixel_x_um'].strip(), f['pixel_y_um'].strip()), 'bits': f['bits'].strip(), 'width': int(f['width']), 'height': int(f['height']),
                          'date': f['date'], 'instrument': f['instrument'], 'RangeLow': k.get('RangeLow'), 'RangeHigh': k.get('RangeHigh'), 'ScaleType': k.get('ScaleType'),
                          'SignalProcess2': k.get('SignalProcess2'), 'LaserAndFilter': k.get('LaserAndFilter'), 'LaserName': k.get('LaserName'), 'FilterName': k.get('FilterName'),
                          'PMT_V': k.get('V'), 'ScanMode': k.get('ScanMode'), 'Invert': k.get('Invert'), 'Orientation': k.get('Orientation'), 'Software': k.get('Software'),
                          'SerialNumber': k.get('SerialNumber'), 'Firmware': k.get('FirmwareVersion'), 'all_keys': sorted(k)}
        rec['instrument'] = f['instrument']; rec['software'] = k.get('Software'); rec['serial'] = k.get('SerialNumber'); rec['acquired'] = f['date']
    elif det == 'BMP':
        rec['bmp'] = r['bmp']
    elif path.endswith('.img') and path.startswith('typhoon/'):
        inf = path[:-4] + '.inf'
        rec['detected_format'] = 'Typhoon/FLA headerless .img (raw samples; geometry only in sibling .inf)'
        rec['head_hex'] = r.get('head_hex')
        ir = next((x for x in raw if x['path'] == inf), None)
        if ir and ir.get('fla'):
            w, h, bits = int(ir['fla']['width']), int(ir['fla']['height']), int(ir['fla']['bits'])
            rec['expected_size_from_inf'] = w * h * bits // 8
            rec['size_matches_inf'] = (w * h * bits // 8) == r['size']
            rec['byte_order'] = 'big-endian (first samples plausible only as BE vs RangeHigh)'
        rec.setdefault('anomalies', []).append('no header, no magic: unidentifiable without the .inf')
    elif det == 'text' and path.endswith('.set'):
        rec['detected_format'] = 'Typhoon .set (text: list of the scan names in a series)'
    elif det == 'text' and path.endswith('.1dp'):
        rec['detected_format'] = 'ImageQuant TL-style .1dp (JSON project/analysis state referencing local Windows paths)'
    elif det == 'TIFF':
        rec['tiff'] = tiff_summary(r['tiff'])
        if path.startswith('bio-rad-1sc/') and 'imglab_analysis' in path:
            rec['role'] = 'GOLDEN REFERENCE (Image Lab 5.2.1 "Export for Analysis") for ' + path.split('/')[-1].split('_')[0] + '.1sc'
    elif path.endswith('.1sc'):
        rec['detected_format'] = 'Bio-Rad .1sc (binary; magic AF AF + "Stable File Version 2.0")'
        rec['head_ascii'] = r.get('head_ascii'); rec['instrument'] = 'ChemiDoc XRS (per brief / ref TIFF Model tag)'
    elif det == 'text' and path.endswith('.json'):
        rec['detected_format'] = 'JSON (biorad1sc_reader expected-metadata dump)'
    elif det == 'text' and path.endswith('LICENSE.txt'):
        rec['detected_format'] = 'text (MIT licence)'
    records.append(rec)

# derived: licence/source for Bio-Rad 1sc tiff etc. handled; Mendeley nested zip: add per-nested-zip info
# pairing for Figshare + .1sc
for rec in records:
    p = rec['path']
    rec.setdefault('anomalies', [])
    if p.startswith('_duplicates/figshare'): rec['pairing'] = 'identical SHA-256 to the member of bio-rad/scn/figshare-4516847-chemidoc-touch/4516847.zip'
    if p.startswith('bio-rad/1sc-') and p.endswith('.1sc'): rec['pairing'] = 'golden TIFF: ' + os.path.basename(p).replace('.1sc', '_imglab_analysis.tif')
    if p.startswith('bio-rad/1sc-') and 'imglab_analysis' in p: rec['pairing'] = 'source: ' + os.path.basename(p).split('_')[0] + '.1sc'
    if 'exposure-series' in p: rec['pairing'] = 'exposure series member (8 exposures, same blot)'
    if p.startswith('typhoon/img-inf'):
        stem = os.path.splitext(p)[0].replace('.gel', '')
        sib = sorted(os.path.basename(x['path']).rsplit('.', 1)[-1] for x in raw if x['path'] != p and os.path.splitext(x['path'])[0].replace('.gel', '') == stem)
        if sib: rec['pairing'] = 'same scan as: ' + ', '.join(sib)
# Figshare pairing inside zip
fig = [r for r in records if r['path'].endswith('4516847.zip')][0]
sig = [m for m in fig['zip_members_biorad']]
# ---------------------------------------------------------------- coverage
coverage = {
    'Bio-Rad .scn': {'available': 'Figshare 8 + Zenodo 13882568 8-exposure series + 1 stain-free + Zenodo 7581530 317 (ChemiDoc XRS+, Image Lab 5.1.0) = 334 distinct files; 3 imagers (ChemiDoc Touch, MP, XRS+), Image Lab 1.2.0.12 / 5.1.0 / 5.2.1 / 6.1.0',
                     'tests': ['MIME envelope + nested multipart parse', '16-bit LE ImageData sized w*h*2', 'zero_is white vs black', 'Image Lab version header variants', 'attribute-order variation inside XML', 'exposure series linearity', 'chemi+colorimetric pairing (Figshare)', 'sizes 464x346 / 696x520 / 1392x1040 / 1375x1100 / 2758x2208 / 2406x2914', 'application types: Chemi, Chemi 1x1, Chemi Hi Resolution, Stain Free Gel/Blot, Colorimetric'],
                     'gaps': ['no golden Image Lab TIFF export for any .scn (only for .1sc); the 696x520 XRS+ scn in Zenodo 7581530 are the same sensor size as the .1sc set', 'no fluorescence multi-colour scn', 'no scn with data_ceiling != 65535']},
    'Bio-Rad .mscn': {'available': '5 files (Zenodo 13882568), each 1 colorimetric marker + 1 chemi part', 'tests': ['two ScanImageTag parts', 'zero_is=black', 'invertData=true on colorimetric protocol'], 'gaps': ['no 3+ channel .mscn', 'not decodable by Bio-Formats -> no external reference output']},
    'Bio-Rad .1sc': {'available': '5 files (ChemiDoc XRS 696x520) + 5 golden Image Lab 5.2.1 TIFFs + ref_meta.json + MIT LICENSE.txt', 'tests': ['pixel-exact decode vs *_imglab_analysis.tif', 'metadata vs *_ref_meta.json'], 'gaps': ['single instrument/size']},
    'LI-COR Empiria/Image Studio zip (CLx)': {'available': '6 Empiria sample zips + 10 Mendeley nested zips = 20 image folders (700/800)', 'tests': ['tiled float16 TIFF with reduced-resolution IFDs', 'acq.txt parse', 'lane/shape/west sidecars', '700+800 pairing', '700-only negative case'], 'gaps': ['no Odyssey Fc chemi example', 'Empiria name mapping inferred']},
    'LI-COR Odyssey M (new acq format)': {'available': '5 personal zips, 5 distinct image folders, 488/685/785 nm', 'tests': ['3-channel set', 'Ex-Em channel names', 'ImageLibraryEntry JSON'], 'gaps': ['personal data only']},
    'Old LI-COR scan folder (.scn key=value + .l2d + TIFF)': {'available': '0', 'tests': [], 'gaps': ['Zenodo 7581530 turned out to be Bio-Rad .scn, NOT this format - no public source found yet; needs a new search (Odyssey classic/Sa/CLx "Odyssey 3.0" .scn + .l2d)']},
    'Typhoon .gel': {'available': '1 (Zenodo 17516010, phosphor) + 9 (Zenodo 19248269, Cy2 fluorescence): all sqrt-encoded (MD_FileTag=2)', 'tests': ['MD tag 33445/33446 parse', 'sqrt -> linear conversion testable against the paired linear .img (scale still to be derived)'], 'gaps': ['no linear (MD_FileTag=128) .gel; but the linear .img provides the ground truth for the sqrt->linear transform']},
    'Typhoon .ds + .dir': {'available': '0', 'tests': [], 'gaps': ['not in Zenodo 19248269 (it has .img/.inf/.gel/.tif/.bmp/.set/.1dp)']},
    'Fuji / FLA .img + .inf': {'available': '11 .img+.inf pairs (Amersham Typhoon, FLA_IMAGE_FILE): 9 Cy2 scans (625x625 .. 5000x4000) + a Cy2+Cy3 pair 2000x2000 @50 um', 'tests': ['.inf header parse', 'headerless big-endian 16-bit .img sized w*h*2', 'RangeLow/High + ScaleType + SignalProcess2=Log metadata', 'two-channel set via .set'], 'gaps': ['all from one Typhoon (serial 16350865); no true Fujifilm FLA/BAS instrument file', 'real Fuji files usually carry "Linear/Log" + L/S/G/Latitude in the .inf - not covered, verify']},
    'Amersham Imager channel folders': {'available': '0', 'tests': [], 'gaps': ['no source identified']},
    'iBright .g2i': {'available': '0', 'tests': [], 'gaps': ['no source identified']},
    'Azure TIFF': {'available': '0', 'tests': [], 'gaps': ['no source identified']},
    'Plain TIFF/PNG/JPEG exports': {'available': '8-bit RGB/RGBA TIFF exports in Zenodo 7581530 (63) and Sawyer zip; 2 big-endian 16-bit 1280x1024 TIFFs (Zenodo 7581530, 1D-raw data)', 'tests': ['existing importer path', 'big-endian TIFF'], 'gaps': []},
}

missing = [
    {'item': 7, 'what': 'Zenodo 7581530: DOWNLOADED (646 MB zip, kept zipped). Content corrected: 317 Bio-Rad .scn (ChemiDoc XRS+), not old LI-COR scans.', 'link': 'https://zenodo.org/records/7581530', 'action': 'none; do not extract all - sample a few'},
    {'item': 8, 'what': 'Zenodo 19248269: DOWNLOADED subset (1-8 ... 56-64, Lithium_subset, potassium_subset). Check the record for further folders/formats (.ds/.dir?).', 'link': 'https://zenodo.org/records/19248269', 'action': 'compare local folders against the record file list'},
    {'item': 3, 'what': 'Zenodo 13882568: all 8 exposures + stain-free + 5 .mscn present.', 'link': 'https://zenodo.org/records/13882568', 'action': 'none'},
    {'item': 2, 'what': 'Figshare Fig. S2E: complete (zip of 8).', 'link': 'https://figshare.com/articles/dataset/Fig_S2E/4516847', 'action': 'none'},
    {'item': 1, 'what': 'Empiria 6 zips + Sample Image Guide present; mapping to brief names inferred.', 'link': 'https://www.licorbio.com/empiria-studio/download-empiria', 'action': 'confirm from the PDF'},
    {'item': 6, 'what': 'Northwestern Prism ejh48-s3d04 (Sawyer et al 2025): exports only, no raw.', 'link': None, 'action': 'look for real Empiria project files'},
    {'item': 'extra', 'what': 'Mendeley nszt95sk4j (13 more Empiria zips) is in test-corpus/mendeley-nszt95sk4j/, not here.', 'link': 'https://data.mendeley.com/datasets/nszt95sk4j', 'action': 'copy if wanted'},
    {'item': 'gap', 'what': 'Still no public source: OLD LI-COR scan folder (.scn text + .l2d), Typhoon .ds+.dir, Amersham Imager channel folders, Azure TIFF, linear .gel, Odyssey Fc chemi, a readable .g2i, real Fuji FLA/BAS .img+.inf', 'link': None, 'action': 'targeted search'},
]

dups = collections.defaultdict(list)
for r in raw:
    dups[r['sha256']].append(r['path'])
    for p_, e in walk(r.get('zip_entries', []), r['path'] + '::'):
        if e.get('sha256') and not e.get('junk') and e['size'] > 5000: dups[e['sha256']].append(p_ + e['name'])
dupe_groups = [v for v in dups.values() if len(v) > 1]

inventory = {'generated': '2026-12-01', 'root': 'Raw file examples', 'file_count_on_disk': len(records),
             'records': records, 'coverage': coverage, 'missing': missing, 'duplicate_groups': dupe_groups}
json.dump(inventory, open(os.path.join(OUT, 'inventory.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False, default=str)

def size_summary(bm):
    out = []
    for k, v in bm['size_pix'].items():
        m = re.search(r'width="(\d+)" height="(\d+)"', k)
        out.append(str(v) + 'x ' + m.group(1) + 'x' + m.group(2))
    return '; '.join(out)

# ---------------------------------------------------------------- markdown
def md_escape(s): return str(s).replace('|', '\\|').replace('\n', ' ')
L = []
A = L.append
A('# Raw instrument example files - audit\n')
A('Generated 2026-12-01 by `scripts/raw-audit/` (Python stdlib only, run with `-I`; zips read in memory, so no temp extraction was needed; nothing from the downloads was executed). All formats identified by content (magic bytes / headers), not extension. Read-only on the pre-existing files.\n')
A('**Heads-up:** the folder is not what the brief assumed. It holds 8 Zenodo exposures (not one), 5 `.mscn`, personal Odyssey M zips, Mendeley and Sawyer zips, and the project already has a `test-corpus/` (see `test-corpus/MANIFEST.md`) with more of the same sources.\n')
A('## 1. On-disk files\n')
A('| path | size | SHA-256 | detected format | instrument / software / serial / date | geometry | channels / exposures | notable structure | pairing | source + licence | anomalies |')
A('|---|---:|---|---|---|---|---|---|---|---|---|')
for rec in records:
    p = rec['path']; det = rec['detected_format']
    inst = geo = ch = nots = pair = ''
    if 'biorad' in rec:
        b = rec['biorad']; dims, ex, ia = biorad_row(b)
        inst = f"{rec['instrument']} / {rec['software']} / {rec['serial']} / {rec['acquired']}"
        geo = f"{dims}, 16-bit unsigned LE, {b['images'][0]['size_mm']['width']}x{b['images'][0]['size_mm']['height']} mm, max {b['images'][0]['max_value']}, zero_is={b['images'][0]['zero_is']}"
        ch = ex
        pr = b.get('protocol', {})
        nots = f"parts: {', '.join(x['description'] for x in b['mime_parts'])}; gain {pr.get('gain')}, protocol binning {pr.get('binning')}, invertData {pr.get('invertData')}"
    elif 'gel' in rec:
        t = rec['tiff']; g = rec['gel']
        inst = f"{rec['instrument']} / {rec['software']} / serial {rec['serial']} / {rec['acquired']}"
        geo = f"{t['width']}x{t['height']}, {t['BitsPerSample']}-bit, SampleFormat {t['SampleFormat']}, spp {t['SamplesPerPixel']}, Compression {t['Compression']}, 200 um pixels"
        ch = 'phosphor, laser 635 nm, filter IP BP390, PMT 847 V'
        nots = f"33445 MD_FileTag={g['MD_FileTag(33445)']} ({g['MD_FileTag_meaning']}); 33446 MD_ScalePixel={g['MD_ScalePixel(33446)']}; MD_FileUnits={g['MD_FileUnits(33452)']}; tag 270 holds the key=value scan log (also copied in MD_SampleInfo 33449)"
    elif 'tiff' in rec:
        t = rec['tiff']; inst = f"{t['Make']} {t['Model']} / {t['Software']} / {t['DateTime']}"
        geo = f"{t['width']}x{t['height']}, {t['BitsPerSample']}-bit, SampleFormat {t['SampleFormat']}, spp {t['SamplesPerPixel']}, Compression {t['Compression']}"
        nots = rec.get('role', '')
    elif 'fla_inf' in rec:
        f = rec['fla_inf']
        inst = f"{f['instrument']} / {f['Software']} / {f['SerialNumber']} / {f['date']}"
        geo = f"{f['width']}x{f['height']}, {f['bits']}-bit, {f['pixel_um'][0]} um pixels"
        ch = f"{f['LaserAndFilter']} {f['LaserName']}, PMT {f['PMT_V']}, {f['ScanMode']}"
        nots = f"RangeLow/High {f['RangeLow']}/{f['RangeHigh']}, ScaleType {f['ScaleType']}, SignalProcess2 {f['SignalProcess2']}, Invert {f['Invert']}"
    elif 'size_matches_inf' in rec:
        geo = f"expected {rec['expected_size_from_inf']:,} B from .inf; size matches: {rec['size_matches_inf']}"
    elif 'bmp' in rec:
        geo = f"{rec['bmp']['w']}x{rec['bmp']['h']}, {rec['bmp']['bpp']}-bit BMP (display render, not data)"
    elif 'biorad_members' in rec:
        bm = rec['biorad_members']; tm = rec['tiff_members']
        inst = ', '.join(bm['imager']) + ' / ' + ', '.join(bm['image_lab']) + ' / serial ' + ', '.join(bm['serial'])
        geo = size_summary(bm)
        ch = '; '.join(f"{k}: {v}" for k, v in bm['application'].items())
        nots = f"{bm['count']} Bio-Rad .scn ({bm['distinct_sha256']} distinct, {bm['top_level_parts_per_file']} top-level parts) + {tm['count']} TIFF (63 x 8-bit RGB/RGBA exports, 2 x 16-bit big-endian 1280x1024) + .pzfx/.xlsx/.svg"
    elif det.startswith('zip'):
        folders = rec['image_folders']
        nzip = sum(1 for x in rec.get('zip_tree', []) if x['detected'] == 'zip')
        inst = ', '.join(sorted({f"{f['instrument']} {f['instrument_name_serial']} v{f['instrument_version']}" for f in folders})) or '-'
        ch = f"{len(folders)} image folder(s)" if folders else ''
        if 'zip_tree' in rec: nots = f"{len(rec['zip_tree'])} leaf entries" + (f", {nzip} nested zips" if nzip else '')
        else:
            bm = rec['biorad_members']; tm = rec['tiff_members']
            inst = f"ChemiDoc XRS+ 721BR10530, Image Lab 5.1.0"
            ch = f"{bm['count']} Bio-Rad .scn + {tm['count']} TIFF"
            nots = 'see "Zenodo 7581530 zip detail"'
        geo = ''
    pair = rec.get('pairing', '')
    A(f"| {md_escape(p)} | {rec['size']:,} | `{rec['sha256'][:16]}...` | {md_escape(det)} | {md_escape(inst)} | {md_escape(geo)} | {md_escape(ch)} | {md_escape(nots)} | {md_escape(pair)} | {md_escape(rec['source'])}; {md_escape(rec['licence'])} | {md_escape('; '.join(rec['anomalies']))} |")
A('\nFull SHA-256 values are in `inventory.json`.\n')

# Bio-Rad detail
A('## 2. Bio-Rad Image Lab `.scn` / `.mscn` structure\n')
A('Container: ASCII header `MIME-Version: 1.0 (Generated by Image Lab X)` + `Content-Type: multipart/mixed; boundary="YYYYMMDD-HHMMSS-XXXXXXXX"`, parts separated by `--boundary`, each with its own headers (`Content-Type`, `Content-Length`, `Content-Description`, `X-EntityRank`, `X-LastSaveDate`). Top level parts in order:\n')
A('1. `ItemHeaderTag` (text/xml): file name, scan_id, user, channel_count, display settings.')
A('2. `ScanImageTag0` (**nested multipart/mixed**, `Content-Length` header is declared as -1 / absent for the envelope itself) with its own boundary, containing `ImageData` (application/octet-stream, raw 16-bit little-endian samples, length = 2 x width x height - verified for every file) and `ImageHeader` (text/xml).')
A('3. `.mscn` only: `ScanImageTag1`, same structure.')
A('4. `ItemProtocolSettingsTag` (text/xml): acquisition protocol.\n')
A('XML names that matter for a decoder:\n')
for k, v in biorad(next(r for r in raw if r['path'].endswith('.mscn')))['xml_names_of_interest'].items():
    A(f'- **{k}**: `{v}`')
A('\nVariants found: (a) `Image Lab 1.2.0.12` envelope has no `FileAuthoringInfo`; 5.2.1/6.1.0 add it. (b) Attribute order inside `<scan_attributes>` and `<size_pix>` differs between versions (`type=.. value=..` vs `value=.. type=..`, `height/width` vs `width/height`) - parse XML, do not regex. (c) The imager string contains a byte that is not valid UTF-8 (the registered/trade-mark sign after "ChemiDoc") - decode leniently. (d) Figshare file `GAPDH-...` etc. are the same layout. (e) `zero_is` is `white` for single-channel chemi/stain-free scn but `black` for every `.mscn` part, and the mscn colorimetric protocol has `invertData=true`, `blackIsZero=true` - polarity handling needs both.\n')
A('Per-file Bio-Rad summary:\n')
A('| file | Image Lab | imager / serial | parts | size px | application, exposure, binning | zero_is |')
A('|---|---|---|---|---|---|---|')
seen = set()
brec = [r for r in records if 'biorad' in r]
zr = [(m['name'], m) for m in [r for r in records if r['path'].endswith('4516847.zip')][0]['zip_members_biorad']]
# figshare members: rebuild from raw
for r in raw:
    if r['path'].endswith('4516847.zip'):
        for p_, e in walk(r['zip_entries'], r['path'] + '::'):
            if (e.get('detected') or '').startswith('Bio-Rad'):
                b = biorad(e); dims, ex, ia = biorad_row(b)
                A(f"| 4516847.zip::{md_escape(e['name'])} | {b['software_generated_by']} | {md_escape(ia.get('imager', '').replace(chr(0xfffd), '(R)'))} / {ia.get('serial_number')} | {len(b['images'])} image | {dims} | {md_escape(ex)} | {b['images'][0]['zero_is']} |")
for rec in brec:
    b = rec['biorad']; dims, ex, ia = biorad_row(b)
    A(f"| {md_escape(rec['path'])} | {b['software_generated_by']} | {md_escape(rec['instrument'])} / {rec['serial']} | {len(b['images'])} image{'s' if len(b['images']) > 1 else ''} | {dims} | {md_escape(ex)} | {'/'.join(i['zero_is'] for i in b['images'])} |")
A('\n### `.mscn` (not handled by Bio-Formats)\n')
A('`.mscn` is the same MIME envelope as `.scn`; structural differences observed (all 5 files unless stated) are (1) two `ScanImageTagN` blocks (N=0 colorimetric/marker, N=1 chemiluminescence), each with its own `ImageData` + `ImageHeader`, (2) both blocks carry identical width/height, (3) `size_mm.height` differs by 0.03-0.04 mm between the two blocks, (4) both `zero_is="black"`, (5) in the one file whose ItemHeaderTag was inspected (Fig. S3B_CALR) `channel_count`=2, there are `<scan_0>` and `<scan_1>` display blocks, and `RGBDisplaySettings` enables Green=channel 0 and Blue=channel 1. Chemi protocol binning (3x3) differs from colorimetric (1) yet both images have identical pixel dimensions. No other part types were found. So an `.mscn` decoder is the `.scn` decoder run over N image parts.\n')

# LI-COR
A('## 3. LI-COR image folders (inside zips)\n')
A('Tile/layout facts common to every TIFF: little-endian classic TIFF, **tiled 128x128**, Compression 1 (none), Photometric 1 (BlackIsZero), **BitsPerSample 16 + SampleFormat 3 (IEEE half-float)** - confirmed, SamplesPerPixel 1, `SubfileType` 0 for the full image + 1 for each reduced-resolution IFD (a 2x pyramid: 3-5 IFDs per file; a decoder must read IFD 0 only). Tag 270 is the constant "LI-COR Image Description"; tag 269 DocumentName = "Image ID: <id> Channel: <name>"; Make = "LI-COR, Inc."; Model = "Odyssey CLx 1.0.5" (or "Odyssey M 1.0.34"); Artist = instrument serial/name; Software = "Image Studio 5.2.5" (CLx) or "LI-COR Acquisition Software 2.4.0.111" (Odyssey M).\n')
A('| container | image id | instrument / name / ver | acquired (local) | channels (WxH, bits/SF) | pyramid | extra members |')
A('|---|---|---|---|---|---|---|')
seen_hash = set()
for rec in records:
    for f in rec.get('image_folders', []):
        chs = '; '.join(f"{c['file'].split('_', 2)[-1]} {c['width']}x{c['height']} {c['BitsPerSample']}b/SF{c['SampleFormat']}" for c in f['channels'])
        pyr = ','.join(f['channels'][0]['reduced_res_ifds']) if f['channels'] else ''
        ext = ', '.join(sorted(m['name'].rsplit('_', 1)[-1] for m in f['other_members']))
        A(f"| {md_escape(f['container'][-90:])} | {f['image_id']} | {f['instrument']} {f['instrument_name_serial']} v{f['instrument_version']} | {f['acquired_local_iso']} | {md_escape(chs)} | {pyr} | {md_escape(ext)} |")
A('\n`_acq.txt` is Java-properties text (`#Properties Updated` header; `\\:` escapes; `FileType=LI-COR Image Studio Acquisition File`, `FileVersion=ACQ VERSION 2.0`). Keys seen: ' + ', '.join(sorted({k for rec in records for f in rec.get('image_folders', []) for k in f['acq_txt_keys']})) + '.  `TimeStamp` has a 0-based month (Java). CLx folders carry `700_ChannelSettings` / `800_ChannelSettings`; Odyssey M folders carry `<channel>_ChannelSettings` + `<channel>_ImageLibraryEntry` (JSON with LUT min/max). `_lane.txt`, `_shape.txt`, `_west.txt` are Empiria analysis sidecars (keys only; shapes are large).\n')
A('Duplicate content: ' + '; '.join(f"{len(g)} copies of {g[0].split('/')[-1][-40:]}" for g in dupe_groups[:6]) + f'  ({len(dupe_groups)} duplicate groups in total, see inventory.json `duplicate_groups`).\n')

A('## 4. Typhoon: `.gel`, `.img` + `.inf`\n')
rg = next(r for r in records if 'gel' in r and 'FIG S3' in r['path'])
A('**`.gel`** = plain classic TIFF with Molecular Dynamics private tags. `FIG S3_TRIAL 2.gel`: 875x875, 16-bit unsigned, Compression 1, single IFD; `33445 MD_FileTag = 2` (**square-root** encoded), `33446 MD_ScalePixel = 1/42948` (RATIONAL), `33449 MD_SampleInfo` = copy of tag 270 text, `33450/33451` prep date/time, `33452 MD_FileUnits = "Counts"`. Tag 270 holds the scan log (Serial number, Laser name, Filter name, PMT HV, Pixel size, Scan mode, Firmware). Model "Amersham TYPHOON", Software "Amersham TYPHOON Scanner Control Software 3.0.0.2". All 9 `.gel` in Zenodo 19248269 also have 33445=2 and 33446 present.\n')
A('**`.inf` + `.img`** (Zenodo 19248269, written as `FLA_IMAGE_FILE`): the `.img` has NO header and no magic; it is raw **big-endian** unsigned 16-bit samples, row-major, size = width x height x 2 (verified for every pair). Everything else is in the sibling `.inf` (CRLF text):\n')
A('```\nFLA_IMAGE_FILE\n<image name>\n<blank>\n<pixel x um>\n<pixel y um>\n<bits per pixel (16)>\n<width>\n<height>\n1\n5\n<date string>\n<unix epoch>\n<blank>\n<instrument name>\n*** more info ***\n<count>\nS,RangeLow=..  S,RangeHigh=..  H,ScaleType=Linear  S,LaserAndFilter=[Cy2] ... H,SignalProcess2=Log  S,Invert=Off  S,Orientation=bottom-left  S,SerialNumber=..  S,Software=..\n```\n')
A('Line numbers 0-based: 3/4 pixel size in um, 5 bits, 6 width, 7 height (same layout in all 11 files). `RangeLow/RangeHigh` give the display/data range; `H,ScaleType=Linear` describes the physical scale, while `H,SignalProcess2=Log` is the flag that the stored `.img` samples are log-encoded (confirmed below). Local copies: 9 x Cy2 scans (1250x1000 @100 um, 5000x4000 @25 um, 1250x1250 @100 um, 1000x1000 @100 um, 625x625 @200 um) from one instrument (serial 16350865, Typhoon software 2.0.0.6), plus `Lithium_subset` = a Cy2 + Cy3 pair at 2000x2000, 50 um, software 4.0.0.4 (which adds `Username` and `Hash` lines) tied together by a `.set` file (two scan names, CRLF). The same scan is also stored as `.gel` (sqrt, MD tags), `.tif` (16-bit, no MD tags), `.bmp` (24-bit display render, not data) and sometimes `.1dp` (JSON analysis state with absolute Windows paths).\n')
A('Decoded (see `FORMAT_DECODING_SPEC.md`): the `.img` is LOG-encoded, `linear = 10^(L x stored / 65535)` with L from `.inf` line 9 (=5), which equals the `.gel` value `stored^2 / 42948` for the same scan (slope and intercept of the fit match to 4 digits on all 9 pairs). The paired `.tif` is linear, Photometric 0 (WhiteIsZero), equal to 0.65535 x that linear value.\n')
A('## 5. Coverage by format\n')
A('| format | available | decoder tests it enables | gaps |')
A('|---|---|---|---|')
for k, v in coverage.items():
    A(f"| {k} | {md_escape(v['available'])} | {md_escape('; '.join(v['tests']) or '-')} | {md_escape('; '.join(v['gaps']) or '-')} |")
A('')
A('## 6. Missing files / sources\n')
A('| brief item | status | link | action |')
A('|---|---|---|---|')
for m in missing:
    A(f"| {m['item']} | {md_escape(m['what'])} | {m['link'] or '-'} | {m['action']} |")
A('')
A('## 7. Open questions and anomalies\n')
for t in [
    'Zenodo 7581530 is NOT old LI-COR format (the brief guessed it might be). It is 317 Bio-Rad Image Lab .scn from a ChemiDoc XRS+ plus 65 TIFFs. The old LI-COR scan format remains unsourced.',
    'Zenodo 13882568: all 8 exposures + stain-free + 5 .mscn are here (the brief said one series).',
    '`FIG S3_TRIAL 2.gel` embeds the name "...Trial 1-[Phosphor].gel" - provenance oddity only.',
    'Typhoon `.img` byte order: big-endian confirmed on one scan (sampled correlation with the paired `.gel` 0.85 as BE, 0.008 as LE); the other 10 were only size-checked.',
    'Some `.gel` in 19248269 differ in size by a few bytes from the same-scan `.tif`; `.bmp` "rozjasniony" = "brightened" variants are display renders, not data.',
    'The `.1dp` files hold absolute Windows paths from the author (user name embedded): never ship them.',
    'The Sawyer et al zip has only Empiria exports (8-bit RGB) - cannot serve any decoder test.',
    'Personal Odyssey M acq.txt contains `UserInfo=<name>`; strip before sharing.',
    'Polarity: single-channel chemi/stain-free scn `zero_is="white"`; `.mscn` parts `zero_is="black"` with invertData=true; Image Lab "non-inverted" naming is opposite to the .1sc author\'s.',
    'Imager string contains a non-UTF-8 byte after "ChemiDoc" despite charset="utf8" (also in the XRS+ files).',
    'LI-COR TIFFs are 128x128 tiled with a reduced-resolution pyramid: a decoder must read IFD 0, not the last IFD.',
    'Empiria sample-zip names differ from the brief (inferred mapping); the Sample Image Guide PDF was not text-extracted.',
]: A('- ' + t)
A('')
A('## 8. Folder layout and `.gitignore`\n')
A('Folders were reorganised on 2026-12-01 (folder names only; **file names are untouched** so they still match the source records and `.set`/`.inf` references). Layout:\n')
A('```\nbio-rad/scn/{figshare-4516847-chemidoc-touch, zenodo-13882568-chemidoc-mp/{exposure-series,stain-free}, zenodo-7581530-chemidoc-wb-2d}\nbio-rad/mscn/zenodo-13882568-chemidoc-mp\nbio-rad/1sc-biorad1sc_reader-testdata   (+ LICENSE.txt)\nlicor/{empiria-sample-zips, mendeley-vwcy56z5jh, northwestern-ejh48-s3d04-sawyer-2025, personal-odyssey-m-2026-08-07}\ntyphoon/{gel-zenodo-17516010, img-inf-zenodo-19248269}\n_duplicates/figshare-4516847-loose-copies   (byte-identical to zip members; safe to delete)\nINVENTORY.md, inventory.json\n```\n')
A('The repo `.gitignore` ignores `test-corpus/` but **not** `Raw file examples/`. Propose adding (not applied):\n')
A('```\n# raw instrument example files: licences and sizes (~1 GB) make committing a bad idea\nRaw file examples/\n```\n')
A('`bio-rad/1sc-biorad1sc_reader-testdata/LICENSE.txt` must stay next to the MIT-licensed files if they are ever redistributed.\n')
open(os.path.join(OUT, 'INVENTORY.md'), 'w', encoding='utf-8').write('\n'.join(L))
print('ok', len(L), 'lines')
