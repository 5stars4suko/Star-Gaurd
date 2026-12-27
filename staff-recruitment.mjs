import {createHash} from "node:crypto";
import {SlashCommandBuilder,PermissionFlagsBits as P,ChannelType as C,MessageFlags,ActionRowBuilder,ButtonBuilder,ButtonStyle,StringSelectMenuBuilder,ModalBuilder,TextInputBuilder,TextInputStyle,EmbedBuilder} from 'discord.js';
import {interactionAdmin,guildAdmin} from './permissions.mjs';
import {staffQuestions,staffActive,staffNext,staffReviewer,validateQuestions,validateStaffAnswers} from './staff-recruitment-policy.mjs';
import {escapeHTML as e} from './beta7-policy.mjs';
const prefix='sgstaffapp:',quiet={parse:[]};
const fingerprint=q=>createHash('sha256').update(JSON.stringify(q)).digest('hex').slice(0,12);
const read=[P.ViewChannel,P.ReadMessageHistory],write=[...read,P.SendMessages,P.EmbedLinks,P.AttachFiles];
const denied=[P.SendMessages,P.SendMessagesInThreads,P.CreatePublicThreads,P.CreatePrivateThreads,P.AddReactions];
const row=(...a)=>new ActionRowBuilder().addComponents(...a);
const embed=(title,description)=>new EmbedBuilder().setColor(0x9466ed).setTitle(title).setDescription(description);
const button=(a,id,label,style)=>new ButtonBuilder().setCustomId(prefix+a+':'+id).setLabel(label).setStyle(style);
const reply=(i,content)=>i.deferred?i.editReply({content:String(content).slice(0,1900),allowedMentions:quiet}):i.reply({content:String(content).slice(0,1900),allowedMentions:quiet,flags:MessageFlags.Ephemeral});
const config=async(db,g)=>(await db.query('SELECT * FROM sg_staff_recruitment WHERE guild=$1',[g])).rows[0];
const request=async(db,g,id)=>(await db.query('SELECT * FROM sg_staff_requests WHERE guild=$1 AND id::text=$2',[g,String(id)])).rows[0];
const locks=new Set();
async function locked(key,fn){if(locks.has(key))throw Error('An application action is already in progress. Try again.');locks.add(key);try{return await fn();}finally{locks.delete(key);}}
const controls=a=>a.status==='pending'?[row(button('deny',a.id,'Deny',ButtonStyle.Danger),button('interview',a.id,'Interview',ButtonStyle.Primary))]:a.status==='interview'?[row(button('deny',a.id,'Deny',ButtonStyle.Danger),button('accept',a.id,'Accept',ButtonStyle.Success))]:[];
const reviewer=async(g,a,id)=>staffReviewer(id,a.applicant,[...(await g.members.fetch({user:id,force:true})).roles.cache.keys()],a.reviewers);
const permissions=(g,reviewers)=>[{id:g.id,deny:[P.ViewChannel]},{id:g.client.user.id,allow:[...write,P.ManageChannels,P.ManageMessages]},...reviewers.map(id=>({id,allow:write}))];
const applicantPermission=(id,interview)=>interview?{id,allow:write,deny:[P.CreatePrivateThreads,P.CreatePublicThreads]}:{id,allow:read,deny:denied};
const panelPayload=c=>({embeds:[embed('✦・STAFF APPLICATIONS',c.enabled?'Interested in joining our staff team? Choose a position below and complete the application form. Our recruitment team will contact you in your private application ticket.':'Staff applications are currently closed.')],components:c.enabled?[row(new StringSelectMenuBuilder().setCustomId(prefix+'select').setPlaceholder('Choose a staff position').addOptions(c.positions.map(p=>({label:p.name.slice(0,100),value:p.id}))))]:[],allowedMentions:quiet});
async function postPanel(g,db,c){const ch=await g.channels.fetch(c.panel_channel);let m=c.panel_message?await ch.messages.fetch(c.panel_message).catch(()=>null):null;if(m?.author?.id===g.client.user.id)await m.edit(panelPayload(c));else m=await ch.send(panelPayload(c));await db.query('UPDATE sg_staff_recruitment SET panel_message=$2 WHERE guild=$1',[g.id,m.id]);}
async function setup(i,db){const g=i.guild;const r=[i.options.getRole('reviewer',true),...Array.from({length:4},(_,x)=>i.options.getRole('reviewer_'+(x+2)))].filter(Boolean),p=[i.options.getRole('position',true),...Array.from({length:7},(_,x)=>i.options.getRole('position_'+(x+2)))].filter(Boolean);
 if([...r,...p].some(x=>x.id===g.id||x.guild.id!==g.id||x.managed))throw Error('Select regular server roles, not @everyone or managed roles.');
 const reviewers=[...new Set(r.map(x=>x.id))],positions=[...new Map(p.map(x=>[x.id,{id:x.id,name:x.name}])).values()];
 if(positions.some(x=>reviewers.includes(x.id)))throw Error('Reviewer roles must be separate from positions being recruited.');
 const open=(await db.query('SELECT * FROM sg_staff_requests WHERE guild=$1 AND status=ANY($2::text[])',[g.id,staffActive])).rows;
 for(const a of open){let missing=!a.channel&&a.status==='creating'&&Date.now()-new Date(a.updated).getTime()>120000;if(a.channel){try{missing=!(await g.channels.fetch(a.channel,{force:true}));}catch(e){if(e.code!==10003)throw e;missing=true;}}if(missing)await db.query("UPDATE sg_staff_requests SET status='failed',reason='Review channel missing; please reapply.',updated=now() WHERE guild=$1 AND id=$2 AND status=$3",[g.id,a.id,a.status]);}
 const active=(await db.query('SELECT 1 FROM sg_staff_requests WHERE guild=$1 AND status=ANY($2::text[]) LIMIT 1',[g.id,staffActive])).rowCount;if(active)throw Error('Finish or repair active staff applications before changing setup.');
 const old=await config(db,g.id),me=await g.members.fetchMe();if(!me.permissions.has(P.ManageChannels))throw Error('Star Guard needs Manage Channels permission.');
 const pub=[{id:g.id,allow:read,deny:denied},{id:g.client.user.id,allow:[...write,P.ManageChannels,P.ManageMessages]}];
 const fetch=async(id,type)=>{if(!id)return null;const x=await g.channels.fetch(id).catch(()=>null);return x?.type===type?x:null;};
 let category=await fetch(old?.category,C.GuildCategory);if(!category)category=await g.channels.create({name:'STAFF RECRUITMENT',type:C.GuildCategory,permissionOverwrites:pub});
 let review=await fetch(old?.review_category,C.GuildCategory);if(!review)review=await g.channels.create({name:'STAFF APPLICATION REVIEW',type:C.GuildCategory,permissionOverwrites:permissions(g,reviewers)});else await review.permissionOverwrites.set(permissions(g,reviewers));
 let ch=await fetch(old?.panel_channel,C.GuildText);if(!ch)ch=await g.channels.create({name:'staff-apply',type:C.GuildText,parent:category.id,permissionOverwrites:pub});
 const questions=Object.fromEntries(positions.map(x=>[x.id,old?.questions?.[x.id]||staffQuestions]));
 await db.query(`INSERT INTO sg_staff_recruitment(guild,reviewers,positions,questions,category,review_category,panel_channel,panel_message,enabled) VALUES($1,$2,$3,$4,$5,$6,$7,$8,true) ON CONFLICT(guild) DO UPDATE SET reviewers=EXCLUDED.reviewers,positions=EXCLUDED.positions,questions=EXCLUDED.questions,category=EXCLUDED.category,review_category=EXCLUDED.review_category,panel_channel=EXCLUDED.panel_channel,panel_message=EXCLUDED.panel_message,enabled=true`,[g.id,reviewers,JSON.stringify(positions),questions,category.id,review.id,ch.id,ch.id===old?.panel_channel?old.panel_message:null]);
 await postPanel(g,db,await config(db,g.id));return 'Staff application panel created in <#'+ch.id+'>. Positions: '+positions.map(x=>x.name).join(', ')+'. Staff roles are assigned manually after acceptance.';
}
async function submit(i,db,positionId,version){
 const g=i.guild;await i.deferReply({flags:MessageFlags.Ephemeral});
 return locked('submit:'+g.id+':'+i.user.id,async()=>{
 const c=await config(db,g.id);if(!c?.enabled||i.channelId!==c.panel_channel||locks.has('setup:'+g.id))throw Error('Staff applications are closed or being reconfigured.');
 const p=c.positions.find(x=>x.id===positionId);if(!p||!g.roles.cache.has(p.id))throw Error('This position is no longer available.');
 const member=await g.members.fetch(i.user.id);if(c.reviewers.some(x=>member.roles.cache.has(x))||member.roles.cache.has(p.id))throw Error('You already hold the position or are a reviewer.');
 const answers=validateStaffAnswers(Array.from({length:5},(_,x)=>i.fields.getTextInputValue('q'+x))),questions=validateQuestions(c.questions[p.id]||staffQuestions);if(fingerprint(questions)!==version)throw Error('The questions changed. Open the application form again.');
 const parent=await g.channels.fetch(c.review_category).catch(()=>null);if(parent?.type!==C.GuildCategory||c.reviewers.some(x=>!g.roles.cache.has(x)))throw Error('Staff recruitment is not configured correctly.');
 if((await db.query('SELECT 1 FROM sg_staff_requests WHERE guild=$1 AND applicant=$2 AND status=ANY($3::text[])',[g.id,i.user.id,staffActive])).rowCount)throw Error('You already have an active staff application.');
 let a,ch;try{
 a=(await db.query("INSERT INTO sg_staff_requests(guild,applicant,position,position_name,questions,answers,reviewers,status) VALUES($1,$2,$3,$4,$5,$6,$7,'creating') RETURNING *",[g.id,i.user.id,p.id,p.name,JSON.stringify(questions),JSON.stringify(answers),c.reviewers])).rows[0];
 ch=await g.channels.create({name:'staff-application-'+a.id,type:C.GuildText,parent:parent.id,topic:'Star Guard staff application #'+a.id,permissionOverwrites:[...permissions(g,a.reviewers),applicantPermission(a.applicant,false)]});
 await db.query('UPDATE sg_staff_requests SET channel=$3 WHERE guild=$1 AND id=$2',[g.id,a.id,ch.id]);
 const m=await ch.send({content:'<@'+a.applicant+'> Your staff application is being reviewed. You can read this ticket; staff will unlock chat if you advance to an interview.',embeds:[embed('Staff application #'+a.id,'Position: '+a.position_name).addFields(questions.map((q,n)=>({name:q,value:answers[n]})))],components:controls({...a,status:'pending'}),allowedMentions:{users:[a.applicant]}});
 await db.query("UPDATE sg_staff_requests SET status='pending',message=$3,updated=now() WHERE guild=$1 AND id=$2",[g.id,a.id,m.id]);}
 catch(e){if(ch)await ch.delete('Failed staff application').catch(()=>{});if(a)await db.query("UPDATE sg_staff_requests SET status='failed',updated=now() WHERE guild=$1 AND id=$2 AND status='creating'",[g.id,a.id]).catch(()=>{});if(e.code==='23505')throw Error('An active application already exists.');throw e;}
 await reply(i,'Application submitted: <#'+ch.id+'>');
 });
}
async function refresh(db,ch,a){const old=a.message?await ch.messages.fetch(a.message).catch(()=>null):null;if(old){const ok=await old.edit({components:controls(a)}).then(()=>true,()=>false);if(ok)return;}
 const m=await ch.send({embeds:[embed('Staff application #'+a.id,'Position: '+a.position_name).addFields(a.questions.map((q,n)=>({name:q,value:a.answers[n]})))],components:controls(a),allowedMentions:quiet});await db.query('UPDATE sg_staff_requests SET message=$3 WHERE guild=$1 AND id=$2',[a.guild,a.id,m.id]);}
