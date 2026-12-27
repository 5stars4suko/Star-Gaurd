import test from 'node:test';
import assert from 'node:assert/strict';
import {staffQuestions,staffNext,staffReviewer,validateQuestions,validateStaffAnswers,staffActive,staffCanAck,staffGrantMode,staffPermissionsUnchanged,staffMayGrant} from './staff-recruitment-policy.mjs';
test('staff application must go through interview before acceptance',()=>{assert.equal(staffNext('pending','interview'),'interview');assert.equal(staffNext('pending','accept'),null);assert.equal(staffNext('interview','accept'),'awaiting_rules');assert.equal(staffNext('pending','deny'),'denied');assert.equal(staffNext('accepted','deny'),null);});
test('configured reviewers cannot review their own applications',()=>{assert.equal(staffReviewer('reviewer','applicant',['team'],['team']),true);assert.equal(staffReviewer('admin','applicant',['admin'],['team']),false);assert.equal(staffReviewer('applicant','applicant',['team'],['team']),false);});
test('default and custom questions comply with Discord limits',()=>{assert.equal(validateQuestions(staffQuestions).length,5);assert.throws(()=>validateQuestions(['a']));assert.throws(()=>validateQuestions(['a','b','c','d','x'.repeat(46)]));});
test('all five responses required, length bounded',()=>{assert.deepEqual(validateStaffAnswers([' a ','b','c','d','e']),['a','b','c','d','e']);assert.throws(()=>validateStaffAnswers(['a','b','c','d','']));assert.throws(()=>validateStaffAnswers(['a','b','c','d','x'.repeat(701)]));assert.ok(!staffActive.includes('accepted'));});

test('only accepted applicant acknowledges rules; pending acknowledgement and role grants remain active',()=>{
 assert.equal(staffNext('awaiting_rules','ack'),'accepted');
 assert.equal(staffNext('interview','ack'),null);
 assert.equal(staffNext('accepted','ack'),null);
 assert.equal(staffCanAck('applicant','applicant','awaiting_rules'),true);
 assert.equal(staffCanAck('reviewer','applicant','awaiting_rules'),false);
 assert.equal(staffCanAck('applicant','applicant','granting'),false);
 assert.ok(staffActive.includes('awaiting_rules')&&staffActive.includes('granting'));
});
test('privileged management roles require manual assignment; moderation roles are eligible',()=>{
 for(const bit of [3n,5n,28n,29n])assert.equal(staffGrantMode(1n<<bit),'manual');
 assert.equal(staffGrantMode(1n<<2n),'auto');
 assert.equal(staffGrantMode(1n<<40n),'auto');
 assert.equal(staffPermissionsUnchanged(4n,4n),true);
 assert.equal(staffPermissionsUnchanged(4n,12n),false);
});
test('reviewer must have role management authority and higher hierarchy',()=>{
 const x={owner:false,manageRoles:true,aboveRole:true,aboveApplicant:true,permissions:4n,rolePermissions:4n};
 assert.equal(staffMayGrant(x),true);
 assert.equal(staffMayGrant({...x,manageRoles:false}),false);
 assert.equal(staffMayGrant({...x,aboveRole:false}),false);
 assert.equal(staffMayGrant({...x,aboveApplicant:false}),false);
 assert.equal(staffMayGrant({...x,permissions:0n}),false);
 assert.equal(staffMayGrant({...x,permissions:8n}),true);
 assert.equal(staffMayGrant({...x,owner:true,manageRoles:false}),true);
});
