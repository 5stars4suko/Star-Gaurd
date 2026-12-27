export const staffQuestions=['Why do you want this staff position?','What relevant experience do you have?','What is your availability and timezone?','How would you handle a rule violation?','What would you contribute to our team?'];
export const staffActive=['creating','pending','interview','awaiting_rules','granting'];
export const staffNext=(status,action)=>({pending:{interview:'interview',deny:'denied'},interview:{accept:'awaiting_rules',deny:'denied'},awaiting_rules:{ack:'accepted',deny:'denied'}})[status]?.[action]||null;
export const staffReviewer=(actor,applicant,roles,reviewers)=>actor!==applicant&&reviewers.some(r=>roles.includes(r));
export function validateQuestions(q){if(!Array.isArray(q)||q.length!==5||q.some(x=>typeof x!=='string'||!x.trim()||x.length>45))throw Error('Configure exactly five questions, each 1–45 characters');return q.map(x=>x.trim());}
export function validateStaffAnswers(a){if(!Array.isArray(a)||a.length!==5||a.some(x=>typeof x!=='string'||!x.trim()||x.length>700))throw Error('Answer all five questions (maximum 700 characters each)');return a.map(x=>x.trim());}

export const staffCanAck=(actor,applicant,status)=>actor===applicant&&status==='awaiting_rules';
export const staffGrantMode=bits=>(BigInt(bits)&((1n<<3n)|(1n<<5n)|(1n<<28n)|(1n<<29n)))!==0n?'manual':'auto';
export const staffPermissionsUnchanged=(approved,current)=>(BigInt(current)&~BigInt(approved))===0n;
export function staffMayGrant({owner,manageRoles,aboveRole,aboveApplicant,permissions,rolePermissions}){
 return owner||!!(manageRoles&&aboveRole&&aboveApplicant&&((BigInt(permissions)&8n)!==0n||staffPermissionsUnchanged(permissions,rolePermissions)));
}
