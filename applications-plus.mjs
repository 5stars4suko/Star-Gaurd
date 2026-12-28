import {stopTicketInterview} from "./interviews.mjs";
import {SlashCommandBuilder,PermissionFlagsBits as P,ChannelType as C,ActionRowBuilder,ButtonBuilder,ButtonStyle,EmbedBuilder,ModalBuilder,TextInputBuilder,TextInputStyle,MessageFlags} from 'discord.js';
import {interactionAdmin,guildAdmin} from './permissions.mjs';
import {defaultAcceptance,validateAcceptance,deliverAcceptance,renderAcceptance} from './application-acceptance.mjs';
import {applicationsOpen,statusChannelIds,defaultAcceptedMessage,renderAccepted,validateAcceptedMessage} from './application-announcements.mjs';
import {escapeHTML as e} from './beta7-policy.mjs';
import {applicationForms,isApplicationType,storedApplicationForm,activeStates,nextState,staffAllowed,canAcknowledge,validateAnswers} from './application-flow.mjs';
const prefix='sgapp:';
const quiet={parse:[]};
const privateReply=(i,content)=>i.deferred?i.editReply({content,allowedMentions:quiet}):i.reply({content,flags:MessageFlags.Ephemeral,allowedMentions:quiet});
const embed=(title,description)=>new EmbedBuilder().setColor(0x9466ed).setTitle(title).setDescription(description);
const button=(id,label,style)=>new ButtonBuilder().setCustomId(prefix+id).setLabel(label).setStyle(style);
const row=(...buttons)=>new ActionRowBuilder().addComponents(...buttons);
const roleIds=m=>m?.roles?.cache?[...m.roles.cache.keys()]:Array.isArray(m?.roles)?m.roles:[];
const read=[P.ViewChannel,P.ReadMessageHistory];
const write=[...read,P.SendMessages,P.AttachFiles,P.EmbedLinks];
const denyWrite=[P.SendMessages,P.SendMessagesInThreads,P.CreatePublicThreads,P.CreatePrivateThreads,P.AddReactions];
const safeRole=(g,r)=>r&&r.guild?.id===g.id&&r.id!==g.id&&!r.managed&&r.editable&&!r.permissions.any(P.Administrator|P.ManageGuild|P.ManageRoles|P.ManageChannels|P.ManageWebhooks|P.BanMembers|P.KickMembers|P.ModerateMembers);
const panelPayload=(open=true)=>({embeds:[embed('✦・APPLY TO THE SMP',(open?'':'**Applications are currently closed.**\n\n')+'Choose how you would like to apply to our server.\n\n**Video Applications**\nSubmit a video showcasing your personality, editing and content ideas.\n\n**Streamer Applications**\nShare your streaming channel, a VOD or clip, and your streaming plans.\n\nAll applications are reviewed by staff based on quality, activity, and community fit.')],components:[row(button('form:video','Video applications',ButtonStyle.Primary).setDisabled(!open),button('form:streamer','Streamer applications',ButtonStyle.Success).setDisabled(!open))],allowedMentions:quiet});
const reviewButtons=a=>a.status==='pending'?[row(button('deny:'+a.id,'Deny',ButtonStyle.Danger),button('interview:'+a.id,'Interview',ButtonStyle.Primary))]:a.status==='interview'?[row(button('deny:'+a.id,'Deny',ButtonStyle.Danger),button('accept:'+a.id,'Accept',ButtonStyle.Success))]:a.status==='awaiting_rules'?[row(button('ack:'+a.id,'I acknowledge the rules',ButtonStyle.Success))]:[];
const staffOverwrites=(g,cfg)=>[{id:g.id,deny:[P.ViewChannel]},{id:g.client.user.id,allow:[...write,P.ManageChannels,P.ManageMessages]},...cfg.staff_roles.map(id=>({id,allow:write}))];
const applicantOverwrite=(id,interview=false)=>interview?{id,allow:write,deny:[P.CreatePublicThreads,P.CreatePrivateThreads]}:{id,allow:read,deny:denyWrite};
const formModal=type=>new ModalBuilder().setCustomId(prefix+'submit:'+type).setTitle(applicationForms[type].label).addComponents(...applicationForms[type].questions.map(([key,label,placeholder,long])=>row(new TextInputBuilder().setCustomId(key).setLabel(label).setPlaceholder(placeholder).setRequired(true).setStyle(long?TextInputStyle.Paragraph:TextInputStyle.Short).setMaxLength(long?700:key==='ign'?16:400))));
export const getApplicationConfig=async(db,guild)=>(await db.query('SELECT * FROM sg_application_config WHERE guild=$1',[guild])).rows[0];
const getRequest=async(db,guild,id)=>(await db.query('SELECT * FROM sg_application_requests WHERE guild=$1 AND id::text=$2',[guild,String(id)])).rows[0];
async function updateState(db,a,status,actor=null,reason=null){
 const r=await db.query('UPDATE sg_application_requests SET status=$3,reviewer=COALESCE($4,reviewer),reason=COALESCE($5,reason),updated=now() WHERE guild=$1 AND id=$2 AND status=$6 RETURNING *',[a.guild,a.id,status,actor,reason,a.status]);
 if(!r.rowCount)throw Error('Application status has changed. Refresh or use the current buttons.');return r.rows[0];
}
const lockSet=new Set();
const inLock=async(key,fn)=>{if(lockSet.has(key))throw Error('This application action is already processing. Try again shortly.');lockSet.add(key);try{return await fn();}finally{lockSet.delete(key);}};
async function upsertMessage(channel,messageId,payload){if(messageId){const prior=await channel.messages.fetch(messageId).catch(()=>null);if(prior?.author?.id===channel.client.user.id)return prior.edit(payload);}return channel.send(payload);}
export async function assertNoActiveApplications(g,db){
 // Recover orphaned application records after a channel/server reset, without treating transient API errors as deletions.
 const open=(await db.query('SELECT * FROM sg_application_requests WHERE guild=$1 AND status=ANY($2::text[])',[g.id,activeStates])).rows;
 for(const a of open){
  if(a.channel){try{const c=await g.channels.fetch(a.channel,{force:true});if(!c)throw Object.assign(Error('Unknown channel'),{code:10003});}catch(e){if(e.code===10003)await updateState(db,a,'failed',null,'Review channel was deleted; please submit a new application.');else throw e;}}
  else if(a.status==='creating'&&Date.now()-new Date(a.updated).getTime()>120000)await updateState(db,a,'failed',null,'Interrupted application creation; please submit again.');
 }
 const active=(await db.query('SELECT count(*)::int AS n FROM sg_application_requests WHERE guild=$1 AND status=ANY($2::text[])',[g.id,activeStates])).rows[0].n;
 if(active)throw Error('Finish existing application tickets before changing the setup. Existing tickets and server layout have not been changed.');
}
export async function withApplicationSetupLock(g,fn){if([...lockSet].some(k=>k.startsWith('submit:'+g.id+':')))throw Error('An application is being submitted; try again shortly.');return inLock('setup:'+g.id,fn);}
async function configure(g,db,{memberRole,rules,staff,requirements,preferred={},integrated=false}){
 if(!staff.length||staff.some(r=>!r))throw Error('Missing application staff roles.');const staffRoles=[...new Set(staff.map(x=>x.id))];
 if(!safeRole(g,memberRole))throw Error('Select a non-privileged SMP member role below Star Guard in the hierarchy.');
 if(!staff.length||staff.some(r=>!r||r.id===g.id||r.guild?.id!==g.id||r.id===memberRole.id||r.managed))throw Error('Staff roles cannot be @everyone or the SMP member role.');
 if(!rules||![C.GuildText,C.GuildAnnouncement].includes(rules.type)||rules.guild.id!==g.id)throw Error('Select an existing rules text channel.');
 const requirementsText=requirements?.trim()||'Follow the server rules, provide honest answers, and make sure all submitted links are accessible to staff. Only one active application is allowed at a time.';
 const existing=await getApplicationConfig(db,g.id);
 await assertNoActiveApplications(g,db);
 const me=await g.members.fetchMe();if(!me.permissions.has(P.ManageChannels)||!me.permissions.has(P.ManageRoles))throw Error('Star Guard requires Manage Channels and Manage Roles.');
 // Never reuse channels just by name. Only channels recorded by this feature can be reused.
 const fetchChannel=async(id,type)=>{if(!id)return null;const ch=await g.channels.fetch(id).catch(()=>null);return ch?.type===type?ch:null;};
 const partial={guild:g.id,staff_roles:staffRoles,member_role:memberRole.id,rules_channel:rules.id};
 await db.query('INSERT INTO sg_application_config(guild,staff_roles,member_role,rules_channel) VALUES($1,$2,$3,$4) ON CONFLICT(guild) DO UPDATE SET staff_roles=EXCLUDED.staff_roles,member_role=EXCLUDED.member_role,rules_channel=EXCLUDED.rules_channel',[g.id,staffRoles,memberRole.id,rules.id]);
 const persist=async(column,id)=>{if(!['public_category','review_category','requirements_channel','apply_channel','requirements_message','panel_message'].includes(column))throw Error('Invalid setup column');await db.query('UPDATE sg_application_config SET '+column+'=$2 WHERE guild=$1',[g.id,id]);};
 const pub=[{id:g.id,allow:read,deny:denyWrite},{id:g.client.user.id,allow:[...write,P.ManageChannels,P.ManageMessages]}];
 let publicCategory=await fetchChannel(existing?.public_category||preferred.public_category,C.GuildCategory);
 if(!publicCategory)publicCategory=await g.channels.create({name:'APPLICATIONS',type:C.GuildCategory,permissionOverwrites:pub,reason:'Star Guard standalone applications'});
 await persist('public_category',publicCategory.id);
 let privateCategory=await fetchChannel(existing?.review_category,C.GuildCategory);
 const priv=staffOverwrites(g,partial);
 if(!privateCategory)privateCategory=await g.channels.create({name:'APPLICATION REVIEW',type:C.GuildCategory,permissionOverwrites:priv,reason:'Star Guard private application review'});
 else await privateCategory.permissionOverwrites.set(priv);
 await persist('review_category',privateCategory.id);
 let req=await fetchChannel(existing?.requirements_channel||preferred.requirements_channel,C.GuildText);
 if(!req)req=await g.channels.create({name:'application-requirements',type:C.GuildText,parent:publicCategory.id,permissionOverwrites:pub});
 await req.permissionOverwrites.set(pub);await persist('requirements_channel',req.id);
 let apply=await fetchChannel(existing?.apply_channel||preferred.apply_channel,C.GuildText);
 if(!apply)apply=await g.channels.create({name:'apply',type:C.GuildText,parent:publicCategory.id,permissionOverwrites:pub});
 await apply.permissionOverwrites.set(pub);await persist('apply_channel',apply.id);
 const reqMessage=await upsertMessage(req,existing?.requirements_message,{embeds:[embed('✦・APPLICATION REQUIREMENTS',requirementsText+'\n\n**Server rules:** <#'+rules.id+'>\n**Apply:** <#'+apply.id+'>')],allowedMentions:quiet});
 await persist('requirements_message',reqMessage.id);
 const panel=await upsertMessage(apply,existing?.panel_message,panelPayload(integrated?true:existing?.applications_open!==false));
 await db.query(`INSERT INTO sg_application_config(guild,staff_roles,member_role,rules_channel,public_category,review_category,requirements_channel,apply_channel,requirements_message,panel_message)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(guild) DO UPDATE SET staff_roles=EXCLUDED.staff_roles,member_role=EXCLUDED.member_role,rules_channel=EXCLUDED.rules_channel,public_category=EXCLUDED.public_category,review_category=EXCLUDED.review_category,requirements_channel=EXCLUDED.requirements_channel,apply_channel=EXCLUDED.apply_channel,requirements_message=EXCLUDED.requirements_message,panel_message=EXCLUDED.panel_message`,[g.id,staffRoles,memberRole.id,rules.id,publicCategory.id,privateCategory.id,req.id,apply.id,reqMessage.id,panel.id]);
 await db.query('UPDATE sg_application_config SET integrated=$2 WHERE guild=$1',[g.id,integrated]);
 return `Application system is ready!\nRequirements: <#${req.id}>\nApply: <#${apply.id}>\nRules: <#${rules.id}>\nReview category: <#${privateCategory.id}>\nStaff roles: ${staffRoles.map(id=>'<@&'+id+'>').join(', ')}\nSMP member role: <@&${memberRole.id}>\nExisting channels were not changed.`;
}
const standaloneOptions=i=>({memberRole:i.options.getRole('smp_member',true),rules:i.options.getChannel('rules',true),staff:[i.options.getRole('staff',true),...Array.from({length:7},(_,n)=>i.options.getRole('staff_'+(n+2)))].filter(Boolean),requirements:i.options.getString('requirements')});
export async function configureSmpApplications(g,db,cfg){
 const roles=cfg.roles, channels=cfg.channels;
 const staff=['Management','Administrator','Moderator','Trial Moderator'].map(k=>g.roles.cache.get(roles[k]));
 const result=await configure(g,db,{memberRole:g.roles.cache.get(roles['SMP Member']),rules:g.channels.cache.get(channels['📜・rules']),staff,integrated:true,preferred:{public_category:cfg.categories.APPLICATIONS,requirements_channel:channels['📋・requirements'],apply_channel:channels['📝・apply']}});
 await syncApplicationStatus(g,db);return result;
}
const guildConfig=async(db,id)=>(await db.query('SELECT config FROM guilds WHERE id=$1',[id])).rows[0]?.config||{};
async function ensureOpen(db,cfg){if(!applicationsOpen(cfg,cfg?.integrated?await guildConfig(db,cfg.guild):{}))throw Error('SMP applications are closed.');}
async function submit(i,db,type){
 if(!isApplicationType(type))throw Error('Written applications are no longer accepted. Choose Video or Streamer.');
 const g=i.guild,cfg=await getApplicationConfig(db,g.id);if(lockSet.has('setup:'+g.id))throw Error('Application setup is in progress. Try again shortly.');if(!cfg?.panel_message||i.channelId!==cfg.apply_channel)throw Error('Application panel is not configured here.');await ensureOpen(db,cfg);
 const applicant=await g.members.fetch(i.user.id);if(applicant.roles.cache.has(cfg.member_role))throw Error('You already have the SMP member role.');
 if(cfg.staff_roles.some(x=>applicant.roles.cache.has(x)))throw Error('Application staff cannot submit an application.');
 const answers=Object.fromEntries(applicationForms[type].questions.map(([k])=>[k,i.fields.getTextInputValue(k).trim()]));validateAnswers(type,answers);
 await i.deferReply({flags:MessageFlags.Ephemeral});
 return inLock('submit:'+g.id+':'+i.user.id,async()=>{
  if(lockSet.has('setup:'+g.id))throw Error('Application setup is in progress. Try again shortly.');
  await ensureOpen(db,await getApplicationConfig(db,g.id));
  const prior=(await db.query('SELECT * FROM sg_application_requests WHERE guild=$1 AND applicant=$2 AND status=ANY($3::text[])',[g.id,i.user.id,activeStates])).rows[0];
  if(prior){await privateReply(i,prior.channel?'You already have an open application: <#'+prior.channel+'>':'Your application is being created. Please contact staff if it is stuck.');return;}
  const parent=await g.channels.fetch(cfg.review_category).catch(()=>null);if(!parent||parent.type!==C.GuildCategory)throw Error('Application review category is missing. Ask an Administrator to run /apply setup.');
  if(cfg.staff_roles.some(id=>!g.roles.cache.has(id)))throw Error('Application staff roles are missing. Ask an Administrator to review the setup.');
  let a,ch;
  try{
   a=(await db.query(`INSERT INTO sg_application_requests(guild,applicant,kind,answers,staff_roles,member_role,rules_channel,status) VALUES($1,$2,$3,$4,$5,$6,$7,'creating') RETURNING *`,[g.id,i.user.id,type,answers,cfg.staff_roles,cfg.member_role,cfg.rules_channel])).rows[0];
   ch=await g.channels.create({name:'application-'+a.id,type:C.GuildText,parent:parent.id,topic:'Star Guard application #'+a.id,permissionOverwrites:[...staffOverwrites(g,a),applicantOverwrite(a.applicant)],reason:'Private SMP application'});
   await db.query('UPDATE sg_application_requests SET channel=$3 WHERE guild=$1 AND id=$2',[g.id,a.id,ch.id]);
   const fields=applicationForms[type].questions.map(([k,label])=>({name:label,value:answers[k].slice(0,1024)}));
   const posted=await ch.send({content:'<@'+a.applicant+'> — Staff are reviewing your application. You can read this ticket; staff will unlock it if you are invited to an interview.',embeds:[embed('Application #'+a.id,applicationForms[type].label).addFields(fields)],components:reviewButtons({...a,status:'pending'}),allowedMentions:{users:[a.applicant]}});
   await db.query("UPDATE sg_application_requests SET status='pending',message=$3,updated=now() WHERE guild=$1 AND id=$2 AND status='creating'",[g.id,a.id,posted.id]);
  }catch(e){if(ch)await ch.delete('Failed application setup').catch(()=>{});if(a)await db.query("UPDATE sg_application_requests SET status='failed',updated=now() WHERE guild=$1 AND id=$2 AND status='creating'",[g.id,a.id]).catch(()=>{});if(e.code==='23505')throw Error('You already have an active application.');throw e;}
  await privateReply(i,'Application submitted! Your private review channel: <#'+ch.id+'>');
 });
}
async function refreshControls(db,ch,a,control){
 if(control){const ok=await control.edit({components:reviewButtons(a)}).then(()=>true,()=>false);if(ok)return;}
 const form=storedApplicationForm(a.kind);if(!form)throw Error('Unknown stored application type.');
 const fields=form.questions.map(([key,label])=>({name:label,value:String(a.answers[key]||'—').slice(0,1024)}));
 const msg=await ch.send({content:'Application #'+a.id+' — '+a.status,embeds:[embed('Application #'+a.id,form.label).addFields(fields)],components:reviewButtons(a),allowedMentions:quiet});
 await db.query('UPDATE sg_application_requests SET message=$3 WHERE guild=$1 AND id=$2',[a.guild,a.id,msg.id]);
}
async function handleAction(i,db,action,id,reason){
 const g=i.guild,a=await getRequest(db,g.id,id);
 if(!a||!a.channel||i.channelId!==a.channel)throw Error('This application does not belong to this channel.');
 const member=await g.members.fetch({user:i.user.id,force:true});
 if(action==='ack'){
  if(!canAcknowledge(i.user.id,a.applicant,a.status))throw Error('Only the accepted applicant can acknowledge the rules.');
 }else if(!staffAllowed(roleIds(member),a.staff_roles,i.user.id,a.applicant))throw Error('Only configured application staff can perform this action.');
 if(!nextState(a.status,action))throw Error('That action is no longer available for this application.');
 if(action==='deny'&&reason===undefined){return i.showModal(new ModalBuilder().setCustomId(prefix+'deny-submit:'+a.id).setTitle('Deny application #'+a.id).addComponents(row(new TextInputBuilder().setCustomId('reason').setLabel('Reason for denial').setStyle(TextInputStyle.Paragraph).setPlaceholder('Explain what the applicant should improve').setMinLength(5).setMaxLength(1000).setRequired(true))));}
 await i.deferReply({flags:MessageFlags.Ephemeral});
 return inLock(g.id+':'+id,async()=>{
  const current=await getRequest(db,g.id,id);if(current.status!==a.status)throw Error('Application state changed. Use the current buttons.');
  const ch=i.channel,control=await ch.messages.fetch(a.message).catch(()=>null);
  if(action==='interview'){
   await ch.permissionOverwrites.edit(a.applicant,{ViewChannel:true,ReadMessageHistory:true,SendMessages:true,AttachFiles:true,EmbedLinks:true,AddReactions:null});
   const updated=await updateState(db,a,'interview',i.user.id);
   await refreshControls(db,ch,updated,control);
   await ch.send({content:'<@'+a.applicant+'> Your application has proceeded to the **interview stage**! You can now chat with staff in this channel.',allowedMentions:{users:[a.applicant]}});
   return privateReply(i,'Interview opened. The applicant can now chat.');
  }
  if(action==='accept'){
   const rules=await g.channels.fetch(a.rules_channel).catch(()=>null),r=await g.roles.fetch(a.member_role).catch(()=>null);
   if(!rules||!safeRole(g,r))throw Error('The configured rules channel or SMP role is missing or invalid. Contact an Administrator.');
   await ch.permissionOverwrites.edit(a.applicant,{SendMessages:false,SendMessagesInThreads:false,AddReactions:false});
   const updated=await updateState(db,a,'awaiting_rules',i.user.id);
   await stopTicketInterview(db,g.id,a.channel,'smp',a.id).catch(()=>{});
   if(control)await control.edit({components:[]}).catch(()=>{});
   const acknowledgement=await ch.send({content:'<@'+a.applicant+'> **Your application has been accepted!** Read <#'+a.rules_channel+'> and click the button below to acknowledge the rules. You will receive the SMP Member role only after acknowledging.',components:reviewButtons(updated),allowedMentions:{users:[a.applicant]}});
   await db.query('UPDATE sg_application_requests SET message=$3 WHERE guild=$1 AND id=$2',[g.id,a.id,acknowledgement.id]);
   // Some servers hide rules from unverified members: this must be corrected before acknowledgment.
   return privateReply(i,'Accepted. Waiting for the applicant to acknowledge the rules.');
  }
  if(action==='deny'){
   const detail=String(reason||'').trim();if(detail.length<5||detail.length>1000)throw Error('Enter a denial reason between 5 and 1000 characters.');
   await updateState(db,a,'denied',i.user.id,detail);
   await stopTicketInterview(db,g.id,a.channel,'smp',a.id).catch(()=>{});
   if(control)await control.edit({components:[]}).catch(()=>{});
   const user=await g.client.users.fetch(a.applicant).catch(()=>null);
   let sent=false;if(user)sent=await user.send({embeds:[embed('Application denied — '+g.name,'**Application #'+a.id+'**\n\n**Reason:**\n'+detail+'\n\nYou may improve your application and apply again.')],allowedMentions:quiet}).then(()=>true,()=>false);
   if(!sent)await ch.send({content:'Application denied. The applicant can retrieve the reason with /apply status (DM delivery failed).\nReason: '+detail,allowedMentions:quiet}).catch(()=>{});
   await privateReply(i,sent?'Denied. Feedback sent by DM. Closing channel.':'Denied. DM unavailable; applicant can view the reason using /apply status. Closing channel.');
   await ch.delete('Application denied by '+i.user.id).catch(e=>console.error('Application close',e.message));
   return;
  }
  if(action==='ack'){
   const role=await g.roles.fetch(a.member_role).catch(()=>null),rules=await g.channels.fetch(a.rules_channel).catch(()=>null);
   if(!safeRole(g,role)||!rules)throw Error('The SMP member role or rules channel is invalid. Contact application staff.');
   if(!rules.permissionsFor(member)?.has(P.ViewChannel|P.ReadMessageHistory))throw Error('You cannot view the configured rules channel yet. Please ask staff to make it visible before acknowledging.');
   await member.roles.add(role,'Acknowledged SMP rules for application #'+a.id);
   await updateState(db,a,'accepted',i.user.id);
   // The acceptance announcement is independent of DM delivery and never contains the DM template.
   await announceAccepted(g,db,a).catch(err=>console.error('SMP accepted announcement failed',err.code||'delivery'));
   // Disable stale controls (including the acknowledgement message).
   if(i.message)await i.message.edit({components:[]}).catch(()=>{});
   let delivery;try{const settings=await getApplicationConfig(db,g.id);delivery=await deliverAcceptance(member,settings?.acceptance_dm||defaultAcceptance,{server:g.name,user:'<@'+a.applicant+'>',ign:a.answers?.ign||''});}catch{delivery={status:'error'};}
   await db.query('UPDATE sg_application_requests SET acceptance_dm_delivery=$3 WHERE guild=$1 AND id=$2',[g.id,a.id,delivery.status]).catch(()=>{});
   const welcome='Rules acknowledged! You have received the SMP Member role. Welcome to the SMP.';
   // Never post a private invite to the ticket or the public application panel.
   await privateReply(i,welcome+(delivery.status==='sent'?' Check your DMs for your welcome message.':delivery.status==='failed'?' Your DMs are unavailable. Here is your private welcome message instead:\n\n'+delivery.content:delivery.status==='error'?' The welcome message could not be delivered. Please contact staff.':''));
   await ch.delete('Application accepted and rules acknowledged').catch(e=>console.error('Application close',e.message));
  }
 });
}
export async function installApplications(client,db,commands){
 await db.query(`CREATE TABLE IF NOT EXISTS sg_application_config(guild text PRIMARY KEY,staff_roles text[] NOT NULL,member_role text NOT NULL,rules_channel text NOT NULL,public_category text,review_category text,requirements_channel text,apply_channel text,requirements_message text,panel_message text);
 CREATE TABLE IF NOT EXISTS sg_application_requests(id bigserial PRIMARY KEY,guild text NOT NULL,applicant text NOT NULL,kind text NOT NULL,answers jsonb NOT NULL,staff_roles text[] NOT NULL,member_role text NOT NULL,rules_channel text NOT NULL,status text NOT NULL,channel text,message text,reviewer text,reason text,created timestamptz DEFAULT now(),updated timestamptz DEFAULT now());
 ALTER TABLE sg_application_config ADD COLUMN IF NOT EXISTS integrated boolean NOT NULL DEFAULT false;
 ALTER TABLE sg_application_config ADD COLUMN IF NOT EXISTS acceptance_dm jsonb;
 ALTER TABLE sg_application_config ADD COLUMN IF NOT EXISTS applications_open boolean NOT NULL DEFAULT true;
 ALTER TABLE sg_application_config ADD COLUMN IF NOT EXISTS status_channel text;
 ALTER TABLE sg_application_config ADD COLUMN IF NOT EXISTS status_message text;
 ALTER TABLE sg_application_config ADD COLUMN IF NOT EXISTS status_message_channel text;
 ALTER TABLE sg_application_config ADD COLUMN IF NOT EXISTS accepted_channel text;
 ALTER TABLE sg_application_config ADD COLUMN IF NOT EXISTS accepted_message text;
 ALTER TABLE sg_application_requests ADD COLUMN IF NOT EXISTS acceptance_dm_delivery text;
 CREATE UNIQUE INDEX IF NOT EXISTS sg_app_one_active ON sg_application_requests(guild,applicant) WHERE status IN ('creating','pending','interview','awaiting_rules');`);
 const command=new SlashCommandBuilder().setName('apply').setDescription('Standalone SMP applications').setDMPermission(false).addSubcommand(s=>{
  s.setName('setup').setDescription('Create standalone application channels and panel (Administrator)').addRoleOption(o=>o.setName('smp_member').setDescription('Role granted after acknowledging rules').setRequired(true)).addChannelOption(o=>o.setName('rules').setDescription('Existing rules channel (applicants must be able to read it)').addChannelTypes(C.GuildText,C.GuildAnnouncement).setRequired(true)).addRoleOption(o=>o.setName('staff').setDescription('Application review staff role').setRequired(true));
  for(let n=2;n<=8;n++)s.addRoleOption(o=>o.setName('staff_'+n).setDescription('Additional application staff role '+n));
  return s.addStringOption(o=>o.setName('requirements').setDescription('Optional custom application requirements text').setMaxLength(2500));
 }).addSubcommand(s=>s.setName('refresh').setDescription('Refresh the current application panel without changing existing tickets (Administrator)')).addSubcommand(s=>s.setName('acceptance').setDescription('Configure the private post-acceptance welcome DM (Administrator)').addStringOption(o=>o.setName('message').setDescription('Welcome text; supports {server}, {user}, {ign}, {invite}').setMaxLength(1400).setRequired(true)).addStringOption(o=>o.setName('invite').setDescription('Optional HTTPS private server invite; omit to clear').setMaxLength(400)).addBooleanOption(o=>o.setName('enabled').setDescription('Send the welcome DM (defaults to true)'))).addSubcommand(s=>s.setName('status').setDescription('See your latest application status and denial feedback')).addSubcommand(s=>s.setName('repair').setDescription('Repair a private application ticket (configured staff)').addStringOption(o=>o.setName('id').setDescription('Application ID').setRequired(true)));
 const statusSub=s=>s.setDescription('Open or close SMP applications').addStringOption(o=>o.setName('status').setDescription('Application status').setRequired(true).addChoices({name:'open',value:'open'},{name:'close',value:'close'}));
 const applicationCommand=new SlashCommandBuilder().setName('application').setDescription('Manage SMP application announcements').setDMPermission(false).setDefaultMemberPermissions(P.Administrator)
 .addSubcommand(s=>statusSub(s.setName('stats'))).addSubcommand(s=>statusSub(s.setName('status')))
 .addSubcommand(s=>s.setName('setup').setDescription('Configure status and accepted member announcements').addChannelOption(o=>o.setName('status_channel').setDescription('Application status channel').addChannelTypes(C.GuildText,C.GuildAnnouncement).setRequired(true)).addChannelOption(o=>o.setName('accepted_channel').setDescription('Accepted members channel').addChannelTypes(C.GuildText,C.GuildAnnouncement).setRequired(true)).addStringOption(o=>o.setName('accepted_message').setDescription('Public welcome text; supports {user}, {server}, {ign}').setMaxLength(1500)));
 commands.push(command,applicationCommand);
 return async i=>{
  if(!i.guild)return false;
  if(i.isChatInputCommand()&&i.commandName==='application'){
   if(!interactionAdmin(i))throw Error('Administrator permission required.');
   await i.deferReply({flags:MessageFlags.Ephemeral});
   await inLock('status:'+i.guildId,async()=>{
    if(i.options.getSubcommand()==='setup'){
     const prior=await getApplicationConfig(db,i.guildId);
     await saveAnnouncements(i.guild,db,{status:i.options.getChannel('status_channel',true).id,accepted:i.options.getChannel('accepted_channel',true).id,message:i.options.getString('accepted_message')??prior?.accepted_message??defaultAcceptedMessage});
     const result=await syncApplicationStatus(i.guild,db);return privateReply(i,'Application announcement channels saved. '+result);
    }
    const result=await setApplicationStatus(i.guild,db,i.options.getString('status',true)==='open');return privateReply(i,result);
   });return true;
  }
  if(i.isChatInputCommand()&&i.commandName==='apply'){
   const sub=i.options.getSubcommand();
   if(sub==='setup'){if([...lockSet].some(k=>k.startsWith('submit:'+i.guildId+':')))throw Error('An application is being submitted; try setup again shortly.');if(!interactionAdmin(i))throw Error('Administrator permission required');await i.deferReply({flags:MessageFlags.Ephemeral});await inLock('setup:'+i.guildId,async()=>privateReply(i,await configure(i.guild,db,standaloneOptions(i))));return true;}
   if(sub==='refresh'){if(!interactionAdmin(i))throw Error('Administrator permission required.');await i.deferReply({flags:MessageFlags.Ephemeral});await inLock('status:'+i.guildId,async()=>{await refreshApplicationPanel(i.guild,db,true);await privateReply(i,'Application panel refreshed with Video and Streamer options. Existing applications and open/closed status are unchanged.');});return true;}
   if(sub==='acceptance'){if(!interactionAdmin(i))throw Error('Administrator permission required');await i.deferReply({flags:MessageFlags.Ephemeral});await saveAcceptance(db,i.guildId,{enabled:i.options.getBoolean('enabled')??true,message:i.options.getString('message',true),invite:i.options.getString('invite')||''});await privateReply(i,'Acceptance DM settings saved. They apply after the applicant acknowledges the rules and receives the SMP member role.');return true;}
   if(sub==='repair'){
    const a=await getRequest(db,i.guildId,i.options.getString('id'));if(!a)throw Error('Application not found.');
    const m=await i.guild.members.fetch({user:i.user.id,force:true});if(!staffAllowed(roleIds(m),a.staff_roles,i.user.id,a.applicant))throw Error('Only configured application staff may repair tickets.');
    await i.deferReply({flags:MessageFlags.Ephemeral});
    await inLock(i.guildId+':'+a.id,async()=>{
     const current=await getRequest(db,i.guildId,a.id);if(current.status==='creating'&&Date.now()-new Date(current.updated).getTime()<120000)throw Error('Application is still being created. Wait two minutes before repair.');let ch=null;if(current.channel){try{ch=await i.guild.channels.fetch(current.channel,{force:true});}catch(e){if(e.code!==10003)throw e;}}
     if(!activeStates.includes(current.status)){if(ch)await ch.delete('Closing completed application').catch(()=>{});return privateReply(i,'Application is already closed.');}
     if(!ch){await updateState(db,current,'failed',i.user.id,'Ticket missing; please submit a new application.');return privateReply(i,'Missing ticket marked failed; applicant may reapply.');}
     if(current.status==='creating'){if(Date.now()-new Date(current.updated).getTime()<120000)throw Error('Application is still being created. Wait two minutes before repair.');await ch.delete('Recovering incomplete application');await updateState(db,current,'failed',i.user.id,'Incomplete ticket; please reapply.');return privateReply(i,'Incomplete ticket closed; applicant may reapply.');}
     await ch.permissionOverwrites.set([...staffOverwrites(i.guild,current),applicantOverwrite(current.applicant,current.status==='interview')]);
     if(current.status==='awaiting_rules'){
      const msg=await ch.send({content:'<@'+current.applicant+'> Please read <#'+current.rules_channel+'> and acknowledge the rules.',components:reviewButtons(current),allowedMentions:{users:[current.applicant]}});
      await db.query('UPDATE sg_application_requests SET message=$3 WHERE guild=$1 AND id=$2',[i.guildId,current.id,msg.id]);
     }else{const control=current.message?await ch.messages.fetch(current.message).catch(()=>null):null;await refreshControls(db,ch,current,control);}
     await privateReply(i,'Application permissions and controls repaired.');
    });return true;
   }
   if(sub==='status'){
    await i.deferReply({flags:MessageFlags.Ephemeral});
    const a=(await db.query('SELECT id,kind,status,reason,channel,answers,member_role,acceptance_dm_delivery FROM sg_application_requests WHERE guild=$1 AND applicant=$2 ORDER BY id DESC LIMIT 1',[i.guildId,i.user.id])).rows[0];
    let details=a?'Application #'+a.id+' — '+(storedApplicationForm(a.kind)?.label??a.kind)+'\nStatus: '+a.status+(a.reason?'\nFeedback: '+a.reason:'')+(activeStates.includes(a.status)&&a.channel?'\nChannel: <#'+a.channel+'>':''):'You have not submitted an application.';
    // Only an accepted applicant who still holds the admission role can retrieve a failed DM.
    if(a?.status==='accepted'&&['failed','error'].includes(a.acceptance_dm_delivery)){
     const cfg=await getApplicationConfig(db,i.guildId),member=await i.guild.members.fetch({user:i.user.id,force:true});
     const dm=cfg?.acceptance_dm||defaultAcceptance;
     if(cfg?.member_role===a.member_role&&member.roles.cache.has(a.member_role)&&dm.enabled){try{details+='\n\n'+renderAcceptance(dm,{server:i.guild.name,user:'<@'+i.user.id+'>',ign:a.answers?.ign||''});}catch{details+='\nPlease contact staff for your welcome message.';}}
    }
    await privateReply(i,details);return true;
   }
  }
  if(!(i.isButton()||i.isModalSubmit())||!i.customId.startsWith(prefix))return false;
  const [action,value]=i.customId.slice(prefix.length).split(':');
  if(action==='form'&&i.isButton()){
   const cfg=await getApplicationConfig(db,i.guildId);if(!cfg||i.channelId!==cfg.apply_channel||i.message.id!==cfg.panel_message)throw Error('Use the current application panel.');
   await ensureOpen(db,cfg);if(!isApplicationType(value))throw Error('Written applications are no longer accepted. Choose Video or Streamer.');await i.showModal(formModal(value));return true;
  }
  if(action==='submit'&&i.isModalSubmit()){if(!isApplicationType(value))throw Error('Written applications are no longer accepted. Choose Video or Streamer.');await submit(i,db,value);return true;}
  if(!/^\d+$/.test(value||''))throw Error('Invalid application ID');
  if(action==='deny-submit'&&i.isModalSubmit())await handleAction(i,db,'deny',value,i.fields.getTextInputValue('reason'));
  else if(i.isButton()&&['deny','interview','accept','ack'].includes(action))await handleAction(i,db,action,value);
  else throw Error('Invalid application action');
  return true;
 };
}

