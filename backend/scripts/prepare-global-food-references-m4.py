#!/usr/bin/env python3
"""Stream official USDA branded CSV and Open Food Facts JSONL.gz into reference JSONL.
No DB writes. No inference of allergies, canonical identities or actual formulations.
Run through the Node importer; stdlib only. OFF data remains separately licensed.
"""
import argparse, csv, gzip, hashlib, io, json, pathlib, re, sqlite3, tempfile, unicodedata, zipfile
from collections import Counter

MAX_TEXT = 100_000
USDA_URL = 'https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_branded_food_csv_2026-10-29.zip'
OFF_URL = 'https://huggingface.co/datasets/openfoodfacts/openfoodfacts-jsonl-export/resolve/main/openfoodfacts-products.jsonl.gz'

def sha(path):
    h=hashlib.sha256()
    with open(path,'rb') as f:
        for b in iter(lambda:f.read(1024*1024),b''): h.update(b)
    return h.hexdigest()

def text(x): return x if isinstance(x,str) and x.strip() else ''
def tags(x): return list(dict.fromkeys(v for v in x if isinstance(v,str) and v.strip())) if isinstance(x,list) else []
def key(x):
    return ' '.join(''.join(c if unicodedata.category(c)[0] in 'LNM' else ' ' for c in unicodedata.normalize('NFKC',x).lower()).split())
def barcode(x):
    v=text(x).strip()
    return v if re.fullmatch(r'[0-9]{4,32}',v) else ''
def record(source, ref, name, brand, code, labels, countries, ingredient_text, allergens_text, allergens_tags, traces_text, traces_tags, parsed, modified, archive_hash):
    name=text(name).strip()
    if not name or len(name)>2000 or not key(name): return None
    labels=list(dict.fromkeys(text(v).strip() for v in labels if text(v) and len(v)<=2000 and key(v)))
    names=list(dict.fromkeys([name,*labels]))[:50]
    d={'_id':f'{source}:{ref}', 'kind':'source_food_label', 'sourceKey':source,
       'sourceName':'USDA FoodData Central' if source=='usda-branded' else 'Open Food Facts contributors',
       'sourceLicense':'CC0-1.0' if source=='usda-branded' else 'ODbL-1.0 / DbCL',
       'sourceUri':f'https://fdc.nal.usda.gov/food-details/{ref}/nutrients' if source=='usda-branded' else f'https://world.openfoodfacts.org/product/{ref}',
       'externalReference':ref,'sourceArchiveSha256':archive_hash,'originalName':name,'sourceLabels':[{'name':n} for n in names[1:]],
       'nameKeys':list(dict.fromkeys([key(n) for n in names if key(n)]+([code] if code else []))),
       'brand':text(brand),'barcode':code,'marketTags':countries,'sourceIngredientsText':ingredient_text,
       'sourceAllergensText':text(allergens_text),'sourceAllergenTags':allergens_tags,
       'sourceTracesText':text(traces_text),'sourceTraceTags':traces_tags,'sourceParsedIngredients':parsed,
       'sourceModifiedAt':modified,'reviewStatus':'pending','allergenStatus':'unknown_review_required',
       'labelVerification':'source_reported_not_verified'}
    # Preserve source content or skip an oversized record. Never silently truncate a label.
    if len(json.dumps(d,ensure_ascii=False).encode())>MAX_TEXT: return None
    return d

def csv_rows(z, filename, required):
    matches=[n for n in z.namelist() if pathlib.PurePosixPath(n).name==filename and not n.startswith('__MACOSX/')]
    if len(matches)!=1: raise ValueError(f'Expected one {filename} in USDA archive')
    with z.open(matches[0]) as f:
        reader=csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig',newline=''))
        if not set(required).issubset(reader.fieldnames or []): raise ValueError(f'Unexpected {filename} columns')
        yield from reader

def usda(path, checksum):
    # Disk-backed join: never load the full multi-GB archive into RAM.
    csv.field_size_limit(4*1024*1024)
    with zipfile.ZipFile(path) as z, tempfile.TemporaryDirectory(dir=path.parent) as td:
        with sqlite3.connect(str(pathlib.Path(td)/'join.sqlite')) as db:
            db.execute('CREATE TABLE foods (id TEXT PRIMARY KEY, name TEXT NOT NULL)')
            db.executemany('INSERT INTO foods VALUES (?,?)',((r['fdc_id'],r['description']) for r in csv_rows(z,'food.csv',['fdc_id','description']) if r['fdc_id'].isdigit()))
            for r in csv_rows(z,'branded_food.csv',['fdc_id','ingredients','gtin_upc']):
                ref=r['fdc_id']; found=db.execute('SELECT name FROM foods WHERE id=?',(ref,)).fetchone()
                if not found or not ref.isdigit(): yield None; continue
                yield record('usda-branded',ref,found[0],r.get('brand_name') or r.get('brand_owner'),barcode(r.get('gtin_upc')),[],[r['market_country']] if r.get('market_country') else [],{'und':text(r['ingredients'])} if text(r['ingredients']) else {},r.get('allergens'),[],r.get('traces'),[],None,r.get('modified_date') or r.get('available_date') or '',checksum)

