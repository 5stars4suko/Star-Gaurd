import test from 'node:test';
import assert from 'node:assert/strict';
import {applicationsOpen,statusChannelIds,defaultAcceptedMessage,renderAccepted,validateAcceptedMessage} from './application-announcements.mjs';
const ctx={userId:'123456789012345678',server:'Module SMP',ign:'Player_1'};
test('standalone and integrated application states respect their respective switches',()=>{
 assert.equal(applicationsOpen(null,{}),false);
 assert.equal(applicationsOpen({},{}),true);
 assert.equal(applicationsOpen({applications_open:false},{}),false);
 assert.equal(applicationsOpen({integrated:true},{smp:false}),false);
 assert.equal(applicationsOpen({integrated:true},{smp:true}),true);
});
test('integrated channels default to existing layout and explicit choices win',()=>{
 const guild={channels:{'📊・application-status':'1','🎬・accepted-creators':'2'}};
 assert.deepEqual(statusChannelIds({integrated:true},guild),{status:'1',accepted:'2'});
 assert.deepEqual(statusChannelIds({integrated:true,status_channel:'3'},guild),{status:'3',accepted:'2'});
 assert.deepEqual(statusChannelIds({},guild),{status:null,accepted:null});
});
test('accepted announcement pings only the applicant, even when a template contains other mentions',()=>{
 const p=renderAccepted('Welcome {user} to {server}, IGN: {ign}. @everyone <@&123456789012345678>',ctx);
 assert.ok(p.content.includes('<@'+ctx.userId+'>'));
 assert.ok(p.content.includes('Module SMP'));
 assert.deepEqual(p.allowedMentions,{parse:[],users:[ctx.userId],roles:[],repliedUser:false});
});
test('adds a mention if the template omits the applicant',()=>{
 assert.equal(renderAccepted('Congratulations!',ctx).content,'<@'+ctx.userId+'> Congratulations!');
 assert.ok(renderAccepted(defaultAcceptedMessage,ctx).content.includes('Module SMP'));
});
test('rejects private invite placeholder and overly expanded public messages',()=>{
 assert.throws(()=>validateAcceptedMessage('Welcome {invite}'));
 assert.throws(()=>validateAcceptedMessage('{server}'.repeat(100)));
 assert.throws(()=>validateAcceptedMessage(''));
 assert.equal(validateAcceptedMessage(' Welcome {user}! '),'Welcome {user}!');
});
