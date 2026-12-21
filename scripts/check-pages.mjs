import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {integrate,release} from '../src/timetable/integration.js';
const folder=path.resolve(process.argv[2]||'../pages');
const assets=path.join(folder,'assets');
const data=fs.readFileSync(path.join(assets,release));
const js=await integrate(data,pathToFileURL(assets+'/'));
execFileSync(process.execPath,['--input-type=module','--check'],{input:js,stdio:['pipe','ignore','pipe']});
for(const name of fs.readdirSync(new URL('../src/timetable/',import.meta.url))){
 if(!fs.readFileSync(new URL('../src/timetable/'+name,import.meta.url)).equals(fs.readFileSync(path.join(assets,'timetable',name))))
   throw new Error('Check published module '+name);
}
if(!fs.readFileSync(path.join(folder,'index.html'),'utf8').includes('assets/timetable/entry.js'))throw new Error('Missing entry');
console.log('Pages input, integration and client modules match.');
