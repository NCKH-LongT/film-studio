import './test-account-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';

// Create a stored ZIP fixture using Node's built-in CRC32, without a host zip command.
function makeZip(root) {
  const localParts = [];
  const directoryParts = [];
  let offset = 0;

  for (const folder of ['manifests', 'assets']) {
    for (const file of readdirSync(join(root, folder)).sort()) {
      const name = Buffer.from(folder + '/' + file);
      const data = readFileSync(join(root, folder, file));
      const checksum = crc32(data);

      const header = Buffer.alloc(30);
      header.writeUInt32LE(0x04034b50, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(0x0800, 6);
      header.writeUInt16LE(0x0021, 12); // DOS date: 1980-01-01.
      header.writeUInt32LE(checksum, 14);
      header.writeUInt32LE(data.length, 18);
      header.writeUInt32LE(data.length, 22);
      header.writeUInt16LE(name.length, 26);
      localParts.push(header, name, data);

      const entry = Buffer.alloc(46);
      entry.writeUInt32LE(0x02014b50, 0);
      entry.writeUInt16LE(20, 4);
      header.copy(entry, 6, 4, 30);
      entry.writeUInt32LE(offset, 42);
      directoryParts.push(entry, name);
      offset += header.length + name.length + data.length;
    }
  }

  const directory = Buffer.concat(directoryParts);
  const count = directoryParts.length / 2;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, directory, end]);
}

const base=process.env.API_URL||'http://localhost:43181';
async function call(path,token,body,method='GET'){const r=await fetch(`${base}/v1/${path}`,{method,headers:{...(token?{authorization:`Bearer ${token}`}:{}) ,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};}
const dir=mkdtempSync(join(tmpdir(),'film-zip-'));
try {
  mkdirSync(join(dir,'manifests')); mkdirSync(join(dir,'assets'));
  writeFileSync(join(dir,'manifests','export-manifest.json'),JSON.stringify({schemaVersion:'1.0',projectKey:'test',exportId:`zip-${Date.now()}`,source:'test',items:[{logicalId:'CHAR_ZIP_001',type:'character_image',path:'assets/character.md'},{logicalId:'CHAR_ZIP_001',type:'character_image',path:'assets/master.png'}]}));
  writeFileSync(join(dir,'assets','character.md'),'---\nschema_version: "1.0"\nid: CHAR_ZIP_001\ntype: character\nname: ZIP Character\n---\n# ZIP Character\n');
  writeFileSync(join(dir,'assets','master.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lD8AAAAASUVORK5CYII=','base64'));
  const reg=await call('auth/register',null,{email:`zip-${Date.now()}@example.test`,password:'safe-test-password',workspaceName:'ZIP Test'},'POST');assert.equal(reg.status,201);
  const token=reg.data.accessToken, me=await call('auth/me',token), project=await call('projects',token,{workspaceId:me.data.memberships[0].workspaceId,name:'ZIP Pilot'},'POST');
  const form=new FormData();form.append('file',new Blob([makeZip(dir)],{type:'application/zip'}),'package.zip');
  const res=await fetch(`${base}/v1/projects/${project.data.id}/import-zip`,{method:'POST',headers:{authorization:`Bearer ${token}`},body:form});const batch=await res.json();assert.equal(res.status,201,JSON.stringify(batch));assert.equal(batch.items.length,1);assert.equal(batch.items[0].mediaState,'READY');
  const approved=await call(`imports/items/${batch.items[0].id}/review`,token,{action:'approve'},'POST');assert.equal(approved.status,201);
  writeFileSync(join(dir,'assets','prop.json'),JSON.stringify({schema_version:'1.0',id:'PROP_ZIP_001',type:'prop',name:'Lantern',images:{master:'assets/prop.png'}}));
  writeFileSync(join(dir,'assets','location.yaml'),'schema_version: "1.0"\nid: LOC_ZIP_001\ntype: location\nname: Station\n');
  writeFileSync(join(dir,'manifests','export-manifest.json'),JSON.stringify({schemaVersion:'1.0',projectKey:'test',exportId:`structured-${Date.now()}`,source:'test',items:[{logicalId:'PROP_ZIP_001',type:'prop',path:'assets/prop.json'},{logicalId:'LOC_ZIP_001',type:'location',path:'assets/location.yaml'}]}));
  const structuredForm=new FormData();structuredForm.append('file',new Blob([makeZip(dir)],{type:'application/zip'}),'structured.zip');
  const structuredResponse=await fetch(`${base}/v1/projects/${project.data.id}/import-zip`,{method:'POST',headers:{authorization:`Bearer ${token}`},body:structuredForm});
  const structured=await structuredResponse.json();assert.equal(structuredResponse.status,201,JSON.stringify(structured));assert.equal(structured.items.length,2);
  assert.deepEqual(new Set(structured.items.map(item=>item.name)),new Set(['Lantern','Station']));
  assert.equal(structured.items.find(item=>item.logicalId==='PROP_ZIP_001').mediaState,'PENDING_BINARY');
  writeFileSync(join(dir,'manifests','export-manifest.json'),JSON.stringify({schemaVersion:'1.0',projectKey:'test',exportId:`unsafe-${Date.now()}`,source:'test',items:[{logicalId:'CHAR_ZIP_002',type:'character_image',path:'../outside.png'}]}));
  const unsafeForm=new FormData();unsafeForm.append('file',new Blob([makeZip(dir)],{type:'application/zip'}),'unsafe.zip');
  const unsafe=await fetch(`${base}/v1/projects/${project.data.id}/import-zip`,{method:'POST',headers:{authorization:`Bearer ${token}`},body:unsafeForm});assert.equal(unsafe.status,400);
  console.log(JSON.stringify({ok:true,checks:['manifest ZIP','Markdown/JSON/YAML','PNG storage','review approval','unsafe path rejection']}));
} finally { rmSync(dir,{recursive:true,force:true}); }
