"""Bundle the standalone server adapters and site frontend into one Worker module."""
from pathlib import Path
import json,base64,mimetypes,re,shutil,os
from urllib.parse import urlsplit
root=Path(__file__).resolve().parents[1]
dist=root/'dist';client=root/'client'
# A fixed, build-time trusted origin protects origin checks and OAuth callbacks.
placeholder='https://projectpress.example'
origin=os.environ.get('PROJECTPRESS_ORIGIN') or placeholder
parsed=urlsplit(origin)
if (parsed.scheme!='https' or not parsed.hostname or parsed.username or parsed.password
    or parsed.path or parsed.query or parsed.fragment or not re.fullmatch(r'https://[a-z0-9.-]+(?::[0-9]{1,5})?',origin)):
 raise SystemExit('PROJECTPRESS_ORIGIN must be a lowercase HTTPS origin without a path, credentials, query or trailing slash.')
digest=os.environ.get('PROJECTPRESS_REVIEWED_SLIDE_DIGEST','')
if digest and not re.fullmatch(r'[0-9a-f]{64}',digest):
 raise SystemExit('PROJECTPRESS_REVIEWED_SLIDE_DIGEST must be a lowercase SHA-256 hexadecimal digest.')
def configure(s):
 return s.replace(placeholder,origin).replace('__PROJECTPRESS_REVIEWED_SLIDE_DIGEST__',digest)
if dist.exists():shutil.rmtree(dist)
(dist/'server').mkdir(parents=True)
manifest=root/'.openai/hosting.json'
if manifest.is_file():
 (dist/'.openai').mkdir()
 shutil.copyfile(manifest,dist/'.openai/hosting.json')
shutil.copytree(root/'drizzle',dist/'drizzle')
assets={}
special={'.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.html':'text/html; charset=utf-8','.svg':'image/svg+xml','.json':'application/json; charset=utf-8','.ttf':'font/ttf','.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','.pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation'}
for f in sorted(client.rglob('*')):
 if f.is_file():
  name='/'+f.relative_to(client).as_posix()
  data=configure(f.read_text()).encode() if f.suffix in ('.html','.js','.mjs','.json') and '/vendor/' not in f.as_posix() else f.read_bytes()
  assets[name]={'mime':special.get(f.suffix,mimetypes.guess_type(f)[0] or 'application/octet-stream'),'base64':base64.b64encode(data).decode()}
parts=[(client/'plan-quality.js').read_text()]
for file,names in [('model-key-vault.mjs',['handleModelKeyRequest','resolveModelConfig','consumeModelQuota']),('model-gateway.mjs',['handleModelRequest']),('google-connector.mjs',['handleGoogle']),('canva-connector.mjs',['handleCanva'])]:
 src=configure((root/'worker'/file).read_text())
 assert not re.search(r'^\s*import\s',src,re.M),file
 src=re.sub(r'^export\s+','',src,flags=re.M)
 parts.append('const {'+','.join(names)+'}=(()=>{\n'+src+'\nreturn {'+','.join(names)+'};\n})();\n')
parts.append('const ASSETS='+json.dumps(assets,separators=(',',':'))+';\n')
parts.append((root/'worker'/'index.mjs').read_text())
out=dist/'server/index.js';out.write_text('\n'.join(parts))
print(f'Bundled {len(assets)} original assets, 4 server adapters, {out.stat().st_size:,} bytes.')