async function saveAcceptance(db,guild,settings){
 const c=validateAcceptance(settings);
 const result=await db.query('UPDATE sg_application_config SET acceptance_dm=$2 WHERE guild=$1',[guild,c]);
 if(!result.rowCount)throw Error('Run /apply setup or /smp action:setup first.');
}
export async function acceptanceDashboard({g,db,s}){
 const cfg=await getApplicationConfig(db,g.id),c=cfg?.acceptance_dm||defaultAcceptance;
 return `<section id="acceptance-dm"><h2>SMP acceptance DM</h2><p class="muted">Sent privately after the accepted applicant acknowledges the rules and receives the SMP member role. The invite is never posted in an application ticket or public panel.</p>${cfg?`<form method="post"><input type="hidden" name="csrf" value="${e(s.csrf)}"><input type="hidden" name="action" value="acceptance-dm"><label><input type="checkbox" name="enabled" ${c.enabled?'checked':''}>Send acceptance DM</label><label class="field">Welcome message<textarea name="message" rows="6" maxlength="1400" required>${e(c.message)}</textarea></label><p class="muted">Placeholders: {server}, {user}, {ign}, {invite}. If {invite} is not in the message, the invite is appended automatically.</p><label class="field">Private server invite (optional)<input name="invite" type="url" maxlength="400" placeholder="https://discord.gg/..." value="${e(c.invite)}"></label><p class="muted">If the applicant has DMs disabled, the message is shown only to them in a private interaction response, and eligible applicants can retrieve it with /apply status.</p><button>Save acceptance DM</button></form>`:'<p>Run /apply setup or /smp action:setup first.</p>'}</section>`;
}
export async function acceptanceAction({g,db,s,form}){
 if(form.get('action')!=='acceptance-dm')return false;
 if(!await guildAdmin(g,s.user.id))throw Error('Administrator permission required');
 await saveAcceptance(db,g.id,{enabled:form.has('enabled'),message:form.get('message')||'',invite:form.get('invite')||''});return true;
}

