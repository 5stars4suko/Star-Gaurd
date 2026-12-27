import {SlashCommandBuilder,PermissionFlagsBits as P,ChannelType as C,MessageFlags,ActionRowBuilder,ButtonBuilder,ButtonStyle,ModalBuilder,TextInputBuilder,TextInputStyle,EmbedBuilder} from 'discord.js';
import {interactionAdmin,guildAdmin} from './permissions.mjs';
import {restrictedRoles,safeRole} from './mod-tools.mjs';
import {creatorURL,creatorReviewer,creatorActive,platformName} from './creator-application-policy.mjs';
import {escapeHTML as e} from './beta7-policy.mjs';
const prefix='sgcreatorapp:',quiet={parse:[]};
const row=(...x)=>new ActionRowBuilder().addComponents(...x);
const button=(action,id,label,style)=>new ButtonBuilder().setCustomId(prefix+action+':'+id).setLabel(label).setStyle(style);
const reply=(i,content)=>i.deferred?i.editReply({content,allowedMentions:quiet}):i.reply({content,allowedMentions:quiet,flags:MessageFlags.Ephemeral});
const config=async(db,g)=>(await db.query('SELECT * FROM sg_creator_config WHERE guild=$1',[g])).rows[0];
const application=async(db,g,id)=>(await db.query('SELECT * FROM sg_creator_requests WHERE guild=$1 AND id::text=$2',[g,String(id)])).rows[0];
const busy=new Set();
async function locked(g,fn){if(busy.has(g))throw Error('Another creator application action is in progress. Try again.');busy.add(g);try{return await fn();}finally{busy.delete(g);}}
const read=[P.ViewChannel,P.ReadMessageHistory],write=[...read,P.SendMessages,P.EmbedLinks];
const bot=g=>({id:g.client.user.id,allow:[...write,P.ManageChannels,P.ManageMessages]});
const privatePermissions=(g,reviewers)=>[{id:g.id,deny:[P.ViewChannel]},bot(g),...reviewers.map(id=>({id,allow:write}))];
const publicPermissions=g=>[{id:g.id,allow:read,deny:[P.SendMessages,P.CreatePublicThreads,P.CreatePrivateThreads,P.SendMessagesInThreads]},bot(g)];
const panel=c=>({embeds:[new EmbedBuilder().setColor(0x9466ed).setTitle('✦・CONTENT CREATOR APPLICATIONS').setDescription(c.enabled?'Are you a YouTuber or Twitch streamer? Select your platform and submit your channel link. Staff will review your application. If approved, you will receive the configured Content Creator role.':'Content creator applications are currently closed.')],components:c.enabled?[row(button('open','youtube','YouTube',ButtonStyle.Danger),button('open','twitch','Twitch',ButtonStyle.Primary))]:[],allowedMentions:quiet});
function reviewPayload(a){
 const embed=new EmbedBuilder().setColor(a.status==='approved'?0x38b977:a.status==='denied'?0xe04d5c:0x9466ed).setTitle('Content creator application #'+a.id).addFields({name:'Applicant',value:'<@'+a.applicant+'> ('+a.applicant+')'},{name:'Platform',value:platformName(a.platform),inline:true},{name:'Status',value:a.status,inline:true},{name:'Channel',value:a.url},{name:'Reward role',value:'<@&'+a.creator_role+'>'});
 if(a.reviewer)embed.addFields({name:'Reviewed by',value:'<@'+a.reviewer+'>'});if(a.reason)embed.addFields({name:'Feedback',value:a.reason});
 return {embeds:[embed],components:a.status==='pending'?[row(button('approve',a.id,'Approve',ButtonStyle.Success),button('deny',a.id,'Deny',ButtonStyle.Danger))]:[],allowedMentions:quiet};
}
async function postPanel(g,db,c){const ch=await g.channels.fetch(c.panel_channel);let m=c.panel_message?await ch.messages.fetch(c.panel_message).catch(()=>null):null;if(m?.author.id===g.client.user.id)await m.edit(panel(c));else m=await ch.send(panel(c));await db.query('UPDATE sg_creator_config SET panel_message=$2 WHERE guild=$1',[g.id,m.id]);}
async function reviewChannel(g,c){
 if(c.reviewers.some(id=>!g.roles.cache.has(id)))throw Error('A reviewer role is missing. Repair the setup.');
 const ch=await g.channels.fetch(c.review_channel,{force:true});if(ch?.type!==C.GuildText)throw Error('Review channel is missing.');
 // Reapply the exact staff-only overwrites before posting or repairing.
 await ch.permissionOverwrites.set(privatePermissions(g,c.reviewers));return ch;
}
async function verifyRole(g,db,id,reviewers){
 await g.members.fetchMe();const role=await g.roles.fetch(id,{force:true}).catch(()=>null);
 if(reviewers.includes(id)||!safeRole(g,role,await restrictedRoles(db,g,false))||role.permissions.any(P.ManageThreads|P.ManageEvents|P.MuteMembers|P.DeafenMembers|P.MoveMembers|P.ManageGuildExpressions))throw Error('Choose a manageable, non-privileged Content Creator role separate from staff and SMP admission roles. Move Star Guard above it.');
 return role;
}
async function setup(i,db){
 const g=i.guild,role=i.options.getRole('role',true),reviewers=[...new Set([i.options.getRole('reviewer',true),...Array.from({length:4},(_,n)=>i.options.getRole('reviewer_'+(n+2)))].filter(Boolean).map(r=>r.id))];
 if(reviewers.includes(g.id)||reviewers.some(id=>!g.roles.cache.has(id)))throw Error('Select regular server reviewer roles, not @everyone.');
 await verifyRole(g,db,role.id,reviewers);
 if((await db.query('SELECT 1 FROM sg_creator_requests WHERE guild=$1 AND status=ANY($2::text[]) LIMIT 1',[g.id,creatorActive])).rowCount)throw Error('Finish or repair active creator applications before changing setup.');
 const old=await config(db,g.id);const fetch=async(id,type)=>{if(!id)return null;const ch=await g.channels.fetch(id).catch(()=>null);return ch?.type===type?ch:null;};
 let p=await fetch(old?.panel_channel,C.GuildText);if(!p)p=await g.channels.create({name:'creator-apply',type:C.GuildText,permissionOverwrites:publicPermissions(g)});
 let r=await fetch(old?.review_channel,C.GuildText);if(!r)r=await g.channels.create({name:'creator-applications',type:C.GuildText,permissionOverwrites:privatePermissions(g,reviewers)});else await r.permissionOverwrites.set(privatePermissions(g,reviewers));
 await db.query('INSERT INTO sg_creator_config(guild,creator_role,reviewers,panel_channel,panel_message,review_channel,enabled) VALUES($1,$2,$3,$4,$5,$6,true) ON CONFLICT(guild) DO UPDATE SET creator_role=EXCLUDED.creator_role,reviewers=EXCLUDED.reviewers,panel_channel=EXCLUDED.panel_channel,panel_message=EXCLUDED.panel_message,review_channel=EXCLUDED.review_channel,enabled=true',[g.id,role.id,reviewers,p.id,p.id===old?.panel_channel?old.panel_message:null,r.id]);
 await postPanel(g,db,await config(db,g.id));return 'Creator applications ready: <#'+p.id+'>. Private review: <#'+r.id+'>. Approved applicants receive <@&'+role.id+'>.';
}
async function submit(i,db,platform){
 const g=i.guild,c=await config(db,g.id);if(!c?.enabled||i.channelId!==c.panel_channel)throw Error('Creator applications are closed. Use the current panel.');
 const url=creatorURL(platform,i.fields.getTextInputValue('url')),member=await g.members.fetch({user:i.user.id,force:true});
 if(member.roles.cache.has(c.creator_role)||c.reviewers.some(id=>member.roles.cache.has(id)))throw Error('You already hold the creator role or are a reviewer.');
 await verifyRole(g,db,c.creator_role,c.reviewers);
 const ch=await reviewChannel(g,c);let a,m;
 try{
 a=(await db.query("INSERT INTO sg_creator_requests(guild,applicant,platform,url,creator_role,review_channel,status) VALUES($1,$2,$3,$4,$5,$6,'creating') RETURNING *",[g.id,i.user.id,platform,url,c.creator_role,ch.id])).rows[0];
 m=await ch.send(reviewPayload({...a,status:'pending'}));await db.query("UPDATE sg_creator_requests SET status='pending',message=$3,updated=now() WHERE guild=$1 AND id=$2",[g.id,a.id,m.id]);
 }catch(err){if(m)await m.delete().catch(()=>{});if(a)await db.query("UPDATE sg_creator_requests SET status='failed',reason='Submission failed; please try again.',updated=now() WHERE guild=$1 AND id=$2 AND status='creating'",[g.id,a.id]).catch(()=>{});if(err.code==='23505')throw Error('You already have an active content creator application.');throw err;}
 await reply(i,'Your '+platformName(platform)+' application #'+a.id+' was submitted to staff.');
}
async function canReview(g,c,a,id){const m=await g.members.fetch({user:id,force:true});return !!c&&creatorReviewer(id,a.applicant,[...m.roles.cache.keys()],c.reviewers);}
async function refresh(g,db,c,a){
 const ch=await reviewChannel(g,c);const m=a.review_channel===ch.id&&a.message?await ch.messages.fetch(a.message).catch(()=>null):null;
 if(m?.author.id===g.client.user.id)await m.edit(reviewPayload(a));else{const msg=await ch.send(reviewPayload(a));await db.query('UPDATE sg_creator_requests SET review_channel=$3,message=$4 WHERE guild=$1 AND id=$2',[g.id,a.id,ch.id,msg.id]);}
}
async function notify(g,a){const u=await g.client.users.fetch(a.applicant).catch(()=>null);return !!u&&await u.send({content:'Your content creator application in '+g.name+' was '+a.status+'. '+(a.status==='approved'?'Congratulations! Your Content Creator role has been assigned.':'Reason: '+a.reason),allowedMentions:quiet}).then(()=>true,()=>false);}
async function decide(i,db,id,action,reason){
 const g=i.guild,c=await config(db,g.id),a=await application(db,g.id,id);
 if(!a||!c||a.review_channel!==i.channelId||c.review_channel!==i.channelId||!await canReview(g,c,a,i.user.id))throw Error('Only configured creator reviewers can decide applications.');
 if(a.status!=='pending'||(i.isButton()&&i.message.id!==a.message))throw Error('This application is no longer pending or this review message is outdated.');
 if(action==='deny'&&reason===undefined)return i.showModal(new ModalBuilder().setCustomId(prefix+'denied:'+id).setTitle('Deny creator application').addComponents(row(new TextInputBuilder().setCustomId('reason').setLabel('Reason for denial').setMinLength(5).setMaxLength(1000).setRequired(true).setStyle(TextInputStyle.Paragraph))));
 await i.deferReply({flags:MessageFlags.Ephemeral});
 await locked(g.id,async()=>{
 const current=await application(db,g.id,id),cfg=await config(db,g.id);if(current?.status!=='pending'||!await canReview(g,cfg,current,i.user.id))throw Error('Application already decided or permission changed.');
 let result;
 if(action==='approve'){
 const role=await verifyRole(g,db,current.creator_role,cfg.reviewers);if(role.id!==cfg.creator_role)throw Error('Configured reward role changed.');
 const member=await g.members.fetch({user:current.applicant,force:true});
 const claim=await db.query("UPDATE sg_creator_requests SET status='approving',reviewer=$3,updated=now() WHERE guild=$1 AND id=$2 AND status='pending' RETURNING id",[g.id,id,i.user.id]);if(!claim.rowCount)throw Error('Application already claimed.');
 try{await member.roles.add(role,'Approved content creator application #'+id);}catch(err){console.error('Creator role assignment',err.message);throw Error('Role assignment could not be confirmed. Check bot permissions, then use /creatorapply repair after two minutes.');}
 result=(await db.query("UPDATE sg_creator_requests SET status='approved',updated=now() WHERE guild=$1 AND id=$2 AND status='approving' RETURNING *",[g.id,id])).rows[0];
 }else{
 const feedback=String(reason||'').trim();if(feedback.length<5||feedback.length>1000)throw Error('Provide a denial reason of 5–1000 characters.');
 result=(await db.query("UPDATE sg_creator_requests SET status='denied',reviewer=$3,reason=$4,updated=now() WHERE guild=$1 AND id=$2 AND status='pending' RETURNING *",[g.id,id,i.user.id,feedback])).rows[0];
 }
 if(!result)throw Error('Application changed; use /creatorapply repair if necessary.');
 const updated=await refresh(g,db,cfg,result).then(()=>true,()=>false);const sent=await notify(g,result);
 await reply(i,(result.status==='approved'?'Approved. Content Creator role assigned.':'Application denied.')+(sent?' Applicant notified by DM.':' DM unavailable; applicant can use /creatorapply status.')+(updated?'':' Review embed could not be updated. Use /creatorapply repair.'));
 });
}
export async function installCreatorApplications(db,commands){
 await db.query(`CREATE TABLE IF NOT EXISTS sg_creator_config(guild text PRIMARY KEY,creator_role text NOT NULL,reviewers text[] NOT NULL,panel_channel text,panel_message text,review_channel text,enabled boolean DEFAULT true);
 CREATE TABLE IF NOT EXISTS sg_creator_requests(id bigserial PRIMARY KEY,guild text NOT NULL,applicant text NOT NULL,platform text NOT NULL,url text NOT NULL,creator_role text NOT NULL,review_channel text,status text NOT NULL,message text,reviewer text,reason text,created timestamptz DEFAULT now(),updated timestamptz DEFAULT now());
 CREATE UNIQUE INDEX IF NOT EXISTS sg_creator_one_active ON sg_creator_requests(guild,applicant) WHERE status IN ('creating','pending','approving');`);
 commands.push(new SlashCommandBuilder().setName('creatorapply').setDescription('Content creator application system').setDMPermission(false)
 .addSubcommand(s=>{s.setName('setup').setDescription('Create the creator application panel (Administrator)').addRoleOption(o=>o.setName('role').setDescription('Role granted to approved creators').setRequired(true)).addRoleOption(o=>o.setName('reviewer').setDescription('Staff reviewer role').setRequired(true));for(let n=2;n<=5;n++)s.addRoleOption(o=>o.setName('reviewer_'+n).setDescription('Additional staff reviewer role'));return s;})
 .addSubcommand(s=>s.setName('status').setDescription('See your latest content creator application'))
 .addSubcommand(s=>s.setName('toggle').setDescription('Open or close creator applications').addBooleanOption(o=>o.setName('enabled').setDescription('Accept applications').setRequired(true)))
 .addSubcommand(s=>s.setName('repair').setDescription('Repair a review message or interrupted submission').addStringOption(o=>o.setName('id').setDescription('Application ID').setRequired(true))));
 return async i=>{
 const g=i.guild;
 if(i.isChatInputCommand()&&i.commandName==='creatorapply'){
 const action=i.options.getSubcommand();await i.deferReply({flags:MessageFlags.Ephemeral});
 if(action==='status'){const a=(await db.query('SELECT * FROM sg_creator_requests WHERE guild=$1 AND applicant=$2 ORDER BY id DESC LIMIT 1',[g.id,i.user.id])).rows[0];await reply(i,a?'Application #'+a.id+' — '+platformName(a.platform)+'\nStatus: '+a.status+(a.reason?'\nFeedback: '+a.reason:''):'You have not submitted a creator application.');return true;}
 if(action==='repair'){
 await locked(g.id,async()=>{let a=await application(db,g.id,i.options.getString('id')),c=await config(db,g.id);if(!a||!await canReview(g,c,a,i.user.id))throw Error('Application not found or reviewer permission missing.');
 if(['creating','approving'].includes(a.status)&&Date.now()-new Date(a.updated).getTime()<120000)throw Error('This action is still in progress. Try again in two minutes.');
 if(a.status==='creating'||a.status==='approving'){
 let status='pending';if(a.status==='approving'){const member=await g.members.fetch({user:a.applicant,force:true}).catch(err=>{if(err.code===10007)return null;throw err;});if(member?.roles.cache.has(a.creator_role))status='approved';}
 a=(await db.query('UPDATE sg_creator_requests SET status=$3,reviewer=CASE WHEN $3=\'approved\' THEN reviewer ELSE NULL END,updated=now() WHERE guild=$1 AND id=$2 AND status=$4 RETURNING *',[g.id,a.id,status,a.status])).rows[0];if(!a)throw Error('Application changed.');
 }
 let ch;try{ch=await g.channels.fetch(c.review_channel,{force:true});}catch(err){if(err.code!==10003)throw err;}
 if(!ch){if(c.reviewers.some(id=>!g.roles.cache.has(id)))throw Error('A reviewer role is missing; contact an administrator.');ch=await g.channels.create({name:'creator-applications',type:C.GuildText,permissionOverwrites:privatePermissions(g,c.reviewers)});await db.query('UPDATE sg_creator_config SET review_channel=$2 WHERE guild=$1',[g.id,ch.id]);c=await config(db,g.id);}
 await refresh(g,db,c,a);await reply(i,'Review message repaired. Application status: '+a.status+'.');});return true;}
 if(!interactionAdmin(i))throw Error('Administrator permission required.');
 await locked(g.id,async()=>{if(action==='setup')return reply(i,await setup(i,db));const c=await config(db,g.id);if(!c)throw Error('Run /creatorapply setup first.');await db.query('UPDATE sg_creator_config SET enabled=$2 WHERE guild=$1',[g.id,i.options.getBoolean('enabled')]);await postPanel(g,db,await config(db,g.id));await reply(i,'Creator applications updated.');});return true;
 }
 if(!(i.isButton()||i.isModalSubmit())||!i.customId.startsWith(prefix))return false;
 const [action,id]=i.customId.slice(prefix.length).split(':');
 if(action==='open'&&i.isButton()&&['youtube','twitch'].includes(id)){const c=await config(db,g.id);if(!c?.enabled||i.channelId!==c.panel_channel||i.message.id!==c.panel_message)throw Error('Use the current creator application panel.');await i.showModal(new ModalBuilder().setCustomId(prefix+'submit:'+id).setTitle(platformName(id)+' application').addComponents(row(new TextInputBuilder().setCustomId('url').setLabel(platformName(id)+' channel URL').setRequired(true).setMaxLength(300).setStyle(TextInputStyle.Short))));return true;}
 if(action==='submit'&&i.isModalSubmit()&&['youtube','twitch'].includes(id)){await i.deferReply({flags:MessageFlags.Ephemeral});await locked(g.id,()=>submit(i,db,id));return true;}
 if(!/^\d+$/.test(id||''))throw Error('Invalid application ID.');
 if(action==='denied'&&i.isModalSubmit())await decide(i,db,id,'deny',i.fields.getTextInputValue('reason'));
 else if(i.isButton()&&['approve','deny'].includes(action))await decide(i,db,id,action);
 else throw Error('Invalid creator application action.');return true;
 };
}
export async function creatorDashboard({g,db,s}){
 const c=await config(db,g.id),rows=(await db.query('SELECT id,applicant,platform,status,reviewer,created FROM sg_creator_requests WHERE guild=$1 ORDER BY id DESC LIMIT 50',[g.id])).rows;
 return `<section id="creator-applications"><h2>Content creator applications</h2><p class="muted">Use /creatorapply setup to configure the creator reward role and up to five reviewer roles. Staff review channel links and decide in Discord.</p>${c?`<p>Applications: <strong>${c.enabled?'Open':'Closed'}</strong></p><p>Reward role: ${e(g.roles.cache.get(c.creator_role)?.name||'Missing role')}</p><p>Reviewers: ${e(c.reviewers.map(id=>g.roles.cache.get(id)?.name||'Missing role').join(', '))}</p><p>Panel: ${e(g.channels.cache.get(c.panel_channel)?.name||'Missing channel')} · Review: ${e(g.channels.cache.get(c.review_channel)?.name||'Missing channel')}</p><form method="post"><input type="hidden" name="csrf" value="${e(s.csrf)}"><input type="hidden" name="action" value="creator-app-toggle"><label><input type="checkbox" name="enabled" ${c.enabled?'checked':''}>Accept creator applications</label><button>Save</button></form>`:'<p>Creator applications are not configured.</p>'}<h3>Recent applications</h3>${rows.length?`<div class="scroll"><table><tr><th>ID</th><th>Applicant</th><th>Platform</th><th>Status</th><th>Reviewer</th><th>Created</th></tr>${rows.map(r=>`<tr>${['id','applicant','platform','status','reviewer','created'].map(k=>`<td>${e(r[k])}</td>`).join('')}</tr>`).join('')}</table></div>`:'<p>No applications yet.</p>'}</section>`;
}
export async function creatorAction({g,db,s,form}){if(form.get('action')!=='creator-app-toggle')return false;if(!await guildAdmin(g,s.user.id))throw Error('Administrator permission required');await locked(g.id,async()=>{if(!await config(db,g.id))throw Error('Run /creatorapply setup first.');await db.query('UPDATE sg_creator_config SET enabled=$2 WHERE guild=$1',[g.id,form.has('enabled')]);await postPanel(g,db,await config(db,g.id));});return true;}
