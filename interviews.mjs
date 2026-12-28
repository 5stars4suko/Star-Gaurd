import {randomUUID} from 'node:crypto';
import {SlashCommandBuilder,EmbedBuilder,AttachmentBuilder,ChannelType as C,PermissionFlagsBits as P,MessageFlags,Events} from 'discord.js';
import {guildAdmin,interactionAdmin} from './permissions.mjs';
import {escapeHTML as e} from './beta7-policy.mjs';
import {interviewQuestions,interviewLabels,validInterviewType,compatibleInterview,validateInterviewQuestions,eligibleAnswer,interviewReviewer,transcript} from './interview-policy.mjs';
const quiet={parse:[]},running=['active','summarizing'];
const queues=new Map();
// Serialize button/command and message events per ticket within one bot process.
async function serial(key,fn){
 const prev=queues.get(key)||Promise.resolve();const task=prev.catch(()=>{}).then(fn);queues.set(key,task);
 try{return await task;}finally{if(queues.get(key)===task)queues.delete(key);}
}
const key=(g,c)=>g+':'+c;
async function ticket(db,guild,channel){
 const r=await db.query(`SELECT id::text AS request_id,applicant,staff_roles AS reviewers,status,'smp' AS source FROM sg_application_requests WHERE guild=$1 AND channel=$2 AND status='interview'
 UNION ALL SELECT id::text AS request_id,applicant,reviewers,status,'staff' AS source FROM sg_staff_requests WHERE guild=$1 AND channel=$2 AND status='interview'`,[guild,channel]);
 if(r.rows.length!==1)return null;return r.rows[0];
}
const matches=(s,t)=>!!t&&s.source===t.source&&s.request_id===t.request_id&&s.applicant===t.applicant;
const active=async(db,g,c)=>(await db.query('SELECT * FROM sg_interviews WHERE guild=$1 AND channel=$2 AND status=ANY($3::text[])',[g,c,running])).rows[0];
const questionsFor=async(db,g,k)=>validateInterviewQuestions((await db.query('SELECT questions FROM sg_interview_questions WHERE guild=$1 AND kind=$2',[g,k])).rows[0]?.questions||interviewQuestions[k]);
export async function stopTicketInterview(db,guild,channel,source,requestId){
 await db.query("UPDATE sg_interviews SET status='stopped',prompt_id=NULL,updated=now() WHERE guild=$1 AND channel=$2 AND source=$3 AND request_id=$4 AND status=ANY($5::text[])",[guild,channel,source,String(requestId),running]);
}
async function verifyReviewer(i,db){
 const t=await ticket(db,i.guildId,i.channelId);if(!t)throw Error('Use this command inside an active SMP or staff interview ticket.');
 const m=await i.guild.members.fetch({user:i.user.id,force:true});
 if(!interviewReviewer(t,i.user.id,[...m.roles.cache.keys()]))throw Error('Only configured app reviewers may manage interviews.');
 return t;
}
function privateTicket(g,ch,t){
 const allowed=new Set([g.client.user.id,t.applicant,...t.reviewers]);
 return !ch.permissionsFor(g.roles.everyone)?.has(P.ViewChannel)&&!ch.permissionOverwrites.cache.some(o=>o.allow.has(P.ViewChannel)&&!allowed.has(o.id));
}
async function verifyChannel(g,ch,t){
 if(ch?.type!==C.GuildText||ch.guildId!==g.id)throw Error('Use a private application text channel.');
 const member=await g.members.fetch({user:t.applicant,force:true}),me=await g.members.fetchMe();
 if(!ch.permissionsFor(member)?.has(P.ViewChannel|P.SendMessages|P.ReadMessageHistory))throw Error('The applicant must be able to read and send messages in this interview ticket.');
 if(!privateTicket(g,ch,t))throw Error('This application ticket is not private. Repair its permissions first.');
 if(!ch.permissionsFor(me)?.has(P.ViewChannel|P.SendMessages|P.EmbedLinks|P.AttachFiles))throw Error('Star Guard needs View Channel, Send Messages, Embed Links and Attach Files.');
}
async function ensureSession(db,s){
 const t=await ticket(db,s.guild,s.channel);if(matches(s,t))return true;
 await stopTicketInterview(db,s.guild,s.channel,s.source,s.request_id);return false;
}
async function postNext(db,ch,s){
 if(!await ensureSession(db,s))return false;
 const current=await ticket(db,s.guild,s.channel),saved=await active(db,s.guild,s.channel);if(!matches(s,current)||saved?.id!==s.id||saved.status!==s.status)return false;
 const fresh=await ch.guild.channels.fetch(ch.id,{force:true});if(!fresh||!privateTicket(ch.guild,fresh,current))throw Error('Ticket permissions changed. Ask a reviewer to repair them.');
 if(s.answers.length>=s.questions.length){
  const file=new AttachmentBuilder(Buffer.from(transcript(s),'utf8'),{name:'interview-'+s.id+'.txt'});
  const summary=new EmbedBuilder().setColor(0x35c670).setTitle('Interview completed').setDescription('**'+interviewLabels[s.kind]+' interview** — '+s.answers.length+'/'+s.questions.length+' questions answered.\nThe complete questions and answers are attached for staff review.\nStaff can now make a decision using the original application controls.');
  // Short preview, full answers in attachment. No pings or public copies.
  for(let n=0;n<Math.min(3,s.answers.length);n++)summary.addFields({name:(n+1)+'. '+s.questions[n],value:s.answers[n].text.slice(0,250)+(s.answers[n].text.length>250?'…':'')});
  await ch.send({embeds:[summary],files:[file],allowedMentions:quiet});
  await db.query("UPDATE sg_interviews SET status='completed',prompt_id=NULL,updated=now() WHERE id=$1 AND status='summarizing'",[s.id]);return true;
 }
 const n=s.answers.length,question=new EmbedBuilder().setColor(0x9466ed).setTitle(interviewLabels[s.kind]+' interview — Question '+(n+1)+'/'+s.questions.length).setDescription(s.questions[n]).setFooter({text:'Reply in this ticket with your answer to continue.'});
 const m=await ch.send({content:n===0?'<@'+s.applicant+'> Your automated interview is starting. Please answer each question in a separate message.':undefined,embeds:[question],allowedMentions:n===0?{parse:[],users:[s.applicant]}:quiet});
 await db.query("UPDATE sg_interviews SET prompt_id=$2,updated=now() WHERE id=$1 AND status='active' AND jsonb_array_length(answers)=$3",[s.id,m.id,n]);return true;
}
async function onAnswer(db,m){
 if(!m.guild||m.author.bot||m.webhookId||m.system||!m.content?.trim())return;
 await serial(key(m.guildId,m.channelId),async()=>{
  const s=await active(db,m.guildId,m.channelId);if(!s||!eligibleAnswer(s,{author:m.author.id,guild:m.guildId,channel:m.channelId,id:m.id,bot:m.author.bot,webhook:!!m.webhookId,content:m.content}))return;
  if(!await ensureSession(db,s))return;
  const t=await ticket(db,s.guild,s.channel);if(!matches(s,t)||!privateTicket(m.guild,m.channel,t))return;
  // Compare-and-set against the exact prompt; a second process cannot consume the same answer.
  const a={text:m.content.trim(),message_id:m.id};
  const next=s.answers.length+1===s.questions.length?'summarizing':'active';
  const updated=(await db.query("UPDATE sg_interviews SET answers=answers || $3::jsonb,status=$4,prompt_id=NULL,updated=now() WHERE id=$1 AND status='active' AND prompt_id=$2 RETURNING *",[s.id,s.prompt_id,JSON.stringify([a]),next])).rows[0];
  if(!updated)return;
  try{await postNext(db,m.channel,updated);}catch(err){console.error('Interview prompt delivery failed',err.code||'error');await m.channel.send({content:'Interview progress saved, but the next step could not be posted. Ask a reviewer to run /interview resume.',allowedMentions:quiet}).catch(()=>{});}
 });
}
export async function installInterviews(client,db,commands){
 await db.query(`CREATE TABLE IF NOT EXISTS sg_interview_questions(guild text NOT NULL,kind text NOT NULL,questions jsonb NOT NULL,PRIMARY KEY(guild,kind));
 CREATE TABLE IF NOT EXISTS sg_interviews(id text PRIMARY KEY,guild text NOT NULL,channel text NOT NULL,source text NOT NULL,request_id text NOT NULL,applicant text NOT NULL,kind text NOT NULL,questions jsonb NOT NULL,answers jsonb NOT NULL DEFAULT '[]',status text NOT NULL,prompt_id text,started_by text NOT NULL,created timestamptz DEFAULT now(),updated timestamptz DEFAULT now());
 CREATE UNIQUE INDEX IF NOT EXISTS sg_interviews_one_running ON sg_interviews(guild,channel) WHERE status IN ('active','summarizing');`);
 commands.push(new SlashCommandBuilder().setName('interview').setDescription('Run an automated application interview').setDMPermission(false)
 .addSubcommand(s=>s.setName('questions').setDescription('Start a question-by-question interview').addStringOption(o=>o.setName('type').setDescription('Question set').setRequired(true).addChoices({name:'mod',value:'mod'},{name:'admin',value:'admin'},{name:'smp',value:'smp'})))
 .addSubcommand(s=>s.setName('defaults').setDescription('Restore default questions for future interviews (Administrator)').addStringOption(o=>o.setName('type').setDescription('Question set to restore').setRequired(true).addChoices({name:'mod',value:'mod'},{name:'admin',value:'admin'},{name:'smp',value:'smp'})))
 .addSubcommand(s=>s.setName('stop').setDescription('Stop the current automated interview'))
 .addSubcommand(s=>s.setName('resume').setDescription('Repost the current question or complete a saved interview')));
 client.on(Events.MessageCreate,m=>onAnswer(db,m).catch(err=>console.error('Interview processing',err.code||'error')));
 return async i=>{
  if(!i.isChatInputCommand()||i.commandName!=='interview')return false;
  if(!i.guild)throw Error('Use this command in a server.');
  await i.deferReply({flags:MessageFlags.Ephemeral});
  if(i.options.getSubcommand()==='defaults'){if(!interactionAdmin(i))throw Error('Administrator permission required.');const kind=i.options.getString('type',true);if(!validInterviewType(kind))throw Error('Invalid interview type.');await db.query('DELETE FROM sg_interview_questions WHERE guild=$1 AND kind=$2',[i.guildId,kind]);await i.editReply({content:interviewLabels[kind]+' questions restored to the '+interviewQuestions[kind].length+' defaults. Active interviews are unchanged.',allowedMentions:quiet});return true;}
  await serial(key(i.guildId,i.channelId),async()=>{
   const t=await verifyReviewer(i,db),action=i.options.getSubcommand();
   let s=await active(db,i.guildId,i.channelId);
   if(s&&!matches(s,t)){await stopTicketInterview(db,s.guild,s.channel,s.source,s.request_id);s=null;}
   if(action==='stop'){
    if(!s)throw Error('There is no running automated interview here.');
    await stopTicketInterview(db,s.guild,s.channel,s.source,s.request_id);
    await i.channel.send({content:'The automated interview has been stopped by a reviewer. Staff can continue the interview manually.',allowedMentions:quiet}).catch(()=>{});
    return i.editReply({content:'Interview stopped. Recorded answers are retained.',allowedMentions:quiet});
   }
   await verifyChannel(i.guild,i.channel,t);
   if(action==='resume'){
    if(!s)throw Error('No active interview to resume. Use /interview questions to start.');
    // A fresh prompt replaces the previous one; the saved answer index does not reset.
    await db.query("UPDATE sg_interviews SET prompt_id=NULL WHERE id=$1 AND status=ANY($2::text[])",[s.id,running]);
    if(!await postNext(db,i.channel,s))throw Error('The ticket is no longer in interview stage.');
    return i.editReply({content:'Interview resumed at saved progress.',allowedMentions:quiet});
   }
   if(s)throw Error('An automated interview is already running. Use /interview resume or stop.');
   const kind=i.options.getString('type',true);if(!compatibleInterview(t.source,kind))throw Error('Choose SMP for SMP tickets, or mod/admin for staff tickets.');
   const questions=await questionsFor(db,i.guildId,kind);
   try{s=(await db.query("INSERT INTO sg_interviews(id,guild,channel,source,request_id,applicant,kind,questions,started_by,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'active') RETURNING *",[randomUUID(),i.guildId,i.channelId,t.source,t.request_id,t.applicant,kind,JSON.stringify(questions),i.user.id])).rows[0];}catch(err){if(err.code==='23505')throw Error('An automated interview is already running.');throw err;}
   try{if(!await postNext(db,i.channel,s))throw Error('Ticket no longer in interview stage.');}catch(err){throw Error('Interview saved but the first question could not be posted. Check permissions and use /interview resume.');}
   await i.editReply({content:interviewLabels[kind]+' interview started with '+questions.length+' questions.',allowedMentions:quiet});
  });return true;
 };
}
export async function interviewDashboard({g,db,s}){
 const sets=await Promise.all(Object.keys(interviewQuestions).map(async kind=>({kind,questions:await questionsFor(db,g.id,kind)})));
 const forms=sets.map(({kind,questions})=>'<form method="post"><input type="hidden" name="csrf" value="'+e(s.csrf)+'"><input type="hidden" name="action" value="interview-questions"><input type="hidden" name="kind" value="'+e(kind)+'"><h3>'+e(interviewLabels[kind])+' questions ('+questions.length+')</h3><label class="field">Questions, one per line<textarea rows="16" name="questions" required>'+e(questions.join('\n'))+'</textarea></label><button>Save questions</button></form>').join('');
 return '<section id="interview-questions"><h2>Automated interviews</h2><p class="muted">Set 15–25 questions per type, up to 180 characters per question. Each new interview takes a snapshot of its question set. Active interviews are not changed. Use /interview questions in an active application ticket.</p>'+forms+'</section>';
}
export async function interviewAction({g,db,s,form}){
 if(form.get('action')!=='interview-questions')return false;
 if(!await guildAdmin(g,s.user.id))throw Error('Administrator permission required.');
 const kind=form.get('kind');if(!validInterviewType(kind))throw Error('Unknown interview type.');
 const questions=validateInterviewQuestions((form.get('questions')||'').split(/\r?\n/).map(q=>q.trim()).filter(Boolean));
 await db.query('INSERT INTO sg_interview_questions(guild,kind,questions) VALUES($1,$2,$3) ON CONFLICT(guild,kind) DO UPDATE SET questions=EXCLUDED.questions',[g.id,kind,JSON.stringify(questions)]);return true;
}
