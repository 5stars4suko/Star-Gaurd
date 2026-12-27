// Public application announcements never use the private acceptance DM or invite.
export const defaultAcceptedMessage='🎉 Congratulations {user}! Your application has been accepted. Welcome to {server}!';
export const applicationsOpen=(cfg,guildConfig)=>!!cfg&&(cfg.integrated?!!guildConfig?.smp:cfg.applications_open!==false);
export function statusChannelIds(cfg,guildConfig){
 const channels=cfg?.integrated?guildConfig?.channels||{}:{};
 return {status:cfg?.status_channel||channels['📊・application-status']||null,accepted:cfg?.accepted_channel||channels['🎬・accepted-creators']||null};
}
export function renderAccepted(message,{userId,server,ign}){
 if(!/^\d{17,20}$/.test(userId))throw Error('Invalid applicant ID.');
 const mention='<@'+userId+'>',template=message??defaultAcceptedMessage;
 const fields={user:mention,server:String(server??'').slice(0,100),ign:String(ign??'').slice(0,16)};
 let content=template.replace(/\{(user|server|ign)\}/g,(_,key)=>fields[key]).trim();
 if(!content.includes(mention))content=mention+' '+content;
 if(content.length>1900)throw Error('Accepted message is too long after placeholders are filled in.');
 return {content,allowedMentions:{parse:[],users:[userId],roles:[],repliedUser:false}};
}
export function validateAcceptedMessage(message){
 if(typeof message!=='string'||!message.trim()||message.length>1500)throw Error('Enter an accepted message of 1–1500 characters.');
 if(message.includes('{invite}'))throw Error('Private invite placeholders cannot be used in public announcements.');
 renderAccepted(message,{userId:'12345678901234567890',server:'S'.repeat(100),ign:'I'.repeat(16)});
 return message.trim();
}
