// Private, per-guild acceptance messages. No network lookups or invite creation.
export const defaultAcceptanceMessage='Welcome to {server}! Your SMP application has been accepted and your SMP Member role granted.';
export const defaultAcceptance=Object.freeze({enabled:true,message:defaultAcceptanceMessage,invite:''});
const maxMessage=1400,maxInvite=400,maxRendered=1750;
const placeholders=/\{(server|user|ign|invite)\}/g;
export function renderAcceptance(config,{server,user,ign}){
 const c={...defaultAcceptance,...config},values={server:String(server??'').slice(0,100),user:String(user??'').slice(0,23),ign:String(ign??'').slice(0,16),invite:c.invite};
 let message=c.message.replace(placeholders,(_,key)=>values[key]);
 if(c.invite&&!c.message.includes('{invite}'))message+='\n\n**Private server invite:** '+c.invite;
 message=message.trim();
 if(!message||message.length>maxRendered)throw Error('Acceptance message is empty or too long after placeholders are filled in.');
 return message;
}
export function validateAcceptance({enabled,message,invite}){
 if(typeof enabled!=='boolean'||typeof message!=='string'||!message.trim()||message.length>maxMessage||typeof invite!=='string')throw Error('Provide an acceptance message of 1–1400 characters.');
 const link=invite.trim();
 if(link){
  let u;try{u=new URL(link);}catch{throw Error('Enter a valid HTTPS invite URL.');}
  if(u.protocol!=='https:'||!u.hostname||u.username||u.password||link.length>maxInvite||/[\s<>\x00-\x1f\x7f]/.test(link))throw Error('Enter a valid HTTPS invite URL of at most 400 characters.');
 }
 const c={enabled,message:message.trim(),invite:link};
 // Check the largest supported substitutions before saving; never truncate an invite.
 renderAcceptance(c,{server:'S'.repeat(100),user:'U'.repeat(23),ign:'I'.repeat(16)});
 return c;
}
export async function deliverAcceptance(member,config,context){
 if(!config.enabled)return {status:'disabled'};
 const content=renderAcceptance(config,context);
 try{await member.send({content,allowedMentions:{parse:[]}});return {status:'sent'};}
 catch{return {status:'failed',content};}
}
