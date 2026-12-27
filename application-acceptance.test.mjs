import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultAcceptance,validateAcceptance,renderAcceptance,deliverAcceptance} from './application-acceptance.mjs';
const context={server:'Module SMP',user:'<@123456789012345678>',ign:'Player_1'};
const invite='https://discord.gg/example';
test('old servers retain the original acceptance welcome by default',()=>{
 assert.equal(renderAcceptance(defaultAcceptance,context),'Welcome to Module SMP! Your SMP application has been accepted and your SMP Member role granted.');
});
test('custom message expands the approved placeholders and positions the invite',()=>{
 const c=validateAcceptance({enabled:true,message:'Welcome {user} to {server}! IGN: {ign}\n{invite}',invite});
 assert.equal(renderAcceptance(c,context),'Welcome <@123456789012345678> to Module SMP! IGN: Player_1\n'+invite);
 assert.equal(renderAcceptance({...c,message:'Welcome {ign}!'},context),'Welcome Player_1!\n\n**Private server invite:** '+invite);
 assert.equal(renderAcceptance({...c,invite:'',message:'Welcome {ign}!'},context),'Welcome Player_1!');
});
test('rejects unsafe links and oversized expanded messages',()=>{
 for(const link of ['http://discord.gg/example','javascript:alert(1)','https://user:pass@discord.gg/invite','https://discord.gg/invite extra','https://example.com/<x>','https://example.com/'+ 'x'.repeat(401)])assert.throws(()=>validateAcceptance({enabled:true,message:'Welcome!',invite:link}));
 assert.throws(()=>validateAcceptance({enabled:true,message:'{server}'.repeat(100),invite:''}));
 assert.throws(()=>validateAcceptance({enabled:true,message:'',invite:''}));
 assert.throws(()=>validateAcceptance({enabled:true,message:'{invite}',invite:''}));
});
test('placeholder substitutions are literal, not recursively expanded',()=>{
 const c=validateAcceptance({enabled:true,message:'{server}',invite:''});
 assert.equal(renderAcceptance(c,{...context,server:'{invite}'}),'{invite}');
});
test('delivery only targets the accepted member, with mentions suppressed',async()=>{
 const messages=[];
 const result=await deliverAcceptance({send:async p=>messages.push(p)},{...defaultAcceptance,invite},context);
 assert.deepEqual(result,{status:'sent'});
 assert.equal(messages.length,1);assert.ok(messages[0].content.includes(invite));assert.deepEqual(messages[0].allowedMentions,{parse:[]});
});
test('failed DM returns private fallback; disabling sends nothing',async()=>{
 let attempts=0;const member={send:async()=>{attempts++;throw Error('DM closed');}};
 const result=await deliverAcceptance(member,{...defaultAcceptance,invite},context);
 assert.equal(result.status,'failed');assert.ok(result.content.includes(invite));
 assert.deepEqual(await deliverAcceptance(member,{...defaultAcceptance,enabled:false},context),{status:'disabled'});
 assert.equal(attempts,1);
});
