import test from 'node:test';
import assert from 'node:assert/strict';
import {interviewQuestions,validateInterviewQuestions,compatibleInterview,eligibleAnswer,interviewReviewer,transcript} from './interview-policy.mjs';
test('SMP defaults have 20 approved questions, staff sets retain 15',()=>{for(const [kind,q] of Object.entries(interviewQuestions)){assert.equal(q.length,kind==='smp'?20:15);assert.deepEqual(validateInterviewQuestions(q),q);}assert.equal(interviewQuestions.smp[7],'What is your first content idea for Module SMP?');assert.equal(interviewQuestions.smp[17],'How would you separate in-game rivalry from personal conflicts?');assert.equal(interviewQuestions.smp[19],'Why should we choose you as a Module SMP member?');});
test('custom question sets enforce 15–25 and length limits',()=>{assert.throws(()=>validateInterviewQuestions(['a']));assert.throws(()=>validateInterviewQuestions(Array(26).fill('a')));assert.throws(()=>validateInterviewQuestions(Array(15).fill('x'.repeat(181))));assert.deepEqual(validateInterviewQuestions(Array(15).fill(' a ')),Array(15).fill('a'));});
test('interview type must match the ticket system',()=>{assert.equal(compatibleInterview('smp','smp'),true);assert.equal(compatibleInterview('staff','mod'),true);assert.equal(compatibleInterview('staff','admin'),true);assert.equal(compatibleInterview('staff','smp'),false);assert.equal(compatibleInterview('smp','admin'),false);});
test('only configured reviewers can manage an active interview, not the applicant',()=>{const t={status:'interview',applicant:'a',reviewers:['r']};assert.equal(interviewReviewer(t,'b',['r']),true);assert.equal(interviewReviewer(t,'a',['r']),false);assert.equal(interviewReviewer(t,'b',['other']),false);assert.equal(interviewReviewer({...t,status:'accepted'},'b',['r']),false);});
test('only a new text answer by the applicant in the same ticket advances',()=>{
 const s={status:'active',prompt_id:'100',applicant:'a',guild:'g',channel:'c',questions:['Q1','Q2'],answers:[]};
 const m={author:'a',guild:'g',channel:'c',id:'101',content:'answer'};
 assert.equal(eligibleAnswer(s,m),true);
 for(const patch of [{author:'b'},{channel:'wrong'},{guild:'wrong'},{bot:true},{webhook:true},{id:'99'},{id:'100'},{content:' '},{content:'x'.repeat(4001)}])assert.equal(eligibleAnswer(s,{...m,...patch}),false);
 for(const patch of [{prompt_id:null},{status:'stopped'},{answers:[{},{}]}])assert.equal(eligibleAnswer({...s,...patch},m),false);
});
test('transcript preserves all answers without truncation or public mentions',()=>{
 const s={source:'staff',kind:'mod',request_id:'12',applicant:'123',questions:['Q1','Q2'],answers:[{text:'long '.repeat(800)}]};
 const out=transcript(s);assert.ok(out.includes('long '.repeat(800)));assert.ok(out.includes('Questions answered: 1/2'));assert.ok(!out.includes('Q2'));
});
