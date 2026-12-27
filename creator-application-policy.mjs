export function creatorURL(platform,raw){
 if(typeof raw!=='string'||raw.length>300||!/^[\x21-\x7e]+$/.test(raw.trim()))throw Error('Enter a valid HTTPS channel URL.');
 let u;try{u=new URL(raw.trim());}catch{throw Error('Enter a full HTTPS channel URL.');}
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||u.search)throw Error('Use a clean HTTPS channel URL without tracking parameters.');
 const host=u.hostname.toLowerCase(),path=u.pathname.replace(/\/$/,'');
 if(platform==='youtube'&&['youtube.com','www.youtube.com','m.youtube.com'].includes(host)&&/^\/(?:@[A-Za-z0-9_.-]{3,30}|channel\/UC[A-Za-z0-9_-]{22}|(?:c|user)\/[A-Za-z0-9_.-]{1,100})$/.test(path))return 'https://www.youtube.com'+path;
 if(platform==='twitch'&&['twitch.tv','www.twitch.tv','m.twitch.tv'].includes(host)&&/^\/[A-Za-z0-9_]{1,25}$/.test(path)&&!['directory','videos','clips','downloads','settings','subscriptions','inventory','wallet','search','login','signup','turbo','prime','p','jobs','about','moderator','dashboard','drops','friends'].includes(path.slice(1).toLowerCase()))return 'https://www.twitch.tv'+path.toLowerCase();
 throw Error('Submit a YouTube channel or Twitch profile URL, not a video, clip, or other website.');
}
export const creatorReviewer=(actor,applicant,roles,reviewers)=>actor!==applicant&&reviewers.some(id=>roles.includes(id));
export const creatorActive=['creating','pending','approving'];
export const platformName=p=>p==='youtube'?'YouTube':'Twitch';
