/**
 * Local preparation only. Run in a trusted, private operator environment.
 * Input: JSON array of {id,username} exported from the CURRENT active staff directory.
 * The passwords are NOT printed, committed or sent to any service.
 * Do not run against a populated credential table. No reset or overwrite SQL.
 */
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {verifier} from '../cloudflare-worker/access.js';
const dir=path.resolve('private-data');
const rows=JSON.parse(fs.readFileSync(path.join(dir,'active-staff.json'),'utf8'));
if (!Array.isArray(rows)||!rows.length||new Set(rows.map(r=>r.id)).size!==rows.length||
    new Set(rows.map(r=>r.username?.trim().toLowerCase())).size!==rows.length)throw new Error('Check active staff and unique names');
if(!rows.some(r=>r.id==='EMP-00'))throw new Error('Confirm the administrator before activation.');
const batch=[],out=[];
for (const row of rows) {
 const user=row.username.trim().toLowerCase();
 if(!/^EMP-[0-9]{2,12}$/.test(row.id)||!user||user.length>100||/[\s<>\x00-\x1f]/.test(user)||row.isExcluded||row.accountStatus&&row.accountStatus!=='نشط')throw new Error('Check account data');
 const secret=randomBytes(18).toString('base64url');
 const result=await verifier(secret);
 out.push({id:row.id,username:user,temporaryPassword:secret});
 const name=user.replaceAll("'","''");
 batch.push(`INSERT INTO ops_auth (employee_id,username,salt,verifier,must_change) VALUES ('${row.id}','${name}','${result.salt}','${result.verifier}',1);`);
}
if (['enrolment.json','init-auth.sql'].some(f=>fs.existsSync(path.join(dir,f))))throw new Error('Do not overwrite an existing enrolment');
const opts={flag:'wx',mode:0o600};
fs.writeFileSync(path.join(dir,'enrolment.json'),JSON.stringify(out,null,2),opts);
fs.writeFileSync(path.join(dir,'init-auth.sql'),batch.join('\n')+'\n',opts);
console.log('Created private enrolment material for %d accounts. No changes deployed.',rows.length);