async function announcementChannel(g,id,embedRequired=false){
 if(!id)throw Error('Configure the announcement channel first.');
 const ch=await g.channels.fetch(id,{force:true});
 if(ch?.guildId!==g.id||![C.GuildText,C.GuildAnnouncement].includes(ch.type))throw Error('Choose a server text or announcement channel.');
 const me=await g.members.fetchMe();
 if(!ch.permissionsFor(me)?.has(P.ViewChannel|P.SendMessages|(embedRequired?(P.EmbedLinks|P.ReadMessageHistory):0n)))throw Error('Star Guard lacks permissions to post in the selected channel.');
 return ch;
}
async function saveAnnouncements(g,db,{status,accepted,message}){
 const c=await getApplicationConfig(db,g.id);if(!c)throw Error('Run /apply setup or /smp action:setup first.');
 await announcementChannel(g,status,true);await announcementChannel(g,accepted);
 const text=validateAcceptedMessage(message);
 // Separate fields from the private DM configuration; never modify the private invite.
 await db.query('UPDATE sg_application_config SET status_channel=$2,accepted_channel=$3,accepted_message=$4 WHERE guild=$1',[g.id,status,accepted,text]);
}
async function announceAccepted(g,db,a){
 const c=await getApplicationConfig(db,g.id);if(!c)return;const channels=statusChannelIds(c,await guildConfig(db,g.id));
 if(!channels.accepted)return;
 const ch=await announcementChannel(g,channels.accepted);
 await ch.send(renderAccepted(c.accepted_message??defaultAcceptedMessage,{userId:a.applicant,server:g.name,ign:a.answers?.ign||''}));
}
export async function refreshApplicationPanel(g,db,replaceMissing=false){
 const cfg=await getApplicationConfig(db,g.id);if(!cfg?.apply_channel)throw Error('Run /apply setup first.');
 const open=applicationsOpen(cfg,await guildConfig(db,g.id)),panel=await announcementChannel(g,cfg.apply_channel,true);
 let old=null;
 if(cfg.panel_message){try{old=await panel.messages.fetch(cfg.panel_message);}catch(err){if(!replaceMissing||err.code!==10008)throw err;}}
 if(old&&old.author.id!==g.client.user.id)throw Error('The saved panel is not owned by this bot.');
 if(old)return old.edit(panelPayload(open));
 if(!replaceMissing)throw Error('Current application panel is missing.');
 const msg=await panel.send(panelPayload(open));
 await db.query('UPDATE sg_application_config SET panel_message=$2 WHERE guild=$1',[g.id,msg.id]);return msg;
}
export async function syncApplicationStatus(g,db){
 const cfg=await getApplicationConfig(db,g.id);if(!cfg)return 'Application system not configured.';
 const settings=await guildConfig(db,g.id),open=applicationsOpen(cfg,settings),ids=statusChannelIds(cfg,settings);
 const state=open?'OPEN':'CLOSED',warnings=[];
 // The persisted switch is authoritative even if message updates fail.
 try{
  await refreshApplicationPanel(g,db);
 }catch(err){warnings.push('Application panel could not be refreshed.');}
 if(ids.status){
  try{
   const ch=await announcementChannel(g,ids.status,true);
   const payload={embeds:[new EmbedBuilder().setColor(open?0x35c670:0xe04d5c).setTitle('✦・SMP APPLICATION STATUS').setDescription(open?'**Applications are OPEN!**\nYou can submit your application in <#'+cfg.apply_channel+'>.':'**Applications are CLOSED.**\nNew applications are not being accepted at this time. Existing applications can still be reviewed.').setTimestamp()],allowedMentions:quiet};
   let message=null;
   if(cfg.status_message&&cfg.status_message_channel===ch.id){try{message=await ch.messages.fetch(cfg.status_message);}catch(err){if(err.code!==10008)throw err;}}
   if(message?.author.id===g.client.user.id)await message.edit(payload);else message=await ch.send(payload);
   await db.query('UPDATE sg_application_config SET status_message=$2,status_message_channel=$3 WHERE guild=$1',[g.id,message.id,ch.id]);
   // A changed destination should not leave an outdated status banner behind.
   if(cfg.status_message&&cfg.status_message_channel&&cfg.status_message_channel!==ch.id){
    try{const prev=await g.channels.fetch(cfg.status_message_channel);const old=await prev.messages.fetch(cfg.status_message);if(old.author.id===g.client.user.id)await old.delete();}
    catch(err){if(![10003,10008].includes(err.code))warnings.push('Old status message could not be removed.');}
   }
  }catch(err){warnings.push('Status channel could not be updated. Check its permissions and rerun /application stats.');}
 }else warnings.push('No status channel configured. Use /application setup.');
 return 'SMP applications are '+state+'.'+(warnings.length?' '+warnings.join(' '):' Status channel updated.');
}
async function setApplicationStatus(g,db,open){
 const cfg=await getApplicationConfig(db,g.id);if(!cfg)throw Error('Run /apply setup or /smp action:setup first.');
 if(cfg.integrated)await db.query('INSERT INTO guilds(id,config) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET config=guilds.config || EXCLUDED.config',[g.id,{smp:open}]);
 else await db.query('UPDATE sg_application_config SET applications_open=$2 WHERE guild=$1',[g.id,open]);
 return syncApplicationStatus(g,db);
}
export async function announcementsDashboard({g,db,s}){
 const cfg=await getApplicationConfig(db,g.id);if(!cfg)return '<section id="application-announcements"><h2>Application announcements</h2><p>Run /apply setup or /smp action:setup first.</p></section>';
 const settings=await guildConfig(db,g.id),ids=statusChannelIds(cfg,settings),open=applicationsOpen(cfg,settings);
 const opts=id=>'<option value="">Select a channel</option>'+g.channels.cache.filter(ch=>[C.GuildText,C.GuildAnnouncement].includes(ch.type)).map(ch=>`<option value="${e(ch.id)}" ${ch.id===id?'selected':''}>#${e(ch.name)}</option>`).join('');
 return `<section id="application-announcements"><h2>Application announcements</h2><p>Applications: <strong>${open?'Open':'Closed'}</strong></p><form method="post"><input type="hidden" name="csrf" value="${e(s.csrf)}"><input type="hidden" name="action" value="application-status"><button name="status" value="${open?'close':'open'}">${open?'Close applications':'Open applications'}</button></form><form method="post"><input type="hidden" name="csrf" value="${e(s.csrf)}"><input type="hidden" name="action" value="application-announcements"><label class="field">Status channel<select name="status_channel" required>${opts(ids.status)}</select></label><label class="field">Accepted members channel<select name="accepted_channel" required>${opts(ids.accepted)}</select></label><label class="field">Public acceptance message<textarea name="accepted_message" maxlength="1500" rows="5" required>${e(cfg.accepted_message??defaultAcceptedMessage)}</textarea></label><p class="muted">Use {user}, {server}, and {ign}. The accepted member is always mentioned after acknowledging the rules. Do not include private invites here; use the SMP acceptance DM section instead.</p><button>Save announcement settings</button></form></section>`;
}
export async function announcementsAction({g,db,s,form}){
 const action=form.get('action');if(!['application-announcements','application-status'].includes(action))return false;
 if(!await guildAdmin(g,s.user.id))throw Error('Administrator permission required');
 return inLock('status:'+g.id,async()=>{
  if(action==='application-announcements'){await saveAnnouncements(g,db,{status:form.get('status_channel'),accepted:form.get('accepted_channel'),message:form.get('accepted_message')});return syncApplicationStatus(g,db);}
  const state=form.get('status');if(!['open','close'].includes(state))throw Error('Invalid application status.');return setApplicationStatus(g,db,state==='open');
 });
}