def off(path,checksum,india_only=False):
    with gzip.open(path,'rt',encoding='utf-8') as f:
        for line in f:
            raw=json.loads(line)
            if not isinstance(raw,dict): raise ValueError('Unexpected OFF record')
            if raw.get('obsolete') in (True,1,'1'): continue
            countries=tags(raw.get('countries_tags'))
            if india_only and 'en:india' not in countries: continue
            ref=barcode(str(raw.get('code') or raw.get('_id') or ''))
            if not ref: yield None; continue
            # JSONL dump uses product_name and language-suffixed fields. Retain all provided label text languages.
            labels=[v for k,v in raw.items() if re.fullmatch(r'product_name_[a-zA-Z0-9_-]{2,20}',k) and isinstance(v,str)]
            name=text(raw.get('product_name')) or text(raw.get('product_name_en')) or text(raw.get('product_name_hi')) or next((v for v in labels if text(v)),'')
            ingredients={k.removeprefix('ingredients_text_') if k!='ingredients_text' else 'und':v for k,v in raw.items() if (k=='ingredients_text' or re.fullmatch(r'ingredients_text_[a-zA-Z0-9_-]{2,20}',k)) and text(v)}
            parsed=raw.get('ingredients') if isinstance(raw.get('ingredients'),(list,dict)) else None
            yield record('openfoodfacts',ref,name,raw.get('brands'),ref,labels,countries,ingredients,raw.get('allergens'),tags(raw.get('allergens_tags')),raw.get('traces'),tags(raw.get('traces_tags')),parsed,raw.get('last_modified_t'),checksum)

def prepare(source,path,out,india_only=False):
    checksum=sha(path); count=Counter(); part=out.with_suffix(out.suffix+'.part')
    h=hashlib.sha256(); size=0
    with part.open('wb') as f:
        rows=usda(path,checksum) if source=='usda' else off(path,checksum,india_only)
        for r in rows:
            count['sourceRowsRead']+=1
            if r is None: count['skippedInvalidOrOversized']+=1;continue
            b=(json.dumps(r,ensure_ascii=False,separators=(',',':'))+'\n').encode();f.write(b);h.update(b);size+=len(b)
            count['records']+=1
            if r['sourceIngredientsText']:count['withIngredientsText']+=1
            if r['sourceParsedIngredients']:count['withSourceParsedIngredients']+=1
            if r['sourceAllergensText'] or r['sourceAllergenTags']:count['withReportedAllergens']+=1
            if r['sourceTracesText'] or r['sourceTraceTags']:count['withReportedTraces']+=1
            if any(key(c) in ('en india','india') for c in r['marketTags']):count['indiaMarketRecords']+=1
    if not count['records']: raise ValueError('No valid records; refusing empty import')
    if sha(path)!=checksum: raise ValueError('Source archive changed during preparation')
    part.replace(out)
    manifest={'schemaVersion':1,'source':source,'sourceDownload':USDA_URL if source=='usda' else OFF_URL,'archiveSha256':checksum,'dataSha256':h.hexdigest(),'dataBytes':size,'indiaOnly':india_only,**{k:count[k] for k in ['sourceRowsRead','records','withIngredientsText','withSourceParsedIngredients','withReportedAllergens','withReportedTraces','indiaMarketRecords','skippedInvalidOrOversized']}}
    target=out.with_suffix('.manifest.json');tmp=target.with_suffix('.part');tmp.write_text(json.dumps(manifest,indent=2));tmp.replace(target)
    print(json.dumps(manifest,indent=2))

def self_test():
    with tempfile.TemporaryDirectory() as t:
        d=pathlib.Path(t); u=d/'usda.zip';o=d/'off.gz'
        with zipfile.ZipFile(u,'w') as z:
            z.writestr('root/food.csv','fdc_id,description\n1,Example sauce\n2,Plain rice\n')
            z.writestr('root/branded_food.csv','fdc_id,ingredients,gtin_upc,market_country,brand_name\n1,"soy, wheat",01234567,India,Example\n2,,12345678,US,Example\n')
        with gzip.open(o,'wt',encoding='utf-8') as f:f.write(json.dumps({'code':'01234567','product_name':'Example sauce','product_name_hi':'उदाहरण','ingredients_text':'Soy, wheat','allergens_tags':['en:soybeans'],'traces_tags':['en:milk'],'countries_tags':['en:india'],'ingredients':[{'text':'Soy','ingredients':[{'text':'Water'}]}]})+'\n')
        a=list(usda(u,'a'*64)); b=list(off(o,'b'*64,True))
        assert len(a)==2 and a[0]['sourceIngredientsText']['und']=='soy, wheat' and a[0]['barcode']=='01234567' and a[1]['sourceAllergenTags']==[]
        assert len(b)==1 and b[0]['sourceParsedIngredients'][0]['ingredients'][0]['text']=='Water' and b[0]['sourceTraceTags']==['en:milk'] and 'उदाहरण' in b[0]['nameKeys']
        assert all(r['allergenStatus']=='unknown_review_required' for r in a+b)
        assert list(off(o,'b'*64))==b
        prepare('usda',u,d/'test.jsonl');assert json.loads((d/'test.manifest.json').read_text())['records']==2
    print('PASS: streaming USDA CSV join, multilingual OFF labels, nested source ingredients, raw allergen/traces separation, checksum and unknown status.')

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--self-test',action='store_true');p.add_argument('--source',choices=['usda','off']);p.add_argument('--input',type=pathlib.Path);p.add_argument('--output',type=pathlib.Path);p.add_argument('--india-only',action='store_true');a=p.parse_args()
    if a.self_test:self_test()
    else:
        if not a.source or not a.input or not a.output or (a.india_only and a.source!='off'):p.error('Provide source/input/output; India filter is OFF only')
        prepare(a.source,a.input,a.output,a.india_only)
