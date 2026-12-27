export const staffQuestions=['Why do you want this staff position?','What relevant experience do you have?','What is your availability and timezone?','How would you handle a rule violation?','What would you contribute to our team?'];
export const staffActive=['creating','pending','interview'];
export const staffNext=(status,action)=>({pending:{interview:'interview',deny:'denied'},interview:{accept:'accepted',deny:'denied'}})[status]?.[action]||null;
export const staffReviewer=(actor,applicant,roles,reviewers)=>actor!==applicant&&reviewers.some(r=>roles.includes(r));
export function validateQuestions(q){if(!Array.isArray(q)||q.length!==5||q.some(x=>typeof x!=='string'||!x.trim()||x.length>45))throw Error('Configure exactly five questions, each 1–45 characters');return q.map(x=>x.trim());}
export function validateStaffAnswers(a){if(!Array.isArray(a)||a.length!==5||a.some(x=>typeof x!=='string'||!x.trim()||x.length>700))throw Error('Answer all five questions (maximum 700 characters each)');return a.map(x=>x.trim());}