async function transition(i,db,id,action,detail){
 const g=i.guild,a=await request(db,g.id,id);if(!a||a.channel!==i.channelId)throw Error('This ticket does not match the application.');
 if(!await reviewer(g,a,i.user.id))throw Error('Only configured recruitment reviewers can decide applications.');
 if(!staffNext(a.status,action))throw Error('This application action is not available.');
 if(action==='deny'&&detail===undefined)return i.showModal(new ModalBuilder().setCustomId(prefix+'denied:'+id).setTitle('Deny staff application').addComponents(row(new TextInputBuilder().setCustomId('reason').setLabel('Reason for denial').setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(5).setMaxLength(1000))));
 await i.deferReply({flags:MessageFlags.Ephemeral});
 return locked(g.id+':'+id,async()=>{const current=await request(db,g.id,id);if(current.status!==a.status||!await reviewer(g,current,i.user.id))throw Error('Application changed or reviewer permission removed.');
 const next=staffNext(current.status,action),feedback=String(detail||'').trim();if(action==='deny'&&(feedback.length<5||feedback.length>1000))throw Error('A denial reason of 5–1000 characters is required.');
 if(action==='interview')await i.channel.permissionOverwrites.edit(a.applicant,{ViewChannel:true,ReadMessageHistory:true,SendMessages:true,AttachFiles:true,EmbedLinks:true,AddReactions:null});
 const result=(await db.query('UPDATE sg_staff_requests SET status=$3,reviewer=$4,reason=$5,updated=now() WHERE guild=$1 AND id=$2 AND status=$6 RETURNING *',[g.id,id,next,i.user.id,feedback||null,current.status])).rows[0];if(!result)throw Error('Application status changed');
 if(action==='interview'){await refresh(db,i.channel,result);await i.channel.send({content:'<@'+a.applicant+'> You have advanced to an interview! You can now talk with the recruitment team.',allowedMentions:{users:[a.applicant]}});return reply(i,'Interview started.');}
 const m=await i.channel.messages.fetch(a.message).catch(()=>null);if(m)await m.edit({components:[]}).catch(()=>{});const user=await g.client.users.fetch(a.applicant).catch(()=>null);
 const info=action==='accept'?'Congratulations! Your application for '+a.position_name+' has been accepted. Staff will contact you about training and role assignment.':'Your staff application for '+a.position_name+' was denied. Reason: '+feedback+'\nYou may improve and apply again.';
 const sent=user?await user.send({content:info,allowedMentions:quiet}).then(()=>true,()=>false):false;
 await reply(i,(action==='accept'?'Application accepted. Assign the staff role manually.':'Application denied.')+(sent?' Applicant notified.':' Applicant can retrieve the decision with /staffapply status (DM failed).'));
 await i.channel.delete('Staff application '+next).catch(e=>console.error('Staff application close',e.message));
 });
}
export async function installStaffRecruitment(db,commands){
 await db.query(`CREATE TABLE IF NOT EXISTS sg_staff_recruitment(guild text PRIMARY KEY,reviewers text[] NOT NULL,positions jsonb NOT NULL,questions jsonb NOT NULL,category text,review_category text,panel_channel text,panel_message text,enabled boolean DEFAULT true);
 CREATE TABLE IF NOT EXISTS sg_staff_requests(id bigserial PRIMARY KEY,guild text NOT NULL,applicant text NOT NULL,position text NOT NULL,position_name text NOT NULL,questions jsonb NOT NULL,answers jsonb NOT NULL,reviewers text[] NOT NULL,status text NOT NULL,channel text,message text,reviewer text,reason text,created timestamptz DEFAULT now(),updated timestamptz DEFAULT now());
 CREATE UNIQUE INDEX IF NOT EXISTS sg_staff_one_active ON sg_staff_requests(guild,applicant) WHERE status IN ('creating','pending','interview');`);
 const cmd=new SlashCommandBuilder().setName('staffapply').setDescription('Staff application and recruitment system').setDMPermission(false).addSubcommand(s=>{
 s.setName('setup').setDescription('Create staff application system (Administrator)').addRoleOption(o=>o.setName('reviewer').setDescription('Recruitment reviewer role').setRequired(true)).addRoleOption(o=>o.setName('position').setDescription('Staff position to recruit').setRequired(true));
 for(let n=2;n<=5;n++)s.addRoleOption(o=>o.setName('reviewer_'+n).setDescription('Additional reviewer role'));for(let n=2;n<=8;n++)s.addRoleOption(o=>o.setName('position_'+n).setDescription('Additional staff position'));return s;
 }).addSubcommand(s=>{s.setName('questions').setDescription('Set five custom questions for a position').addRoleOption(o=>o.setName('position').setDescription('Staff position').setRequired(true));for(let n=1;n<=5;n++)s.addStringOption(o=>o.setName('question_'+n).setDescription('Question '+n+' (45 characters max)').setRequired(true).setMaxLength(45));return s;}).addSubcommand(s=>s.setName('toggle').setDescription('Open or close recruitment (Administrator)').addBooleanOption(o=>o.setName('enabled').setDescription('Accept applications').setRequired(true))).addSubcommand(s=>s.setName('status').setDescription('View your latest staff application decision')).addSubcommand(s=>s.setName('repair').setDescription('Repair an application ticket or release an orphaned ticket').addStringOption(o=>o.setName('id').setDescription('Application ID').setRequired(true)));
 commands.push(cmd);
 return async i=>{
 if(i.isChatInputCommand()&&i.commandName==='staffapply'){const a=i.options.getSubcommand(),g=i.guild;await i.deferReply({flags:MessageFlags.Ephemeral});
 if(a==='status'){const r=(await db.query('SELECT * FROM sg_staff_requests WHERE guild=$1 AND applicant=$2 ORDER BY id DESC LIMIT 1',[g.id,i.user.id])).rows[0];await reply(i,r?'Application #'+r.id+' — '+r.position_name+'\nStatus: '+r.status+(r.reason?'\nFeedback: '+r.reason:'')+(staffActive.includes(r.status)&&r.channel?'\nChannel: <#'+r.channel+'>':''):'No staff applications yet.');return true;}
 if(a==='repair'){const x=await request(db,g.id,i.options.getString('id'));if(!x||!await reviewer(g,x,i.user.id))throw Error('Application not found or reviewer permission missing');await locked(g.id+':'+x.id,async()=>{const r=await request(db,g.id,x.id);if(r.status==='creating'&&Date.now()-new Date(r.updated).getTime()<120000)throw Error('Application is still being created.');let ch=null;if(r.channel)try{ch=await g.channels.fetch(r.channel,{force:true});}catch(e){if(e.code!==10003)throw e;}if(!staffActive.includes(r.status)){if(ch)await ch.delete('Closing completed staff application').catch(()=>{});return reply(i,'Already completed.');}if(!ch||r.status==='creating'){if(ch)await ch.delete('Incomplete staff application');await db.query("UPDATE sg_staff_requests SET status='failed',reason='Ticket missing; please reapply.',updated=now() WHERE guild=$1 AND id=$2",[g.id,r.id]);return reply(i,'Application released. Applicant can reapply.');}await ch.permissionOverwrites.set([...permissions(g,r.reviewers),applicantPermission(r.applicant,r.status==='interview')]);await refresh(db,ch,r);await reply(i,'Application repaired.');});return true;}
 if(!interactionAdmin(i))throw Error('Administrator permission required');if(a==='setup'){if([...locks].some(k=>k.startsWith('submit:'+g.id+':')))throw Error('Application submission in progress');await locked('setup:'+g.id,async()=>reply(i,await setup(i,db)));return true;}
 const c=await config(db,g.id);if(!c)throw Error('Run /staffapply setup first.');
 if(a==='toggle'){await db.query('UPDATE sg_staff_recruitment SET enabled=$2 WHERE guild=$1',[g.id,i.options.getBoolean('enabled')]);await postPanel(g,db,await config(db,g.id));await reply(i,'Recruitment updated.');}
 else if(a==='questions'){const pos=i.options.getRole('position').id;if(!c.positions.some(p=>p.id===pos))throw Error('Position is not configured');const q=validateQuestions(Array.from({length:5},(_,n)=>i.options.getString('question_'+(n+1))));await db.query('UPDATE sg_staff_recruitment SET questions=questions || $2::jsonb WHERE guild=$1',[g.id,{[pos]:q}]);await reply(i,'Questions updated for future applications.');}return true;}
 if(!(i.isStringSelectMenu()||i.isModalSubmit()||i.isButton())||!i.customId.startsWith(prefix))return false;
 const [action,value,version]=i.customId.slice(prefix.length).split(':');
 if(action==='select'&&i.isStringSelectMenu()){const c=await config(db,i.guildId);if(!c?.enabled||i.channelId!==c.panel_channel||i.message.id!==c.panel_message)throw Error('Use the current recruitment panel.');const p=c.positions.find(x=>x.id===i.values[0]);if(!p)throw Error('Position unavailable');const q=validateQuestions(c.questions[p.id]||staffQuestions);await i.showModal(new ModalBuilder().setCustomId(prefix+'submit:'+p.id+':'+fingerprint(q)).setTitle(('Apply: '+p.name).slice(0,45)).addComponents(...q.map((label,n)=>row(new TextInputBuilder().setCustomId('q'+n).setLabel(label).setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(700)))));return true;}
 if(action==='submit'&&i.isModalSubmit()){await submit(i,db,value,version);return true;}
 if(!/^\d+$/.test(value||''))throw Error('Invalid staff application ID');
 if(action==='denied'&&i.isModalSubmit())await transition(i,db,value,'deny',i.fields.getTextInputValue('reason'));
 else if(i.isButton()&&['deny','interview','accept'].includes(action))await transition(i,db,value,action);
 else throw Error('Invalid staff application action');return true;
 };
}
export async function recruitmentDashboard({g,db,s}){const c=await config(db,g.id),rows=(await db.query('SELECT id,applicant,position_name,status,reviewer,created FROM sg_staff_requests WHERE guild=$1 ORDER BY id DESC LIMIT 50',[g.id])).rows;return `<section id="staff-recruitment"><h2>Staff recruitment</h2><p class="muted">Use /staffapply setup to select recruitment and position roles. Application answers and decisions are handled in private Discord tickets. Accepted staff roles are assigned manually.</p>${c?`<p>Recruitment: <strong>${c.enabled?'Open':'Closed'}</strong></p><p>Positions: ${e(c.positions.map(x=>x.name).join(', '))}</p><p>Panel: ${e(c.panel_channel)}</p><form method="post"><input type="hidden" name="csrf" value="${e(s.csrf)}"><input type="hidden" name="action" value="staff-recruit-toggle"><label><input type="checkbox" name="enabled" ${c.enabled?'checked':''}>Open staff recruitment</label><button>Save</button></form>`:'<p>Staff recruitment is not configured.</p>'}<h3>Recent applications</h3>${rows.length?`<div class="scroll"><table><tr><th>ID</th><th>Applicant</th><th>Position</th><th>Status</th><th>Reviewer</th><th>Created</th></tr>${rows.map(r=>`<tr>${['id','applicant','position_name','status','reviewer','created'].map(k=>`<td>${e(r[k])}</td>`).join('')}</tr>`).join('')}</table></div>`:'<p>No applications yet.</p>'}</section>`;}
export async function recruitmentAction({g,db,s,form}){if(form.get('action')!=='staff-recruit-toggle')return false;if(!await guildAdmin(g,s.user.id))throw Error('Administrator permission required');if(!await config(db,g.id))throw Error('Run /staffapply setup first');await db.query('UPDATE sg_staff_recruitment SET enabled=$2 WHERE guild=$1',[g.id,form.has('enabled')]);await postPanel(g,db,await config(db,g.id));return true;}
