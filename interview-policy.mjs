export const interviewQuestions={
 mod:[
  'Why do you want to join our moderation team?',
  'What previous moderation experience do you have?',
  'What makes you stand out from other applicants?',
  'How would you handle two members arguing?',
  'What would you do if your friend broke a rule?',
  'How would you handle a member constantly provoking you?',
  'What would you do if someone falsely accused another member?',
  'When should a situation be escalated to an administrator?',
  'How would you handle a member attempting to bypass punishment?',
  'What would you do if another moderator abused their permissions?',
  'How would you respond to someone publicly criticizing your moderation?',
  'What would you do if a member was punished without sufficient evidence?',
  "How would you handle a situation that isn't covered by the rules?",
  'How would you remain unbiased when moderating?',
  'Why should we trust you with moderation permissions?'
 ],
 admin:[
  'Why do you want to become an administrator?',
  'What previous administrative experience do you have?',
  'What qualities make you a good leader?',
  'How would you handle a conflict between two staff members?',
  'What would you do if a moderator abused their permissions?',
  'How would you respond to a server raid?',
  'How would you investigate a complaint against a staff member?',
  'How would you handle an inactive or underperforming moderator?',
  'What factors would you consider before promoting someone?',
  'How would you handle a disagreement with upper management?',
  'What would you do if confidential staff information was leaked?',
  'How would you respond if a staff member issued an unfair punishment?',
  'How would you improve communication within the staff team?',
  'What changes would you make to improve our community?',
  'Why should we trust you with administrative responsibilities?'
 ],
 smp:[
  'Why do you want to join Module SMP?',
  'What makes you different from other applicants?',
  'What previous SMP experience do you have?',
  'What type of content do you plan to create?',
  'How often do you plan to upload or stream SMP content?',
  'How active do you expect to be on the SMP?',
  "How would you contribute to the server's community?",
  'How would you handle a disagreement with another player?',
  'What would you do if you discovered another player cheating?',
  'How would you react to losing valuable gear during gameplay?',
  'What are your long-term goals for the SMP?',
  'Are you comfortable collaborating with other content creators?',
  "How would you contribute to the SMP's storylines and events?",
  'What would you do if another player ruined your recording?',
  'Why should we choose you over other SMP applicants?'
 ]
};
export const interviewLabels={mod:'Moderator',admin:'Administrator',smp:'SMP member'};
export const validInterviewType=type=>Object.hasOwn(interviewLabels,type);
export const compatibleInterview=(source,type)=>validInterviewType(type)&&(source==='smp'?type==='smp':source==='staff'&&type!=='smp');
export function validateInterviewQuestions(questions){
 if(!Array.isArray(questions)||questions.length<15||questions.length>25||questions.some(q=>typeof q!=='string'||!q.trim()||q.length>180||/[\r\n]/.test(q)))throw Error('Provide 15–25 questions, one per line, each 1–180 characters.');
 return questions.map(q=>q.trim());
}
export function eligibleAnswer(session,message){
 if(!session||session.status!=='active'||!session.prompt_id||session.applicant!==message.author||session.guild!==message.guild||session.channel!==message.channel||message.bot||message.webhook||typeof message.content!=='string'||!message.content.trim()||message.content.length>4000)return false;
 try{return BigInt(message.id)>BigInt(session.prompt_id)&&session.answers.length<session.questions.length;}catch{return false;}
}
export function interviewReviewer(ticket,actor,roles){return !!ticket&&ticket.status==='interview'&&actor!==ticket.applicant&&ticket.reviewers.some(id=>roles.includes(id));}
export function transcript(session){
 return ['STAR GUARD — '+interviewLabels[session.kind]+' INTERVIEW','Application #'+session.request_id+' ('+session.source+')','Applicant ID: '+session.applicant,'Questions answered: '+session.answers.length+'/'+session.questions.length,'',...session.questions.slice(0,session.answers.length).flatMap((q,n)=>['QUESTION '+(n+1)+': '+q,'ANSWER: '+session.answers[n].text,''])].join('\n');
}
